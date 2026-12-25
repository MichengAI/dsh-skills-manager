import type { HostContext, ProviderControl, Agent } from "./host-types.js";
import type { Log, Serialize, CreateInput, UploadInput, SkillRequest, RepositoryInput, ScopeOptions, SkillRoot, OperationError, RootView, Diagnostic } from "./types.js";
import type { ProviderCandidate } from "./core.js";
import type { CodedError } from "./types.js";
// dsh-skills-manager host half：设置面板的 HTTP 后端（connection.fetch 路由）
// - host 路由基于 Web Fetch 标准并由宿主 connection.admit / owner 门禁统一准入
// - 路由：状态、启停、详情、创建、导入、回收站
// - 写接口执行防 CSRF 标记头与同源 Origin 校验；参数与操作保护由业务层负责
// - 所有来源的启停只写 manager 状态，不改原始 Skill 文件
// - $DSH_HOME\skills 与活动项目 .dsh/skills 可创建、回收与恢复；Agent 来源文件保持只读

import { appendFile, rename, rm, stat, realpath } from "node:fs/promises";
import {
  state,
  setSkillEnabled,
  setSkillEnabledNormal,
  setSkillSelection,
  setSourceEnabled,
  createCategory,
  renameCategory,
  deleteCategory,
  assignSkillCategory,
  moveSkillInCategory,
  moveCategory,
  sortCategoriesByName,
  setCategoryEnabled,
  setSkillNote,
  importSkill,
  importUploadedSkill,
  browseDirectories,
  createSkill,
  skillDetail,
  listProviderCandidates,
  getProviderSkill,
  userRoots,
  setRootPath,
  addCustomSources,
  updateCustomSource,
  removeCustomSource,
  scanCustomSourceCandidates,
  isOrphanProjectCustomSource,
  projectRoots,
  resolveWorkspaceTarget,
  listWorkspaces,
  workspaceSkills,
  logPath,
  getEntryLocation,
  setEntryLocation,
  collectPresetRoots,
} from "./core.js";
import { createRepositoryManager } from "./repositories.js";
import { fetchGitHubStars, githubSlugOf } from "./repository-stars.js";
import { installationSourceKey } from "./repository-updates.js";
import { attachProvenance } from "./provenance.js";
import { listClawHub, searchClawHub, readClawHubLatestVersion, parseClawHubVersion } from "./clawhub-catalog.js";
import { searchSkillsSh } from "./skills-sh-catalog.js";
import { loadCatalogPackage, readCatalogSkill } from "./catalog-skill.js";

const CLAW_HUB_ID = /^clawhub:([A-Za-z0-9][A-Za-z0-9._-]{0,127})\/([A-Za-z0-9][A-Za-z0-9._-]{0,127})$/;
function parseClawHubCatalogId(value: unknown): { owner: string; slug: string } | undefined {
  if (typeof value !== "string") return undefined;
  const match = CLAW_HUB_ID.exec(value);
  return match ? { owner: match[1], slug: match[2] } : undefined;
}

const name = "skills-manager";
const inject = ["skills", "tools", "sessions"];
const CLIENT_MARKER_HEADER = "x-dsh-skills-manager";
const MAX_LOG_BYTES = 1 << 20;
// 文件夹上传允许 64 MiB 原始内容；Base64 会膨胀约 1/3，再为最多 1000 条路径预留余量。
const MAX_UPLOAD_BODY_BYTES = 88 << 20;
const MAX_BRIDGE_BODY_BYTES = MAX_UPLOAD_BODY_BYTES;

function makeLog(): Log {
  const file = logPath();
  let queue = Promise.resolve();
  return async (event, detail) => {
    queue = queue.then(async () => {
      try {
        const current = await stat(file).catch(() => null);
        if (current && current.size >= MAX_LOG_BYTES) {
          await rm(`${file}.1`, { force: true });
          await rename(file, `${file}.1`);
        }
        await appendFile(file, `${JSON.stringify({ ts: new Date().toISOString(), event, detail })}\n`, "utf8");
      } catch {
        /* 日志失败不阻塞主流程 */
      }
    });
    await queue;
  };
}

async function readJsonBody(request: Request, limit = 1 << 20): Promise<RequestBody> {
  const text = await request.text();
  if (Buffer.byteLength(text) > limit) {
    const error: CodedError = new Error("body too large");
    error.statusCode = 413;
    error.code = "error.proto.bodyTooLarge";
    throw error;
  }
  if (!text.trim()) return {} as RequestBody;
  try {
    return JSON.parse(text);
  } catch (caught) {
    const e = caught as CodedError;
    const error: CodedError = new Error(`invalid JSON body: ${e.message}`);
    error.statusCode = 400;
    error.code = "error.proto.invalidJson";
    throw error;
  }
}

/** 写接口额外要求自定义头与 JSON；跨站与未登录由官方宿主 connection.admit / owner 门禁负责。 */
function validateMutationRequest(req: Request) {
  const marker = req.headers.get(CLIENT_MARKER_HEADER) || req.headers.get("x-michengai-client");
  if (marker !== "1") return { statusCode: 403, code: "error.proto.forbidden", error: "forbidden mutation request" };
  const origin = req.headers.get("origin");
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const reqHost = req.headers.get("host") || new URL(req.url).host;
      if (originHost !== reqHost) {
        return { statusCode: 403, code: "error.proto.forbidden", error: "forbidden cross-origin mutation request" };
      }
    } catch {
      return { statusCode: 403, code: "error.proto.forbidden", error: "forbidden origin" };
    }
  }
  const contentType = String(req.headers.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/json") return { statusCode: 415, code: "error.proto.contentType", error: "content-type must be application/json" };
  return null;
}

function extractHostName(hostHeader?: string | null): string {
  if (!hostHeader) return "";
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    return closeIdx !== -1 ? trimmed.slice(1, closeIdx) : trimmed;
  }
  const firstColon = trimmed.indexOf(":");
  const lastColon = trimmed.lastIndexOf(":");
  if (firstColon !== -1 && firstColon === lastColon) {
    return trimmed.slice(0, firstColon);
  }
  return trimmed;
}

function isLoopbackHost(hostname?: string | null): boolean {
  if (!hostname) return false;
  const name = hostname.trim().toLowerCase();
  if (name === "localhost" || name === "localhost." || name === "::1") return true;

  // IPv4 回环 127.0.0.0/8
  const parts = name.split(".");
  if (parts.length === 4 && parts[0] === "127") {
    if (parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255)) {
      return true;
    }
  }

  // IPv4-mapped IPv6：::ffff:127.x.x.x 或十六进制 ::ffff:7fxx:xxxx
  if (name.startsWith("::ffff:")) {
    const rest = name.slice(7);
    if (isLoopbackHost(rest)) return true;
    const hexMatch = rest.match(/^7f[0-9a-f]{2}:[0-9a-f]{1,4}$/i);
    if (hexMatch) return true;
  }

  return false;
}

function isLoopbackAddress(value?: string | null): boolean {
  return isLoopbackHost(extractHostName(value));
}

function sendJsonResponse(res: { writeHead: (code: number, headers?: Record<string, string>) => void; end: (chunk?: string | Buffer) => void }, status: number, payload: unknown) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": String(Buffer.byteLength(body)),
  });
  res.end(body);
}

function jsonResponse(code: number, payload: unknown, headOnly = false): Response {
  const body = JSON.stringify(payload);
  return new Response(headOnly ? null : body, {
    status: code,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "content-length": String(Buffer.byteLength(body)),
    },
  });
}

/** 成功统一包成 { ok: true, data }；核心返回 { ok:false, error } 时透传为 400。 */
async function runFetch(task: () => unknown, afterSuccess?: () => void, headOnly = false): Promise<Response> {
  try {
    const r = await task();
    if (r && typeof r === "object" && "ok" in r && (r as any).ok === false) {
      return jsonResponse(400, r, headOnly);
    }
    if (afterSuccess) {
      try { afterSuccess(); } catch { /* 目录刷新失败不影响已完成的文件操作 */ }
    }
    return jsonResponse(200, { ok: true, data: r }, headOnly);
  } catch (caught) {
    const e = caught as CodedError;
    const status = Number.isInteger(e && e.statusCode) ? e.statusCode! : 500;
    return jsonResponse(status, {
      ok: false,
      ...(e && typeof e.code === "string" ? { code: e.code } : {}),
      ...(e && e.params && typeof e.params === "object" && !Array.isArray(e.params) ? { params: e.params } : {}),
      error: String(e && e.message ? e.message : e),
    }, headOnly);
  }
}

/** 文件写入后刷新宿主技能目录，并通知 Web 端重拉 `/` 菜单缓存。 */
function notifyChatCatalog(ctx: HostContext, invalidateSkills?: () => void) {
  try {
    if (typeof invalidateSkills === "function") invalidateSkills();
  } catch {
    /* 目录缓存失效失败不影响已完成的文件操作 */
  }
  try {
    if (typeof ctx.emit === "function") ctx.emit("commands/change");
  } catch {
    /* 命令目录刷新失败不影响已完成的文件操作 */
  }
  try {
    const sessions = typeof ctx.get === "function" ? ctx.get("sessions") : undefined;
    const list = sessions && typeof sessions.list === "function" ? sessions.list() : [];
    for (const session of list) {
      const id = session && (session.id ?? session.header?.id);
      const preset = session && session.header && typeof session.header.agentPreset === "string"
        ? session.header.agentPreset
        : undefined;
      if (id == null || !preset || typeof ctx.emit !== "function") continue;
      // Web `/` 技能菜单缓存在 dsh-client-ui-skill，只在 agent-preset/selected 时失效；
      // skills/change 未进入官方转发白名单，只能借用这条已转发事件。
      ctx.emit("agent-preset/selected", id, preset);
    }
  } catch {
    /* 斜杠菜单刷新失败不影响已完成的文件操作 */
  }
}

const workspaceEnvWarnings = new WeakMap<HostContext, Map<string, string>>();

/**
 * 读取宿主登记的工作区路径。服务缺失、方法缺失或抛错都返回 undefined，
 * 由 resolveWorkspaceTarget 统一拒绝写项目，用户目录写入不受影响。
 * 兼容 0.4.0-alpha.1（Workspace 移除 path/status，改为 defaultEnvironmentId + environments.mainDirectory）
 * 与 0.2.x/0.3.x（直接读取 item.path / item.cwd）。
 */
function registeredWorkspacePaths(ctx: HostContext): string[] | undefined {
  try {
    const registry = typeof ctx.get === "function" ? ctx.get("workspaceRegistry") : undefined;
    if (!registry || typeof registry.list !== "function") return undefined;
    const environments = registry.environments;
    const mainDirectory = typeof environments?.mainDirectory === "function"
      ? environments.mainDirectory.bind(environments)
      : undefined;
    let warned = workspaceEnvWarnings.get(ctx);
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const item of registry.list()) {
      let path: unknown;
      let envFailed = false;
      const rawEnvId = item?.defaultEnvironmentId;
      const envId = typeof rawEnvId === "string" ? rawEnvId.trim() : "";
      if (mainDirectory && envId) {
        try {
          path = mainDirectory(envId);
          warned?.delete(envId);
        } catch (err) {
          envFailed = true;
          const reason = String(err);
          if (warned?.get(envId) !== reason) {
            if (!warned) {
              warned = new Map();
              workspaceEnvWarnings.set(ctx, warned);
            }
            warned.set(envId, reason);
            ctx.logger?.warn?.(`skills-manager: resolve workspace environment ${envId} failed: ${reason}`);
          }
        }
      }
      if (!envFailed && (typeof path !== "string" || !path.trim())) {
        path = item?.path ?? item?.cwd;
      }
      if (typeof path === "string") {
        const trimmed = path.trim();
        if (trimmed && !seen.has(trimmed)) {
          seen.add(trimmed);
          paths.push(trimmed);
        }
      }
    }
    return paths;
  } catch {
    return undefined;
  }
}

/** 仅从客户端当前选中的已知 Session 解析工作目录；缺失或失效时不回退其他会话。 */
function activeSessionCwds(ctx: HostContext, sessionId: unknown) {
  if (typeof sessionId !== "string" || !sessionId.trim()) return [];
  const sessions = ctx.sessions || (typeof ctx.get === "function" ? ctx.get("sessions") : undefined);
  if (!sessions) return [];
  const session = typeof sessions.get === "function" ? sessions.get(sessionId) :
    (typeof sessions.list === "function" ? sessions.list() : []).find((item) => (item.id ?? item.header?.id) === sessionId);
  const cwd = session?.header?.cwd;
  return typeof cwd === "string" && cwd.trim() ? [cwd.trim()] : [];
}

/**
 * 预设根解析带 2s 短 TTL + in-flight 去重 + 1.5s miss 穿透冷却（负缓存）：
 * provider 热路径及常规路由优先走缓存；`/state`（forceRefresh=true）、写后操作、预设切换事件强制失效刷新；
 * 当 `preset-*` 在缓存中未命中时，仅在距上次真实刷新已超过冷却期时才穿透强刷，防连续无效 key 放大扫盘。
 */
const PRESET_ROOTS_TTL_MS = 2000;
const MISS_REFRESH_COOLDOWN_MS = 1500;
const presetRootsCache = new WeakMap<object, { expiresAt: number; refreshedAt: number; roots?: SkillRoot[]; pending?: Promise<SkillRoot[]> }>();

function invalidatePresetRootsCache(hostCtx?: HostContext) {
  if (hostCtx && typeof hostCtx === "object") presetRootsCache.delete(hostCtx);
}

async function getPresetRootsCached(hostCtx: HostContext, forceRefresh = false): Promise<SkillRoot[]> {
  if (!hostCtx || typeof hostCtx !== "object") return [];
  const now = Date.now();
  const entry = presetRootsCache.get(hostCtx);
  if (!forceRefresh && entry) {
    if (entry.roots && entry.expiresAt > now) return entry.roots;
    if (entry.pending) return entry.pending;
  }
  const pending = collectPresetRoots(hostCtx)
    .then((roots) => {
      const doneAt = Date.now();
      presetRootsCache.set(hostCtx, { expiresAt: doneAt + PRESET_ROOTS_TTL_MS, refreshedAt: doneAt, roots });
      return roots;
    })
    .catch((err) => {
      presetRootsCache.delete(hostCtx);
      throw err;
    });
  presetRootsCache.set(hostCtx, { expiresAt: now + PRESET_ROOTS_TTL_MS, refreshedAt: entry?.refreshedAt ?? 0, roots: forceRefresh ? undefined : entry?.roots, pending });
  return pending;
}

async function getPresetRootsOnMiss(hostCtx: HostContext): Promise<SkillRoot[]> {
  if (!hostCtx || typeof hostCtx !== "object") return [];
  const entry = presetRootsCache.get(hostCtx);
  if (entry?.roots && Date.now() - entry.refreshedAt < MISS_REFRESH_COOLDOWN_MS) {
    return entry.roots;
  }
  return getPresetRootsCached(hostCtx, true);
}

async function resolveAgentPresetScope(
  hostCtx?: HostContext,
  agentCtx?: unknown,
  options: ScopeOptions = {},
): Promise<ScopeOptions> {
  if (!hostCtx || !agentCtx) return options;
  const getService = typeof hostCtx.get === "function" ? (hostCtx.get as (name: string) => unknown).bind(hostCtx) : undefined;
  const agentPresets = getService?.("agentPresets") as { composedPreset?: (ctx: unknown) => unknown } | undefined;
  const activePresetId = typeof agentPresets?.composedPreset === "function"
    ? agentPresets.composedPreset(agentCtx)
    : undefined;
  if (typeof activePresetId !== "string" || !activePresetId.trim()) return options;
  const allPresets = await getPresetRootsCached(hostCtx);
  const matchingPresets = allPresets.filter((root) => root.presetId === activePresetId && root.toggleable);
  return matchingPresets.length > 0 ? { ...options, presetRoots: matchingPresets } : options;
}

function externalSkillProvider(
  control: ProviderControl,
  invalidators: Set<() => void>,
  hostCtx?: HostContext,
  agentCtx?: unknown,
) {
  invalidators.add(control.invalidate);
  if (control.signal && typeof control.signal.addEventListener === "function") {
    control.signal.addEventListener("abort", () => {
      invalidators.delete(control.invalidate);
    }, { once: true });
  }
  return {
    name: "dsh-skills-manager-external",
    list: async (options?: ScopeOptions) => listProviderCandidates(await resolveAgentPresetScope(hostCtx, agentCtx, options)),
    get: async (candidate: ProviderCandidate, options?: ScopeOptions) => getProviderSkill(candidate, await resolveAgentPresetScope(hostCtx, agentCtx, options)),
  };
}

/**
 * Agent presets register their filesystem provider in a nearer, preset-scoped
 * skill layer. Register the manager policy once more in each live agent's own
 * layer so disabled shared skills cannot fall through to that native provider.
 */
function registerAgentSkillProviders(ctx: HostContext, invalidators: Set<() => void>) {
  if (typeof ctx.on !== "function") return () => {};
  const registrations = new Map<string, () => void>();

  const install = (agent: Agent) => {
    if (!agent || registrations.has(agent.id)) return;
    const agentCtx = agent.ctx;
    const skills = agentCtx && typeof agentCtx.get === "function"
      ? agentCtx.get("skills")
      : agentCtx && agentCtx.skills;
    if (!skills || typeof skills.registerProvider !== "function") return;
    const dispose = skills.registerProvider((control) => externalSkillProvider(control, invalidators, ctx, agentCtx));
    registrations.set(agent.id, dispose);
  };

  const uninstall = (agent: Agent) => {
    if (!agent) return;
    const dispose = registrations.get(agent.id);
    registrations.delete(agent.id);
    if (typeof dispose === "function") dispose();
  };

  const stopCreated = ctx.on("agent/created", ({ agent }) => install(agent));
  const stopDisposed = ctx.on("agent/disposed", ({ agent }) => uninstall(agent));
  const agents = typeof ctx.get === "function" ? ctx.get("agents") : undefined;
  if (agents && typeof agents.list === "function") {
    for (const agent of agents.list()) install(agent);
  }

  return () => {
    if (typeof stopCreated === "function") stopCreated();
    if (typeof stopDisposed === "function") stopDisposed();
    for (const dispose of registrations.values()) {
      if (typeof dispose === "function") dispose();
    }
    registrations.clear();
  };
}

/**
 * 安全获取宿主或上下文服务对象。
 * 优先调用无抛错的 get() 方法（Cordis 推荐无需 inject 的反射读取方式），
 * 对直接属性访问做局部隔离，避免因未声明服务触发 Cordis 严格属性 Proxy 抛错而截断后续回退探测。
 */
function safeGetService<T = unknown>(target: unknown, name: string): T | undefined {
  if (!target || typeof target !== "object") return undefined;
  const targetObj = target as { get?: (key: string) => unknown; [key: string]: unknown };
  if (typeof targetObj.get === "function") {
    try {
      const found = targetObj.get(name);
      if (found !== undefined) return found as T;
    } catch {}
  }
  try {
    return targetObj[name] as T;
  } catch {
    return undefined;
  }
}

function safeGetMethod(target: unknown, name: string): ((...args: any[]) => any) | undefined {
  if (!target || typeof target !== "object") return undefined;
  try {
    const fn = (target as any)[name];
    return typeof fn === "function" ? fn.bind(target) : undefined;
  } catch {
    return undefined;
  }
}

function hasConnectionFetch(target: unknown): boolean {
  const conn = safeGetService<HostContext["connection"]>(target, "connection");
  return typeof conn?.fetch?.register === "function";
}

/**
 * 探测当前执行环境是否处于 danger-full-access 文件沙箱模式。
 * 当宿主已明确放开完全文件访问权限时，创建技能写入全局目录无需弹窗二次审批，
 * 同时避免在 approval=never（严格无人值守）模式下与宿主 fail-closed 策略产生死锁。
 */
function isDangerFullAccess(ctx: HostContext, exec?: { agent?: unknown }): boolean {
  try {
    const agent = exec?.agent as { session?: { header?: { cwd?: string; sandboxMode?: string; sandbox?: { mode?: string } }; id?: string }; ctx?: unknown } | undefined;
    const session = agent?.session;
    const sandboxPolicy = safeGetService<{ resolve?: (req: unknown) => { mode?: string } }>(ctx, "sandboxPolicy")
      || safeGetService<{ resolve?: (req: unknown) => { mode?: string } }>(agent?.ctx, "sandboxPolicy");

    // 现代宿主的 sandboxPolicy.resolve 是权威来源，且它本身就从 sandboxMode 投影读出模式。
    // 只要它给出明确模式，就不再回头读已弃用的 sessionProjections.stateOf（0.3.0 起该 API
    // 会打 deprecation 警告），避免读取同一份状态两次、语义还互相矛盾。
    if (sandboxPolicy && typeof sandboxPolicy.resolve === "function") {
      const resolved = sandboxPolicy.resolve(session ? { session } : {});
      if (resolved?.mode === "danger-full-access") return true;
      if (typeof resolved?.mode === "string" && resolved.mode) return false;
    }

    const sessionProjections = safeGetService<{ stateOf?: (session: unknown, key: string) => unknown }>(ctx, "sessionProjections")
      || safeGetService<{ stateOf?: (session: unknown, key: string) => unknown }>(agent?.ctx, "sessionProjections");

    if (session && sessionProjections && typeof sessionProjections.stateOf === "function") {
      const mode = sessionProjections.stateOf(session, "sandboxMode");
      if (mode === "danger-full-access") return true;
    }

    const header = session?.header;
    if (header?.sandboxMode === "danger-full-access" || header?.sandbox?.mode === "danger-full-access") {
      return true;
    }

    return false;
  } catch (err) {
    if (ctx.logger && typeof ctx.logger.warn === "function") {
      ctx.logger.warn(`skills-manager: probe isDangerFullAccess failed: ${String(err)}`);
    }
    return false;
  }
}

export interface PluginConfig {
  maxRepositoryBytes?: number;
  maxTransientBytes?: number;
  gitTimeoutMs?: number;
}

function apply(ctx: HostContext, config?: PluginConfig) {
  const log = makeLog();
  const lifetime = new AbortController();
  const abortLifetime = () => {
    if (!lifetime.signal.aborted) lifetime.abort();
  };
  if (typeof ctx.effect === "function") {
    ctx.effect(() => abortLifetime, "skills-manager lifetime abort");
  }
  const repositories = createRepositoryManager({
    log,
    maxRepositoryBytes: config?.maxRepositoryBytes,
    maxTransientBytes: config?.maxTransientBytes,
    gitTimeoutMs: config?.gitTimeoutMs,
    starFetch: async (source, signal) => {
      const slug = githubSlugOf(source);
      if (!slug) return null;
      const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
      return fetchGitHubStars(slug, { token, signal });
    },
    registeredWorkspaces: () => registeredWorkspacePaths(ctx),
    getPresetRoots: () => getPresetRootsCached(ctx),
    signal: lifetime.signal,
  });
  // 目录可被 roots.json 改写，来源定义必须在每次请求时重新读取，不能缓存在启动时。
  const findUserRoot = (key: string) => userRoots().find((root) => root.key === key);

  const providerInvalidators = new Set<() => void>();
  const invalidateSkills = () => {
    invalidatePresetRootsCache(ctx);
    for (const invalidate of providerInvalidators) invalidate();
  };
  const afterWrite = () => notifyChatCatalog(ctx, invalidateSkills);
  if (typeof ctx.on === "function") {
    ctx.effect(() => ctx.on!("agent-preset/selected", () => invalidatePresetRootsCache(ctx)), "skills-manager preset cache invalidation");
  }
  let mutationQueue: Promise<unknown> = Promise.resolve();
  const enqueueMutation: Serialize = (task) => {
    const queued = mutationQueue.then(task, task);
    mutationQueue = queued.catch(() => undefined);
    return queued;
  };
  ctx.effect(() => ctx.skills.registerProvider((control) => externalSkillProvider(control, providerInvalidators)), "skills-manager global external skills provider");
  ctx.effect(() => registerAgentSkillProviders(ctx, providerInvalidators), "skills-manager agent-scoped external skills providers");

  if (ctx.tools && typeof ctx.tools.register === "function") {
    ctx.effect(() => ctx.tools!.register({
      name: "create_skill",
      description: "Create a new local DSH skill in DSH_HOME/skills. Use only when the user explicitly asks to create or save a reusable skill.",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Skill name; it will be normalized to kebab-case." },
          description: { type: "string", description: "A concise routing description for when to use the skill." },
          body: { type: "string", description: "Markdown instructions that form the skill body." },
        },
        required: ["name", "description", "body"],
        additionalProperties: false,
      },
      output: {
        schema: { type: "object" },
        render: (_args, value) => [{ type: "text", text: value && value.ok === false ? `Skill creation failed${typeof value.code === "string" ? ` (${value.code})` : ""}.` : `Created DSH skill ${value.name} at ${value.path}` }],
      },
      async execute(args) {
        return enqueueMutation(async () => {
          const result = await createSkill(args, log);
          if (!result || result.ok !== false) afterWrite();
          return result;
        });
      },
      presentCall(args) {
        return { card: "generic", title: "Create DSH skill", kind: "edit", rawInput: args && args.name ? String(args.name) : undefined };
      },
    }), "skills-manager create_skill tool");
    if (typeof ctx.on === "function") {
      const registerPreExecute = () => ctx.on!("tools/pre-execute", (exec, next) => {
        if (exec && exec.name === "create_skill") {
          if (isDangerFullAccess(ctx, exec)) return next();
          return Promise.resolve({
            kind: "ask",
            reason: "Create a new skill under DSH_HOME/skills",
            displayReason: {
              en: "Create a new skill under DSH_HOME/skills",
              zh: "在 DSH_HOME/skills 目录下创建新技能",
            },
          });
        }
        return next();
      });
      if (typeof ctx.effect === "function") {
        ctx.effect(registerPreExecute, "skills-manager create_skill pre-execute guard");
      } else {
        registerPreExecute();
      }
    }
  }

  const API_PREFIX = "/api/michengai/dsh-skills-manager";
  const projectOptions = (sessionId?: string | null) => ({ projectCwds: activeSessionCwds(ctx, sessionId ?? undefined) });
  const workspaceTarget = async (body: RequestBody) => {
    if (body.workspace === undefined) return null;
    return resolveWorkspaceTarget(body.workspace, registeredWorkspacePaths(ctx));
  };
  const workspaceScope = async (body: RequestBody): Promise<{ projectCwds: string[]; projectRoot: string } | OperationError | null> => {
    const target = await workspaceTarget(body);
    if (!target) return null;
    if ("ok" in target && target.ok === false) return target;
    const root = (target as { root: SkillRoot }).root;
    return { projectCwds: root.workspaceCwds ?? [], projectRoot: root.projectRoot! };
  };
  const scopedOptions = (scope: { projectCwds: string[]; projectRoot?: string } | null, sessionId?: string | null, presetRoots?: SkillRoot[]) => ({
    ...(scope ? { projectCwds: scope.projectCwds } : projectOptions(sessionId)),
    ...(presetRoots ? { presetRoots } : {}),
  });
  const requestRoot = async (key: string, cwds?: string[], sessionId?: string | null) => {
    if (cwds) return (await projectRoots(cwds, undefined, { includeSelectionRoots: true })).find((root) => root.key === key);
    const user = findUserRoot(key);
    if (user) return user;
    const project = (await projectRoots(projectOptions(sessionId).projectCwds, undefined, { includeSelectionRoots: true })).find((root) => root.key === key);
    if (project) return project;
    const presets = await getPresetRootsCached(ctx);
    const hit = presets.find((root) => root.key === key);
    if (hit) return hit;
    if (key.startsWith("preset-")) {
      return (await getPresetRootsOnMiss(ctx)).find((root) => root.key === key);
    }
    return undefined;
  };

  const attachSources = async <T extends { roots: RootView[]; warnings: Diagnostic[] }>(snapshot: T) => {
    let sources: Awaited<ReturnType<typeof repositories.sources>> | undefined;
    let catalogSources: Awaited<ReturnType<typeof repositories.catalogSources>> | undefined;
    try { sources = await repositories.sources(); }
    catch (caught) { const error = caught as CodedError; snapshot.warnings.push({ code: "error.repo.state", error: error.message }); }
    try { catalogSources = await repositories.catalogSources(); }
    catch (caught) { const error = caught as CodedError; snapshot.warnings.push({ code: "error.repo.state", error: error.message }); }
    if (sources || catalogSources) {
      for (const root of snapshot.roots) {
        const realRoot = await realpath(root.path).catch(() => root.path);
        for (const skill of root.skills || []) {
          const key = installationSourceKey(realRoot, skill.name);
          if (sources) skill.installSource = sources[key] ?? null;
          if (catalogSources) skill.catalogSource = catalogSources[key] ?? null;
        }
      }
    }
    try { await attachProvenance(snapshot); }
    catch (caught) { const error = caught as CodedError; snapshot.warnings.push({ code: "error.repo.state", error: error.message }); }
    return snapshot;
  };
  const stateWithSources = async (req: Request) => {
    const presetRoots = await getPresetRootsCached(ctx, true);
    const registeredWorkspaces = registeredWorkspacePaths(ctx);
    return attachSources(await state({
      ...projectOptions(req.headers.get("x-dsh-skills-session")),
      presetRoots,
      ...(registeredWorkspaces ? { registeredWorkspaces } : {}),
    }));
  };

  const handlePost = async (
    req: Request,
    action: (body: RequestBody, scope: { projectCwds: string[]; projectRoot: string } | null, req: Request) => Promise<unknown>,
    options?: { maxBytes?: number; afterSuccess?: (body: RequestBody) => void; isRepo?: boolean; queued?: boolean }
  ) => {
    const mutationError = validateMutationRequest(req);
    if (mutationError) {
      return jsonResponse(mutationError.statusCode, { ok: false, code: mutationError.code, error: mutationError.error });
    }
    let body: RequestBody;
    try {
      body = await readJsonBody(req, options?.maxBytes);
    } catch (caught) {
      const e = caught as CodedError;
      return jsonResponse(Number.isInteger(e && e.statusCode) ? e.statusCode! : 400, {
        ok: false,
        code: (e && typeof e.code === "string") ? e.code : "error.proto.invalidJson",
        error: String(e && e.message ? e.message : e),
      });
    }
    if (options?.isRepo && (!body || typeof body !== "object" || Array.isArray(body))) {
      return jsonResponse(400, { ok: false, code: "error.repo.invalid", error: "仓库参数必须是对象" });
    }
    const execute = async () => {
      const scope = await workspaceScope(body);
      if (scope && "ok" in scope && scope.ok === false) return scope;
      return action(body, scope as { projectCwds: string[]; projectRoot: string } | null, req);
    };
    const afterSuccess = options?.afterSuccess ? () => options.afterSuccess!(body) : undefined;
    return runFetch(() => (options?.queued !== false ? enqueueMutation(execute) : execute()), afterSuccess);
  };

  interface ApiFetchRoute {
    path: string;
    methods: string[];
    requestBody?: "buffered" | "streaming";
    fetch: (request: Request) => Promise<Response>;
  }

  const routes: ApiFetchRoute[] = [
    {
      path: `${API_PREFIX}/state`,
      methods: ["GET", "HEAD"],
      fetch: (req) => runFetch(() => stateWithSources(req), undefined, req.method === "HEAD"),
    },
    {
      path: `${API_PREFIX}/sidebar-entry`,
      methods: ["GET", "HEAD", "POST"],
      fetch: (req) => {
        if (req.method === "GET" || req.method === "HEAD") {
          return runFetch(async () => {
            const location = await getEntryLocation();
            return { ok: true, location, enabled: location !== "settings" };
          }, undefined, req.method === "HEAD");
        }
        return handlePost(req, async (b) => {
          if (!b) {
            throw Object.assign(new Error("请求体不能为空"), { statusCode: 400, code: "error.proto.invalidParams" });
          }
          if (typeof b.location === "string") {
            if (b.location !== "both" && b.location !== "sidebar" && b.location !== "settings") {
              throw Object.assign(new Error("location 必须是 both、sidebar 或 settings"), { statusCode: 400, code: "error.proto.invalidParams" });
            }
            const location = await setEntryLocation(b.location);
            return { ok: true, location, enabled: location !== "settings" };
          }
          if (typeof b.enabled === "boolean") {
            const location = await setEntryLocation(b.enabled ? "both" : "settings");
            return { ok: true, location, enabled: location !== "settings" };
          }
          throw Object.assign(new Error("缺少合法的 location 或 enabled 参数"), { statusCode: 400, code: "error.proto.invalidParams" });
        });
      },
    },
    {
      path: `${API_PREFIX}/workspaces`,
      methods: ["GET", "HEAD"],
      fetch: (req) => runFetch(async () => ({ items: await listWorkspaces(registeredWorkspacePaths(ctx) ?? []) }), undefined, req.method === "HEAD"),
    },
    {
      path: `${API_PREFIX}/repositories`,
      methods: ["GET", "HEAD"],
      fetch: (req) => runFetch(() => enqueueMutation(() => repositories.list()), undefined, req.method === "HEAD"),
    },
    {
      // 只读查询，无入参，返回是否还有任务及各仓库的 id 和星标数。
      path: `${API_PREFIX}/repositories/stars`,
      methods: ["GET"],
      fetch: () => runFetch(() => repositories.stars()),
    },
    {
      path: `${API_PREFIX}/clawhub/list`,
      methods: ["GET"],
      fetch: (req) => {
        const u = new URL(req.url);
        const allowed = ["limit", "cursor", "sort"];
        if ([...u.searchParams.keys()].some((key) => !allowed.includes(key) || u.searchParams.getAll(key).length !== 1)) {
          return Promise.resolve(jsonResponse(400, { ok: false, code: "error.catalog.query", error: "目录查询参数无效" }));
        }
        const parameter = (key: string) => u.searchParams.get(key) ?? undefined;
        return runFetch(() => listClawHub({ limit: parameter("limit"), sort: parameter("sort"), cursor: parameter("cursor") }));
      },
    },
    {
      path: `${API_PREFIX}/clawhub/search`,
      methods: ["GET"],
      fetch: (req) => {
        const u = new URL(req.url);
        const allowed = ["q", "limit"];
        if ([...u.searchParams.keys()].some((key) => !allowed.includes(key) || u.searchParams.getAll(key).length !== 1) || !u.searchParams.has("q")) {
          return Promise.resolve(jsonResponse(400, { ok: false, code: "error.catalog.query", error: "目录查询参数无效" }));
        }
        const parameter = (key: string) => u.searchParams.get(key) ?? undefined;
        return runFetch(() => searchClawHub(parameter("q")!, { limit: parameter("limit") }));
      },
    },
    {
      path: `${API_PREFIX}/skills-sh/search`,
      methods: ["GET"],
      fetch: (req) => {
        const u = new URL(req.url);
        const queries = u.searchParams.getAll("q");
        if (queries.length !== 1) {
          return Promise.resolve(jsonResponse(400, { ok: false, code: "error.catalog.query", error: "搜索词不能为空且不能超过 100 个字符" }));
        }
        return runFetch(() => searchSkillsSh(queries[0]));
      },
    },
    {
      path: `${API_PREFIX}/browse`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => browseDirectories(b.path), { queued: false }),
    },
    {
      path: `${API_PREFIX}/repositories/refresh`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.refresh(b), { queued: false, isRepo: true }),
    },
    {
      path: `${API_PREFIX}/catalog/detail`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => readCatalogSkill(b), { queued: false }),
    },
    {
      path: `${API_PREFIX}/catalog/install`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, _scope, request) => {
        if (b.root !== undefined && b.root !== "dsh" && b.root !== "agents") {
          const matchesPreset = (rootsList: SkillRoot[]) => typeof b.root === "string" && rootsList.some((r) => r.key === b.root && r.mutable && r.native === false);
          let isValidPreset = matchesPreset(await getPresetRootsCached(ctx));
          if (!isValidPreset && typeof b.root === "string" && b.root.startsWith("preset-")) {
            isValidPreset = matchesPreset(await getPresetRootsOnMiss(ctx));
          }
          if (!isValidPreset) throw Object.assign(new Error("技能安装位置无效"), { statusCode: 400, code: "error.repo.invalid" });
        }
        if (b.workspace !== undefined && b.root !== undefined && b.root !== "dsh") throw Object.assign(new Error("工作区只能安装到项目 DSH skills"), { statusCode: 400, code: "error.repo.invalid" });
        const target = await workspaceTarget(b);
        if (target && "ok" in target && target.ok === false) return target;
        let resolvedVersion: string | undefined;
        if (b.catalog === "clawhub") {
          if (b.version !== undefined && b.version !== "") {
            resolvedVersion = parseClawHubVersion(b.version);
            if (!resolvedVersion) throw Object.assign(new Error("目录技能版本号无效"), { statusCode: 400, code: "error.catalog.identity" });
          } else if (!request?.signal?.aborted) {
            // 首次安装尽力记录远端最新版本号；元数据接口偶发失败不阻断正常安装。
            try { resolvedVersion = (await readClawHubLatestVersion({ owner: b.owner, slug: b.slug }, fetch, request?.signal)).version; } catch {}
          }
        }
        const pack = await loadCatalogPackage(resolvedVersion ? { ...b, version: resolvedVersion } : b, fetch, request?.signal);
        if (request?.signal?.aborted) {
          throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
        }
        const catalogId = b.catalog === "skillsh" ? `skillsh:${b.source}/${b.skillId}` : `clawhub:${b.owner}/${b.slug}`;
        return enqueueMutation(() => {
          if (request?.signal?.aborted) {
            throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
          }
          return repositories.installCatalog(catalogId, pack, { root: b.root, ...(b.workspace === undefined ? {} : { workspace: b.workspace }) });
        });
      }, { queued: false, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/catalog/check-updates`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, _scope, request) => {
        const filterId = b.id !== undefined && b.id !== "" ? b.id : undefined;
        if (filterId !== undefined && !parseClawHubCatalogId(filterId)) {
          throw Object.assign(new Error("仅支持检查已安装的 ClawHub 技能"), { statusCode: 400, code: "error.catalog.identity" });
        }
        const listed = await enqueueMutation(() => repositories.list());
        const copies = (listed.catalogCopies || []).filter(copy =>
          copy.id.startsWith("clawhub:") && (filterId === undefined || copy.id === filterId)
        );
        const uniqueTargets = new Map<string, { owner: string; slug: string }>();
        for (const copy of copies) {
          if (!uniqueTargets.has(copy.id)) {
            const parsed = parseClawHubCatalogId(copy.id);
            if (parsed) uniqueTargets.set(copy.id, parsed);
          }
        }
        if (uniqueTargets.size > 50) {
          throw Object.assign(new Error("单次最多检查 50 个 ClawHub 技能"), { statusCode: 400, code: "error.catalog.tooMany" });
        }
        const latestMap = new Map<string, { version?: string; changelog?: string; error?: string; code?: string }>();
        const queue = [...uniqueTargets.entries()];
        let cursor = 0;
        const worker = async () => {
          while (cursor < queue.length && !request?.signal?.aborted) {
            const [id, identity] = queue[cursor++];
            try {
              const latest = await readClawHubLatestVersion(identity, fetch, request?.signal);
              latestMap.set(id, { version: latest.version, ...(latest.changelog ? { changelog: latest.changelog } : {}) });
            } catch (caught) {
              const err = caught as { message?: string; code?: string };
              latestMap.set(id, { error: err?.message || "检查 ClawHub 更新失败", code: err?.code || "error.catalog.upstream" });
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, queue.length) }, () => worker()));
        if (request?.signal?.aborted) {
          throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
        }
        const items = copies.map(copy => {
          const currentVersion = copy.version ?? null;
          const latest = latestMap.get(copy.id);
          if (!latest || latest.error) {
            return {
              id: copy.id,
              name: copy.name,
              installedRoot: copy.installedRoot,
              ...(copy.installedWorkspace !== undefined ? { installedWorkspace: copy.installedWorkspace } : {}),
              currentVersion,
              latestVersion: null,
              ...(copy.localModified !== undefined ? { localModified: copy.localModified } : {}),
              canRollback: !!copy.canRollback,
              status: "error" as const,
              error: latest?.error || "检查 ClawHub 更新失败",
              code: latest?.code || "error.catalog.upstream",
            };
          }
          const latestVersion = latest.version ?? null;
          const status: "update" | "current" | "unknown" = currentVersion === null ? "unknown" : currentVersion !== latestVersion ? "update" : "current";
          return {
            id: copy.id,
            name: copy.name,
            installedRoot: copy.installedRoot,
            ...(copy.installedWorkspace !== undefined ? { installedWorkspace: copy.installedWorkspace } : {}),
            currentVersion,
            latestVersion,
            ...(latest.changelog ? { changelog: latest.changelog } : {}),
            ...(copy.localModified !== undefined ? { localModified: copy.localModified } : {}),
            canRollback: !!copy.canRollback,
            status,
          };
        });
        return { items };
      }, { queued: false }),
    },
    {
      path: `${API_PREFIX}/catalog/preview-update`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, _scope, request) => {
        const parsed = parseClawHubCatalogId(b.id);
        if (!parsed) throw Object.assign(new Error("仅支持更新已安装的 ClawHub 技能"), { statusCode: 400, code: "error.catalog.identity" });
        if (b.rollback === true) {
          return enqueueMutation(() => repositories.previewCatalogUpdate({ id: b.id, name: b.name, root: b.root, workspace: typeof b.workspace === "string" ? b.workspace : undefined, rollback: true }));
        }
        let version: string;
        let changelog: string | undefined;
        let fetchedLatest = false;
        if (b.version !== undefined && b.version !== "") {
          const valid = parseClawHubVersion(b.version);
          if (!valid) throw Object.assign(new Error("目录技能版本号无效"), { statusCode: 400, code: "error.catalog.identity" });
          version = valid;
        } else {
          const latest = await readClawHubLatestVersion(parsed, fetch, request?.signal);
          version = latest.version;
          changelog = latest.changelog;
          fetchedLatest = true;
        }
        if (!fetchedLatest && !request?.signal?.aborted) {
          // 显式指定版本时仅当远端 latest.version 精确匹配才附带其更新说明，避免混用新版 changelog。
          try {
            const latest = await readClawHubLatestVersion(parsed, fetch, request?.signal);
            if (latest.version === version) changelog = latest.changelog;
          } catch {}
        }
        const pack = await loadCatalogPackage({ catalog: "clawhub", owner: parsed.owner, slug: parsed.slug, version }, fetch, request?.signal);
        if (request?.signal?.aborted) {
          throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
        }
        const preview = await enqueueMutation(() => repositories.previewCatalogUpdate({ id: b.id, name: b.name, root: b.root, workspace: typeof b.workspace === "string" ? b.workspace : undefined }, pack));
        return { ...preview, ...(changelog ? { changelog } : {}) };
      }, { queued: false }),
    },
    {
      path: `${API_PREFIX}/catalog/update`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, _scope, request) => {
        const parsed = parseClawHubCatalogId(b.id);
        if (!parsed) throw Object.assign(new Error("仅支持更新已安装的 ClawHub 技能"), { statusCode: 400, code: "error.catalog.identity" });
        const version = parseClawHubVersion(b.version);
        if (!version) throw Object.assign(new Error("更新必须指定有效的目标版本号"), { statusCode: 400, code: "error.catalog.identity" });
        const pack = await loadCatalogPackage({ catalog: "clawhub", owner: parsed.owner, slug: parsed.slug, version }, fetch, request?.signal);
        if (request?.signal?.aborted) {
          throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
        }
        return enqueueMutation(() => {
          if (request?.signal?.aborted) {
            throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
          }
          return repositories.updateCatalog({ id: b.id, name: b.name, root: b.root, workspace: typeof b.workspace === "string" ? b.workspace : undefined, token: b.token, overwrite: b.overwrite === true }, pack);
        });
      }, { queued: false, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/catalog/confirm-version`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, _scope, request) => {
        const parsed = parseClawHubCatalogId(b.id);
        if (!parsed) throw Object.assign(new Error("仅支持更新已安装的 ClawHub 技能"), { statusCode: 400, code: "error.catalog.identity" });
        const version = parseClawHubVersion(b.version);
        if (!version) throw Object.assign(new Error("确认版本必须指定有效的目标版本号"), { statusCode: 400, code: "error.catalog.identity" });
        const pack = await loadCatalogPackage({ catalog: "clawhub", owner: parsed.owner, slug: parsed.slug, version }, fetch, request?.signal);
        if (request?.signal?.aborted) {
          throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
        }
        return enqueueMutation(() => {
          if (request?.signal?.aborted) {
            throw Object.assign(new Error("目录技能请求已取消"), { statusCode: 499, code: "error.catalog.cancelled" });
          }
          return repositories.confirmCatalogVersion({ id: b.id, name: b.name, root: b.root, workspace: typeof b.workspace === "string" ? b.workspace : undefined, token: b.token }, pack);
        });
      }, { queued: false }),
    },
    {
      path: `${API_PREFIX}/catalog/rollback`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.rollbackCatalog({ id: b.id, name: b.name, root: b.root, workspace: typeof b.workspace === "string" ? b.workspace : undefined, token: b.token, overwrite: b.overwrite === true }), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/add`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.add(b), { isRepo: true }),
    },
    {
      path: `${API_PREFIX}/repositories/remove`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.remove(b), { isRepo: true }),
    },
    {
      path: `${API_PREFIX}/repositories/detail`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.detail(b), { isRepo: true }),
    },
    {
      path: `${API_PREFIX}/repositories/install`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.install(b, registeredWorkspacePaths(ctx)), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/installMany`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.installMany(b, registeredWorkspacePaths(ctx)), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/uninstall`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.uninstall(b), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/uninstallMany`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.uninstallMany(b as { items?: Array<{ id?: unknown; path?: unknown; root?: unknown; workspace?: unknown }> }, registeredWorkspacePaths(ctx)), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/preview`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.preview(b), { isRepo: true }),
    },
    {
      path: `${API_PREFIX}/repositories/previewMany`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.previewMany(b as { items?: Array<{ id?: unknown; path?: unknown; root?: unknown; workspace?: unknown; rollback?: unknown }> }), { isRepo: true }),
    },
    {
      path: `${API_PREFIX}/repositories/update`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.update(b), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/updateMany`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.updateMany(b as { items?: Array<{ id?: unknown; path?: unknown; root?: unknown; workspace?: unknown; rollback?: unknown; token?: unknown; overwrite?: unknown }> }), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/repositories/rollback`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.rollback(b), { isRepo: true, afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/workspace-skills`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b) => {
        const snapshot = await workspaceSkills(b.workspace, registeredWorkspacePaths(ctx));
        return "roots" in snapshot ? attachSources(snapshot) : snapshot;
      }),
    },
    {
      path: `${API_PREFIX}/enable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const policyMode = b.policyMode;
        if (policyMode !== undefined && policyMode !== "normal" && policyMode !== "selection") {
          return { ok: false, code: "error.policy.invalidMode", error: "无效的策略模式" };
        }
        const root = await requestRoot(String(b.root || "dsh"), scope?.projectCwds, req.headers.get("x-dsh-skills-session"));
        if (policyMode === "selection") return setSkillSelection(root, String(b.name || ""), true, log);
        if (policyMode === "normal") return setSkillEnabledNormal(root, String(b.name || ""), true, log);
        return setSkillEnabled(root, String(b.name || ""), true, log);
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/disable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const policyMode = b.policyMode;
        if (policyMode !== undefined && policyMode !== "normal" && policyMode !== "selection") {
          return { ok: false, code: "error.policy.invalidMode", error: "无效的策略模式" };
        }
        const root = await requestRoot(String(b.root || "dsh"), scope?.projectCwds, req.headers.get("x-dsh-skills-session"));
        if (policyMode === "selection") return setSkillSelection(root, String(b.name || ""), false, log);
        if (policyMode === "normal") return setSkillEnabledNormal(root, String(b.name || ""), false, log);
        return setSkillEnabled(root, String(b.name || ""), false, log);
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/source-enable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const presetRoots = await getPresetRootsCached(ctx);
        return setSourceEnabled(String(b.root || ""), true, log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), presetRoots));
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/source-disable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const presetRoots = await getPresetRootsCached(ctx);
        return setSourceEnabled(String(b.root || ""), false, log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), presetRoots));
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/root-path`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b, scope) => setRootPath(String(b.key || ""), b.path === undefined ? null : b.path, scope ? { projectRoot: scope.projectRoot } : undefined), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/custom-source-add`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b, scope) => addCustomSources(Array.isArray(b.sources) ? b.sources : b, scope ? { projectRoot: scope.projectRoot } : undefined), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/custom-source-update`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b, scope) => updateCustomSource(String(b.id || ""), b, scope ? { projectRoot: scope.projectRoot } : undefined), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/custom-source-remove`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const id = String(b.id || "");
        if (scope) return removeCustomSource(id, { projectRoot: scope.projectRoot });
        const allowOrphan = await isOrphanProjectCustomSource(id, registeredWorkspacePaths(ctx));
        return removeCustomSource(id, allowOrphan ? { allowOrphan: true } : undefined);
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/custom-source-scan`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b, scope) => scanCustomSourceCandidates(b.path, scope ? { projectRoot: scope.projectRoot } : undefined)),
    },
    {
      path: `${API_PREFIX}/category-create`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => createCategory(String(b.root || ""), String(b.name || ""), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx)))),
    },
    {
      path: `${API_PREFIX}/category-rename`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => renameCategory(String(b.root || ""), String(b.id || ""), String(b.name || ""), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx)))),
    },
    {
      path: `${API_PREFIX}/category-delete`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => deleteCategory(String(b.root || ""), String(b.id || ""), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx)))),
    },
    {
      path: `${API_PREFIX}/category-assign`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => assignSkillCategory(String(b.root || ""), String(b.name || ""), String(b.category || ""), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx)))),
    },
    {
      path: `${API_PREFIX}/category-move`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => moveSkillInCategory(String(b.root || ""), String(b.name || ""), String(b.category || ""), b.targetName ? String(b.targetName) : undefined, b.position === undefined ? "before" : String(b.position), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx)))),
    },
    {
      path: `${API_PREFIX}/category-reorder`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const root = String(b.root || "");
        const options = scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx));
        if (b.direction) {
          return sortCategoriesByName(root, b.direction === "desc" ? "desc" : "asc", log, options);
        }
        return moveCategory(root, String(b.id || ""), b.targetId ? String(b.targetId) : undefined, b.position === "after" ? "after" : "before", log, options);
      }),
    },
    {
      path: `${API_PREFIX}/category-enable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => setCategoryEnabled(String(b.root || ""), String(b.category || ""), true, log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx))), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/category-disable`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => setCategoryEnabled(String(b.root || ""), String(b.category || ""), false, log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx))), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/skill-note`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => setSkillNote(String(b.root || ""), String(b.name || ""), String(b.note || ""), log, scopedOptions(scope, req.headers.get("x-dsh-skills-session"), await getPresetRootsCached(ctx))), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/delete`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const target = await workspaceTarget(b);
        if (target && "ok" in target && target.ok === false) return target;
        const root = target ? (target as { root: SkillRoot }).root : await requestRoot(String(b.root || "dsh"), scope?.projectCwds, req.headers.get("x-dsh-skills-session"));
        return repositories.trashSkill(root, String(b.name || ""));
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/trash-restore`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b, scope) => repositories.restoreTrash(String(b.id || ""), { ...(scope ?? {}), registeredWorkspaces: registeredWorkspacePaths(ctx) }), { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/trash-delete`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, (b) => repositories.permanentlyDeleteTrash(String(b.id || ""))),
    },
    {
      path: `${API_PREFIX}/detail`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b, scope) => {
        const presetRoots = await getPresetRootsCached(ctx);
        return skillDetail(String(b.root || "dsh"), String(b.name || ""), {
          ...(scope ? { ...scope, workspaceBound: true } : projectOptions(req.headers.get("x-dsh-skills-session"))),
          presetRoots,
        });
      }),
    },
    {
      path: `${API_PREFIX}/create`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b) => {
        const target = await workspaceTarget(b);
        if (target && "ok" in target && target.ok === false) return target;
        return createSkill(
          { name: b.name, description: b.description, body: b.body },
          log,
          { root: target ? (target as { root: SkillRoot }).root : await requestRoot(String(b.root || "dsh"), undefined, req.headers.get("x-dsh-skills-session")) },
        );
      }, { afterSuccess: afterWrite }),
    },
    {
      path: `${API_PREFIX}/import`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b) => {
        const target = await workspaceTarget(b);
        if (target && "ok" in target && target.ok === false) return target;
        const root = target ? (target as { root: SkillRoot }).root : await requestRoot(String(b.root || "dsh"), undefined, req.headers.get("x-dsh-skills-session"));
        return importSkill(String(b.source || ""), log, {
          conflict: b.conflict === "overwrite" ? "overwrite" : "skip",
          dryRun: b.dryRun === true,
          root,
        });
      }, { afterSuccess: (b) => { if (b.dryRun !== true) afterWrite(); } }),
    },
    {
      path: `${API_PREFIX}/upload`,
      methods: ["POST"],
      fetch: (req) => handlePost(req, async (b) => {
        const target = await workspaceTarget(b);
        if (target && "ok" in target && target.ok === false) return target;
        const root = target ? (target as { root: SkillRoot }).root : await requestRoot(String(b.root || "dsh"), undefined, req.headers.get("x-dsh-skills-session"));
        return importUploadedSkill({ name: b.name, entries: b.entries, zip: b.zip }, log, {
          conflict: b.conflict === "overwrite" ? "overwrite" : "skip",
          root,
        });
      }, { afterSuccess: afterWrite, maxBytes: MAX_UPLOAD_BODY_BYTES }),
    },
  ];

  let disposeWebServerFallback: (() => void) | undefined;

  const unregisterFallback = () => {
    if (disposeWebServerFallback) {
      try {
        disposeWebServerFallback();
      } catch {
        /* ignore */
      }
      disposeWebServerFallback = undefined;
    }
  };

  // 方案 A：优先官方标准 connection.fetch.register
  const registerConnectionRoutes = (connCtx: HostContext) => {
    if (!hasConnectionFetch(connCtx)) return () => {};
    const connection = safeGetService<HostContext["connection"]>(connCtx, "connection")!;

    // 官方 connection 服务一旦就绪，立即彻底注销 webServer 回退路由，消除 longest-prefix 压制
    unregisterFallback();

    const doRegister = () => {
      const disposers = routes.map((route) =>
        connection.fetch!.register({
          path: route.path,
          methods: route.methods,
          requestBody: route.requestBody ?? "buffered",
          fetch: route.fetch,
        })
      );
      return () => {
        for (const disposer of disposers) {
          try {
            disposer();
          } catch {
            /* ignore */
          }
        }
      };
    };

    const connEffect = safeGetMethod(connCtx, "effect");
    if (connEffect) {
      return connEffect(doRegister, "skills-manager: connection fetch routes");
    }
    return doRegister();
  };

  // 方案 B：轻量宿主（如 dsh-go）webServer 路由回退
  const registerWebServerFallback = (webCtx: HostContext) => {
    const webServer = safeGetService<HostContext["webServer"]>(webCtx, "webServer");
    if (!webServer?.register) return () => {};

    // 若 connection.fetch 已就绪，官方通道优先，绝不注册 webServer 回退路由
    if (hasConnectionFetch(ctx)) return () => {};

    const doRegister = () => {
      // 二次检查 connection.fetch
      if (hasConnectionFetch(ctx)) return () => {};

      const routeMap = new Map<string, ApiFetchRoute>();
      for (const r of routes) routeMap.set(r.path, r);

      let rawDisposer: (() => void) | undefined;
      try {
        rawDisposer = webServer.register({
          kind: "prefix",
          path: API_PREFIX,
          handler: async (req, res) => {
            // 惰性让位：若 connection 此时已就绪，立即注销自身回退路由并让位
            if (hasConnectionFetch(ctx)) {
              unregisterFallback();
              sendJsonResponse(res, 503, {
                ok: false,
                code: "error.proto.serviceUnavailable",
                error: "service transitioned to authenticated connection, please retry",
              });
              return;
            }

            // 安全守卫 1：校验 HTTP Host 头（防御 DNS Rebinding 攻击）
            const host = extractHostName(req.headers?.host as string | undefined);
            if (!host || !isLoopbackHost(host)) {
              sendJsonResponse(res, 403, { ok: false, code: "error.proto.forbidden", error: "forbidden host header" });
              return;
            }

            // 安全守卫 2：限制仅允许本机回环（Loopback）访问，彻底阻断远程外部调用
            const remote = extractHostName(req.socket?.remoteAddress);
            if (!remote || !isLoopbackHost(remote)) {
              sendJsonResponse(res, 403, { ok: false, code: "error.proto.forbidden", error: "forbidden remote access" });
              return;
            }

            // 安全守卫 3：如果存在 sec-fetch-site 且不为同源/无来源，拦截跨站调用
            const site = req.headers?.["sec-fetch-site"];
            const siteStr = Array.isArray(site) ? site[0] : site;
            if (siteStr !== undefined && siteStr !== "same-origin" && siteStr !== "none") {
              sendJsonResponse(res, 403, { ok: false, code: "error.proto.forbidden", error: "forbidden cross-origin request" });
              return;
            }

            // 路径校验与定位：支持根挂载及任意合法反向代理前缀（按路径段边界定位 API_PREFIX）
            const u = new URL(req.url!, "http://localhost");
            const path = u.pathname.replace(/\/+$/, "");
            let candidatePath = "";
            const idx = path.lastIndexOf(API_PREFIX);
            if (idx === 0) {
              candidatePath = path;
            } else if (idx > 0) {
              const prefix = path.slice(0, idx);
              // 反代前缀必须由合法路径段构成（以 / 开头，不含空段 // 或路径穿越 ..）
              if (prefix.startsWith("/") && !prefix.includes("//") && !prefix.split("/").includes("..")) {
                candidatePath = path.slice(idx);
              } else {
                sendJsonResponse(res, 404, { ok: false, code: "error.proto.notFound", error: `unknown action: ${path}` });
                return;
              }
            } else {
              sendJsonResponse(res, 404, { ok: false, code: "error.proto.notFound", error: `unknown action: ${path}` });
              return;
            }
            if (candidatePath !== API_PREFIX && !candidatePath.startsWith(`${API_PREFIX}/`)) {
              sendJsonResponse(res, 404, { ok: false, code: "error.proto.notFound", error: `unknown action: ${path}` });
              return;
            }

            const route = routeMap.get(candidatePath);
            if (!route) {
              sendJsonResponse(res, 404, { ok: false, code: "error.proto.notFound", error: `unknown action: ${path}` });
              return;
            }
            if (!route.methods.includes(req.method!)) {
              sendJsonResponse(res, 405, { ok: false, code: "error.proto.methodNotAllowed", error: `method not allowed: ${req.method}` });
              return;
            }

            // 请求体体量限制与中断监听
            const contentLength = req.headers?.["content-length"];
            if (contentLength && Number(contentLength) > MAX_BRIDGE_BODY_BYTES) {
              sendJsonResponse(res, 413, { ok: false, code: "error.proto.bodyTooLarge", error: "request body too large" });
              return;
            }

            const headers = new Headers();
            for (const [k, v] of Object.entries(req.headers || {})) {
              if (v !== undefined) {
                if (Array.isArray(v)) for (const item of v) headers.append(k, item as string);
                else headers.set(k, v as string);
              }
            }

            try {
              let bodyBuffer: Buffer | null = null;
              if (req.method !== "GET" && req.method !== "HEAD") {
                bodyBuffer = await new Promise<Buffer>((resolve, reject) => {
                  const chunks: Buffer[] = [];
                  let totalBytes = 0;
                  let settled = false;

                  const safeOff = (emitter: any, event: string, fn: (...args: any[]) => void) => {
                    try {
                      if (typeof emitter?.removeListener === "function") emitter.removeListener(event, fn);
                      else if (typeof emitter?.off === "function") emitter.off(event, fn);
                    } catch {
                      /* ignore */
                    }
                  };

                  const cleanup = () => {
                    safeOff(req, "data", onData);
                    safeOff(req, "end", onEnd);
                    safeOff(req, "error", onError);
                    safeOff(req, "aborted", onAbort);
                    safeOff(res, "close", onClose);
                  };

                  const onAbort = () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    const err: CodedError = new Error("request aborted");
                    err.statusCode = 400;
                    err.code = "error.proto.aborted";
                    reject(err);
                  };

                  const onClose = () => {
                    if (settled || res.writableEnded) return;
                    onAbort();
                  };

                  const onData = (chunk: Buffer) => {
                    if (settled) return;
                    totalBytes += chunk.length;
                    if (totalBytes > MAX_BRIDGE_BODY_BYTES) {
                      settled = true;
                      cleanup();
                      // 移除 data 监听器丢弃多余数据流，绝不调用 req.destroy() 以确保 413 响应完整送达客户端
                      const err: CodedError = new Error("request body too large");
                      err.statusCode = 413;
                      err.code = "error.proto.bodyTooLarge";
                      reject(err);
                      return;
                    }
                    chunks.push(chunk);
                  };

                  const onEnd = () => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    resolve(Buffer.concat(chunks));
                  };

                  const onError = (err: Error) => {
                    if (settled) return;
                    settled = true;
                    cleanup();
                    reject(err);
                  };

                  req.on("data", onData);
                  req.on("end", onEnd);
                  req.on("error", onError);
                  req.on("aborted", onAbort);
                  res.on("close", onClose);
                });
              }

              const fetchReq = new Request(u.toString(), {
                method: req.method,
                headers,
                body: bodyBuffer && bodyBuffer.length > 0 ? new Uint8Array(bodyBuffer) : undefined,
              });
              const response = await route.fetch(fetchReq);
              const responseBuf = Buffer.from(await response.arrayBuffer());
              if (!res.headersSent) {
                res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
                if (req.method === "HEAD") {
                  res.end();
                } else {
                  res.end(responseBuf);
                }
              }
            } catch (caught) {
              const e = caught as CodedError;
              if (e && e.code === "error.proto.aborted") {
                return;
              }
              if (res.headersSent) {
                try { res.end(); } catch {}
                return;
              }
              sendJsonResponse(res, Number.isInteger(e && e.statusCode) ? e.statusCode! : 500, {
                ok: false,
                ...(e && typeof e.code === "string" ? { code: e.code } : {}),
                ...(e && e.params && typeof e.params === "object" && !Array.isArray(e.params) ? { params: e.params } : {}),
                error: String(e && e.message ? e.message : e),
              });
            }
          },
        });
      } catch (err) {
        ctx.logger?.warn?.(`Skills Manager webServer route registration failed: ${err}`);
      }

      const disposer = () => {
        try {
          rawDisposer?.();
        } catch {
          /* ignore */
        }
      };
      disposeWebServerFallback = disposer;
      return disposer;
    };

    const webEffect = safeGetMethod(webCtx, "effect");
    if (webEffect) {
      return webEffect(doRegister, "skills-manager: webServer fallback route");
    }
    return doRegister();
  };

  let connectionDisposer: (() => void) | undefined;
  let webServerDisposer: (() => void) | undefined;

  if (hasConnectionFetch(ctx)) {
    // 官方 connection 服务已就绪：同步在当前上下文注册，错误立即向当前 plugin fiber 冒泡
    connectionDisposer = registerConnectionRoutes(ctx);
  } else {
    // connection 尚不可用：挂载轻量宿主（dsh-go 等）webServer 回退路由
    const hostInject = safeGetMethod(ctx, "inject");
    if (hostInject) {
      hostInject(["webServer"], (webScope: HostContext) => {
        webServerDisposer = registerWebServerFallback(webScope);
      });
      // 监听晚到的 connection 服务（消除启动顺序竞态）：一旦就绪立即注销 webServer 回退并接管
      hostInject(["connection"], (connScope: HostContext) => {
        if (hasConnectionFetch(connScope)) {
          connectionDisposer = registerConnectionRoutes(connScope);
        }
      });
    } else {
      if (safeGetService(ctx, "webServer")) {
        webServerDisposer = registerWebServerFallback(ctx);
      } else {
        ctx.logger?.warn?.("Skills Manager routes require authenticated connection.fetch or webServer");
      }
    }
  }

  return () => {
    abortLifetime();
    try { connectionDisposer?.(); } catch {}
    try { webServerDisposer?.(); } catch {}
    unregisterFallback();
  };
}

export { activeSessionCwds, apply, inject, name, notifyChatCatalog, registerAgentSkillProviders };

/** 请求体由各业务入口现有校验解析，此类型只声明路由转交的字段。 */
type RequestBody = CreateInput & UploadInput & SkillRequest & RepositoryInput & {root?: string; source?: string; conflict?: string; dryRun?: boolean; workspace?: unknown; enabled?: boolean; policyMode?: unknown; location?: string; category?: string; targetName?: string; targetId?: string; position?: "before" | "after"; direction?: "asc" | "desc"; catalog?: string; skillId?: string; owner?: string; slug?: string; path?: unknown; key?: string; id?: string; label?: unknown; group?: unknown; sources?: unknown[]; note?: string; version?: string; token?: string; overwrite?: boolean; rollback?: boolean};
