import type { Archive, FileDigest, Repository, RepositoryInput, RepositorySkill, RepositoryState, InstallRecord, CatalogInstallRecord, CatalogSource, SkillRequest, Log, CodedError, MutationOptions, SkillRoot, RepositoryRoot } from "./types.js";
// 公开 GitHub 仓库目录：直连归档下载服务、固定内容快照安装，不执行仓库代码。
import { promises as fs } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { managerHomePath, resolveWorkspaceTarget, repositoryDestinations, trashRootPath, listTrash, restoreTrash as restoreSkillTrash, permanentlyDeleteTrash, parseSkillDoc, importUploadedSkill, withStagedUpload, deleteSkill, isSafeDeleteFailure, setSkillEnabled, readManagerState, state, createWorkspaceIndex, renameWithRetry, type indexRegisteredWorkspaces } from "./core.js";
import { createRepositoryUpdater, fileIndex, signature, readSkillTree, repositoryInstallRoot, recordInstallRoot, selectInstallRecord, isRepositoryRootKey, safeDirectory, changesBetween, installationSourceKey } from "./repository-updates.js";
import { parseGitUrl, fetchGitRepository, probeGitRemote, abortedRepoFailure } from "./repository-git.js";
import { githubSlugOf, type StarsSource } from "./repository-stars.js";
import { estimateTokens, truncateCatalogDescription } from "./token-count.js";

const STATE_LIMIT = 16 << 20;
const STATE_READ_LIMIT = 64 << 20;
const STAR_RETRY_MS = 5 * 60_000;
const STAR_CONCURRENCY = 3;
const SAFE_CATALOG_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$/;
const STRICT_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
function validCatalogVersion(value: unknown): value is string {
  return typeof value === "string" && SAFE_CATALOG_VERSION.test(value) && !value.includes("..");
}
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function failure(message: string, code = "error.repo.invalid", params?: unknown) {
  return Object.assign(new Error(message), { code, statusCode: 400, ...(params && typeof params === "object" && !Array.isArray(params) ? { params } : {}) });
}
function safePath(value: string, allowEmpty = false) {
  if (typeof value !== "string" || value.length > 512 || (!value && !allowEmpty)) throw failure("仓库路径无效");
  if (!value) return value;
  const parts = value.split("/");
  if (parts.length > 64 || parts.some((p) => !p || p === "." || p === ".." || /[\\:<>"|?*\x00-\x1f]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) throw failure("仓库路径不安全");
  return value;
}

function validateStoredState(input: unknown): asserts input is RepositoryState {
  // 所有字段仍逐项运行时验证；断言仅在全部检查通过后生效。
  const value = input as RepositoryState;
  if (!value || value.version !== 1 || !Array.isArray(value.repositories) || value.repositories.length > 30 || !Array.isArray(value.installs)) throw failure("仓库状态格式无效");
  for (const repo of value.repositories) {
    if (!repo || typeof repo.id !== "string" || !Array.isArray(repo.skills) || repo.skills.length > 500) throw failure("仓库状态格式无效");
    const source = parseRepositoryInput({ url: repo.url || `${repo.owner}/${repo.name}`, ref: repo.ref, subdirectory: repo.subdirectory });
    const expectedId = hash(JSON.stringify(source)).slice(0, 24);
    if (expectedId !== repo.id || (repo.commit !== null && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(repo.commit))) throw failure("仓库状态来源无效");
    for (const skill of repo.skills) {
      if (!skill || typeof skill.name !== "string" || typeof skill.description !== "string" || typeof skill.body !== "string" || typeof skill.valid !== "boolean" || !/^[a-f0-9]{64}$/.test(skill.documentHash)) throw failure("仓库技能状态无效");
      safePath(skill.path, true);
    }
  }
  for (const record of value.installs) {
    if (!record || typeof record.id !== "string" || typeof record.complete !== "boolean" || !Array.isArray(record.files) || !record.files.length || record.files.length > 1000 || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(record.commit || "")) throw failure("仓库安装记录无效");
    if (!isRepositoryRootKey(record.root)) throw failure("技能安装位置无效");
    if (record.workspace !== undefined && (typeof record.workspace !== "string" || !record.workspace || record.workspace.length > 1024 || record.root === "agents")) throw failure("仓库安装工作区无效");
    if (record.trashId !== undefined && (typeof record.trashId !== "string" || !/^\d+-[a-f0-9-]{36}$/.test(record.trashId))) throw failure("仓库回收记录无效");
    if (record.restoreFingerprint !== undefined && (typeof record.restoreFingerprint !== "string" || !record.trashId || !/^[a-f0-9]{64}$/.test(record.restoreFingerprint))) throw failure("仓库恢复记录无效");
    if (record.uninstallFingerprint !== undefined && (!record.trashId || !/^[a-f0-9]{64}$/.test(record.uninstallFingerprint))) throw failure("仓库卸载记录无效");
    safePath(record.path, true);
    safePath(record.name);
    if (record.name.includes("/")) throw failure("仓库安装名称无效");
    for (const entry of record.files) {
      if (!entry || !/^[a-f0-9]{64}$/.test(entry.hash)) throw failure("仓库安装摘要无效");
      safePath(entry.path);
    }
  }
  if (value.catalogInstalls !== undefined) {
    if (!Array.isArray(value.catalogInstalls)) throw failure("目录安装状态格式无效");
    for (const item of value.catalogInstalls) {
      if (typeof item === "string") {
        if (!/^(?:clawhub|skillsh):[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){1,2}$/.test(item)) throw failure("目录安装记录格式无效");
      } else if (item && typeof item === "object") {
        if (typeof item.id !== "string" || !/^(?:clawhub|skillsh):[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){1,2}$/.test(item.id)) throw failure("目录安装记录格式无效");
        if (typeof item.name !== "string" || !item.name.trim() || item.name.length > 128) throw failure("目录安装技能名称无效");
        safePath(item.name);
        if (item.name.includes("/")) throw failure("目录安装技能名称无效");
        if (item.root !== undefined && !isRepositoryRootKey(item.root)) throw failure("技能安装位置无效");
        if (item.workspace !== undefined && (item.root !== "dsh" || typeof item.workspace !== "string" || !item.workspace || item.workspace.length > 1024)) throw failure("目录安装工作区无效");
        if (item.trashId !== undefined && (typeof item.trashId !== "string" || !/^\d+-[a-f0-9-]{36}$/.test(item.trashId))) throw failure("目录回收记录无效");
        if (item.restoreFingerprint !== undefined && (!item.trashId || !/^[a-f0-9]{64}$/.test(item.restoreFingerprint))) throw failure("目录恢复记录无效");
        if (item.complete !== undefined && typeof item.complete !== "boolean") throw failure("目录安装确认状态无效");
        if (item.complete === false && (!item.root || !item.files?.length)) throw failure("目录安装意图无效");
        if (item.files !== undefined) {
          if (!Array.isArray(item.files) || !item.files.length || item.files.length > 1000) throw failure("目录安装摘要无效");
          for (const file of item.files) {
            if (!file || !/^[a-f0-9]{64}$/.test(file.hash)) throw failure("目录安装摘要无效");
            safePath(file.path);
          }
        }
        if (item.version !== undefined && !validCatalogVersion(item.version)) throw failure("目录安装版本无效");
        if (item.backup !== undefined) {
          const backup = item.backup;
          if (!backup || typeof backup !== "object" || !STRICT_UUID.test(backup.key || "") || !/^[a-f0-9]{64}$/.test(backup.fingerprint || "") || !Array.isArray(backup.files) || !backup.files.length || backup.files.length > 1000) {
            throw failure("目录安装备份记录无效");
          }
          if (backup.version !== undefined && !validCatalogVersion(backup.version)) throw failure("目录安装备份版本无效");
          for (const file of backup.files) {
            if (!file || !/^[a-f0-9]{64}$/.test(file.hash)) throw failure("目录安装备份摘要无效");
            safePath(file.path);
          }
        }
      } else {
        throw failure("目录安装记录格式无效");
      }
    }
  }
  if (value.pendingTrashDeletes !== undefined) {
    // 每个事务会触发若干次 lstat，条数必须有上限；但上限过低会让磁盘故障期间
    // 累积的事务把整份状态判为损坏、连页面都打不开，所以放宽到 256 同时仍是有界的。
    if (!Array.isArray(value.pendingTrashDeletes) || value.pendingTrashDeletes.length > 256) throw failure("永久删除事务无效");
    const ids = new Set<string>();
    for (const pending of value.pendingTrashDeletes) {
      if (!pending || typeof pending.id !== "string" || !/^\d+-[a-f0-9-]{36}$/.test(pending.id) || ids.has(pending.id) || !Array.isArray(pending.installs) || !Array.isArray(pending.catalogInstalls) || !pending.installs.length && !pending.catalogInstalls.length) throw failure("永久删除事务无效");
      ids.add(pending.id);
      if ([...pending.installs, ...pending.catalogInstalls].some(record => !record || record.trashId !== pending.id) || value.installs.some(record => record.trashId === pending.id) || value.catalogInstalls?.some(record => typeof record !== "string" && record.trashId === pending.id)) throw failure("永久删除事务身份无效");
      validateStoredState({ version: 1, repositories: [], installs: pending.installs, catalogInstalls: pending.catalogInstalls });
    }
  }
}

/** 解析公开 Git 仓库地址；含斜杠的分支通过独立 ref 字段提供。 */
export function parseRepositoryInput(input: RepositoryInput = {}) {
  return parseGitUrl(input);
}

export function createRepositoryManager({
  gitFetch,
  probeRemote,
  maxRepositoryBytes: rawMaxBytes = 2 * 1024 * 1024 * 1024,
  maxTransientBytes: rawMaxTransientBytes,
  gitTimeoutMs: rawTimeoutMs = 900_000,
  starFetch,
  starsTtlMs: rawStarsTtlMs = 6 * 60 * 60 * 1000,
  log,
  registeredWorkspaces,
  onWorkspaceIndexBuild,
  getPresetRoots,
  signal,
}: {
  gitFetch?: (repo: Repository, destinationDir: string, options?: { maxBytes?: number; maxTransientBytes?: number; timeoutMs?: number; signal?: AbortSignal }) => Promise<{ commit: string; defaultBranch?: string | null }>;
  probeRemote?: boolean;
  maxRepositoryBytes?: number;
  maxTransientBytes?: number;
  gitTimeoutMs?: number;
  /** 拉取仓库星标；未注入时不展示星标，测试也不会触网。 */
  starFetch?: (source: StarsSource, signal?: AbortSignal) => Promise<number | null>;
  /** 星标缓存有效期，默认 6 小时。 */
  starsTtlMs?: number;
  log?: Log;
  registeredWorkspaces?: () => string[] | undefined;
  onWorkspaceIndexBuild?: () => void;
  getPresetRoots?: () => Promise<SkillRoot[] | undefined>;
  signal?: AbortSignal;
} = {}) {
  const isAborted = () => Boolean(signal?.aborted);
  const fetchPresetRoots = async () => (getPresetRoots ? (await getPresetRoots()) || [] : []);
  const maxRepositoryBytes = typeof rawMaxBytes === "number" && Number.isFinite(rawMaxBytes) && rawMaxBytes > 0 ? rawMaxBytes : 2 * 1024 * 1024 * 1024;
  const maxTransientBytes = typeof rawMaxTransientBytes === "number" && Number.isFinite(rawMaxTransientBytes) && rawMaxTransientBytes > 0 ? rawMaxTransientBytes : maxRepositoryBytes * 2.5;
  const gitTimeoutMs = typeof rawTimeoutMs === "number" && Number.isFinite(rawTimeoutMs) && rawTimeoutMs > 0 ? rawTimeoutMs : 900_000;
  const starsTtlMs = typeof rawStarsTtlMs === "number" && Number.isFinite(rawStarsTtlMs) && rawStarsTtlMs > 0 ? rawStarsTtlMs : 6 * 60 * 60 * 1000;
  const defaultProbe = probeRemote ?? true;
  const file = join(managerHomePath(), "repositories.json");
  let queue: Promise<unknown> = Promise.resolve();
  let catalogWarnings: Array<{ id: string; code: string; error: string }> = [];
  let activeIndex: ReturnType<typeof createWorkspaceIndex> | undefined;
  const serialize = <T>(task: () => T | Promise<T>, recover = true, recoverDeletes = true): Promise<T> => { const run = async () => { stateCache = undefined; const index = createWorkspaceIndex(registeredWorkspaces?.(), { onBuild: onWorkspaceIndexBuild }); const previous = activeIndex; activeIndex = index; try { if (recoverDeletes) await recoverTrashDeletes(await preloadedState()); if (recover) await recoverPending(await preloadedState()); return await task(); } finally { activeIndex = previous; } }; const next = queue.then(run, run); queue = next.catch(() => {}); return next; };
  function requestIndex() { return activeIndex ?? createWorkspaceIndex(registeredWorkspaces?.(), { onBuild: onWorkspaceIndexBuild }); }
  async function indexedFor(record: { workspace?: string }) { return record.workspace === undefined ? undefined : requestIndex().load(); }
  const resolveInstallRoot = async (
    record: { root?: unknown; workspace?: string },
    registered?: string[],
    indexed?: Awaited<ReturnType<typeof indexRegisteredWorkspaces>>,
    presetRoots?: SkillRoot[],
  ) => {
    const presets = presetRoots ?? await fetchPresetRoots();
    return recordInstallRoot(record, registered, indexed, presets);
  };
  const pickInstallRecord = async (
    records: InstallRecord[],
    input: SkillRequest,
    registered: string[] | undefined,
    missing: string,
    presetRoots?: SkillRoot[],
  ) => {
    const presets = presetRoots ?? await fetchPresetRoots();
    return selectInstallRecord(records, input, registered, missing, presets);
  };
  async function read(): Promise<RepositoryState> {
    try {
      const homeLstat = await fs.lstat(managerHomePath());
      const homeInfo = homeLstat.isSymbolicLink() ? await fs.stat(managerHomePath()).catch(() => null) : homeLstat;
      if (!homeInfo || !homeInfo.isDirectory()) throw failure("仓库状态目录不安全");
      const info = await fs.lstat(file);
      if (info.isSymbolicLink() || !info.isFile() || info.size > STATE_READ_LIMIT) throw failure("仓库状态文件不安全");
      const value: unknown = JSON.parse(await fs.readFile(file, "utf8"));
      validateStoredState(value);
      for (const repo of value.repositories) {
        if (repo.url) {
          try {
            const fresh = parseRepositoryInput({ url: repo.url, ref: repo.ref, subdirectory: repo.subdirectory });
            repo.owner = fresh.owner;
            repo.name = fresh.name;
          } catch {}
        }
      }
      return value;
    } catch (caught) { const error = caught as CodedError;
      if (error.code === "ENOENT") return { version: 1, repositories: [], installs: [] };
      throw failure("仓库状态文件损坏或无法读取，请保留文件并修复后重试", "error.repo.state");
    }
  }
  async function write(value: RepositoryState, allowShrink = false, deleteCommit?: RepositoryState, compact = false) {
    validateStoredState(value);
    // 只有永久删除事务用紧凑格式腾出临时空间。其他清理路径必须保持缩进，
    // 否则「压缩后必然变小」会让 16 MiB 闸门对它们形同虚设。
    const indent = compact ? undefined : 2;
    const text = JSON.stringify(value, null, indent);
    const bytes = Buffer.byteLength(text, "utf8");
    const currentBytes = allowShrink ? await currentStateBytes() : 0;
    // The prepared delete can grow briefly, but only if its exact commit shrinks
    // the pre-transaction file; the hard read limit still applies to both writes.
    const commitBytes = deleteCommit ? Buffer.byteLength(JSON.stringify(deleteCommit, null, indent), "utf8") : Infinity;
    if (bytes > STATE_READ_LIMIT || bytes > STATE_LIMIT && !(allowShrink && (bytes < currentBytes || deleteCommit && commitBytes < currentBytes))) throw failure("安装来源状态超过 16 MiB。请先清理不需要的回收记录或旧身份，仍有效的安装副本会保留。", "error.repo.capacity");
    await fs.mkdir(managerHomePath(), { recursive: true });
    if (!(await fs.stat(managerHomePath())).isDirectory()) throw failure("仓库状态目录不安全");
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary, text, { encoding: "utf8", flag: "wx" });
      await fs.rename(temporary, file);
      // 失效缓存是防呆：当前所有写入都是就地改缓存里的同一个对象，这次清空观察不到差别；
      // 留给将来把写出对象做成副本的调用方，避免它们读到写盘前的解析结果。
      stateGeneration += 1;
      stateCache = undefined;
    } finally { await fs.rm(temporary, { force: true }); }
  }
  async function currentStateBytes() {
    try { return (await fs.lstat(file)).size; } catch { return 0; }
  }
  // 同一次 serialize 内复用同一次解析：恢复流程与任务体都要读状态，重复解析在
  // 接近 16 MiB 时是每请求上百毫秒。
  // 作用域严格是一次请求：run 开始时清空、每次写盘后清空。否则写失败留下的
  // 脏对象会被下一次请求当成真实状态复用，恢复重试就被静默吞掉了。
  let stateGeneration = 0;
  let stateCache: { generation: number; value: RepositoryState } | undefined;
  async function preloadedState(): Promise<RepositoryState> {
    if (stateCache && stateCache.generation === stateGeneration) return stateCache.value;
    const value = await read();
    stateCache = { generation: stateGeneration, value };
    return value;
  }
  function repository(data: RepositoryState, id: string) {
    const repo = data.repositories.find((r) => r.id === id);
    if (!repo) throw failure("仓库不存在");
    // 持久化文件也不能绕过出站目标验证。
    parseRepositoryInput({ url: repo.url || `${repo.owner}/${repo.name}`, ref: repo.ref, subdirectory: repo.subdirectory });
    return repo;
  }
  async function cacheDirectory() {
    const dir = join(managerHomePath(), "repository-cache");
    const homeInfo = await fs.stat(managerHomePath()).catch(() => null);
    if (!homeInfo || !homeInfo.isDirectory()) throw failure("缓存目录不安全");
    await fs.mkdir(dir, { recursive: true });
    const dirInfo = await fs.stat(dir).catch(() => null);
    if (!dirInfo || !dirInfo.isDirectory()) throw failure("缓存目录不安全");
    return dir;
  }
  async function pruneCache(repo: Repository) {
    const dir = await cacheDirectory();
    const keepDir = `${repo.id}-${repo.commit}`;
    const now = Date.now();
    for (const name of await fs.readdir(dir)) {
      if (name.startsWith(".stage-" + repo.id + "-") || (name.startsWith(repo.id + "-") && name !== keepDir)) {
        await fs.rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
      } else if (name.startsWith(".stage-")) {
        try {
          const st = await fs.stat(join(dir, name));
          if (now - st.mtimeMs > 3600_000) {
            await fs.rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
          }
        } catch {}
      }
    }
  }
  async function download(repo: Repository, path?: string) {
    // 扫描阶段已把技能目录检出到磁盘，安装直接复用，不再二次下载。
    const dir = await cacheDirectory();
    const repoDir = join(dir, `${repo.id}-${repo.commit}`);
    const info = await fs.lstat(repoDir).catch(() => null);
    if (!info || !info.isDirectory() || info.isSymbolicLink()) throw failure("仓库缓存缺失或已失效，请刷新该仓库后重试");
    const result: Archive = Object.create(null);
    const targetBase = path ? join(repoDir, path) : repoDir;
    const prefix = path ? `${path}/` : "";
    async function readDir(curr: string, relPrefix = "") {
      const items = await fs.readdir(curr, { withFileTypes: true });
      for (const item of items) {
        safePath(item.name);
        const full = join(curr, item.name);
        const rel = relPrefix ? `${relPrefix}/${item.name}` : item.name;
        if (item.isDirectory()) {
          await readDir(full, rel);
        } else if (item.isFile()) {
          const fileInfo = await fs.lstat(full);
          if (fileInfo.isSymbolicLink() || fileInfo.size > 32 << 20) throw failure("仓库文件过大");
          result[prefix + rel] = await fs.readFile(full);
        }
      }
    }
    await readDir(targetBase);
    return result;
  }
  // 安装只读扫描阶段留下的本地检出；缓存缺失要求刷新，绝不在这里重新拉取仓库。
  async function preparedEntries(repo: Repository, skill: RepositorySkill, path: string) {
    const archive = await download(repo, path), prefix = path ? `${path}/` : "";
    const document = archive[prefix + "SKILL.md"];
    if (!document || hash(document) !== skill.documentHash) throw failure("仓库技能内容与扫描版本不一致，请重新刷新");
    const entries = Object.entries(archive).filter(([p]) => p.startsWith(prefix)).map(([p, bytes]) => ({ path: p.slice(prefix.length), data: Buffer.from(bytes).toString("base64") }));
    if (!entries.some((e) => e.path === "SKILL.md")) throw failure("仓库技能内容已失效");
    return entries;
  }
  async function scanSkillsFromDirectory(dir: string, subdirectory = "", repoName = ""): Promise<RepositorySkill[]> {
    const skills: RepositorySkill[] = [];
    const entries: Array<{ relPath: string; isDir: boolean }> = [];

    async function walk(current: string, prefix = "") {
      const list = await fs.readdir(current, { withFileTypes: true });
      for (const item of list) {
        const rel = prefix ? `${prefix}/${item.name}` : item.name;
        safePath(item.name);
        if (item.isDirectory()) {
          entries.push({ relPath: rel, isDir: true });
          await walk(join(current, item.name), rel);
        } else if (item.isFile()) {
          entries.push({ relPath: rel, isDir: false });
        }
      }
    }

    await walk(dir);

    for (const entry of entries) {
      if (entry.isDir || (entry.relPath !== "SKILL.md" && !entry.relPath.endsWith("/SKILL.md"))) continue;
      const directory = entry.relPath === "SKILL.md" ? "" : entry.relPath.slice(0, -9);
      if (subdirectory && directory !== subdirectory && !directory.startsWith(`${subdirectory}/`)) continue;
      const skillMdPath = join(dir, entry.relPath);
      const bytes = await fs.readFile(skillMdPath);
      if (bytes.length > 256 << 10 || skills.length >= 500) throw failure("仓库技能数量或说明长度超限");
      const parsed = parseSkillDoc(bytes.toString("utf8"));
      const name = String(parsed.map.name || "");
      const description = String(parsed.map.description || "");
      const prefix = directory ? directory + "/" : "";
      const skillFiles = entries
        .filter((e) => !e.isDir && (directory ? e.relPath.startsWith(prefix) : true))
        .map((e) => e.relPath.slice(prefix.length));
      if (skillFiles.length > 1000) throw failure("技能文件数量超限");

      const digests: FileDigest[] = [];
      let skillTotalBytes = 0;
      for (const fileRel of skillFiles) {
        safePath(fileRel);
        const filePath = join(dir, prefix + fileRel);
        const st = await fs.lstat(filePath);
        if (st.isSymbolicLink() || !st.isFile()) continue;
        if (st.size > 32 << 20) throw failure("技能文件过大");
        skillTotalBytes += st.size;
        if (skillTotalBytes > 64 << 20) throw failure("技能大小超限");
        const fileBytes = await fs.readFile(filePath);
        digests.push({ path: fileRel, hash: hash(fileBytes) });
      }
      digests.sort((a, b) => a.path.localeCompare(b.path, "en"));

      skills.push({
        path: directory,
        files: digests,
        name: name || directory.split("/").pop() || repoName,
        description,
        body: parsed.body.trim(),
        // 扫描时顺手给出简介/正文的近似 token 数；简介对齐宿主 500 字符硬截断规则。
        descriptionTokens: estimateTokens(truncateCatalogDescription(description)),
        bodyTokens: estimateTokens(parsed.body.trim()),
        documentHash: hash(bytes),
        valid: parsed.hasFrontmatter && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name) && name.length <= 100 && !!description,
      });
    }
    return skills;
  }
  async function matches(record: InstallRecord, fingerprint = signature(record.files), registered = registeredWorkspaces?.(), indexed?: Awaited<ReturnType<typeof indexRegisteredWorkspaces>>) {
    try {
      safePath(record.name);
      const rootPath = (await resolveInstallRoot(record, registered, indexed)).path;
      // 一次完整遍历同时检查链接、额外文件和内容变化，不能只检查已知文件。
      return signature(fileIndex(await readSkillTree(join(rootPath, record.name)))) === fingerprint;
    } catch { return false; }
  }
  async function absentTrashPath(path: string) {
    try { await fs.lstat(path); return false; }
    catch (error) { return (error as NodeJS.ErrnoException).code === "ENOENT"; }
  }
  // 卸载失败后能否撤销退役身份：只在「安全回滚凭据 + 回收站与暂存目录都没留下 +
  // 磁盘内容仍与卸载意图逐字节一致」三条同时成立时才允许。单条与批量卸载共用同一判据，
  // 否则移动失败期间被并发修改的目录会被凭「目录存在」certified 成已安装。
  async function deleteRolledBack(error: unknown, trashId: string, record: InstallRecord, fingerprint: string, indexed?: Awaited<ReturnType<typeof indexRegisteredWorkspaces>>) {
    if (!isSafeDeleteFailure(error)) return false;
    if (!await absentTrashPath(join(trashRootPath(), trashId))) return false;
    if (!await absentTrashPath(join(trashRootPath(), `.stage-${trashId}`))) return false;
    // 传入已建好的工作区索引，避免批量失败时每个失败项都重扫一遍登记目录。
    return matches(record, fingerprint, registeredWorkspaces?.(), indexed);
  }
  async function recoverTrashDeletes(loaded?: RepositoryState) {
    const data = loaded ?? await read();
    if (!data.pendingTrashDeletes?.length) return;
    for (const pending of data.pendingTrashDeletes) {
      let exists: boolean;
      try { await fs.lstat(join(trashRootPath(), pending.id)); exists = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; exists = false; }
      if (exists) {
        data.installs.push(...pending.installs);
        (data.catalogInstalls ||= []).push(...pending.catalogInstalls);
      }
    }
    delete data.pendingTrashDeletes;
    await write(data, true, undefined, true);
  }
  async function hasRestoreReceipt(record: InstallRecord | CatalogInstallRecord) {
    try {
      const receipt = join(trashRootPath(), `.restored-${record.trashId}`);
      const directory = await fs.lstat(receipt), file = await fs.lstat(join(receipt, "metadata.json"));
      if (!directory.isDirectory() || directory.isSymbolicLink() || !file.isFile() || file.isSymbolicLink() || file.size > 32 << 10) return false;
      const metadata = JSON.parse(await fs.readFile(join(receipt, "metadata.json"), "utf8"));
      return metadata.id === record.trashId && metadata.name === record.name && (record.workspace ? metadata.root?.scope === "project" && metadata.root.projectRoot === record.workspace : (metadata.root?.scope === "user" || metadata.root?.scope === "preset") && metadata.root.key === (record.root || "dsh")) && ("path" in record ? metadata.repository?.id === record.id && metadata.repository.path === record.path : Array.isArray(metadata.catalog) && metadata.catalog.includes(record.id)) && metadata.entries?.length === 1 && metadata.entries[0] === record.name;
    } catch { return false; }
  }
  async function recoverPending(loaded?: RepositoryState) {
    catalogWarnings = [];
    const data = loaded ?? await read(); let recovered = false;
    const recoveredCatalogIds: string[] = [];
    const recoveredInstallIds: string[] = [];
    const restoredIds: string[] = [];
    const registered = requestIndex().registered;
    for (const record of data.installs.filter(item => item.trashId && item.uninstallFingerprint && !item.restoreFingerprint)) {
      const id = record.trashId!;
      const occupied = data.installs.some(other => other !== record && !other.trashId && (other.root || "dsh") === (record.root || "dsh") && (other.workspace ?? null) === (record.workspace ?? null) && other.name.toLowerCase() === record.name.toLowerCase());
      if (!occupied && await absentTrashPath(join(trashRootPath(), id)) && await absentTrashPath(join(trashRootPath(), `.stage-${id}`)) && await matches(record, record.uninstallFingerprint, registered, await indexedFor(record))) {
        delete record.trashId; delete record.uninstallFingerprint;
        for (const item of catalogRecords(data).filter(item => item.trashId === id)) delete item.trashId;
        recovered = true; recoveredInstallIds.push(`${record.id}:${record.path}`);
      }
    }
    for (const record of data.installs.filter(record => !record.complete && !record.trashId)) {
      if (await matches(record, signature(record.files), registered, await indexedFor(record))) { record.complete = true; recovered = true; recoveredInstallIds.push(`${record.id}:${record.path}`); }
    }
    for (const record of data.installs.filter(record => record.trashId && record.restoreFingerprint)) {
      // Intent or Trash absence alone cannot authorize a same-name replacement.
      // Require the atomic successful-restore receipt and exact restored files.
      if (await hasRestoreReceipt(record) && await matches(record, record.restoreFingerprint, registered, await indexedFor(record))) {
        restoredIds.push(record.trashId!);
        delete record.trashId; delete record.restoreFingerprint; delete record.uninstallFingerprint; recovered = true;
      }
    }
    for (const record of catalogRecords(data)) {
      if (record.complete === false && !record.trashId && record.files?.length && record.root) {
        if (await catalogMatches(record, signature(record.files))) {
          try {
            const root = await resolveInstallRoot(record, registered, await indexedFor(record));
            await enableCatalog(root, record.name, true);
            record.complete = true; recovered = true; recoveredCatalogIds.push(record.id);
          } catch {
            // 单个副本恢复失败不能拦截列表或无关事务；持久意图仍保留未确认状态。
            catalogWarnings.push({ id: record.id, code: "error.repo.installState", error: "技能文件和安装意图已保留，启用策略暂时不可写；修复策略后重试" });
          }
        }
      }
    }
    for (const record of catalogRecords(data).filter(record => record.root && record.trashId && record.restoreFingerprint)) {
      if (await hasRestoreReceipt(record) && await catalogMatches(record, record.restoreFingerprint!)) {
        restoredIds.push(record.trashId!);
        delete record.trashId; delete record.restoreFingerprint; recovered = true;
      }
    }
    // 仅恢复与安装/恢复意图完全相同的目录；保留任何本地修改，不删除或覆盖文件。
    if (recovered) {
      try { await write(data, true); }
      catch {
        for (const id of [...new Set([...recoveredCatalogIds, ...restoredIds, ...recoveredInstallIds])]) catalogWarnings.push({ id, code: "error.repo.installState", error: "技能文件已保留，恢复确认暂时无法写入；恢复磁盘写入后重试" });
        return; // 不删除恢复凭据，让下一次读取仍可重试。
      }
      for (const id of restoredIds) await fs.rm(join(trashRootPath(), `.restored-${id}`), { recursive: true, force: true }).catch(() => undefined);
    }
  }
  async function list() {
    const data = await read();
    const presetRoots = await fetchPresetRoots();
    const local = await state({ presetRoots });
    const skills = local.roots.filter((r) => !(r.kind === "preset" && r.mutable === false)).flatMap((r) => r.skills || []);
    // 每次只读取一个目录，避免多个大技能并行读取使内存随安装数量增长。
    const matched = new Map<InstallRecord, boolean>();
    const present = new Set<InstallRecord>();
    const registered = requestIndex().registered;
    for (const record of data.installs.filter(record => record.complete && !record.trashId)) {
      try {
        const files = fileIndex(await readSkillTree(join((await resolveInstallRoot(record, registered, await indexedFor(record), presetRoots)).path, record.name)));
        present.add(record);
        matched.set(record, signature(files) === signature(record.files));
      } catch { /* Missing or unsafe installed copies must not be deleted. */ }
    }
    const activeCatalogIds: string[] = [];
        const catalogCopies: { id: string; name: string; installedRoot: RepositoryRoot; installedWorkspace?: string; canUninstall: boolean; version?: string; canRollback: boolean; localModified?: boolean }[] = [];
        for (const record of catalogRecords(data).filter(record => record.root && record.complete !== false && !record.trashId)) {
          try {
            const root = await resolveInstallRoot(record, registered, await indexedFor(record), presetRoots);
            const files = await readSkillTree(join(root.path, record.name));
            if (files["SKILL.md"]) {
              if (!activeCatalogIds.includes(record.id)) activeCatalogIds.push(record.id);
              const localModified = record.files?.length ? signature(fileIndex(files)) !== signature(record.files) : undefined;
              catalogCopies.push({
                id: record.id,
                name: record.name,
                installedRoot: record.root || "dsh",
                ...(record.workspace !== undefined ? { installedWorkspace: record.workspace } : {}),
                canUninstall: true,
                ...(record.version ? { version: record.version } : {}),
                canRollback: !!record.backup,
                ...(localModified !== undefined ? { localModified } : {}),
              });
            }
          } catch { /* 缺失、未登记或不安全的位置不显示徽章，也不认领其他根的同名文件。 */ }
        }
        return { starsPending: starJobs.size > 0, installRoots: await repositoryDestinations(presetRoots), catalogInstalls: activeCatalogIds, catalogCopies,
      catalogUnknownIds: [...new Set((data.catalogInstalls || []).flatMap(record => typeof record === "string" ? [record] : !record.root && !record.trashId ? [record.id] : []))].filter(id => !activeCatalogIds.includes(id)),
      catalogWarnings: [...catalogWarnings], repositories: data.repositories.map((repo) => ({ ...repo, skills: repo.skills.map((skill) => {
      const found = skills.some((s) => s.name.toLowerCase() === skill.name.toLowerCase() || s.declaredName?.toLowerCase() === skill.name.toLowerCase());

      const { body, ...summary } = skill;
      const installations = data.installs.filter(i => i.id === repo.id && i.path === skill.path && i.name === skill.name && i.complete && !i.trashId).flatMap(record => {
              const tracked = present.has(record);
              if (!tracked) return [];
              const updateAvailable = !!skill.files && signature(record.files) !== signature(skill.files);
              return [{ installedRoot: record.root || "dsh", ...(record.workspace !== undefined ? { installedWorkspace: record.workspace } : {}), tracked, updateAvailable,
                canRollback: !!record.backup, canUninstall: true,
                status: !skill.valid ? "invalid" : matched.get(record) ? updateAvailable ? "update" : "installed" : "conflict" }];
            });
      // 技能级旧字段仅兼容展示；管理调用必须指定副本目标。
      const legacy = installations.find(item => item.tracked);
      return { ...summary, installations, updateAvailable: legacy?.updateAvailable ?? false, canRollback: legacy?.canRollback ?? false, tracked: !!legacy,
        installedRoot: legacy?.installedRoot ?? null, installedWorkspace: legacy?.installedWorkspace ?? null, canUninstall: !!legacy,
        status: !skill.valid ? "invalid" : legacy?.status ?? (found ? "conflict" : "available") };
    }) })) };
  }
  function catalogRecords(data: RepositoryState): CatalogInstallRecord[] {
    return (data.catalogInstalls || []).filter((record): record is CatalogInstallRecord => typeof record !== "string");
  }
  const locationKey = (record: { root?: string; workspace?: string; name: string }) => JSON.stringify([
    record.root, record.workspace === undefined ? null : process.platform === "win32" ? resolve(record.workspace).toLowerCase() : resolve(record.workspace), record.name,
  ]);
  async function catalogLocation(input: { root?: unknown; workspace?: string } = {}) {
    if (input.workspace !== undefined) {
      if (input.root !== undefined && input.root !== "dsh") throw failure("工作区只能安装到项目 DSH skills");
      const target = await resolveWorkspaceTarget(input.workspace, requestIndex().registered);
      if ("ok" in target && target.ok === false) throw failure(target.error, target.code, target.params);
      return { root: "dsh" as const, workspace: (target as { root: { projectRoot: string } }).root.projectRoot };
    }
    const presetRoots = await fetchPresetRoots();
    return { root: repositoryInstallRoot(input.root, presetRoots).key };
  }
  async function enableCatalog(root: SkillRoot, name: string, respectDisabled = false) {
    try {
      if (respectDisabled) {
        const current = await readManagerState();
        if (!current.writable) throw new Error("启用策略不可写");
        // 来源确认失败后，用户的新停用选择优先于原安装的启用意图。
        if (current.state.disabledSkills[root.key]?.includes(name)) return;
      }
      if (root.toggleable !== false && root.kind !== "preset") {
        const result = await setSkillEnabled(root, name, true, log);
        if (result && "ok" in result && result.ok === false) throw new Error(result.error);
      }
    } catch {
      throw Object.assign(failure("技能文件和安装意图已保留，启用状态无法写入；恢复磁盘写入后重新打开发现页", "error.repo.installState"), { statusCode: 500 });
    }
  }
  async function catalogMatches(record: CatalogInstallRecord, fingerprint: string) {
    try {
      const presetRoots = await fetchPresetRoots();
      const root = await recordInstallRoot(record, requestIndex().registered, await indexedFor(record), presetRoots);
      return signature(fileIndex(await readSkillTree(join(root.path, record.name)))) === fingerprint;
    } catch { return false; }
  }
  function catalogCopies(data: RepositoryState, root: SkillRoot, name: string) {
    const target = { root: root.scope === "project" ? "dsh" : root.key, workspace: root.projectRoot, name };
    return catalogRecords(data).filter(record => record.root && !record.trashId && locationKey(record) === locationKey(target));
  }
  async function selectCatalogRecord(data: RepositoryState, input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string }) {
    const id = typeof input?.id === "string" ? input.id : "";
    const name = typeof input?.name === "string" ? input.name : "";
    if (!id.startsWith("clawhub:") || !name) throw failure("仅支持更新已安装的 ClawHub 技能");
    const location = await catalogLocation(input);
    const presetRoots = await fetchPresetRoots();
    const root = await recordInstallRoot(location, requestIndex().registered, await indexedFor(location), presetRoots);
    const targetKey = locationKey({ ...location, name });
    const matches = catalogRecords(data).filter(record =>
      record.id === id && record.root && record.complete !== false && !record.trashId && locationKey(record) === targetKey
    );
    if (matches.length !== 1) throw failure(matches.length ? "目录安装记录不唯一，请明确选择安装位置" : "未找到可更新的 ClawHub 安装记录");
    return { record: matches[0], root, location };
  }
  async function prepareCatalog(
    input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; rollback?: boolean },
    pack: (import("./types.js").UploadInput & { version?: string }) | undefined,
    includeArchive: boolean,
  ) {
    const data = await read();
    const { record, root, location } = await selectCatalogRecord(data, input);
    const target = join(root.path, record.name);
    const currentEntries = await readSkillTree(target);
    const current = fileIndex(currentEntries);
    const rollback = input.rollback === true;
    let entries: Archive | undefined;
    let next: FileDigest[];
    let toVersion: string | null = null;
    if (rollback) {
      const backup = record.backup;
      if (!backup || !STRICT_UUID.test(backup.key || "") || !/^[a-f0-9]{64}$/.test(backup.fingerprint || "") || !Array.isArray(backup.files) || !backup.files.length) {
        throw failure("没有有效的上一版备份");
      }
      const backupEntries = await readSkillTree(join(managerHomePath(), "repository-backups", backup.key));
      next = fileIndex(backupEntries);
      if (signature(next) !== backup.fingerprint) throw failure("备份内容已变化，拒绝回退");
      if (includeArchive) entries = backupEntries;
      toVersion = backup.version ?? null;
    } else {
      if (!pack) throw failure("缺少更新包内容", "error.catalog.response");
      if (pack.version !== undefined && !validCatalogVersion(pack.version)) throw failure("目录技能版本号无效", "error.catalog.identity");
      toVersion = pack.version ?? null;
      const loaded = await withStagedUpload(pack, async (skillDir, skillName) => {
        if (skillName !== record.name) throw failure("技能改名或标识不匹配时不能直接替换");
        const stagedEntries = await readSkillTree(skillDir);
        if (!stagedEntries["SKILL.md"]) throw failure("目录安装包缺少 SKILL.md", "error.catalog.response");
        return { stagedEntries, nextFiles: fileIndex(stagedEntries) };
      });
      next = loaded.nextFiles;
      if (includeArchive) entries = loaded.stagedEntries;
    }
    const hasBaseline = Array.isArray(record.files) && record.files.length > 0;
    const localModified = hasBaseline ? signature(current) !== signature(record.files!) : true;
    const fromVersion = record.version ?? null;
    const changes = changesBetween(current, next);
    const canMarkCurrent = !rollback && hasBaseline && !localModified && changes.length === 0 && fromVersion === null && toVersion !== null;
    const token = hash(JSON.stringify({
      kind: "catalog",
      id: record.id,
      name: record.name,
      root: location.root,
      workspace: location.workspace ?? null,
      fromVersion,
      toVersion,
      current,
      next,
      rollback,
    }));
    return { data, record, root, target, entries, next, current, token, fromVersion, toVersion, localModified, hasBaseline, canMarkCurrent, rollback, changes };
  }
  async function replaceCatalog(
    input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; token?: unknown; overwrite?: boolean; rollback?: boolean },
    pack: (import("./types.js").UploadInput & { version?: string }) | undefined,
    rollback: boolean,
  ) {
    const plan = await prepareCatalog({ ...input, rollback }, pack, true);
    if (typeof input.token !== "string" || input.token !== plan.token) throw failure("文件或版本已变化，请重新预览");
    if (plan.localModified && input.overwrite !== true) throw failure("存在本地修改，请确认备份后替换", "error.repo.modified");
    const { data, record, target, entries } = plan;
    const backupRoot = join(managerHomePath(), "repository-backups");
    await fs.mkdir(backupRoot, { recursive: true });
    await safeDirectory(backupRoot, true);
    const key = randomUUID();
    const backup = join(backupRoot, key);
    const stage = join(backupRoot, randomUUID());
    await fs.mkdir(stage);
    const recordIndex = data.catalogInstalls?.indexOf(record) ?? -1;
    let moved = false;
    let replaced = false;
    let recoveryFailed = false;
    try {
      for (const [relPath, bytes] of Object.entries(entries!)) {
        safePath(relPath);
        const file = join(stage, ...relPath.split("/"));
        await fs.mkdir(dirname(file), { recursive: true });
        await fs.writeFile(file, bytes, { flag: "wx" });
      }
      // 替换前复验本地文件未被并发编辑。
      if (signature(fileIndex(await readSkillTree(target))) !== signature(plan.current)) throw failure("本地文件已变化，请重新预览");
      const nextRecord: CatalogInstallRecord = {
        ...record,
        complete: true,
        files: plan.next,
        backup: {
          key,
          fingerprint: signature(plan.current),
          ...(record.version ? { version: record.version } : {}),
          files: plan.current,
        },
      };
      if (plan.toVersion) nextRecord.version = plan.toVersion;
      else delete nextRecord.version;
      await renameWithRetry(target, backup); moved = true;
      await renameWithRetry(stage, target); replaced = true;
      if (recordIndex !== -1 && data.catalogInstalls) data.catalogInstalls[recordIndex] = nextRecord;
      await write(data);
    } catch (caught) {
      const error = caught as CodedError;
      if (recordIndex !== -1 && data.catalogInstalls) data.catalogInstalls[recordIndex] = record;
      if (moved) {
        try {
          if (replaced) await renameWithRetry(target, stage);
          await renameWithRetry(backup, target);
        } catch {
          recoveryFailed = true;
          throw failure("自动恢复失败，原文件保留在备份目录，请勿重复操作", "error.repo.state");
        }
      }
      throw error;
    } finally {
      if (!recoveryFailed) await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
    }
    return { name: record.name, version: plan.toVersion };
  }
  async function restoreCatalogTrash(id: string, options: MutationOptions) {
      const metadata = (await listTrash()).find(item => item.id === id);
      const data = await read();
      const records = catalogRecords(data).filter(record => record.trashId === id && metadata?.catalog?.includes(record.id));
      if (!records.length) return restoreSkillTrash(id, log, options);
      for (const record of records) {
        if (metadata!.name !== record.name || (record.workspace ? metadata!.root?.projectRoot !== record.workspace || metadata!.root.scope !== "project" : (metadata!.root?.scope !== "user" && metadata!.root?.scope !== "preset") || metadata!.root.key !== record.root)) throw failure("回收站来源与目录身份不一致");
        record.restoreFingerprint = signature(fileIndex(await readSkillTree(join(trashRootPath(), id, record.name))));
      }
      await write(data);
      const result = await restoreSkillTrash(id, log, { ...options, repositoryRestore: true });
      if ("ok" in result && result.ok === false) {
        for (const record of records) delete record.restoreFingerprint;
        await write(data); return result;
      }
      for (const record of records) { delete record.trashId; delete record.restoreFingerprint; }
      try { await write(data); }
      catch { throw failure("技能已恢复，目录身份等待校验；恢复磁盘写入后重新打开发现页", "error.repo.installState"); }
      await fs.rm(join(trashRootPath(), `.restored-${id}`), { recursive: true, force: true });
      return result;
  }
  const refreshVersions = new Map<string, number>();
  // 只保留来源，不让排队的网络任务引用整个技能快照。移除再添加时相同 id 对应不同任务。
  const starJobs = new Map<string, StarsSource>();
  const waitingStars = new Set<string>();
  let activeStars = 0;
  signal?.addEventListener("abort", () => {
    waitingStars.clear();
    starJobs.clear();
  }, { once: true });

  async function updateStars(id: string, source: StarsSource) {
    let stars: number | null;
    try { stars = await starFetch!(source, signal); }
    catch { stars = null; } // 网络失败只进入冷却期，保留最后一次成功的值。
    if (isAborted() || starJobs.get(id) !== source) return;
    await serialize(async () => {
      const data = await read();
      const current = data.repositories.find(repo => repo.id === id);
      if (!current || isAborted() || starJobs.get(id) !== source) return;
      const now = new Date().toISOString();
      if (stars != null && Number.isSafeInteger(stars) && stars >= 0) {
        current.stars = stars;
        current.starsAt = now;
        delete current.starsFailedAt;
      } else {
        current.starsFailedAt = now;
      }
      await write(data);
    }, false, false);
  }

  function startStarJobs() {
    for (const id of waitingStars) {
      if (isAborted() || activeStars >= STAR_CONCURRENCY) break;
      waitingStars.delete(id);
      const source = starJobs.get(id)!;
      activeStars++;
      void updateStars(id, source).catch(() => {
        console.warn("未能保存仓库星标缓存");
      }).finally(() => {
        if (starJobs.get(id) === source) starJobs.delete(id);
        activeStars--;
        startStarJobs();
      });
    }
  }

  function scheduleStars(repo: Repository) {
    if (!starFetch || isAborted() || starJobs.has(repo.id) || !githubSlugOf(repo)) return;
    const now = Date.now();
    if (repo.stars != null && repo.starsAt && now - Date.parse(repo.starsAt) < starsTtlMs) return;
    if (repo.starsFailedAt && now - Date.parse(repo.starsFailedAt) < STAR_RETRY_MS) return;
    starJobs.set(repo.id, { owner: repo.owner, name: repo.name, ...(repo.url ? { url: repo.url } : {}) });
    waitingStars.add(repo.id);
    startStarJobs();
  }
  return {
    installCatalog: (id: string, pack: import("./types.js").UploadInput & { version?: string }, target: { root?: unknown; workspace?: string } = {}) => serialize(async () => {
      const presetRoots = await fetchPresetRoots();
      const location = await catalogLocation(target);
      const root = await recordInstallRoot(location, requestIndex().registered, await indexedFor(location), presetRoots);
      const data = await read();
      const previousCatalog = data.catalogInstalls;
      let intent: CatalogInstallRecord | undefined;
      let reusedLegacy = false;
      const version = validCatalogVersion(pack?.version) ? pack.version : undefined;
      // 下载或状态读写可能让出执行权；在实际写入前再次校验目标路径。
      await recordInstallRoot(location, requestIndex().registered, undefined, presetRoots);
      const imported = await importUploadedSkill(pack, log, {
        conflict: "skip", root,
        beforeImport: async (pending, conflicts, failed) => {
          const legacy = (data.catalogInstalls || []).some(record => typeof record === "string" ? record === id : record.id === id && !record.root);
          const candidate = pending.length === 1 && !conflicts.length ? pending[0] :
            !pending.length && conflicts.length === 1 && legacy ? { ...conflicts[0], isDir: conflicts[0].isDir } : undefined;
          if (!candidate?.isDir || failed.length) throw failure("目录安装必须是单个完整技能，且不能覆盖已有副本", "error.repo.conflict");
          const files = fileIndex(await readSkillTree(candidate.source));
          if (!files.some(file => file.path === "SKILL.md")) throw failure("目录安装包缺少 SKILL.md", "error.catalog.response");
          if (conflicts.length) {
            const local = fileIndex(await readSkillTree(join(root.path, candidate.name)));
            if (signature(local) !== signature(files)) throw failure("旧安装内容与目录包不一致，不会覆盖或猜测身份", "error.repo.conflict");
            reusedLegacy = true;
          }
          intent = { id, name: candidate.name, ...location, complete: false, files, ...(version ? { version } : {}) };
          data.catalogInstalls = (data.catalogInstalls || []).filter(record => typeof record === "string" ? record !== id :
            record.trashId || (record.root ? locationKey(record) !== locationKey(intent!) : record.id !== id));
          data.catalogInstalls.push(intent);
          try { await write(data); }
          catch (caught) {
            if ((caught as CodedError).code === "error.repo.capacity") throw caught;
            throw failure("安装意图无法写入，未复制技能文件", "error.repo.installState");
          }
        },
      });
      const completedName = reusedLegacy ? imported.skipped?.length === 1 ? imported.skipped[0].name : undefined : imported.imported?.length === 1 ? imported.imported[0].name : undefined;
      if (imported.ok === false || !intent || completedName !== intent.name) {
        if (intent) {
          data.catalogInstalls = previousCatalog;
          try { await write(data); }
          catch { throw failure("安装未完成且身份意图无法撤销，请恢复磁盘写入后重试", "error.repo.installState"); }
        }
        throw Object.assign(failure(imported.error || "同名技能已存在，不会覆盖本地文件", imported.code || "error.repo.conflict", imported.params), { statusCode: imported.code === "error.repo.installState" ? 500 : imported.code === "error.repo.capacity" ? 413 : 409 });
      }
      await enableCatalog(root, intent.name);
      intent.complete = true;
      try { await write(data); }
      catch { throw Object.assign(failure("技能文件已安装但身份未确认；恢复磁盘写入后重新打开发现页", "error.repo.installState"), { statusCode: 500 }); }
      return { name: intent.name, root: root.path, ...(version ? { version } : {}) };
    }),
    previewCatalogUpdate: (
      input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; rollback?: boolean },
      pack?: import("./types.js").UploadInput & { version?: string },
    ) => serialize(async () => {
      const plan = await prepareCatalog(input, pack, false);
      return {
        token: plan.token,
        fromVersion: plan.fromVersion,
        toVersion: plan.toVersion,
        localModified: plan.localModified,
        hasBaseline: plan.hasBaseline,
        canMarkCurrent: plan.canMarkCurrent,
        changes: plan.changes,
        rollback: plan.rollback,
      };
    }),
    confirmCatalogVersion: (
      input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; token?: unknown },
      pack: import("./types.js").UploadInput & { version?: string },
    ) => serialize(async () => {
      const plan = await prepareCatalog({ ...input, rollback: false }, pack, false);
      if (typeof input.token !== "string" || input.token !== plan.token) throw failure("文件或版本已变化，请重新预览", "error.catalog.stalePreview");
      if (!plan.hasBaseline) throw failure("历史安装记录缺少原始文件基线，无法仅标记版本，请使用备份并更新", "error.catalog.noBaseline");
      if (plan.localModified) throw failure("存在本地修改，无法仅标记版本，请使用备份并替换", "error.catalog.localModified");
      if (plan.fromVersion !== null || plan.toVersion === null) throw failure("仅支持为缺少版本记录的副本补齐已核验版本", "error.catalog.markInvalid");
      if (plan.changes.length > 0) throw failure("文件内容与目标版本不一致，请使用备份并更新", "error.catalog.markMismatch");
      // 写回前复验本地文件未被并发编辑。
      if (signature(fileIndex(await readSkillTree(plan.target))) !== signature(plan.current)) throw failure("本地文件已变化，请重新预览", "error.catalog.stalePreview");
      const recordIndex = plan.data.catalogInstalls?.indexOf(plan.record) ?? -1;
      if (recordIndex === -1 || !plan.data.catalogInstalls) throw failure("未找到可更新的 ClawHub 安装记录", "error.catalog.notFound");
      plan.data.catalogInstalls[recordIndex] = { ...plan.record, version: plan.toVersion };
      await write(plan.data);
      return { name: plan.record.name, version: plan.toVersion, canRollback: !!plan.record.backup };
    }),
    catalogSources: async (): Promise<Record<string, CatalogSource>> => {
      const data = await read();
      const result: Record<string, CatalogSource> = Object.create(null);
      const seen = new Set<string>();
      const presetRoots = await fetchPresetRoots();
      const index = createWorkspaceIndex(registeredWorkspaces?.(), { onBuild: onWorkspaceIndexBuild });
      for (const record of catalogRecords(data).filter(item => item.id.startsWith("clawhub:") && item.root && item.complete !== false && !item.trashId)) {
        try {
          const root = await recordInstallRoot(record, index.registered, record.workspace === undefined ? undefined : await index.load(), presetRoots);
          const realRoot = await fs.realpath(root.path);
          const key = installationSourceKey(realRoot, record.name);
          if (seen.has(key)) {
            delete result[key];
            continue;
          }
          seen.add(key);
          result[key] = {
            id: record.id,
            name: record.name,
            root: record.root || "dsh",
            ...(record.workspace !== undefined ? { workspace: record.workspace } : {}),
            ...(record.version ? { version: record.version } : {}),
            canRollback: !!record.backup,
          };
        } catch { /* 失效、缺失或未登记项目的记录不能挂到任何同名技能上。 */ }
      }
      return result;
    },
    updateCatalog: (
      input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; token?: unknown; overwrite?: boolean },
      pack: import("./types.js").UploadInput & { version?: string },
    ) => serialize(() => replaceCatalog(input, pack, false)),
    rollbackCatalog: (
      input: { id?: unknown; name?: unknown; root?: unknown; workspace?: string; token?: unknown; overwrite?: boolean },
    ) => serialize(() => replaceCatalog({ ...input, rollback: true }, undefined, true)),
    list: () => serialize(list),
    // 仅查询已有星标，不触发出站请求或重新扫描安装目录。
    stars: () => serialize(async () => {
      const data = await read();
      return { starsPending: starJobs.size > 0, repositories: data.repositories.map(({ id, stars }) => ({ id, stars })) };
    }, false, false),
    trashSkill: (root: SkillRoot | undefined, name: string) => serialize(async () => {
      const data = await read();
      const records = root ? catalogCopies(data, root, name) : [];
      if (!records.length) return deleteSkill(root, name, log);
      const id = `${Date.now()}-${randomUUID()}`;
      for (const record of records) record.trashId = id;
      await write(data);
      try {
        const result = await deleteSkill(root, name, log, { catalogTrash: { id, ids: records.map(record => record.id) } });
        if ("ok" in result && result.ok === false) {
          for (const record of records) delete record.trashId;
          await write(data);
        }
        return result;
      } catch (error) {
        if (!(await listTrash()).some(item => item.id === id)) {
          for (const record of records) delete record.trashId;
          await write(data);
        }
        throw error;
      }
    }, false),
    permanentlyDeleteTrash: (id: string) => serialize(async () => {
      const data = await read();
      const installs = data.installs.filter(record => record.trashId === id);
      const catalogInstalls = catalogRecords(data).filter(record => record.trashId === id);
      const hasIdentity = installs.length > 0 || catalogInstalls.length > 0;
      if (hasIdentity) {
        // 不覆盖其他实例已登记的事务，否则它们退回的身份会丢失。
        data.pendingTrashDeletes = [...(data.pendingTrashDeletes || []).filter(pending => pending.id !== id), { id, installs, catalogInstalls }];
        data.installs = data.installs.filter(record => record.trashId !== id);
        data.catalogInstalls = (data.catalogInstalls || []).filter(record => typeof record === "string" || record.trashId !== id);
        const afterCommit = data.pendingTrashDeletes.filter(pending => pending.id !== id);
        const commit: RepositoryState = { ...data, pendingTrashDeletes: afterCommit };
        if (!afterCommit.length) delete commit.pendingTrashDeletes;
        await write(data, true, commit, true);
      }
      // 回滚失败不能顶替真正的失败原因：附在 cause 上，让调用方仍看到原始错误。
      const rollback = async (original: unknown) => {
        if (!hasIdentity) return;
        try { await recoverTrashDeletes(); }
        catch (rollbackError) {
          throw new Error(`永久删除失败，且来源身份回滚未完成；请恢复磁盘写入后重试。原始错误：${(original as Error)?.message ?? original}`, { cause: rollbackError });
        }
      };
      let result: Awaited<ReturnType<typeof permanentlyDeleteTrash>>;
      try { result = await permanentlyDeleteTrash(id, log); }
      catch (error) {
        await rollback(error);
        throw error;
      }
      if ("ok" in result && result.ok === false) {
        await rollback(result.error);
        return result;
      }
      if (hasIdentity) {
        const remaining = data.pendingTrashDeletes!.filter(pending => pending.id !== id);
        if (remaining.length) data.pendingTrashDeletes = remaining;
        else delete data.pendingTrashDeletes;
        await write(data, true, undefined, true);
      }
      return result;
    }, false),
    rememberCatalogInstall: (id: string, name: string, target: { root?: unknown; workspace?: string } = {}) => serialize(async () => {
      const location = await catalogLocation(target);
      const record: CatalogInstallRecord = { id, name, ...location };
      const data = await read();
      // 同一条目录身份可以有多个安装位置；回收记录属于其 trashId，不被新副本替换。
      data.catalogInstalls = (data.catalogInstalls || []).filter(item => typeof item === "string" || item.trashId || item.id !== id || locationKey(item) !== locationKey(record));
      data.catalogInstalls.push(record);
      await write(data);
      return { catalogInstalls: catalogRecords(data).map(record => record.id) };
    }, false),
    forgetCatalogInstall: (target: { id?: string; name: string; root?: unknown; workspace?: string } | { legacyId: string }) => serialize(async () => {
      if (!target || typeof target !== "object") throw failure("清理目录身份必须指定安装副本或旧身份 ID");
      if ("legacyId" in target) {
        if (typeof target.legacyId !== "string" || !/^(?:clawhub|skillsh):[A-Za-z0-9][A-Za-z0-9._-]{0,127}(?:\/[A-Za-z0-9][A-Za-z0-9._-]{0,127}){1,2}$/.test(target.legacyId)) throw failure("清理旧目录身份必须指定有效 ID");
        const data = await read();
        // 无位置旧记录只能显式按 ID 清理，不能顺带删除已定位副本或回收身份。
        data.catalogInstalls = (data.catalogInstalls || []).filter(record => typeof record === "string" ? record !== target.legacyId : record.root || record.trashId || record.id !== target.legacyId);
        await write(data, true);
        return { catalogInstalls: catalogRecords(data).map(record => record.id) };
      }
      if (typeof target.name !== "string") throw failure("清理目录身份必须指定安装副本");
      const location = await catalogLocation(target);
      const data = await read();
      data.catalogInstalls = (data.catalogInstalls || []).filter(record => typeof record === "string" || record.trashId || !record.root ||
        locationKey(record) !== locationKey({ ...location, name: target.name }) || (target.id !== undefined && record.id !== target.id));
      await write(data, true);
      return { catalogInstalls: catalogRecords(data).map(record => record.id) };
    }, false),
    ...createRepositoryUpdater({ read, write, repository, download, serialize, parseRepositoryInput, registeredWorkspaces, onWorkspaceIndexBuild, getPresetRoots }),
    add: async (input: RepositoryInput) => {
      if (isAborted()) throw abortedRepoFailure();
      const source = parseRepositoryInput(input);
      const shouldProbe = !gitFetch && defaultProbe && input.skipProbe !== true && process.env.DSH_SKILLS_MANAGER_SKIP_PROBE !== "1";
      if (shouldProbe) {
        // 所有来源都走 Git：添加阶段就校验连通性，缺 Git 会直接提示安装。
        await probeGitRemote(source.url || `https://github.com/${source.owner}/${source.name}.git`, signal ? { signal } : {});
      }
      if (isAborted()) throw abortedRepoFailure();
      return serialize(async () => {
        const data = await read();
        if (isAborted()) throw abortedRepoFailure();
        const id = createHash("sha256").update(JSON.stringify(source)).digest("hex").slice(0, 24);
        if (data.repositories.some((r) => r.id === id)) throw failure("该仓库已添加");
        if (data.repositories.length >= 30) throw failure("最多添加 30 个仓库");
        const repo: Repository = { ...source, id, skills: [], commit: null, defaultBranch: null, refreshedAt: null, error: null };
        data.repositories.push(repo); await write(data); return repo;
      }, false);
    },
    remove: ({ id }: {id: string}) => serialize(async () => {
      const data = await read(); const repo = repository(data, id);
      for (const record of data.installs.filter(i => i.id === id)) record.source ||= { owner: repo.owner, name: repo.name, ref: repo.ref, subdirectory: repo.subdirectory, ...(repo.url ? { url: repo.url } : {}) };
      data.repositories = data.repositories.filter((r) => r.id !== id);
      await write(data);
      refreshVersions.set(id, (refreshVersions.get(id) || 0) + 1);
      starJobs.delete(id);
      waitingStars.delete(id);

      try {
        const dir = await cacheDirectory();
        for (const name of await fs.readdir(dir)) {
          if (name.startsWith(id + "-") || name.startsWith(".stage-" + id + "-")) {
            await fs.rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
          }
        }
      } catch {}

      return { id };
    }, false),
    refresh: async ({ id }: {id: string}) => {
      if (isAborted()) throw abortedRepoFailure();
      const { repo, version } = await serialize(async () => {
        if (isAborted()) throw abortedRepoFailure();
        const repo = { ...repository(await read(), id) };
        const version = (refreshVersions.get(id) || 0) + 1;
        refreshVersions.set(id, version);
        return { repo, version };
      }, false);
      let commit: string | null = null;
      let defaultBranch: string | null = null;
      let skills: RepositorySkill[] = [];
      let scanError: Repository["error"] = null;
      const dir = await cacheDirectory();
      const stageDir = join(dir, `.stage-${repo.id}-${randomUUID()}`);
      const removeStage = () => fs.rm(stageDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }).catch(() => undefined);
      try {
        const fetchOptions = { maxBytes: maxRepositoryBytes, maxTransientBytes, timeoutMs: gitTimeoutMs, ...(signal ? { signal } : {}) };
        const res = gitFetch
          ? await gitFetch(repo, stageDir, fetchOptions)
          : await fetchGitRepository(repo, stageDir, fetchOptions);
        if (isAborted()) throw abortedRepoFailure();
        commit = res.commit;
        defaultBranch = res.defaultBranch ?? null;
        skills = await scanSkillsFromDirectory(stageDir, repo.subdirectory, repo.name);
        if (isAborted()) throw abortedRepoFailure();
      } catch (caught) {
        const error = caught as CodedError;
        if (isAborted() || error?.code === "error.repo.aborted") {
          await removeStage();
          throw abortedRepoFailure();
        }
        scanError = { code: error.code || "error.repo.invalid", error: error.message };
      }
      return serialize(async () => {
        const abortIfDisposed = async () => {
          if (!isAborted()) return;
          await removeStage();
          throw abortedRepoFailure();
        };
        const data = await read(), current = repository(data, id);
        await abortIfDisposed();
        if (refreshVersions.get(id) !== version) {
          await removeStage();
          return current;
        }
        if (["owner", "name", "ref", "subdirectory", "url"].some(key => current[key as keyof Repository] !== repo[key as keyof Repository])) {
          await removeStage();
          throw failure("仓库来源已变化，请重新刷新");
        }
        if (scanError) {
          await removeStage();
          if (isAborted()) throw abortedRepoFailure();
          current.error = scanError;
        } else {
          const hasStage = await fs.stat(stageDir).then(() => true, () => false);
          await abortIfDisposed();
          if (hasStage) {
            const targetDir = join(dir, `${current.id}-${commit}`);
            await fs.rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
            await fs.rename(stageDir, targetDir);
          }
          if (isAborted()) throw abortedRepoFailure();
          Object.assign(current, { skills, commit, refreshedAt: new Date().toISOString(), error: null });
          if (defaultBranch) current.defaultBranch = defaultBranch;
        }
        await write(data);
        if (!current.error) {
          scheduleStars(current);
          try { await pruneCache(current); }
          catch (caught) { const error = caught as CodedError; if (log) await log("repository.cache.cleanup.failed", { repository: current.id, error: error.message }); else console.warn("仓库旧缓存未清理：" + error.message); }
        }
        return current;
      }, false);
    },
    detail: async ({ id, path }: SkillRequest) => {
      const repo = repository(await read(), id), skill = repo.skills.find((s) => s.path === path);
      if (!skill) throw failure("技能不在仓库列表中");
      // 旧状态文件可能未持久化 token 字段，在此对缺失字段动态兜底计算，免除强制全量重扫。
      return {
        ...skill,
        descriptionTokens: skill.descriptionTokens ?? (skill.description ? estimateTokens(truncateCatalogDescription(skill.description)) : 0),
        bodyTokens: skill.bodyTokens ?? (skill.body ? estimateTokens(skill.body) : 0),
        commit: repo.commit,
      };
    },
    restoreTrash: (id: string, options: MutationOptions = {}) => serialize(async () => {
      const metadata = (await listTrash()).find(item => item.id === id);
      // Ordinary trash remains restorable even if repository state is corrupt.
      // Provenance-bearing entries must recover pending deletes under the lock first.
      if (!metadata?.repository && !metadata?.catalog?.length) return restoreSkillTrash(id, log, options);
      await recoverTrashDeletes();
      if (metadata?.catalog?.length && !metadata.repository) return restoreCatalogTrash(id, options);
        const data = await read();
        const record = data.installs.find(item => item.trashId === id && item.id === metadata.repository!.id && item.path === metadata.repository!.path);
        if (!record) return restoreSkillTrash(id, log, options);
        if (metadata.name !== record.name || (record.workspace ? metadata.root?.scope !== "project" || metadata.root.projectRoot !== record.workspace : (metadata.root?.scope !== "user" && metadata.root?.scope !== "preset") || metadata.root.key !== (record.root || "dsh")) || metadata.entries.length !== 1 || metadata.entries[0] !== record.name) throw failure("回收站来源与安装记录不一致");
        // Journal the exact local edits being restored before moving any files.
        record.restoreFingerprint = signature(fileIndex(await readSkillTree(join(trashRootPath(), id, record.name))));
        const catalog = catalogRecords(data).filter(item => item.trashId === id && metadata.catalog?.includes(item.id));
        for (const item of catalog) item.restoreFingerprint = record.restoreFingerprint;
        await write(data);
        const result = await restoreSkillTrash(id, log, { ...options, repositoryRestore: true });
        if ("ok" in result && result.ok === false) {
          delete record.restoreFingerprint;
          for (const item of catalog) delete item.restoreFingerprint;
          await write(data); return result;
        }
        delete record.trashId; delete record.restoreFingerprint; delete record.uninstallFingerprint;
        for (const item of catalog) { delete item.trashId; delete item.restoreFingerprint; }
        try { await write(data); }
        catch { throw failure("技能已恢复，来源状态等待校验；恢复磁盘写入后重新打开仓库页", "error.repo.installState"); }
        await fs.rm(join(trashRootPath(), `.restored-${id}`), { recursive: true, force: true }).catch(() => undefined);
        return result;
    }, false, false),
    uninstall: (input: SkillRequest) => serialize(async () => {
      const { id, path } = input;
      const data = await read();
      const index = requestIndex();
      const presetRoots = await fetchPresetRoots();
      const record = await pickInstallRecord(data.installs, input, index.registered, "没有可追溯的安装记录，不能卸载", presetRoots);
      const root = await resolveInstallRoot(record, index.registered, await indexedFor(record), presetRoots);
      const fingerprint = signature(fileIndex(await readSkillTree(join(root.path, record.name))));
      const trashId = `${Date.now()}-${randomUUID()}`;
      // Retire write authorization before moving the copy. History belongs to
      // this Trash id, never to a future same-name external installation.
      record.trashId = trashId;
      record.uninstallFingerprint = fingerprint;
      const catalog = catalogCopies(data, root, record.name);
      for (const item of catalog) item.trashId = trashId;
      await write(data);
      try {
        await resolveInstallRoot(record, index.registered, await indexedFor(record), presetRoots);
        const result = await deleteSkill(root, record.name, log, { repositoryEntryOnly: true, repositoryTrash: { id: trashId, repository: { id, path } }, ...(catalog.length ? { catalogTrash: { id: trashId, ids: catalog.map(item => item.id) } } : {}) });
        if ("ok" in result && result.ok === false) throw failure(result.error, typeof result.code === "string" ? result.code : "error.repo.invalid", result.params);
        return result;
      } catch (error) {
        if (await deleteRolledBack(error, trashId, record, fingerprint, await indexedFor(record))) {
          delete record.trashId; delete record.uninstallFingerprint;
          for (const item of catalog) delete item.trashId;
          await write(data);
        }
        throw error;
      }
    }),
    // 批量安装：同一队列处理，并在复制前后分别持久化意图与结果。
    installMany: (input: { items?: Array<{ id?: unknown; path?: unknown }>; root?: unknown; workspace?: string }, registered?: string[]) => serialize(async () => {
      const rawItems = Array.isArray(input?.items) ? input.items : [];
      if (!rawItems.length) throw failure("批量安装项为空", "error.repo.empty");
      if (rawItems.length > 1000) throw failure("批量安装项超过上限（最多 1000 项）", "error.repo.tooMany");
      let root: any, workspaceRoot: string | undefined;
      let presetRoots: SkillRoot[] | undefined;
      if (input.workspace !== undefined) {
        if (input.root !== undefined && input.root !== "dsh") throw failure("工作区只能安装到项目 DSH skills");
        const target = await resolveWorkspaceTarget(input.workspace, registered);
        if ("ok" in target && target.ok === false) throw failure(target.error, target.code, target.params);
        root = (target as { root: any }).root;
        workspaceRoot = root.projectRoot;
      } else {
        presetRoots = await fetchPresetRoots();
        root = await recordInstallRoot({ root: input.root }, registered, undefined, presetRoots);
      }
      const data = await read();
      const sameTarget = (await state({ projectCwds: workspaceRoot ? [workspaceRoot] : [], ...(presetRoots ? { presetRoots } : {}) })).roots.filter(item => workspaceRoot ? item.projectRoot === workspaceRoot && item.kind === "project-dsh" : root.kind === "preset" ? item.key === root.key : item.scope !== "project");
      const taken = new Set<string>();
      for (const item of sameTarget) for (const entry of item.skills || []) {
        taken.add(entry.name.toLowerCase());
        if (entry.declaredName) taken.add(entry.declaredName.toLowerCase());
      }
      type BulkInstallResult = { id: string; path: string; name?: string; ok: boolean; error?: string; code?: string; params?: unknown };
      const results: BulkInstallResult[] = new Array(rawItems.length);
      const prepared: Array<{ slot: number; id: string; path: string; name: string; record: InstallRecord; entries: Array<{ path: string; data: string }> }> = [];
      const seen = new Set<string>();
      for (const [slot, raw] of rawItems.entries()) {
        const id = typeof raw?.id === "string" ? raw.id : "";
        const path = typeof raw?.path === "string" ? raw.path : "";
        const duplicate = JSON.stringify([id, path]);
        if (seen.has(duplicate)) { results[slot] = { id, path, ok: false, error: "重复的安装项", code: "error.repo.duplicate" }; continue; }
        seen.add(duplicate);
        try {
          const repo = repository(data, id);
          const skill = repo.skills.find((s) => s.path === path);
          if (!skill || !skill.valid) throw failure("技能不存在或格式无效");
          const lowered = skill.name.toLowerCase();
          if (taken.has(lowered)) throw failure("同名技能已存在，不会覆盖本地文件", "error.repo.conflict");
          const entries = await preparedEntries(repo, skill, path);
          const record: InstallRecord = { id, path, root: workspaceRoot ? "dsh" : root.key, ...(workspaceRoot ? { workspace: workspaceRoot } : {}), source: { owner: repo.owner, name: repo.name, ref: repo.ref, subdirectory: repo.subdirectory, ...(repo.url ? { url: repo.url } : {}) }, name: skill.name, commit: repo.commit, complete: false, files: entries.map((e) => ({ path: e.path, hash: hash(Buffer.from(e.data, "base64")) })) };
          data.installs = data.installs.filter((i) => i.trashId || !(i.name === skill.name && (i.workspace ?? null) === (workspaceRoot ?? null) && (i.root || "dsh") === (workspaceRoot ? "dsh" : root.key)));
          data.installs.push(record);
          prepared.push({ slot, id, path, name: skill.name, record, entries });
          taken.add(lowered);
        } catch (caught) { const error = caught as CodedError;
          results[slot] = { id, path, ok: false, error: error.message, code: String(error.code || "error.repo.invalid"), params: error.params };
        }
      }
      if (prepared.length) await write(data);
      if (prepared.length) await resolveInstallRoot({ root: input.root, workspace: workspaceRoot }, registered, undefined, presetRoots);
      for (const item of prepared) {
        let copied = false;
        try {
          const result = await importUploadedSkill({ name: item.name, entries: item.entries }, log, { conflict: "skip", root });
          if (result.ok === false || !result.imported?.length) throw failure(result.error || "技能安装失败或遇到同名冲突", typeof result.code === "string" ? result.code : "error.repo.conflict", result.params);
          copied = true;
          if (root.toggleable !== false && root.kind !== "preset") {
            const enabled = await setSkillEnabled(root, item.name, true, log);
            if (enabled && typeof enabled === "object" && "ok" in enabled && enabled.ok === false) throw failure(enabled.error || "技能启用状态无法写入", typeof enabled.code === "string" ? enabled.code : "error.repo.enableState", enabled.params);
          }
          item.record.complete = true;
          results[item.slot] = { id: item.id, path: item.path, name: item.name, ok: true };
        } catch (caught) { const error = caught as CodedError;
          data.installs = data.installs.filter((record) => record !== item.record);
          try { await write(data); }
          catch { throw failure("安装未完成且来源记录无法撤销，请恢复磁盘写入后检查技能目录", "error.repo.installState"); }
          if (copied) await fs.rm(join(root.path, item.name), { recursive: true, force: true }).catch(() => undefined);
          results[item.slot] = { id: item.id, path: item.path, name: item.name, ok: false, error: error.message, code: String(error.code || "error.repo.invalid"), params: error.params };
        }
      }
      if (prepared.length) {
        try { await write(data); }
        catch { throw failure("技能文件已安装但来源状态未确认，请恢复磁盘写入后重新打开仓库页", "error.repo.installState"); }
      }
      return { results };
    }),
    // 批量卸载：同一队列逐项持久化意图并移入回收站。
    uninstallMany: (input: { items?: Array<{ id?: unknown; path?: unknown; root?: unknown; workspace?: unknown }> }, _registered?: string[]) => serialize(async () => {
      const rawItems = Array.isArray(input?.items) ? input.items : [];
      if (!rawItems.length) throw failure("批量卸载项为空", "error.repo.empty");
      if (rawItems.length > 1000) throw failure("批量卸载项超过上限（最多 1000 项）", "error.repo.tooMany");
      const data = await read();
      const index = requestIndex();
      const presetRoots = await fetchPresetRoots();
      type BulkUninstallResult = { id: string; path: string; root?: string; workspace?: string; ok: boolean; error?: string; code?: string; params?: unknown };
      const results: BulkUninstallResult[] = new Array(rawItems.length);
      const prepared: Array<{ slot: number; id: string; path: string; record: InstallRecord; root: any; fingerprint: string; trashId: string; catalog: ReturnType<typeof catalogCopies> }> = [];
      const seen = new Set<string>();
      const selected = new Set<InstallRecord>();
      for (const [slot, raw] of rawItems.entries()) {
        const id = typeof raw?.id === "string" ? raw.id : "";
        const entryPath = typeof raw?.path === "string" ? raw.path : "";
        let rootKey: string | undefined;
        let workspaceKey: string | undefined;
        const duplicate = JSON.stringify([id, entryPath, raw?.root ?? null, typeof raw?.workspace === "string" ? raw.workspace : null]);
        if (seen.has(duplicate)) { results[slot] = { id, path: entryPath, ok: false, error: "重复的卸载项", code: "error.repo.duplicate" }; continue; }
        seen.add(duplicate);
        try {
          const request = { id, path: entryPath, ...(raw?.root !== undefined ? { root: raw.root as SkillRequest["root"] } : {}), ...(typeof raw?.workspace === "string" ? { workspace: raw.workspace } : {}) };
          const record = await pickInstallRecord(data.installs, request, index.registered, "没有可追溯的安装记录，不能卸载", presetRoots);
          if (selected.has(record)) throw failure("重复的卸载项", "error.repo.duplicate");
          selected.add(record);
          rootKey = record.root || "dsh";
          workspaceKey = record.workspace;
          const root = await resolveInstallRoot(record, index.registered, await indexedFor(record), presetRoots);
          const fingerprint = signature(fileIndex(await readSkillTree(join(root.path, record.name))));
          const trashId = `${Date.now()}-${randomUUID()}`;
          // 先持久化卸载意图；本进程失败凭据或中断恢复检查决定能否撤销。
          const catalog = catalogCopies(data, root, record.name);
          prepared.push({ slot, id, path: entryPath, record, root, fingerprint, trashId, catalog });
        } catch (caught) { const error = caught as CodedError;
          results[slot] = { id, path: entryPath, ...(rootKey ? { root: rootKey } : {}), ...(workspaceKey ? { workspace: workspaceKey } : {}), ok: false, error: error.message, code: String(error.code || "error.repo.invalid"), params: error.params };
        }
      }
      for (const item of prepared) {
        try {
          item.record.trashId = item.trashId;
          item.record.uninstallFingerprint = item.fingerprint;
          for (const entry of item.catalog) entry.trashId = item.trashId;
          try { await write(data); } catch (error) {
            delete item.record.trashId; delete item.record.uninstallFingerprint;
            for (const entry of item.catalog) delete entry.trashId;
            throw error;
          }
          await resolveInstallRoot(item.record, index.registered, await indexedFor(item.record), presetRoots);
          const result = await deleteSkill(item.root, item.record.name, log, { repositoryEntryOnly: true, repositoryTrash: { id: item.trashId, repository: { id: item.id, path: item.path } }, ...(item.catalog.length ? { catalogTrash: { id: item.trashId, ids: item.catalog.map(entry => entry.id) } } : {}) });
          if ("ok" in result && result.ok === false) throw result;
          results[item.slot] = { id: item.id, path: item.path, root: item.record.root || "dsh", ...(item.record.workspace ? { workspace: item.record.workspace } : {}), ok: true };
        } catch (caught) { const error = caught as CodedError;
          if (item.record.trashId && await deleteRolledBack(caught, item.record.trashId, item.record, item.fingerprint, await indexedFor(item.record))) {
            delete item.record.trashId;
            delete item.record.uninstallFingerprint;
            for (const entry of item.catalog) delete entry.trashId;
            await write(data);
          }
          results[item.slot] = { id: item.id, path: item.path, ...(item.record.root ? { root: item.record.root } : {}), ...(item.record.workspace ? { workspace: item.record.workspace } : {}), ok: false, error: error.message || (caught as { error?: string })?.error, code: String(error.code || "error.repo.invalid"), params: error.params };
        }
      }
      return { results };
    }),
    install: ({ id, path, root: requestedRoot, workspace }: SkillRequest, registered?: string[]) => serialize(async () => {
      // 工作区只开放项目 DSH，不能与 Shared Agent 组合；路径必须来自宿主登记列表。
      let root: any, workspaceRoot: string | undefined;
      let presetRoots: SkillRoot[] | undefined;
      if (workspace !== undefined) {
        if (requestedRoot !== undefined && requestedRoot !== "dsh") throw failure("工作区只能安装到项目 DSH skills");
        const target = await resolveWorkspaceTarget(workspace, registered);
        if ("ok" in target && target.ok === false) throw failure(target.error, target.code, target.params);
        // 保留真实的项目根 key（project-dsh:<hash>）：启用策略与回收站都按它认根。
        root = (target as { root: any }).root;
        workspaceRoot = root.projectRoot;
      } else {
        presetRoots = await fetchPresetRoots();
        root = await resolveInstallRoot({ root: requestedRoot }, registered, undefined, presetRoots);
      }
      const data = await read(), repo = repository(data, id);
      const skill = repo.skills.find((s) => s.path === path);
      if (!skill || !skill.valid) throw failure("技能不存在或格式无效");
      // 工作区安装只和该项目的 .dsh/skills 比较，全局或其他项目已有同名副本不阻止安装。
      // 用户级位置（DSH 与 Shared Agent）仍互相比较：同一技能只能有一份可追溯的用户级安装。
      const lowered = skill.name.toLowerCase();
      const sameTarget = (await state({ projectCwds: workspaceRoot ? [workspaceRoot] : [], ...(presetRoots ? { presetRoots } : {}) })).roots.filter(item => workspaceRoot ? item.projectRoot === workspaceRoot && item.kind === "project-dsh" : root.kind === "preset" ? item.key === root.key : item.scope !== "project");
      if (sameTarget.some(item => (item.skills || []).some(entry => entry.name.toLowerCase() === lowered || entry.declaredName?.toLowerCase() === lowered))) throw failure("同名技能已存在，不会覆盖本地文件", "error.repo.conflict");
      const entries = await preparedEntries(repo, skill, path);
      // 同名记录只替换同一位置：用户级按 root 区分 DSH 与 Shared Agent，工作区按项目根区分。
            // 另一处的安装或回收记录必须保留，否则恢复时会丢失仓库来源。
            data.installs = data.installs.filter((i) => i.trashId || !(i.name === skill.name && (i.workspace ?? null) === (workspaceRoot ?? null) && (i.root || "dsh") === (workspaceRoot ? "dsh" : root.key)));
      const record: InstallRecord = { id, path, root: workspaceRoot ? "dsh" : root.key, ...(workspaceRoot ? { workspace: workspaceRoot } : {}), source: { owner: repo.owner, name: repo.name, ref: repo.ref, subdirectory: repo.subdirectory, ...(repo.url ? { url: repo.url } : {}) }, name: skill.name, commit: repo.commit, complete: false, files: entries.map((e) => ({ path: e.path, hash: hash(Buffer.from(e.data, "base64")) })) };
      data.installs.push(record);
      await write(data);
      let copied = false;
      try {
        await resolveInstallRoot({ root: requestedRoot, workspace: workspaceRoot }, registered, undefined, presetRoots);
        const result = await importUploadedSkill({ name: skill.name, entries }, log, { conflict: "skip", root });
        if (result.ok === false || !result.imported?.length) throw failure(result.error || "技能安装失败或遇到同名冲突", typeof result.code === "string" ? result.code : "error.repo.conflict", result.params);
        copied = true;
        // 界面默认显示已启用，安装完成后走策略初始化，确保不在禁用列表中。
        if (root.toggleable !== false && root.kind !== "preset") {
          const enabled = await setSkillEnabled(root, skill.name, true, log);
          if (enabled && typeof enabled === "object" && "ok" in enabled && enabled.ok === false) throw failure(enabled.error || "技能启用状态无法写入", typeof enabled.code === "string" ? enabled.code : "error.repo.enableState", enabled.params);
        }
      } catch (caught) { const error = caught as CodedError;
        data.installs = data.installs.filter(item => item !== record);
        try { await write(data); }
        catch { throw failure("安装未完成且来源记录无法撤销，请恢复磁盘写入后检查技能目录", "error.repo.installState"); }
        if (copied) await fs.rm(join(root.path, skill.name), { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      record.complete = true;
      try { await write(data); }
      catch { throw failure("技能文件已安装但来源状态未确认，请恢复磁盘写入后重新打开仓库页", "error.repo.installState"); }
      return { name: skill.name, commit: repo.commit, root: root.path };
    }),
  };
}
