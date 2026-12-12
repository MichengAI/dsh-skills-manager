import { promises as fs } from "node:fs";
import { join } from "node:path";
import { spawn, type ChildProcess, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { RepositoryInput, RepositorySource, CodedError } from "./types.js";

function failure(message: string, code = "error.repo.invalid", params?: Record<string, unknown>): CodedError {
  return Object.assign(new Error(message), {
    code,
    statusCode: 400,
    ...(params && typeof params === "object" && !Array.isArray(params) ? { params } : {}),
  });
}

export function abortedRepoFailure(): CodedError {
  return Object.assign(failure("插件已停用，仓库拉取已中止", "error.repo.aborted"), { statusCode: 499 });
}

function isAbortedError(err: unknown, signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted) || (err as CodedError | undefined)?.code === "error.repo.aborted";
}

function safePath(value: string, allowEmpty = false): string {
  if (typeof value !== "string" || value.length > 512 || (!value && !allowEmpty)) throw failure("仓库路径无效");
  if (!value) return value;
  const parts = value.split("/");
  if (
    parts.length > 64 ||
    parts.some(
      (p) =>
        !p ||
        p === "." ||
        p === ".." ||
        /[\\:<>\"|?*\x00-\x1f]/.test(p) ||
        /[. ]$/.test(p) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p)
    )
  ) {
    throw failure("仓库路径不安全");
  }
  return value;
}

export function parseGitUrl(input: RepositoryInput = {}): RepositorySource {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw failure("仓库参数必须是对象");
  if (["ref", "subdirectory"].some((key) => input[key as keyof RepositoryInput] !== undefined && typeof input[key as keyof RepositoryInput] !== "string")) {
    throw failure("仓库分支和子目录必须是字符串");
  }
  let raw = typeof input.url === "string" ? input.url.trim() : "";
  if (!raw || raw.length > 2048 || /[%?#\s]/.test(raw)) throw failure("仓库地址无效");
  const isLocalPath = raw.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(raw);
  if (!isLocalPath && /\\/.test(raw)) throw failure("仓库地址无效");
  if (raw.startsWith("-") || raw.includes("::")) throw failure("仓库地址不安全");
  if (/@/.test(raw)) throw failure("仓库地址不能包含用户名或密码");

  // 本地文件系统目录（支持测试环境或私有磁盘路径）
  if (raw.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(raw)) {
    const normalized = raw.replace(/\\/g, "/").replace(/\/$/, "");
    const parts = normalized.split("/");
    const name = (parts.pop() || "").replace(/\.git$/, "").toLowerCase();
    const owner = (parts.pop() || "local").toLowerCase();
    const ref = input.ref || "";
    const subdirectory = safePath(input.subdirectory || "", true);
    return { owner, name, ref, subdirectory, url: raw };
  }

  // GitHub 简写格式 owner/name
  if (!raw.includes("://")) {
    const parts = raw.replace(/\/$/, "").split("/");
    const owner = (parts[0] || "").toLowerCase();
    const name = (parts[1] || "").replace(/\.git$/, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name) || name === "." || name === ".." || parts.length !== 2) {
      throw failure("请输入公开 Git 仓库地址或 owner/repo");
    }
    const ref = input.ref || "";
    if (typeof ref !== "string" || ref.length > 200 || (ref && !/^[a-zA-Z0-9_./-]+$/.test(ref)) || ref.includes("..") || ref.startsWith("/") || ref.endsWith("/")) {
      throw failure("仓库分支无效");
    }
    const subdirectory = safePath(input.subdirectory || "", true);
    return { owner, name, ref, subdirectory };
  }

  // GitHub 官方标准 URL（保留原有无 url 字段的数据结构，保持历史 ID 不变）
  if (raw.startsWith("https://github.com/")) {
    const stripped = raw.slice(19);
    const parts = stripped.replace(/\/$/, "").split("/");
    const owner = (parts[0] || "").toLowerCase();
    const name = (parts[1] || "").replace(/\.git$/, "").toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,38}$/.test(owner) || !/^[a-z0-9_.-]{1,100}$/.test(name) || name === "." || name === ".." || (parts.length > 2 && (parts[2] !== "tree" || !parts[3]))) {
      throw failure("请输入公开 GitHub 仓库地址或 owner/repo");
    }
    const ref = input.ref || parts[3] || "";
    if (typeof ref !== "string" || ref.length > 200 || (ref && !/^[a-zA-Z0-9_./-]+$/.test(ref)) || ref.includes("..") || ref.startsWith("/") || ref.endsWith("/")) {
      throw failure("仓库分支无效");
    }
    const subdirectory = safePath(input.subdirectory || parts.slice(4).join("/"), true);
    return { owner, name, ref, subdirectory };
  }

  // 通用 HTTPS / HTTP Git 仓库（如 Gitee、GitLab、自建 Git 服务、加速站前缀等）
  let urlObj: URL;
  try {
    urlObj = new URL(raw);
  } catch {
    throw failure("仓库地址无效");
  }
  if (urlObj.protocol !== "https:" && urlObj.protocol !== "http:") {
    throw failure("仅支持 HTTP 或 HTTPS 协议的 Git 仓库地址");
  }
  if (urlObj.hostname === "github.com" && urlObj.protocol !== "https:") {
    throw failure("GitHub 仓库仅支持 HTTPS 地址");
  }
  if (urlObj.hostname.startsWith("github.com.") || urlObj.hostname.endsWith(".evil")) {
    throw failure("仓库地址无效");
  }
  if (urlObj.username || urlObj.password) {
    throw failure("仓库地址不能包含用户名或密码");
  }
  if (!urlObj.hostname || urlObj.hostname.startsWith("-")) {
    throw failure("仓库地址无效");
  }

  let pathname = urlObj.pathname;
  let extractedRef = "";
  let extractedSubdir = "";

  // 识别并解构常见的代理/镜像前缀（如 https://gh-proxy.com/https://github.com/owner/name）
  let targetPath = pathname;
  const proxyMatch = raw.match(/^https?:\/\/[^/]+\/(https?:\/\/.+)$/i) || raw.match(/^https?:\/\/[^/]+\/(github\.com\/.+)$/i);
  if (proxyMatch) {
    try {
      const innerUrl = proxyMatch[1].startsWith("http") ? new URL(proxyMatch[1]) : new URL("https://" + proxyMatch[1]);
      targetPath = innerUrl.pathname;
    } catch {
      // 保持原有 pathname
    }
  }

  const treeMarkers = ["/-/tree/", "/-/blob/", "/src/branch/", "/src/tag/", "/tree/"];
  for (const marker of treeMarkers) {
    const idx = targetPath.indexOf(marker);
    if (idx !== -1) {
      const rest = targetPath.slice(idx + marker.length);
      targetPath = targetPath.slice(0, idx);
      const slash = rest.indexOf("/");
      if (slash !== -1) {
        extractedRef = decodeURIComponent(rest.slice(0, slash));
        extractedSubdir = decodeURIComponent(rest.slice(slash + 1));
      } else {
        extractedRef = decodeURIComponent(rest);
      }
      break;
    }
  }

  targetPath = targetPath.replace(/\/$/, "");
  const segments = targetPath.split("/").filter(Boolean);
  if (!segments.length) throw failure("仓库地址无效");
  const rawName = segments[segments.length - 1].replace(/\.git$/, "");
  const name = rawName.toLowerCase();
  if (!name || name === "." || name === "..") throw failure("仓库名称无效");

  const ownerSegments = segments.slice(0, -1);
  const owner = (ownerSegments.length ? ownerSegments.join("/") : urlObj.hostname).toLowerCase();

  const ref = input.ref || extractedRef || "";
  if (typeof ref !== "string" || ref.length > 200 || (ref && !/^[a-zA-Z0-9_./-]+$/.test(ref)) || ref.includes("..") || ref.startsWith("/") || ref.endsWith("/")) {
    throw failure("仓库分支无效");
  }
  const subdirectory = safePath(input.subdirectory || extractedSubdir || "", true);
  return { owner, name, ref, subdirectory, url: raw };
}

export interface GitFetchOptions {
  maxBytes?: number;
  maxTransientBytes?: number;
  timeoutMs?: number;
  gitBinary?: string;
  /** 磁盘预检下限；默认取配额与 256 MiB 的较小值，测试可注入以便覆盖空间不足分支。 */
  diskPreflightBytes?: number;
  /** 插件卸载或调用方取消时中止仍在运行的 Git 子进程。 */
  signal?: AbortSignal;
}

export async function getDirectorySize(dir: string): Promise<number> {
  let total = 0;
  async function walk(current: string) {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const info = await fs.lstat(full);
        total += info.size;
      }
    }
  }
  await walk(dir);
  return total;
}

function mapGitError(stderr: string): CodedError {
  const low = stderr.toLowerCase();
  if (
    low.includes("could not read username") ||
    low.includes("terminal prompts disabled") ||
    low.includes("authentication failed") ||
    low.includes("permission denied")
  ) {
    return failure("Git 仓库需要鉴权或无权访问，请确认仓库公开可访问", "error.repo.network");
  }
  if (
    low.includes("couldn't find remote ref") ||
    low.includes("unknown revision") ||
    low.includes("not found") ||
    low.includes("does not appear to be a git repository")
  ) {
    return failure("Git 仓库或分支不存在", "error.repo.network");
  }
  if (
    low.includes("could not resolve host") ||
    low.includes("connection refused") ||
    low.includes("network is unreachable") ||
    low.includes("timed out") ||
    low.includes("failed to connect")
  ) {
    return failure("无法连接到 Git 仓库，请检查网络或加速地址", "error.repo.network");
  }
  const line = stderr.trim().split("\n").pop() || "";
  return failure(line ? `Git 请求失败: ${line}` : "Git 请求失败，请检查网络或仓库地址", "error.repo.network");
}

function killProcessTree(child: ChildProcess, onDone?: () => void) {
  if (!child.pid) {
    onDone?.();
    return;
  }
  if (process.platform === "win32") {
    try {
      const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
      if (onDone) {
        killer.once("error", onDone);
        killer.once("close", onDone);
      }
      return;
    } catch {
      child.kill("SIGKILL");
      onDone?.();
      return;
    }
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
  onDone?.();
}

interface RunGitOptions {
  timeoutMs?: number;
  gitBinary?: string;
  /** 通过标准输入传给 Git 的整段文本；规则条目很多时避免超出 Windows 命令行长度上限。 */
  input?: string;
  /** 下载或检出期间盯住暂存目录体积，超出配额立刻终止子进程，不等下载完再判断。 */
  quota?: { dir: string; limit: number };
  signal?: AbortSignal;
}

function runGit(
  args: string[],
  cwd: string,
  optionsOrTimeout: RunGitOptions | number,
  legacyGitBinary = "git"
): Promise<{ stdout: string; stderr: string }> {
  const options = typeof optionsOrTimeout === "number" ? { timeoutMs: optionsOrTimeout, gitBinary: legacyGitBinary } : optionsOrTimeout;
  const timeoutMs = options.timeoutMs ?? 300_000;
  const gitBinary = options.gitBinary || "git";
  if (options.signal?.aborted) return Promise.reject(abortedRepoFailure());

  return new Promise((resolve, reject) => {
    const child = spawn(
      gitBinary,
      [
        "-c", "protocol.ext.allow=never",
        "-c", "core.symlinks=false",
        "-c", "core.autocrlf=false",
        // 技能目录层级深时，Windows 默认 260 字符上限会让检出直接失败。
        "-c", "core.longpaths=true",
        "-c", "advice.detachedHead=false",
        // 只支持公开仓库：禁用凭据助手，避免 Git Credential Manager 弹出账号选择窗口并卡住插件进程。
        "-c", "credential.helper=",
        "-c", "http.lowSpeedLimit=1000",
        "-c", "http.lowSpeedTime=30",
        ...args
      ],
      {
        cwd,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
          GIT_ASKPASS: "echo",
          LC_ALL: "C",
          LANGUAGE: "C",
        },
        // 只在确实要写规则时才接管 stdin，其余调用保持 ignore。
        stdio: (options.input === undefined ? ["ignore", "pipe", "pipe"] : ["pipe", "pipe", "pipe"]) as ["ignore" | "pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
      }
    ) as ChildProcessWithoutNullStreams;
    let stdout = "";
    let stderr = "";
    let killed = false;
    let aborted = false;
    let settled = false;
    let childClosed = false;
    let treeKilled = false;
    let abortTimer: ReturnType<typeof setTimeout> | undefined;

    if (options.input !== undefined && child.stdin) {
      // Git 在读到规则前就退出（例如不认识该子命令）时会 EPIPE，不能让它变成未捕获异常。
      child.stdin.on("error", () => undefined);
      child.stdin.end(options.input);
    }

    // 边下边量：配额是硬上限，超了就地终止，避免先写满磁盘再报错。
    let measuring = false;
    const quota = options.quota;
    const watchdog = quota
      ? setInterval(() => {
          if (measuring || killed || settled) return;
          measuring = true;
          getDirectorySize(quota.dir).then((size) => {
            measuring = false;
            if (killed || settled || size <= quota.limit) return;
            killed = true;
            killProcessTree(child);
            finishReject(failure("仓库临时下载体积过大（包含 Git 历史对象）", "error.repo.transientTooLarge", { limit: quota.limit, actual: size }));
          }, () => { measuring = false; });
        }, 800)
      : undefined;
    const stopWatchdog = () => { if (watchdog) clearInterval(watchdog); };

    const cleanup = () => {
      clearTimeout(timer);
      if (abortTimer) clearTimeout(abortTimer);
      stopWatchdog();
      options.signal?.removeEventListener("abort", onAbort);
    };
    const finishResolve = (value: { stdout: string; stderr: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const finishReject = (err: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const maybeFinishAbort = () => {
      if (aborted && childClosed && treeKilled) {
        finishReject(abortedRepoFailure());
      }
    };
    const onAbort = () => {
      if (settled || aborted) return;
      aborted = true;
      killed = true;
      clearTimeout(timer);
      stopWatchdog();
      // 同步等待子进程关闭与 taskkill 树清理结束，防止紧随的临时目录删除在 Windows 上撞 EBUSY。
      abortTimer = setTimeout(() => finishReject(abortedRepoFailure()), 2000);
      abortTimer.unref?.();
      killProcessTree(child, () => {
        treeKilled = true;
        maybeFinishAbort();
      });
    };

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    const timer = setTimeout(() => {
      if (settled || aborted) return;
      killed = true;
      killProcessTree(child);
      finishReject(failure("Git 请求超时，请检查网络后重试", "error.repo.network"));
    }, timeoutMs);

    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.signal?.aborted) onAbort();

    child.on("error", (err: unknown) => {
      childClosed = true;
      if (aborted) {
        maybeFinishAbort();
        return;
      }
      if (killed) {
        cleanup();
        return;
      }
      const code = (err as { code?: string })?.code;
      if (code === "ENOENT") {
        finishReject(failure("未检测到 Git 命令行工具，请先安装 Git 后重试", "error.repo.noGit"));
      } else {
        finishReject(failure(`无法启动 Git: ${(err as Error).message}`, "error.repo.network"));
      }
    });

    child.on("close", (code) => {
      childClosed = true;
      if (aborted) {
        maybeFinishAbort();
        return;
      }
      if (killed) {
        cleanup();
        return;
      }
      if (code === 0) finishResolve({ stdout, stderr });
      else finishReject(mapGitError(stderr || stdout));
    });
  });
}

async function rmWithRetry(target: string, retries = 10, delay = 50): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await fs.rm(target, { recursive: true, force: true });
      return;
    } catch (e: unknown) {
      const code = (e as { code?: string })?.code;
      if (i === retries - 1 || (code !== "EBUSY" && code !== "EPERM" && code !== "EACCES")) throw e;
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

export async function probeGitRemote(
  repoUrl: string,
  options: { timeoutMs?: number; gitBinary?: string; signal?: AbortSignal } = {}
): Promise<void> {
  if (options.signal?.aborted) throw abortedRepoFailure();
  const timeoutMs = options.timeoutMs ?? 30_000;
  const gitBinary = options.gitBinary || "git";

  try {
    await runGit(["ls-remote", "--heads", "-q", "--", repoUrl], process.cwd(), { timeoutMs, gitBinary, signal: options.signal });
  } catch (caught) {
    const err = caught as CodedError;
    // 保留缺 Git 与生命周期中止的专用错误码：不能被吞并改写为网络错误。
    if (err?.code === "error.repo.noGit" || isAbortedError(err, options.signal)) throw err;
    throw failure(err.message || "仓库无法访问或不存在，请检查地址或权限", "error.repo.network");
  }
}

/**
 * 从 `git ls-remote --symref <url> HEAD` 的输出里取默认分支名。
 * 输出首行形如 `ref: refs/heads/main	HEAD`；取不到（远端没有 symref）返回 null。
 */
export function parseSymrefHead(stdout: string): string | null {
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const match = /^ref:\s+refs\/heads\/(.+?)\s+HEAD$/.exec(line.trim());
    if (match) return match[1];
  }
  return null;
}

const SKILL_DOC_SUFFIX = "/SKILL.md";
/** 仓库里一个技能都没有时使用的规则：匹配不到任何路径，避免为「没有技能」下载整库。 */
const EMPTY_CHECKOUT_PATTERN = "/.dsh-skills-manager-empty/**";

/** 目录名里的 [ ] 在检出规则中是字符类，必须转义成字面量；* ? \ 之类别名 safePath 已经拦下。 */
function checkoutPatternFor(directory: string): string {
  return `/${directory.replace(/[[\]]/g, "\\$&")}/**`;
}

/**
 * 把仓库文件清单换算成稀疏检出规则，只覆盖含 SKILL.md 的技能目录。
 * 根级 SKILL.md 代表技能包含整库文件，返回 null 表示必须完整检出。
 */
export function skillCheckoutPatterns(paths: string[], subdirectory = ""): string[] | null {
  const collected: string[] = [];
  for (const path of paths) {
    if (typeof path !== "string" || !path) continue;
    if (path === "SKILL.md") return null;
    if (!path.endsWith(SKILL_DOC_SUFFIX)) continue;
    const directory = path.slice(0, -SKILL_DOC_SUFFIX.length);
    if (!directory) continue;
    if (subdirectory && directory !== subdirectory && !directory.startsWith(`${subdirectory}/`)) continue;
    // 规则直接进 Git，仓库自带的目录名不能越过与技能文件同样的路径约束。
    safePath(directory);
    collected.push(directory);
  }
  if (!collected.length) return [EMPTY_CHECKOUT_PATTERN];
  const directories = [...new Set(collected)].sort();
  return directories
    .filter((directory) => !directories.some((other) => other !== directory && directory.startsWith(`${other}/`)))
    .map(checkoutPatternFor);
}

/** 清单来自目录树对象，部分克隆下不触发任何 blob 下载。 */
async function listTreePaths(
  destinationDir: string,
  revision: string,
  options: RunGitOptions & { timeoutMs: number }
): Promise<string[]> {
  const { stdout } = await runGit(["ls-tree", "-r", "-z", "--name-only", "--", revision], destinationDir, options);
  return stdout.split("\0").filter(Boolean);
}

async function clearSparseCheckout(destinationDir: string, options: RunGitOptions & { timeoutMs: number }): Promise<void> {
  // 老版本 Git 可能连 sparse-checkout 子命令都没有，因此只回退配置与规则文件。
  for (const key of ["core.sparseCheckout", "core.sparseCheckoutCone"]) {
    await runGit(["config", "--unset-all", key], destinationDir, options).catch(() => undefined);
  }
  await fs.rm(join(destinationDir, ".git", "info", "sparse-checkout"), { force: true }).catch(() => undefined);
}

/**
 * GitHub（及任何支持部分克隆的 Git 服务）来源的按需检出：
 * 先取提交与目录树，再只把技能目录写进工作树，仓库首页图之类的无关内容不参与下载。
 * 服务端不支持过滤、或本地 Git 过老时，逐级退化为浅克隆与完整检出。
 */
/** 磁盘预检的固定下限：配额再大，也要留出足够余量再开跑。 */
const DISK_PREFLIGHT_BYTES = 256 << 20;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return String(bytes);
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${unit === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** statfs 不可用的平台跳过预检，不因此阻断仓库功能。 */
async function ensureDiskSpace(dir: string, requiredBytes: number): Promise<void> {
  let free: number;
  try {
    const stats = await fs.statfs(dir);
    free = Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return;
  }
  if (!Number.isFinite(free) || free >= requiredBytes) return;
  throw failure(`磁盘剩余空间不足（剩余 ${formatBytes(free)}，至少需要 ${formatBytes(requiredBytes)}）`, "error.repo.disk", { available: free, required: requiredBytes });
}

/** 目录树自带大小，只有 blob 已在本地时才可读；部分克隆下 `-l` 会触发逐个拉取，不能走这条路。 */
async function sumTreeBlobBytes(destinationDir: string, revision: string, options: RunGitOptions & { timeoutMs: number }): Promise<number> {
  const { stdout } = await runGit(["ls-tree", "-r", "-l", "-z", "--", revision], destinationDir, options);
  let total = 0;
  for (const record of stdout.split("\u0000")) {
    const size = /^\d{6} blob [0-9a-f]{40,64}\s+(\d+)\t/.exec(record);
    if (size) total += Number(size[1]);
  }
  return total;
}

/**
 * 统一的按需检出：先取提交与目录树，再只把技能目录写进工作树，
 * 仓库首页图之类的无关内容不参与下载；服务端不支持过滤、或本地 Git 过老时逐级退化为浅克隆与完整检出。
 * 配额在下载过程中就生效：超出临时配额立刻终止 git，而不是下载完再比较。
 */
export async function fetchGitRepository(
  repo: RepositorySource,
  destinationDir: string,
  options: GitFetchOptions = {}
): Promise<{ commit: string; defaultBranch: string | null }> {
  const signal = options.signal;
  if (signal?.aborted) throw abortedRepoFailure();
  const maxBytes = options.maxBytes ?? 2 * 1024 * 1024 * 1024;
  const maxTransientBytes = options.maxTransientBytes ?? (maxBytes * 2.5);
  const timeoutMs = options.timeoutMs ?? 900_000;
  const deadline = Date.now() + timeoutMs;
  const gitBinary = options.gitBinary || "git";
  let defaultBranch: string | null = null;
  const remainingTimeout = () => {
    if (signal?.aborted) throw abortedRepoFailure();
    const remain = deadline - Date.now();
    if (remain <= 0) throw failure("Git 请求超时，请检查网络后重试", "error.repo.network");
    return { timeoutMs: remain, gitBinary, quota: { dir: destinationDir, limit: maxTransientBytes }, ...(signal ? { signal } : {}) };
  };
  const repoUrl = repo.url || `https://github.com/${repo.owner}/${repo.name}.git`;
  const ref = repo.ref && repo.ref !== "HEAD" ? repo.ref : "HEAD";

  await fs.mkdir(destinationDir, { recursive: true });
  // 配额是硬上限，先确认磁盘放得下再开跑，避免把盘写满后才报「体积过大」。
  await ensureDiskSpace(destinationDir, options.diskPreflightBytes ?? Math.min(maxTransientBytes, DISK_PREFLIGHT_BYTES));

  try {
    await runGit(["init", "-q"], destinationDir, remainingTimeout());
    // 按需取回 blob 需要具名远端，因此这里不能用 fetch <url> 的无远端写法。
    await runGit(["remote", "add", "origin", repoUrl], destinationDir, remainingTimeout());

    // 只为了界面显示分支名：多一次很轻的 ls-remote，失败不阻断拉取。
    if (!repo.ref) {
      try {
        const { stdout: symrefOut } = await runGit(["ls-remote", "--symref", "--", "origin", "HEAD"], destinationDir, remainingTimeout());
        defaultBranch = parseSymrefHead(symrefOut);
      } catch (err) {
        if (isAbortedError(err, signal) || (err as CodedError)?.code === "error.repo.noGit") throw err;
      }
    }

    const refsToTry = ref === "HEAD" ? ["HEAD"] : [`refs/heads/${ref}`, `refs/tags/${ref}`, ref];
    let fetched = false;
    let filtered = false;
    let lastError: unknown;

    for (const r of refsToTry) {
      try {
        await runGit(["fetch", "--progress", "--depth", "1", "--no-tags", "--filter=blob:none", "--", "origin", r], destinationDir, remainingTimeout());
        fetched = true;
        filtered = true;
        break;
      } catch (err) {
        if (isAbortedError(err, signal)) throw err;
        lastError = err;
        try {
          await runGit(["fetch", "--progress", "--depth", "1", "--no-tags", "--", "origin", r], destinationDir, remainingTimeout());
          fetched = true;
          break;
        } catch (err2) {
          if (isAbortedError(err2, signal)) throw err2;
          lastError = err2;
          if (r === refsToTry[refsToTry.length - 1]) {
            try {
              await runGit(["fetch", "--progress", "--no-tags", "--", "origin", r], destinationDir, remainingTimeout());
              fetched = true;
            } catch (err3) {
              if (isAbortedError(err3, signal)) throw err3;
              throw err2;
            }
          }
        }
      }
    }
    if (!fetched) throw lastError || failure("Git 分支或标签不存在", "error.repo.network");

    const { stdout: commitOut } = await runGit(["rev-parse", "FETCH_HEAD^{commit}"], destinationDir, remainingTimeout());
    const commit = commitOut.trim();

    // 没命中过滤时 blob 已全在本地，可以在写工作树之前就把超限仓库挡掉。
    if (!filtered) {
      const bytes = await sumTreeBlobBytes(destinationDir, "FETCH_HEAD", remainingTimeout());
      if (bytes > maxBytes) throw failure("仓库超过大小限制", "error.repo.tooLarge", { limit: maxBytes, actual: bytes });
    }

    const patterns = skillCheckoutPatterns(await listTreePaths(destinationDir, "FETCH_HEAD", remainingTimeout()), repo.subdirectory);
    if (patterns) {
      try {
        // 规则经标准输入传入：技能目录很多时命令行长度会在 Windows 上先撑不住。
        await runGit(["sparse-checkout", "set", "--no-cone", "--stdin"], destinationDir, { ...remainingTimeout(), input: `${patterns.join("\n")}\n` });
      } catch (err) {
        const code = (err as CodedError)?.code;
        // Git 本身不可用或已被中止必须原样上抛；只是不认识稀疏检出则清掉半写规则，退回完整检出。
        if (isAbortedError(err, signal) || code === "error.repo.noGit" || code === "error.repo.network" || code === "error.repo.transientTooLarge") throw err;
        await clearSparseCheckout(destinationDir, remainingTimeout());
      }
    }

    await runGit(["checkout", "-q", "FETCH_HEAD"], destinationDir, remainingTimeout());
    if (signal?.aborted) throw abortedRepoFailure();

    const rawSize = await getDirectorySize(destinationDir);
    if (rawSize > maxTransientBytes) {
      throw failure("仓库临时下载体积过大（包含 Git 历史对象）", "error.repo.transientTooLarge", { limit: maxTransientBytes, actual: rawSize });
    }

    await rmWithRetry(join(destinationDir, ".git"));
    if (signal?.aborted) throw abortedRepoFailure();
    const totalSize = await getDirectorySize(destinationDir);
    if (totalSize > maxBytes) {
      throw failure("仓库超过大小限制", "error.repo.tooLarge", { limit: maxBytes, actual: totalSize });
    }

    return { commit, defaultBranch };
  } catch (err) {
    await rmWithRetry(destinationDir).catch(() => undefined);
    throw err;
  }
}
