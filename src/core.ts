import type { EntryLocation, SkillRoot, RepositoryDestination, RootInput, Diagnostic, OperationError, CodedError, Log, DiscoveredEntry, SkillEntry, ParsedSkill, Scan, ManagerState, PolicyResult, Policy, SkillItem, ViewItem, RootView, SkillView, ScopeOptions, MutationOptions, RenameOptions, UploadInput, CreateInput, ImportCandidate, ImportPending, ImportConflict, ImportFailure, ImportResult } from "./types.js";
// dsh-skills-manager core —— 纯 Node 技能文件管理核心（仅 ZIP 解压使用 fflate，可独立单测）
//
// 覆盖 DSH 用户级与活动 Session 项目级技能根：
//   - 用户根目录：~/.dsh/skills 与常见 Agent 用户目录
//   - 项目根目录：DSH 可创建、回收；公共 Agent 与各应用目录支持本地策略启停，源文件只读
//   - 条目形态：<root>/<name>/SKILL.md（bundle）或 <root>/<name>.md（flat），只读来源递归发现，可写来源只扫一层；顶层目录链接只读列出
//   - 前端展示 name、description 与启停状态，不做格式检查或自动修复
//
// 所有函数返回普通结果对象，业务校验失败返回 { ok: false, error, code?, params? }；
// error 保持中文原文（兼容性红线），code 为点分小写业务错误码，params 供前端词典占位符替换；
// 系统异常（fs ENOENT 等）透传 String(e.message)，不加 code。
// 文件写入错误由路由返回给调用方。

import { homedir } from "node:os";
import { randomBytes } from "node:crypto";
import {
  join,
  basename,
  dirname,
  resolve,
  relative,
  isAbsolute,
  sep,
} from "node:path";
import { promises as fs, readFileSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { createHash, randomUUID } from "node:crypto";
import { unzipSync } from "fflate";
import { estimateTokens, truncateCatalogDescription } from "./token-count.js";
import {
  discoverReadonlyEntries,
  validDiscoveryName,
} from "./readonly-discovery.js";
import {
  collectPresetRoots,
  extractCustomSkillDirs,
} from "./preset-skills.js";

const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
// 项目来源集中定义，路径校验、策略身份和展示共用，避免新增目录只可见却不可加载。
// 两种作用域共用 Agent 顺序；兼容目录紧跟主目录，不扫描项目根的普通资源目录。
const EXTERNAL_SOURCE_ORDER = [
  "ccswitch", "codex", "claude", "gemini", "opencode", "cursor", "copilot",
  "windsurf", "windsurf-user", "trae", "trae-cn", "openclaw", "clawdbot",
  "roo", "codebuddy", "workbuddy", "qoder", "qoder-cn", "lingma", "antigravity",
];
// 自定义来源由用户在界面登记（roots.json 的 customSources）。key 统一带前缀，
// 与预设来源区分开，排序排到预设外部来源之后，避免插进既有顺序里改变界面分组。
export const CUSTOM_SOURCE_PREFIX = "custom:";
const CUSTOM_SOURCE_ID_RE = /^custom:[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const PROJECT_CUSTOM_SOURCE_PREFIX = "project-custom:";
const PROJECT_CUSTOM_SOURCE_ID_RE = /^project-custom:[a-f0-9]{16}:[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_CUSTOM_SOURCES = 32;
const PROJECT_CUSTOM_RANK_BASE = 350;
const MAX_CUSTOM_LABEL_LENGTH = 48;
/** 扫描产品总目录时向下探索的层数（0 = 只看总目录自身的 skills）。 */
const MAX_SOURCE_SCAN_DEPTH = 2;
const MAX_SOURCE_SCAN_CANDIDATES = 40;
export function isCustomSourceKey(key: string) {
  return typeof key === "string" && (key.startsWith(CUSTOM_SOURCE_PREFIX) || key.startsWith(PROJECT_CUSTOM_SOURCE_PREFIX));
}
export function isProjectCustomSourceKey(key: string) {
  return typeof key === "string" && PROJECT_CUSTOM_SOURCE_ID_RE.test(key);
}
function rankSources<T extends {key: string; native?: boolean; rank?: number; localeKey?: string}>(sources: T[], startRank: number) {
  const order = (root: T) => EXTERNAL_SOURCE_ORDER.indexOf(root.key);
  const external = sources.filter((root) => !root.native);
  const custom = external.filter((root) => isCustomSourceKey(root.key));
  const preset = external.filter((root) => !isCustomSourceKey(root.key));
  // 先逐项校验；单元素数组不会调用 sort 比较器，也不能漏过未登记来源。
  for (const root of preset) {
    if (order(root) < 0) throw new Error(`技能来源未登记到 EXTERNAL_SOURCE_ORDER: ${root.key}`);
  }
  preset.sort((a, b) => order(a) - order(b));
  const ranks = new Map<string, number>(preset.map((root, index) => [root.key, startRank + index * 10]));
  // 自定义来源不参与白名单校验，按登记顺序稳定排在预设来源之后。
  const customBase = startRank + preset.length * 10;
  custom.forEach((root, index) => ranks.set(root.key, customBase + index * 10));
  return sources.map((root) => ({ ...root, rank: root.native ? root.rank! : ranks.get(root.key)! }))
    .sort((a, b) => a.rank - b.rank);
}
const PROJECT_SOURCES = rankSources([
  { key: "dsh", directory: ".dsh", localeKey: "projectDsh", label: "Project DSH", rank: 100, mutable: true, native: true },
  { key: "agents", directory: ".agents", localeKey: "projectAgents", label: "Project Agent", rank: 200, native: true },
  // 保留原生项目 100/200；其余项目来源按统一 Agent 顺序生成 210–320。
  { key: "copilot", directory: ".github", localeKey: "copilot", label: "Copilot" },
  { key: "codex", directory: ".codex", localeKey: "codex", label: "Codex" },
  { key: "claude", directory: ".claude", localeKey: "claude", label: "Claude Code" },
  { key: "gemini", directory: ".gemini", localeKey: "gemini", label: "Gemini" },
  { key: "opencode", directory: ".opencode", localeKey: "opencode", label: "OpenCode" },
  { key: "cursor", directory: ".cursor", localeKey: "cursor", label: "Cursor" },
  { key: "windsurf", directory: ".windsurf", localeKey: "windsurf", label: "Windsurf" },
  { key: "trae", directory: ".trae", localeKey: "trae", label: "Trae" },
  { key: "trae-cn", directory: ".trae-cn", localeKey: "traeCn", label: "Trae CN" },
  { key: "roo", directory: ".roo", localeKey: "roo", label: "Roo" },
  { key: "codebuddy", directory: ".codebuddy", localeKey: "codebuddy", label: "CodeBuddy" },
  { key: "workbuddy", directory: ".workbuddy", localeKey: "workbuddy", label: "WorkBuddy" },
  // Qoder CN CLI 的项目技能也写在 .qoder/skills，与国际版 Qoder 共用。
  { key: "qoder", directory: ".qoder", localeKey: "qoder", label: "Qoder" },
  { key: "lingma", directory: ".lingma", localeKey: "lingma", label: "Qoder CN" },
], 210);
const PROJECT_ROOT_KEY_RE = new RegExp(
  `^project-(?:${[...PROJECT_SOURCES]
    .map((source) => source.key)
    .sort((left, right) => right.length - left.length)
    .join("|")}):[a-f0-9]{16}$`,
);
function isProjectRootKey(key: string) {
  return PROJECT_ROOT_KEY_RE.test(key) || PROJECT_CUSTOM_SOURCE_ID_RE.test(key);
}
function projectSourceDefinition(kind?: string) {
  return PROJECT_SOURCES.find((source) => `project-${source.key}` === kind);
}
const USER_DSH_POLICY_RANK = 399;
export function getBundledSkillRank(baseDir?: string): number {
  if (baseDir) {
    try {
      const req = createRequire(baseDir);
      const mod = req("@deepseek-ai/dsh-skill");
      if (mod && typeof mod.BUNDLED_SKILL_RANK === "number") {
        return mod.BUNDLED_SKILL_RANK;
      }
    } catch {}
  }
  try {
    const req = createRequire(import.meta.url);
    const mod = req("@deepseek-ai/dsh-skill");
    if (mod && typeof mod.BUNDLED_SKILL_RANK === "number") {
      return mod.BUNDLED_SKILL_RANK;
    }
  } catch {}
  return 600;
}
function userBundledPolicyRank(baseDir?: string): number {
  return getBundledSkillRank(baseDir) - 1;
}
const WINDOWS_DEVICE_NAME_RE =
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
const MAX_SOURCE_DEPTH = 64;
const MAX_ENTRY_NAME_LENGTH = 128;
const MAX_BROWSE_ENTRIES = 500;
const MAX_UPLOAD_ARCHIVE_BYTES = 32 << 20;
const MAX_UPLOAD_ENTRY_BYTES = 32 << 20;
const MAX_UPLOAD_TOTAL_BYTES = 64 << 20;
const MAX_UPLOAD_ENTRIES = 1000;
const MAX_UPLOAD_PATH_LENGTH = 512;
const TRANSIENT_RENAME_CODES = new Set(["EACCES", "EBUSY", "EPERM"]);

// ── 业务错误码 ────────────────────────────────────────────────────────────────

/** 构造带 code/params 的业务 Error，供导入链路 throw 后透传到失败明细。 */
function codedError(message: string, code: string, params?: Record<string, unknown>): CodedError {
  const error: CodedError = new Error(message);
  error.code = code;
  error.params = params;
  return error;
}

/** 把业务 Error 的 code/params 附加到失败明细；系统异常（ENOENT 等，非 error.* 前缀）保持原文。 */
function attachCode<T extends Diagnostic>(item: T, error: CodedError | null | undefined): T {
  if (error && typeof error.code === "string" && /^error\./.test(error.code))
    item.code = error.code;
  if (error && error.params) item.params = error.params;
  return item;
}

// ── 路径解析 ────────────────────────────────────────────────────────────────

export function resolveDshHome() {
  return process.env.DSH_HOME || join(homedir(), ".dsh");
}

export function resolveAgentsHome() {
  return process.env.DSH_AGENTS_HOME || join(homedir(), ".agents");
}

export const KNOWN_OFFICE_SKILL_NAMES = [
  "office",
  "office-docx",
  "office-pptx",
  "office-xlsx",
] as const;

export const OFFICIAL_OFFICE_SKILL_NAMES = KNOWN_OFFICE_SKILL_NAMES;

export function isOfficialOfficeSkillName(name: string): boolean {
  if ((KNOWN_OFFICE_SKILL_NAMES as readonly string[]).includes(name)) {
    return true;
  }
  // 前向兼容：允许官方后续新增的形如 office-xxx 的合法技能名称，
  // 但严格过滤掉测试注入/碰撞目录（如 collision-*、test-* 等）
  return /^office(-[a-z0-9]+)+$/i.test(name) && !/collision|temp|dummy|test/i.test(name);
}

export interface OfficeSkillsCandidateOptions {
  env?: Record<string, string | undefined>;
  argv?: string[];
  execPath?: string;
  resourcesPath?: string;
  platform?: NodeJS.Platform;
  homedir?: string;
  cwd?: string;
  resolveBase?: (id: string, base: string) => string | undefined;
}

let cachedOfficeSkillsDir: string | null | undefined;

export function clearOfficeSkillsDirCache(): void {
  cachedOfficeSkillsDir = undefined;
}

export function candidateOfficeSkillsDirs(options: OfficeSkillsCandidateOptions = {}): string[] {
  const env = options.env ?? process.env;
  if (env.DSH_OFFICE_SKILLS_DIR && env.DSH_OFFICE_SKILLS_DIR.trim()) {
    return [resolve(env.DSH_OFFICE_SKILLS_DIR.trim())];
  }
  const candidates: string[] = [];
  const platform = options.platform ?? process.platform;
  const execPath = options.execPath ?? process.execPath;
  const argv = options.argv ?? process.argv;
  const home = options.homedir ?? homedir();
  const cwd = options.cwd ?? process.cwd();

  const resolvePkg = (id: string, base: string): string | undefined => {
    if (options.resolveBase) {
      try {
        return options.resolveBase(id, base);
      } catch {
        return undefined;
      }
    }
    try {
      return createRequire(base).resolve(id);
    } catch {
      return undefined;
    }
  };

  const resourcesPath = options.resourcesPath ?? (process as { resourcesPath?: unknown }).resourcesPath;
  const isDesktopHost = typeof resourcesPath === "string" || (execPath && /dsh.*desktop|electron/i.test(execPath));

  // 1. 若当前运行在桌面端宿主（Electron），优先使用桌面端自身打包资源（resourcesPath）
  if (isDesktopHost && typeof resourcesPath === "string" && resourcesPath.trim()) {
    candidates.push(
      join(resourcesPath.trim(), "app.asar.unpacked", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      join(resourcesPath.trim(), "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
    );
  }

  // 2. 优先从当前启动入口（argv[1]）推导，精准对齐运行中的宿主环境
  if (argv && argv[1]) {
    try {
      const entryPath = resolve(argv[1]);
      const pkg = resolvePkg("@deepseek-ai/dsh-skill-office/package.json", entryPath);
      if (pkg) candidates.push(join(dirname(pkg), "assets"));
      const dshPkg = resolvePkg("@deepseek-ai/dsh/package.json", entryPath);
      if (dshPkg) candidates.push(join(dirname(dshPkg), "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"));
    } catch {}
  }

  // 3. 当前 Node 环境的全局 node_modules（基于 execPath）
  if (execPath) {
    const nodeDir = dirname(execPath);
    if (platform === "win32") {
      candidates.push(
        join(nodeDir, "node_global", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(nodeDir, "node_global", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(nodeDir, "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(nodeDir, "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      );
      if (env.APPDATA) {
        candidates.push(
          join(env.APPDATA, "npm", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
          join(env.APPDATA, "npm", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        );
      }
    } else if (platform === "darwin") {
      candidates.push(
        join(nodeDir, "..", "lib", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(nodeDir, "..", "lib", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        "/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-skill-office/assets",
        "/opt/homebrew/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-skill-office/assets",
      );
    } else {
      candidates.push(
        join(nodeDir, "..", "lib", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(nodeDir, "..", "lib", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        "/usr/local/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-skill-office/assets",
        "/usr/lib/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-skill-office/assets",
      );
    }
  }

  // 4. 非桌面宿主下如果存在 resourcesPath（备用候选）
  if (!isDesktopHost && typeof resourcesPath === "string" && resourcesPath.trim()) {
    candidates.push(
      join(resourcesPath.trim(), "app.asar.unpacked", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      join(resourcesPath.trim(), "app.asar", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
    );
  }

  // 5. 本地代码上下文（import.meta.url 与当前工作目录 package.json）
  const metaPkg = resolvePkg("@deepseek-ai/dsh-skill-office/package.json", import.meta.url);
  if (metaPkg) candidates.push(join(dirname(metaPkg), "assets"));
  const cwdPkg = resolvePkg("@deepseek-ai/dsh-skill-office/package.json", resolve(cwd, "package.json"));
  if (cwdPkg) candidates.push(join(dirname(cwdPkg), "assets"));

  // 6. Profile 目录（严格防穿透：过滤由于软链串味到桌面端旧副本的路径）
  const tryProfileBase = (profilePkgPath: string) => {
    const pkg = resolvePkg("@deepseek-ai/dsh-skill-office/package.json", profilePkgPath);
    if (pkg) {
      if (isDesktopHost || !/dsh.*desktop|dsh-runtime/i.test(pkg)) {
        candidates.push(join(dirname(pkg), "assets"));
      }
    }
    const dshPkg = resolvePkg("@deepseek-ai/dsh/package.json", profilePkgPath);
    if (dshPkg) {
      if (isDesktopHost || !/dsh.*desktop|dsh-runtime/i.test(dshPkg)) {
        candidates.push(join(dirname(dshPkg), "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"));
      }
    }
  };
  tryProfileBase(join(home, ".dsh", "profiles", "web", "package.json"));
  tryProfileBase(join(home, ".dsh", "profiles", "desktop", "package.json"));

  // 7. 桌面端应用常驻路径兜底（仅在桌面宿主环境下作为兜底，非桌面宿主严禁跨宿主探测）
  if (isDesktopHost) {
    if (platform === "win32") {
      candidates.push(
        join(home, "AppData", "Roaming", "DSH Codex Desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(home, "AppData", "Roaming", "deepseek-harness-desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      );
    } else if (platform === "darwin") {
      candidates.push(
        join(home, "Library", "Application Support", "DSH Codex Desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(home, "Library", "Application Support", "deepseek-harness-desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      );
    } else {
      candidates.push(
        join(home, ".config", "DSH Codex Desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
        join(home, ".config", "deepseek-harness-desktop", "dsh-runtime", "node_modules", "@deepseek-ai", "dsh", "node_modules", "@deepseek-ai", "dsh-skill-office", "assets"),
      );
    }
  }

  return Array.from(new Set(candidates));
}

export function resolveOfficeSkillsDir(options?: OfficeSkillsCandidateOptions): string | undefined {
  const isDefault = !options || Object.keys(options).length === 0;
  if (isDefault) {
    if (process.env.DSH_OFFICE_SKILLS_DIR && process.env.DSH_OFFICE_SKILLS_DIR.trim()) {
      return resolve(process.env.DSH_OFFICE_SKILLS_DIR.trim());
    }
    if (cachedOfficeSkillsDir !== undefined) {
      if (cachedOfficeSkillsDir === null) return undefined;
      if (existsSync(cachedOfficeSkillsDir)) return cachedOfficeSkillsDir;
    }
  }

  const candidates = candidateOfficeSkillsDirs(options);
  for (const c of candidates) {
    try {
      if (existsSync(c) && statSync(c).isDirectory()) {
        const resolved = resolve(c);
        if (isDefault) cachedOfficeSkillsDir = resolved;
        return resolved;
      }
    } catch {}
  }

  if (isDefault) cachedOfficeSkillsDir = null;
  return undefined;
}

/**
 * DSH 及常见 Agent 的用户级技能目录。
 *
 * rank 与官方 filesystem provider 的用户级优先级衔接：DSH=400、Agents=500。
 * manager provider 以 450 接管公共 Agents（仍低于 DSH），其余来源依次排在其后。
 */
export function userRoots(): SkillRoot[] {
  // rank 由 rankSources 统一分配，定义里只声明可写字段，避免每新增来源都要手写优先级。
  const roots: (Omit<SkillRoot, "rank"> & { rank?: number })[] = [
    {
      key: "dsh",
      path: join(resolveDshHome(), "skills"),
      label: "DSH",
      mutable: true,
      toggleable: true,
      native: true,
      rank: 400,
    },
  ];

  const officeDir = resolveOfficeSkillsDir();
  if (officeDir) {
    roots.push({
      key: "dsh-office",
      localeKey: "dshOffice",
      path: officeDir,
      label: "官方 Office",
      mutable: false,
      toggleable: true,
      native: true,
      rank: getBundledSkillRank(officeDir),
    });
  }

  roots.push(
    {
      key: "agents",
      path: join(resolveAgentsHome(), "skills"),
      label: "公共 Agent",
      mutable: true,
      toggleable: true,
      native: true,
      rank: 450,
    },
    {
      key: "ccswitch",
      path: join(homedir(), ".cc-switch", "skills"),
      label: "CC Switch",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "codex",
      path: join(
        process.env.DSH_CODEX_HOME || join(homedir(), ".codex"),
        "skills",
      ),
      label: "Codex",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "claude",
      path: join(
        process.env.DSH_CLAUDE_HOME || join(homedir(), ".claude"),
        "skills",
      ),
      label: "Claude Code",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "gemini",
      path: join(
        process.env.DSH_GEMINI_HOME || join(homedir(), ".gemini"),
        "skills",
      ),
      label: "Gemini",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "opencode",
      path: join(
        process.env.DSH_OPENCODE_HOME || join(homedir(), ".config", "opencode"),
        "skills",
      ),
      label: "OpenCode",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "cursor",
      path: join(
        process.env.DSH_CURSOR_HOME || join(homedir(), ".cursor"),
        "skills",
      ),
      label: "Cursor",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "copilot",
      path: join(process.env.DSH_COPILOT_HOME || join(homedir(), ".copilot"), "skills"),
      label: "Copilot",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "windsurf",
      path: join(
        process.env.DSH_WINDSURF_HOME || join(homedir(), ".codeium", "windsurf"),
        "skills",
      ),
      label: "Windsurf",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "windsurf-user",
      localeKey: "windsurfUser",
      path: join(
        process.env.DSH_WINDSURF_USER_HOME || join(homedir(), ".windsurf"),
        "skills",
      ),
      label: "Windsurf 主目录",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "trae",
      path: join(process.env.DSH_TRAE_HOME || join(homedir(), ".trae"), "skills"),
      label: "Trae",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "trae-cn",
      localeKey: "traeCn",
      path: join(
        process.env.DSH_TRAE_CN_HOME || join(homedir(), ".trae-cn"),
        "skills",
      ),
      label: "Trae 国内版",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "openclaw",
      path: join(
        process.env.DSH_OPENCLAW_HOME || join(homedir(), ".openclaw"),
        "skills",
      ),
      label: "OpenClaw",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "clawdbot",
      path: join(
        process.env.DSH_CLAWDBOT_HOME || join(homedir(), ".clawdbot"),
        "skills",
      ),
      label: "OpenClaw 旧目录",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "roo",
      path: join(process.env.DSH_ROO_HOME || join(homedir(), ".roo"), "skills"),
      label: "Roo",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "codebuddy",
      path: join(
        process.env.DSH_CODEBUDDY_HOME || join(homedir(), ".codebuddy"),
        "skills",
      ),
      label: "CodeBuddy",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "workbuddy",
      localeKey: "workbuddy",
      path: join(
        process.env.DSH_WORKBUDDY_HOME || join(homedir(), ".workbuddy"),
        "skills",
      ),
      label: "WorkBuddy",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "qoder",
      localeKey: "qoder",
      path: join(process.env.DSH_QODER_HOME || join(homedir(), ".qoder"), "skills"),
      label: "Qoder",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "qoder-cn",
      localeKey: "qoderCn",
      path: join(
        process.env.DSH_QODER_CN_HOME || join(homedir(), ".qoder-cn"),
        "skills",
      ),
      label: "Qoder CN CLI",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "lingma",
      localeKey: "lingma",
      path: join(process.env.DSH_LINGMA_HOME || join(homedir(), ".lingma"), "skills"),
      label: "Qoder CN",
      mutable: false,
      toggleable: true,
      native: false,
    },
    {
      key: "antigravity",
      localeKey: "antigravity",
      path: join(
        process.env.DSH_ANTIGRAVITY_HOME || join(homedir(), ".gemini", "config"),
        "skills",
      ),
      label: "Google Antigravity",
      mutable: false,
      toggleable: true,
      native: false,
    }
  );
  const overrides = loadRootPathConfig().paths;
  for (const root of roots) {
    const override = overrides[root.key];
    if (!override) continue;
    root.defaultPath = root.path;
    root.path = override;
  }
  // 用户登记的自定义来源：只读扫描，和预设外部来源同构，但目录与显示名由用户自己给。
  for (const custom of loadRootPathConfig().customSources) {
    roots.push({
      key: custom.id,
      path: custom.path,
      label: custom.label,
      ...(custom.group ? { group: custom.group } : {}),
      mutable: false,
      toggleable: true,
      native: false,
      custom: true,
    });
  }
  return rankSources(roots, 500);
}

function projectIdentity(path: string) {
  const canonical = pathIdentity(path);
  return createHash("sha256").update(canonical).digest("hex").slice(0, 16);
}

async function nearestProjectRoot(cwd: string) {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  let start;
  try {
    start = await fs.realpath(resolve(cwd));
    if (!(await fs.stat(start)).isDirectory()) return { unavailable: true, cwd, code: "ENOTDIR" };
  } catch (caught) {
    const error = caught as CodedError;
    return { unavailable: true, cwd, code: (error && typeof error === "object" && typeof error.code === "string" ? error.code : undefined) || "UNAVAILABLE" };
  }
  let current = start;
  for (;;) {
    try {
      await fs.lstat(join(current, ".git"));
      return { root: current, cwd: start };
    } catch {
      /* 继续向上查找最近的项目根 */
    }
    const parent = dirname(current);
    // 与宿主一致：无 Git 标记时使用已校验的会话 cwd。
    if (parent === current) return { root: start, cwd: start };
    current = parent;
  }
}

async function projectSourceSafe(definition: SkillRoot) {
  // 只读来源与工作区自定义来源允许目录链接，但重叠来源会绕过用户根的停用策略。
  if (definition.custom && definition.kind === "project-custom") {
    return !(await overlapsUserSkillRoot(definition.path));
  }
  const source = projectSourceDefinition(definition.kind);
  if (!source) return false;
  if (!source.mutable)
    return !(await overlapsUserSkillRoot(definition.path));
  const container = join(
    definition.projectRoot!,
    source.directory,
  );
  for (const path of [container, definition.path]) {
    const st = await lstatOrNull(path);
    if (st && (!st.isDirectory() || st.isSymbolicLink())) return false;
  }
  return !(await overlapsUserSkillRoot(definition.path));
}

/**
 * 从活动 Session cwd 推导项目技能根。只接受宿主上可解析的绝对目录，
 * 同一项目的多个 Session 会折叠到同一组稳定 key，避免跨 workspace 合并同名技能。
 */
export async function projectRoots(
  projectCwds: string[] = [],
  diagnostics?: Diagnostic[],
  options?: { includeSelectionRoots?: boolean; policyResult?: PolicyResult },
): Promise<SkillRoot[]> {
  const projects = new Map<string, {root: string; cwds: Set<string>}>();
  for (const cwd of Array.isArray(projectCwds) ? projectCwds : []) {
    const found = await nearestProjectRoot(cwd);
    if (!found || !found.root) {
      if (
        found &&
        found.unavailable &&
        Array.isArray(diagnostics) &&
        typeof cwd === "string" &&
        isAbsolute(cwd)
      ) {
        const warningCode = found.code === "ENOENT" || found.code === "ENOTDIR"
          ? "warning.project.missing"
          : found.code === "EACCES" || found.code === "EPERM"
            ? "warning.project.unreadable"
            : "warning.project.unavailable";
        const warningError = warningCode === "warning.project.missing"
          ? `工作区目录不存在，可能已被移动或删除：${cwd}`
          : warningCode === "warning.project.unreadable"
            ? `无权限读取工作区目录：${cwd}（${found.code}）`
            : `无法从宿主读取活动工作区，项目技能未显示：${cwd}`;
        diagnostics.push({
          code: warningCode,
          params: { path: cwd, ...(found.code ? { code: found.code } : {}) },
          error: warningError,
        });
      }
      continue;
    }
    const identity = pathIdentity(found.root);
    const existing = projects.get(identity) || {
      root: found.root,
      cwds: new Set<string>(),
    };
    existing.cwds.add(found.cwd);
    projects.set(identity, existing);
  }
  const roots = [];
  const selectionPolicy = options?.includeSelectionRoots
    ? (options.policyResult ?? (await readManagerState()))
    : undefined;
  for (const project of [...projects.values()].sort((a, b) =>
    a.root.localeCompare(b.root),
  )) {
    const id = projectIdentity(project.root);
    const common = {
      mutable: false,
      toggleable: false,
      native: true,
      scope: "project",
      projectRoot: project.root,
      projectName: basename(project.root) || project.root,
      workspaceCwds: [...project.cwds].sort(),
    };
    const candidates = PROJECT_SOURCES.map((source) => ({
      ...common,
      key: `project-${source.key}:${id}`,
      kind: `project-${source.key}`,
      localeKey: source.localeKey,
      path: join(project.root, source.directory, "skills"),
      label: source.label,
      rank: source.rank,
      mutable: source.mutable === true,
      native: source.native === true,
      toggleable: true,
    }));
    for (const candidate of candidates) {
      if (
        candidate.kind !== "project-dsh" &&
        !(await lstatOrNull(candidate.path)) &&
        !(selectionPolicy && activeSelectionSet(selectionPolicy, candidate).size > 0)
      )
        continue;
      if (await projectSourceSafe(candidate)) roots.push(candidate);
    }
    const projectCustom = loadRootPathConfig().projectCustomSources.filter(
      (item) => pathIdentity(item.projectRoot) === pathIdentity(project.root),
    );
    for (let index = 0; index < projectCustom.length; index++) {
      const custom = projectCustom[index];
      const candidate: SkillRoot = {
        ...common,
        key: custom.id,
        kind: "project-custom",
        path: custom.path,
        label: custom.label,
        ...(custom.group ? { group: custom.group } : {}),
        rank: PROJECT_CUSTOM_RANK_BASE + index,
        mutable: false,
        native: false,
        custom: true,
        toggleable: true,
      };
      if (await projectSourceSafe(candidate)) roots.push(candidate);
    }
  }
  return roots;
}

/** 工作区路径比较：与项目根同一套规范化，Windows 下不区分大小写。 */
function sameWorkspace(a: string, b: string) {
  return pathIdentity(a) === pathIdentity(b);
}

export function createWorkspaceIndex(registered?: string[], hooks?: { onBuild?: () => void }) {
  let pending: Promise<Array<{ root: SkillRoot } | OperationError>> | undefined;
  return {
    registered,
    load() {
      if (!pending) {
        hooks?.onBuild?.();
        pending = indexRegisteredWorkspaces(registered);
      }
      return pending;
    },
  };
}

export async function indexRegisteredWorkspaces(registered?: string[]): Promise<Array<{ root: SkillRoot } | OperationError>> {
  const list = Array.isArray(registered) ? registered.filter((item): item is string => typeof item === "string") : [];
  const indexed: Array<{ root: SkillRoot } | OperationError> = [];
  for (const workspace of list) indexed.push(await resolveWorkspaceTarget(workspace, list));
  return indexed;
}

/**
 * 按安装记录里保存的项目根重新解析可写根。记录只保存路径，不代表授权：
 * 每次更新、回滚、卸载都要重新核对链接与重叠，路径失效时明确失败而不是回退到别处。
 * 批量调用可传入同一次请求里已经解析好的登记索引，避免每个记录都重走全部工作区。
 */
export async function projectRootForRecord(projectRoot: unknown, registered?: string[], indexed?: Array<{ root: SkillRoot } | OperationError>): Promise<{ root: SkillRoot } | OperationError> {
  if (typeof projectRoot !== "string" || !isAbsolute(projectRoot))
    return { ok: false, error: "安装记录中的工作区路径无效", code: "error.workspace.unavailable", params: { path: typeof projectRoot === "string" ? projectRoot : "" } };
  const saved = await nearestProjectRoot(projectRoot);
  if (!saved?.root || !sameWorkspace(saved.root, projectRoot))
    return { ok: false, error: `工作区目录不可用: ${projectRoot}`, code: "error.workspace.unavailable", params: { path: projectRoot, ...(saved?.code ? { code: saved.code } : {}) } };
  for (const target of indexed ?? await indexRegisteredWorkspaces(registered)) {
    if ("root" in target && sameWorkspace(target.root.projectRoot!, projectRoot)) return target;
  }
  return { ok: false, error: "请选择已登记的工作区", code: "error.workspace.unregistered" };
}

/**
 * 把「已登记工作区」解析成可写的项目 DSH 根。
 * - 路径必须出现在宿主登记列表里；列表缺失或为空一律拒绝，不信任前端传来的路径。
 * - 项目根沿用 projectRoots 的规则：最近 Git 根，没有则用该目录。
 * - 只开放 .dsh/skills，沿用链接与用户目录重叠检查；解析本身不创建目录。
 */
export async function resolveWorkspaceTarget(
  workspace: unknown,
  registered: unknown,
): Promise<{ root: SkillRoot } | OperationError> {
  const unregistered: OperationError = {
    ok: false,
    error: "请选择已登记的工作区",
    code: "error.workspace.unregistered",
  };
  if (typeof workspace !== "string" || !workspace.trim() || !isAbsolute(workspace.trim())) return unregistered;
  const requested = workspace.trim();
  const list = Array.isArray(registered)
    ? registered.filter((item): item is string => typeof item === "string" && isAbsolute(item))
    : [];
  if (!list.some((item) => sameWorkspace(item, requested))) return unregistered;
  const found = await nearestProjectRoot(requested);
  if (!found || !found.root)
    return {
      ok: false,
      error: `工作区目录不可用: ${requested}`,
      code: "error.workspace.unavailable",
      params: { path: requested, ...(found?.code ? { code: found.code } : {}) },
    };
  const source = PROJECT_SOURCES.find((item) => item.key === "dsh")!;
  const root: SkillRoot = {
    key: `project-dsh:${projectIdentity(found.root)}`,
    kind: "project-dsh",
    scope: "project",
    localeKey: source.localeKey,
    label: source.label,
    rank: source.rank,
    mutable: true,
    native: true,
    toggleable: true,
    path: join(found.root, source.directory, "skills"),
    projectRoot: found.root,
    projectName: basename(found.root) || found.root,
    workspaceCwds: [found.cwd],
  };
  const checked = await checkedWritableRootDefinition(root);
  if (!checked) return unregistered;
  if (checked.ok === false) return checked;
  return { root: checked as SkillRoot };
}

export function managerHomePath() {
  return join(resolveDshHome(), "skills-manager");
}

export function managerStatePath() {
  return join(managerHomePath(), "state.json");
}

export function trashRootPath() {
  return join(managerHomePath(), "trash");
}

export function logPath() {
  return join(resolveDshHome(), "dsh-skills-manager.log");
}

// ── 外部来源目录覆盖 ────────────────────────────────────────────────────────

const ROOTS_CONFIG_VERSION = 1;
const MAX_ROOT_PATH_LENGTH = 1024;
/**
 * 只有外部只读来源允许改写目录。DSH / 公共 Agent 是宿主的扫描路径，
 * 单独改这里会出现「写进去却读不到」，要搬迁请用 DSH_HOME / DSH_AGENTS_HOME。
 */
const OVERRIDABLE_ROOT_KEYS = new Set(EXTERNAL_SOURCE_ORDER);

interface CustomSourceConfig {
  id: string;
  label: string;
  path: string;
  group?: string;
}
interface ProjectCustomSourceConfig extends CustomSourceConfig {
  projectRoot: string;
}
interface RootPathConfig {
  paths: Record<string, string>;
  customSources: CustomSourceConfig[];
  projectCustomSources: ProjectCustomSourceConfig[];
  warnings: Diagnostic[];
}

/** roots.json 读取一次后常驻内存；写入时同步替换，手工改文件需重启 DSH。 */
let rootPathConfig: RootPathConfig | null = null;

/** 覆盖配置的位置，与 state.json、trash 同级。 */
export function rootPathConfigPath() {
  return join(managerHomePath(), "roots.json");
}

function rootPathError(
  code: string,
  message: string,
  params: Record<string, unknown> = {},
): OperationError {
  return { ok: false, code, params, error: message };
}

function corruptRootPathConfig(file: string, reason: string): RootPathConfig {
  return {
    paths: {},
    customSources: [],
    projectCustomSources: [],
    warnings: [
      {
        code: "warning.rootPath.corrupt",
        params: { path: file },
        error: `${reason}，已使用默认目录: ${file}`,
      },
    ],
  };
}

/** 显示名 → 稳定的 ASCII slug；中文等非 ASCII 名称退化为 source，靠后缀去重。 */
function customSourceSlug(label: string) {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return slug || "source";
}

function normalizeCustomLabel(value: unknown) {
  const label = typeof value === "string" ? value.trim() : "";
  return label && label.length <= MAX_CUSTOM_LABEL_LENGTH ? label : "";
}

/** 逐条解析 customSources：非法条目只跳过自己，不影响路径覆盖与其它自定义来源。 */
function parseCustomSources(value: unknown, warnings: Diagnostic[]): CustomSourceConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    warnings.push({
      code: "warning.rootPath.invalid",
      params: { path: "customSources" },
      error: "自定义来源配置必须是数组，已忽略: customSources",
    });
    return [];
  }
  const accepted: CustomSourceConfig[] = [];
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const entry of value.slice(0, MAX_CUSTOM_SOURCES)) {
    const record = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : null;
    const id = record && typeof record.id === "string" ? record.id.trim() : "";
    const label = record ? normalizeCustomLabel(record.label) : "";
    const requested = record && typeof record.path === "string" ? record.path.trim() : "";
    const group = record && typeof record.group === "string" ? normalizeCustomLabel(record.group) : "";
    const identity = requested && isAbsolute(requested) ? pathIdentity(requested) : "";
    if (
      !record || !CUSTOM_SOURCE_ID_RE.test(id) || !label || !requested ||
      !isAbsolute(requested) || requested.length > MAX_ROOT_PATH_LENGTH ||
      ids.has(id) || paths.has(identity)
    ) {
      const key = id || (record && typeof record.id === "string" ? record.id : "customSources");
      warnings.push({
        code: "warning.rootPath.invalid",
        params: { path: key },
        error: `自定义来源配置项无效，已忽略: ${key}`,
      });
      continue;
    }
    ids.add(id);
    paths.add(identity);
    accepted.push({ id, label, path: resolve(requested), ...(group ? { group } : {}) });
  }
  return accepted;
}

/** 逐条解析 projectCustomSources：绑定所属 projectRoot，单工作区最多 MAX_CUSTOM_SOURCES 条。 */
function parseProjectCustomSources(value: unknown, warnings: Diagnostic[]): ProjectCustomSourceConfig[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    warnings.push({
      code: "warning.rootPath.invalid",
      params: { path: "projectCustomSources" },
      error: "工作区自定义来源配置必须是数组，已忽略: projectCustomSources",
    });
    return [];
  }
  const accepted: ProjectCustomSourceConfig[] = [];
  const ids = new Set<string>();
  const countsByProject = new Map<string, number>();
  const pathsByProject = new Map<string, Set<string>>();
  for (const entry of value) {
    const record = entry && typeof entry === "object" && !Array.isArray(entry) ? (entry as Record<string, unknown>) : null;
    const id = record && typeof record.id === "string" ? record.id.trim() : "";
    const label = record ? normalizeCustomLabel(record.label) : "";
    const requested = record && typeof record.path === "string" ? record.path.trim() : "";
    const projectRootRaw = record && typeof record.projectRoot === "string" ? record.projectRoot.trim() : "";
    const group = record && typeof record.group === "string" ? normalizeCustomLabel(record.group) : "";
    const projectRoot = projectRootRaw && isAbsolute(projectRootRaw) ? resolve(projectRootRaw) : "";
    const projectKey = projectRoot ? pathIdentity(projectRoot) : "";
    const count = projectKey ? (countsByProject.get(projectKey) ?? 0) : 0;
    const seenPaths = projectKey ? (pathsByProject.get(projectKey) ?? new Set<string>()) : new Set<string>();
    const identity = requested && isAbsolute(requested) ? pathIdentity(requested) : "";
    const expectedPrefix = projectRoot ? `${PROJECT_CUSTOM_SOURCE_PREFIX}${projectIdentity(projectRoot)}:` : "";
    if (
      !record || !PROJECT_CUSTOM_SOURCE_ID_RE.test(id) || !label || !requested || !projectRoot ||
      !id.startsWith(expectedPrefix) || !isAbsolute(requested) || requested.length > MAX_ROOT_PATH_LENGTH ||
      projectRoot.length > MAX_ROOT_PATH_LENGTH || ids.has(id) || seenPaths.has(identity) || count >= MAX_CUSTOM_SOURCES
    ) {
      const key = id || (record && typeof record.id === "string" ? record.id : "projectCustomSources");
      warnings.push({
        code: "warning.rootPath.invalid",
        params: { path: key },
        error: `工作区自定义来源配置项无效，已忽略: ${key}`,
      });
      continue;
    }
    ids.add(id);
    seenPaths.add(identity);
    pathsByProject.set(projectKey, seenPaths);
    countsByProject.set(projectKey, count + 1);
    accepted.push({ id, projectRoot, label, path: resolve(requested), ...(group ? { group } : {}) });
  }
  return accepted;
}

/** 逐条忽略损坏或非法的配置项，不影响其它来源，也不触发 state.json 的 fail-closed。 */
function readRootPathConfigFile(): RootPathConfig {
  const file = rootPathConfigPath();
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch (caught) {
    const error = caught as CodedError;
    if (error && error.code === "ENOENT") return { paths: {}, customSources: [], projectCustomSources: [], warnings: [] };
    return corruptRootPathConfig(file, "技能目录配置不可读");
  }
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return corruptRootPathConfig(file, "技能目录配置不是合法 JSON");
  }
  const paths =
    document && typeof document === "object" && !Array.isArray(document)
      ? (document as { paths?: unknown }).paths
      : undefined;
  if (!paths || typeof paths !== "object" || Array.isArray(paths))
    return corruptRootPathConfig(file, "技能目录配置缺少 paths 对象");
  const accepted: Record<string, string> = {};
  const warnings: Diagnostic[] = [];
  for (const [key, value] of Object.entries(paths as Record<string, unknown>)) {
    const requested = typeof value === "string" ? value.trim() : "";
    // 未登记来源和非绝对路径都只跳过这一条，其它来源的覆盖照常生效。
    if (!OVERRIDABLE_ROOT_KEYS.has(key) || !requested || !isAbsolute(requested)) {
      warnings.push({
        code: "warning.rootPath.invalid",
        params: { path: key },
        error: `技能目录配置项无效，已忽略: ${key}`,
      });
      continue;
    }
    accepted[key] = resolve(requested);
  }
  const customSources = parseCustomSources(
    document && typeof document === "object" && !Array.isArray(document)
      ? (document as { customSources?: unknown }).customSources
      : undefined,
    warnings,
  );
  const projectCustomSources = parseProjectCustomSources(
    document && typeof document === "object" && !Array.isArray(document)
      ? (document as { projectCustomSources?: unknown }).projectCustomSources
      : undefined,
    warnings,
  );
  return { paths: accepted, customSources, projectCustomSources, warnings };
}

function loadRootPathConfig(): RootPathConfig {
  if (!rootPathConfig) rootPathConfig = readRootPathConfigFile();
  return rootPathConfig;
}

/** 重新读取 roots.json；供测试与「手工改文件后重启」的等价入口使用。 */
export function reloadRootPathOverrides() {
  rootPathConfig = null;
  return loadRootPathConfig();
}

/**
 * 原子写入 roots.json。路径覆盖与自定义来源共用同一个文件，写一次同步全部段落，
 * 避免两次写入之间留下半套配置；写入失败时不改动内存里的旧配置。
 */
async function writeRootPathConfig(
  config: RootPathConfig,
  next: { paths?: Record<string, string>; customSources?: CustomSourceConfig[]; projectCustomSources?: ProjectCustomSourceConfig[] },
) {
  const paths = Object.fromEntries(
    Object.entries(next.paths ?? config.paths).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
  const customSources = next.customSources ?? config.customSources;
  const projectCustomSources = next.projectCustomSources ?? config.projectCustomSources;
  await fs.mkdir(managerHomePath(), { recursive: true });
  await writeFileAtomically(
    rootPathConfigPath(),
    `${JSON.stringify({
      version: ROOTS_CONFIG_VERSION,
      paths,
      customSources,
      ...(projectCustomSources.length ? { projectCustomSources } : {}),
    }, null, 2)}\n`,
  );
  config.paths = paths;
  config.customSources = customSources;
  config.projectCustomSources = projectCustomSources;
  config.warnings = [];
}

async function writeRootPathOverrides(
  config: RootPathConfig,
  key: string,
  value: string | null,
) {
  const paths = { ...config.paths };
  if (value === null) delete paths[key];
  else paths[key] = value;
  await writeRootPathConfig(config, { paths });
}

async function resolveProjectRootOption(projectRootInput?: unknown): Promise<{ ok: true; projectRoot: string } | OperationError | null> {
  if (projectRootInput === undefined) return null;
  const raw = typeof projectRootInput === "string" ? projectRootInput.trim() : "";
  if (!raw || !isAbsolute(raw)) {
    return rootPathError("error.workspace.unregistered", "请选择已登记的工作区");
  }
  const found = await nearestProjectRoot(raw);
  if (!found?.root) {
    return rootPathError("error.workspace.unavailable", `工作区目录不可用: ${raw}`, {
      path: raw,
      ...(found?.code ? { code: found.code } : {}),
    });
  }
  return { ok: true, projectRoot: found.root };
}

async function overlapsProjectSkillRoot(
  candidatePath: string,
  projectRoot: string,
  excludeKey?: string,
) {
  const candidate = await comparisonPath(candidatePath);
  for (const other of await projectRoots([projectRoot])) {
    if (other.key === excludeKey) continue;
    const otherPath = await comparisonPath(other.path);
    if (
      isSameOrDescendant(candidate, otherPath) ||
      isSameOrDescendant(otherPath, candidate)
    )
      return other;
  }
  return null;
}

/** 只读来源目录的共用校验：绝对路径（或工作区相对路径）、长度、存在、是目录、不与状态目录或其它来源重叠。 */
async function validateSourceRootPath(
  requested: string,
  options: { excludeKey?: string; projectRoot?: string } = {},
): Promise<{ ok: true; path: string } | OperationError> {
  if (!requested) {
    return options.projectRoot
      ? rootPathError("error.rootPath.invalid", `技能目录无效: ${requested}`, { path: requested })
      : rootPathError("error.rootPath.absolute", `技能目录必须是绝对路径: ${requested}`, { path: requested });
  }
  const target = options.projectRoot && !isAbsolute(requested)
    ? resolve(options.projectRoot, requested)
    : requested;
  if (!isAbsolute(target))
    return rootPathError(
      "error.rootPath.absolute",
      `技能目录必须是绝对路径: ${requested}`,
      { path: requested },
    );
  if (target.length > MAX_ROOT_PATH_LENGTH)
    return rootPathError(
      "error.rootPath.tooLong",
      `技能目录路径超过 ${MAX_ROOT_PATH_LENGTH} 个字符: ${target}`,
      { path: target },
    );
  let info;
  try {
    info = await fs.stat(target);
  } catch {
    return rootPathError(
      "error.rootPath.notFound",
      `技能目录不存在: ${target}`,
      { path: target },
    );
  }
  if (!info.isDirectory())
    return rootPathError(
      "error.rootPath.notDirectory",
      `技能目录不是文件夹: ${target}`,
      { path: target },
    );
  const candidate = await comparisonPath(target);
  const managerHome = await comparisonPath(managerHomePath());
  if (
    isSameOrDescendant(managerHome, candidate) ||
    isSameOrDescendant(candidate, managerHome)
  )
    return rootPathError(
      "error.rootPath.reserved",
      `技能目录不能与技能管理器的状态目录重叠: ${target}`,
      { path: target },
    );
  // 覆盖后的路径也要参与重叠判断，否则两个来源可以指向同一棵树而绕过去重与停用策略。
  for (const other of userRoots()) {
    if (other.key === options.excludeKey) continue;
    const otherPath = await comparisonPath(other.path);
    if (
      isSameOrDescendant(candidate, otherPath) ||
      isSameOrDescendant(otherPath, candidate)
    )
      return rootPathError(
        "error.rootPath.overlap",
        `技能目录不能与其它技能来源重叠: ${other.path}`,
        { path: target },
      );
  }
  if (options.projectRoot) {
    const projectOverlap = await overlapsProjectSkillRoot(target, options.projectRoot, options.excludeKey);
    if (projectOverlap) {
      return rootPathError(
        "error.rootPath.overlap",
        `技能目录不能与其它技能来源重叠: ${projectOverlap.path}`,
        { path: target },
      );
    }
  }
  return { ok: true, path: resolve(target) };
}

/**
 * 改写或恢复某个外部来源的技能目录。
 * 只校验「读哪里」，不移动、不创建任何目录；保存后由调用方触发目录缓存失效。
 */
export async function setRootPath(
  key: unknown,
  value: unknown,
  options?: { projectRoot?: string },
): Promise<
  | { ok: true; root: { key: string; path: string; defaultPath?: string } }
  | OperationError
> {
  const rootKey = typeof key === "string" ? key.trim() : "";
  if (rootKey && isProjectCustomSourceKey(rootKey)) {
    const scoped = await resolveProjectRootOption(options?.projectRoot);
    if (scoped && "ok" in scoped && scoped.ok === false) return scoped;
    if (!scoped) {
      return rootPathError(
        "error.customSource.unknown",
        `未登记的自定义来源: ${rootKey}`,
        { root: rootKey },
      );
    }
    const existing = loadRootPathConfig().projectCustomSources.find(
      (item) => item.id === rootKey && pathIdentity(item.projectRoot) === pathIdentity(scoped.projectRoot),
    );
    if (!existing) {
      return rootPathError(
        "error.customSource.unknown",
        `未登记的自定义来源: ${rootKey}`,
        { root: rootKey },
      );
    }
    if (
      value === null ||
      value === undefined ||
      (typeof value === "string" && value.trim() === "")
    ) {
      const removed = await removeCustomSource(rootKey, { projectRoot: scoped.projectRoot });
      if (removed.ok === false) return removed;
      return { ok: true, root: { key: rootKey, path: existing.path } };
    }
    const updated = await updateCustomSource(rootKey, { path: value }, { projectRoot: scoped.projectRoot });
    if (updated.ok === false) return updated;
    return { ok: true, root: { key: rootKey, path: updated.source.path } };
  }
  const current = userRoots().find((root) => root.key === rootKey);
  // 自定义来源的目录存在 customSources 段：恢复默认等价于移除登记，避免留下空目录来源。
  if (rootKey && isCustomSourceKey(rootKey)) {
    if (!current)
      return rootPathError(
        "error.rootPath.unsupported",
        `该技能来源不支持修改目录: ${rootKey}`,
        { root: rootKey },
      );
    if (
      value === null ||
      value === undefined ||
      (typeof value === "string" && value.trim() === "")
    ) {
      const removed = await removeCustomSource(rootKey);
      if (removed.ok === false) return removed;
      return { ok: true, root: { key: rootKey, path: current.path } };
    }
    const updated = await updateCustomSource(rootKey, { path: value });
    if (updated.ok === false) return updated;
    return { ok: true, root: { key: rootKey, path: updated.source.path } };
  }
  // OVERRIDABLE_ROOT_KEYS 只含外部只读来源，DSH / 公共 Agent / 项目来源都天然被排除。
  if (!rootKey || !current || !OVERRIDABLE_ROOT_KEYS.has(rootKey))
    return rootPathError(
      "error.rootPath.unsupported",
      `该技能来源不支持修改目录: ${rootKey || "(空)"}`,
      { root: rootKey || "(empty)" },
    );
  const config = loadRootPathConfig();
  const defaultPath = current.defaultPath || current.path;
  // null / 空字符串 / 与默认值相同都表示恢复默认，避免把默认值写成一条显式覆盖。
  if (
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
  ) {
    await writeRootPathOverrides(config, rootKey, null);
    if (pathIdentity(current.path) !== pathIdentity(defaultPath)) {
      await cleanupSourceSelection(rootKey);
    }
    return { ok: true, root: { key: rootKey, path: defaultPath } };
  }
  if (typeof value !== "string")
    return rootPathError(
      "error.rootPath.invalid",
      `技能目录必须是文本路径: ${String(value)}`,
      { path: String(value) },
    );
  const requested = value.trim();
  if (pathIdentity(requested) === pathIdentity(defaultPath)) {
    await writeRootPathOverrides(config, rootKey, null);
    if (pathIdentity(current.path) !== pathIdentity(defaultPath)) {
      await cleanupSourceSelection(rootKey);
    }
    return { ok: true, root: { key: rootKey, path: defaultPath } };
  }
  const checked = await validateSourceRootPath(requested, { excludeKey: rootKey });
  if (checked.ok === false) return checked;
  await writeRootPathOverrides(config, rootKey, checked.path);
  if (pathIdentity(current.path) !== pathIdentity(checked.path)) {
    await cleanupSourceSelection(rootKey);
  }
  return { ok: true, root: { key: rootKey, path: checked.path, defaultPath } };
}

// ── 自定义来源登记 ──────────────────────────────────────────────────────────

function nextCustomSourceId(label: string, taken: Set<string>, prefix = CUSTOM_SOURCE_PREFIX) {
  const base = prefix + customSourceSlug(label);
  if (!taken.has(base)) return base;
  for (let index = 2; index <= MAX_CUSTOM_SOURCES + 1; index++) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return "";
}

async function cleanupSourceSelection(id: string) {
  // 更改来源目录成功后清理旧目录绑定的按需选择；fail-closed，不可写时不覆写 state.json。
  try {
    const stateCheck = await readManagerState();
    if (stateCheck.writable === false) return;
    const raw = await fs.readFile(managerStatePath(), "utf8");
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed) &&
      parsed.sourceSelections &&
      typeof parsed.sourceSelections === "object" &&
      !Array.isArray(parsed.sourceSelections) &&
      Object.prototype.hasOwnProperty.call(parsed.sourceSelections, id)
    ) {
      delete parsed.sourceSelections[id];
      if (Object.keys(parsed.sourceSelections).length === 0) {
        delete parsed.sourceSelections;
      }
      await writeFileAtomically(managerStatePath(), `${JSON.stringify(parsed, null, 2)}\n`);
    }
  } catch (caught) {
    // 容错处理：不阻断目录修改主操作，但记录非 ENOENT 异常，避免静默吞错。
    const error = caught as CodedError;
    if (error?.code === "ENOENT") return;
    console.warn(
      `[dsh-skills-manager] 清理来源按需选择失败 (${id}): ${error?.code || error?.message || String(caught)}`,
    );
  }
}

async function cleanupRemovedSourceState(id: string) {
  // 同步清理 state.json 原文档中该自定义来源的策略、分类与自定义备注，避免留下孤立数据。
  // 严格遵守 fail-closed 写门：若 state.json 存在但 schema 不可信（writable === false），不覆写用户文件。
  // 注意：不能直接用 readManagerState().state 写回，因为 normalize 会在解析前过滤掉非活跃来源。
  try {
    const stateCheck = await readManagerState();
    if (stateCheck.writable === false) return;
    const raw = await fs.readFile(managerStatePath(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      let dirty = false;
      for (const field of ["sources", "disabledSkills", "enabledSkills", "sourceSelections", "customNotes", "categories", "categoryMembers", "categoryOrder"] as const) {
        if (parsed[field] && typeof parsed[field] === "object" && !Array.isArray(parsed[field]) && Object.prototype.hasOwnProperty.call(parsed[field], id)) {
          delete parsed[field][id];
          if (field === "sourceSelections" && Object.keys(parsed[field]).length === 0) {
            delete parsed[field];
          }
          dirty = true;
        }
      }
      if (dirty) {
        await writeFileAtomically(managerStatePath(), `${JSON.stringify(parsed, null, 2)}\n`);
      }
    }
  } catch (caught) {
    // 容错处理：不阻断来源移除主操作，但记录非 ENOENT 异常，避免静默吞错。
    const error = caught as CodedError;
    if (error?.code === "ENOENT") return;
    console.warn(
      `[dsh-skills-manager] 清理已移除来源状态失败 (${id}): ${error?.code || error?.message || String(caught)}`,
    );
  }
}

/**
 * 登记一个或多个自定义来源（单目录或扫描结果）。
 * 目录必须已存在且不与现有来源重叠；重复目录是幂等的，不会加出第二份。
 */
export async function addCustomSources(input: unknown, options?: { projectRoot?: string }) {
  const scoped = await resolveProjectRootOption(options?.projectRoot);
  if (scoped && "ok" in scoped && scoped.ok === false) return scoped;
  const projectRoot = scoped ? scoped.projectRoot : undefined;
  const config = loadRootPathConfig();
  const list = Array.isArray(input) ? input : [input];
  if (!list.length)
    return rootPathError("error.customSource.empty", "没有要添加的技能来源", {});
  if (projectRoot) {
    const projectKey = pathIdentity(projectRoot);
    const idPrefix = `${PROJECT_CUSTOM_SOURCE_PREFIX}${projectIdentity(projectRoot)}:`;
    const otherProjects = config.projectCustomSources.filter((item) => pathIdentity(item.projectRoot) !== projectKey);
    const scopedExisting = config.projectCustomSources.filter((item) => pathIdentity(item.projectRoot) === projectKey);
    const taken = new Set(scopedExisting.map((item) => item.id));
    const next = [...scopedExisting];
    const added: ProjectCustomSourceConfig[] = [];
    for (const entry of list) {
      if (next.length >= MAX_CUSTOM_SOURCES)
        return rootPathError(
          "error.customSource.limit",
          `自定义来源数量已达上限 ${MAX_CUSTOM_SOURCES} 个`,
          { limit: MAX_CUSTOM_SOURCES },
        );
      const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
      const requested = record && typeof record.path === "string" ? record.path.trim() : "";
      const candidateInput = requested ? (isAbsolute(requested) ? requested : resolve(projectRoot, requested)) : "";
      if (
        candidateInput &&
        next.some((item) => pathIdentity(item.path) === pathIdentity(candidateInput))
      )
        continue;
      const checked = await validateSourceRootPath(requested, { projectRoot });
      if (checked.ok === false) return checked;
      if (next.some((item) => pathIdentity(item.path) === pathIdentity(checked.path)))
        continue;
      const dirName = basename(checked.path);
      const parentDir = dirname(checked.path);
      const fallbackLabel =
        dirName.toLowerCase() === "skills" &&
        parentDir !== checked.path &&
        pathIdentity(parentDir) !== projectKey
          ? basename(parentDir) || dirName
          : dirName;
      const label = (record && normalizeCustomLabel(record.label)) || fallbackLabel;
      if (!label)
        return rootPathError(
          "error.customSource.label",
          `自定义来源必须有显示名: ${checked.path}`,
          { path: checked.path },
        );
      const id = nextCustomSourceId(label, taken, idPrefix);
      if (!id)
        return rootPathError(
          "error.customSource.limit",
          `自定义来源数量已达上限 ${MAX_CUSTOM_SOURCES} 个`,
          { limit: MAX_CUSTOM_SOURCES },
        );
      taken.add(id);
      const group = record ? normalizeCustomLabel(record.group) : "";
      const source: ProjectCustomSourceConfig = {
        id,
        projectRoot,
        label,
        path: checked.path,
        ...(group ? { group } : {}),
      };
      next.push(source);
      added.push(source);
    }
    if (added.length) await writeRootPathConfig(config, { projectCustomSources: [...otherProjects, ...next] });
    return { ok: true as const, added };
  }
  const taken = new Set(userRoots().map((root) => root.key));
  const next = [...config.customSources];
  const added: CustomSourceConfig[] = [];
  for (const entry of list) {
    if (next.length >= MAX_CUSTOM_SOURCES)
      return rootPathError(
        "error.customSource.limit",
        `自定义来源数量已达上限 ${MAX_CUSTOM_SOURCES} 个`,
        { limit: MAX_CUSTOM_SOURCES },
      );
    const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : null;
    const requested = record && typeof record.path === "string" ? record.path.trim() : "";
    // 同一个目录重复登记是幂等的：先按 identity 跳过，否则会被自己的来源判成重叠。
    if (
      requested &&
      isAbsolute(requested) &&
      next.some((item) => pathIdentity(item.path) === pathIdentity(requested))
    )
      continue;
    const checked = await validateSourceRootPath(requested);
    if (checked.ok === false) return checked;
    const label = (record && normalizeCustomLabel(record.label)) || basename(checked.path);
    if (!label)
      return rootPathError(
        "error.customSource.label",
        `自定义来源必须有显示名: ${checked.path}`,
        { path: checked.path },
      );
    if (next.some((item) => pathIdentity(item.path) === pathIdentity(checked.path)))
      continue;
    const id = nextCustomSourceId(label, taken);
    if (!id)
      return rootPathError(
        "error.customSource.limit",
        `自定义来源数量已达上限 ${MAX_CUSTOM_SOURCES} 个`,
        { limit: MAX_CUSTOM_SOURCES },
      );
    taken.add(id);
    const group = record ? normalizeCustomLabel(record.group) : "";
    const source: CustomSourceConfig = {
      id,
      label,
      path: checked.path,
      ...(group ? { group } : {}),
    };
    next.push(source);
    added.push(source);
  }
  if (added.length) await writeRootPathConfig(config, { customSources: next });
  return { ok: true as const, added };
}

/** 改写自定义来源的显示名或目录；只动登记信息，不碰任何文件。 */
export async function updateCustomSource(key: unknown, patch: unknown, options?: { projectRoot?: string }) {
  const id = typeof key === "string" ? key.trim() : "";
  const scoped = await resolveProjectRootOption(options?.projectRoot);
  if (scoped && "ok" in scoped && scoped.ok === false) return scoped;
  const config = loadRootPathConfig();
  if (scoped || isProjectCustomSourceKey(id)) {
    const projectRoot = scoped?.projectRoot;
    const index = projectRoot
      ? config.projectCustomSources.findIndex(
          (item) => item.id === id && pathIdentity(item.projectRoot) === pathIdentity(projectRoot),
        )
      : -1;
    if (!projectRoot || !PROJECT_CUSTOM_SOURCE_ID_RE.test(id) || index < 0)
      return rootPathError(
        "error.customSource.unknown",
        `未登记的自定义来源: ${id || "(空)"}`,
        { root: id },
      );
    const record = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};
    const current = config.projectCustomSources[index];
    const label = record.label === undefined ? current.label : normalizeCustomLabel(record.label);
    if (!label)
      return rootPathError(
        "error.customSource.label",
        `自定义来源必须有显示名: ${String(record.label)}`,
        { path: String(record.label) },
      );
    let path = current.path;
    if (record.path !== undefined) {
      const requested = typeof record.path === "string" ? record.path.trim() : "";
      const checked = await validateSourceRootPath(requested, { excludeKey: id, projectRoot });
      if (checked.ok === false) return checked;
      path = checked.path;
    }
    const group =
      record.group === undefined ? current.group : normalizeCustomLabel(record.group) || undefined;
    const source: ProjectCustomSourceConfig = { id, projectRoot: current.projectRoot, label, path, ...(group ? { group } : {}) };
    const next = config.projectCustomSources.map((item, position) =>
      position === index ? source : item,
    );
    await writeRootPathConfig(config, { projectCustomSources: next });
    if (pathIdentity(current.path) !== pathIdentity(path)) {
      await cleanupSourceSelection(id);
    }
    return { ok: true as const, source };
  }
  const index = config.customSources.findIndex((item) => item.id === id);
  if (!CUSTOM_SOURCE_ID_RE.test(id) || index < 0)
    return rootPathError(
      "error.customSource.unknown",
      `未登记的自定义来源: ${id || "(空)"}`,
      { root: id },
    );
  const record = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};
  const current = config.customSources[index];
  const label = record.label === undefined ? current.label : normalizeCustomLabel(record.label);
  if (!label)
    return rootPathError(
      "error.customSource.label",
      `自定义来源必须有显示名: ${String(record.label)}`,
      { path: String(record.label) },
    );
  let path = current.path;
  if (record.path !== undefined) {
    const requested = typeof record.path === "string" ? record.path.trim() : "";
    const checked = await validateSourceRootPath(requested, { excludeKey: id });
    if (checked.ok === false) return checked;
    path = checked.path;
  }
  const group =
    record.group === undefined ? current.group : normalizeCustomLabel(record.group) || undefined;
  const source: CustomSourceConfig = { id, label, path, ...(group ? { group } : {}) };
  const next = config.customSources.map((item, position) =>
    position === index ? source : item,
  );
  await writeRootPathConfig(config, { customSources: next });
  if (pathIdentity(current.path) !== pathIdentity(path)) {
    await cleanupSourceSelection(id);
  }
  return { ok: true as const, source };
}

/** 移除登记；技能文件保持原样，面板只是不再扫描这个目录。 */
export async function removeCustomSource(key: unknown, options?: { projectRoot?: string; allowOrphan?: boolean }) {
  const id = typeof key === "string" ? key.trim() : "";
  const scoped = await resolveProjectRootOption(options?.projectRoot);
  if (scoped && "ok" in scoped && scoped.ok === false) return scoped;
  const config = loadRootPathConfig();
  if (scoped || isProjectCustomSourceKey(id)) {
    const projectRoot = scoped?.projectRoot;
    const matchesTarget = (item: ProjectCustomSourceConfig) =>
      item.id === id && (projectRoot ? pathIdentity(item.projectRoot) === pathIdentity(projectRoot) : options?.allowOrphan === true);
    if (
      !PROJECT_CUSTOM_SOURCE_ID_RE.test(id) ||
      (!projectRoot && options?.allowOrphan !== true) ||
      !config.projectCustomSources.some(matchesTarget)
    )
      return rootPathError(
        "error.customSource.unknown",
        `未登记的自定义来源: ${id || "(空)"}`,
        { root: id },
      );
    await writeRootPathConfig(config, {
      projectCustomSources: config.projectCustomSources.filter((item) => !matchesTarget(item)),
    });
    await cleanupRemovedSourceState(id);
    return { ok: true as const, removed: id };
  }
  if (!config.customSources.some((item) => item.id === id))
    return rootPathError(
      "error.customSource.unknown",
      `未登记的自定义来源: ${id || "(空)"}`,
      { root: id },
    );
  await writeRootPathConfig(config, {
    customSources: config.customSources.filter((item) => item.id !== id),
  });
  await cleanupRemovedSourceState(id);
  return { ok: true as const, removed: id };
}

/**
 * 在一个总目录下找「技能汇总目录」，只向下探索 MAX_SOURCE_SCAN_DEPTH 层。
 * 返回的候选只描述现状，登记动作仍由用户确认后调用 addCustomSources。
 */
async function collectSkillDirectories(root: string, options: { includeDotDirs?: boolean } = {}) {
  const found: { path: string; depth: number; segments: string[] }[] = [];
  async function walk(directory: string, depth: number, segments: string[]) {
    if (found.length >= MAX_SOURCE_SCAN_CANDIDATES) return;
    const skillsDir = join(directory, "skills");
    if ((await lstatOrNull(skillsDir))?.isDirectory())
      found.push({ path: skillsDir, depth, segments });
    if (depth >= MAX_SOURCE_SCAN_DEPTH) return;
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= MAX_SOURCE_SCAN_CANDIDATES) return;
      if (!entry.isDirectory()) continue;
      // 跳过 Git 元数据、依赖目录与 skills 自身；全局模式额外跳过隐藏目录，工作区模式放行 .xxxx 定制目录。
      if (
        entry.name === ".git" ||
        entry.name === "skills" ||
        entry.name === "node_modules" ||
        (!options.includeDotDirs && entry.name.startsWith("."))
      )
        continue;
      await walk(join(directory, entry.name), depth + 1, segments.concat(entry.name));
    }
  }
  await walk(root, 0, []);
  return found;
}

/** 扫描候选来源：显示名默认取目录名，总目录名作为分组，界面上就能看到产品名而不是「非标」。 */
export async function scanCustomSourceCandidates(inputPath: unknown, options?: { projectRoot?: string }) {
  const scoped = await resolveProjectRootOption(options?.projectRoot);
  if (scoped && "ok" in scoped && scoped.ok === false) return scoped;
  const projectRoot = scoped ? scoped.projectRoot : undefined;
  const requestedRaw = typeof inputPath === "string" ? inputPath.trim() : "";
  if (!requestedRaw) {
    return projectRoot
      ? rootPathError("error.rootPath.invalid", `技能目录无效: ${requestedRaw}`, { path: requestedRaw })
      : rootPathError("error.rootPath.absolute", `技能目录必须是绝对路径: ${requestedRaw || "(空)"}`, { path: requestedRaw });
  }
  const requested = projectRoot && !isAbsolute(requestedRaw) ? resolve(projectRoot, requestedRaw) : requestedRaw;
  if (!isAbsolute(requested))
    return rootPathError(
      "error.rootPath.absolute",
      `技能目录必须是绝对路径: ${requestedRaw || "(空)"}`,
      { path: requestedRaw },
    );
  if (requested.length > MAX_ROOT_PATH_LENGTH)
    return rootPathError(
      "error.rootPath.tooLong",
      `技能目录路径超过 ${MAX_ROOT_PATH_LENGTH} 个字符: ${requested}`,
      { path: requested },
    );
  let info;
  try {
    info = await fs.stat(requested);
  } catch {
    return rootPathError(
      "error.rootPath.notFound",
      `技能目录不存在: ${requested}`,
      { path: requested },
    );
  }
  if (!info.isDirectory())
    return rootPathError(
      "error.rootPath.notDirectory",
      `技能目录不是文件夹: ${requested}`,
      { path: requested },
    );
  const root = resolve(requested);
  const product = basename(root) || root;
  const registered = projectRoot
    ? new Set(
        loadRootPathConfig().projectCustomSources
          .filter((item) => pathIdentity(item.projectRoot) === pathIdentity(projectRoot))
          .map((item) => pathIdentity(item.path)),
      )
    : new Set(userRoots().map((item) => pathIdentity(item.path)));
  const managerHome = await comparisonPath(managerHomePath());
  const candidates = [];
  for (const item of await collectSkillDirectories(root, { includeDotDirs: Boolean(projectRoot) })) {
    const skills = await discoverReadonlyEntries(item.path);
    const isRegistered = registered.has(pathIdentity(item.path));
    const candidateComp = await comparisonPath(item.path);
    const reserved = isSameOrDescendant(managerHome, candidateComp) || isSameOrDescendant(candidateComp, managerHome);
    const projectConflict = projectRoot && !isRegistered
      ? Boolean(await overlapsProjectSkillRoot(item.path, projectRoot))
      : false;
    const label =
      projectRoot && pathIdentity(root) === pathIdentity(projectRoot) && item.segments.length > 0
        ? item.segments.join(" / ")
        : item.depth === 0
          ? product
          : [product].concat(item.segments).join(" / ");
    candidates.push({
      path: item.path,
      label,
      group: product,
      depth: item.depth,
      skillCount: skills.entries.length,
      // 与已有来源重叠的候选仍然列出来，但界面要禁止登记，否则会绕过停用策略。
      conflict: reserved || (await overlapsUserSkillRoot(item.path)) || projectConflict,
      registered: isRegistered,
    });
  }
  return { ok: true as const, root, candidates };
}

/**
 * 识别未与任何当前可用工作区对齐的工作区自定义来源（例如原工作区已被删除、改名或取消登记）。
 */
export async function findOrphanProjectCustomSources(
  registeredWorkspaces?: string[],
  extraProjectRoots: string[] = [],
): Promise<ProjectCustomSourceConfig[]> {
  if (!Array.isArray(registeredWorkspaces)) return [];
  const configured = loadRootPathConfig().projectCustomSources;
  if (!configured.length) return [];
  const activeRoots = new Set<string>(extraProjectRoots.filter(Boolean).map((root) => pathIdentity(root)));
  for (const ws of registeredWorkspaces) {
    if (typeof ws !== "string" || !isAbsolute(ws)) continue;
    const found = await nearestProjectRoot(ws);
    if (found?.root) activeRoots.add(pathIdentity(found.root));
  }
  return configured
    .filter((item) => !activeRoots.has(pathIdentity(item.projectRoot)))
    .map((item) => ({ ...item }));
}

export async function isOrphanProjectCustomSource(id: string, registeredWorkspaces?: string[]) {
  if (!Array.isArray(registeredWorkspaces) || !isProjectCustomSourceKey(id)) return false;
  const orphans = await findOrphanProjectCustomSources(registeredWorkspaces);
  return orphans.some((item) => item.id === id);
}

/**
 * 为前端内嵌目录选择器列出一个本机目录层级。
 * 允许显示指向真实目录的符号链接或 Windows junction（自动过滤断链与文件链接）；选择后的导入仍由 importSkill 做完整安全校验。
 */
export async function browseDirectories(inputPath: string) {
  const requested = String(inputPath == null ? "" : inputPath).trim();
  const target = requested === "" ? homedir() : requested;
  if (!isAbsolute(target)) {
    return {
      ok: false,
      error: `目录路径必须是绝对路径: ${target}`,
      code: "error.browse.absolute",
      params: { path: target },
    };
  }

  let canonical;
  let directory;
  try {
    canonical = await fs.realpath(target);
    directory = await fs.stat(canonical);
  } catch (caught) { const error = caught as CodedError;
    return {
      ok: false,
      error: `无法读取目录: ${target}`,
      code: "error.browse.unreadable",
      params: {
        path: target,
        error: String(error && error.message ? error.message : error),
      },
    };
  }
  if (!directory.isDirectory()) {
    return {
      ok: false,
      error: `不是目录: ${target}`,
      code: "error.browse.notDirectory",
      params: { path: target },
    };
  }

  const entries = [];
  let truncated = false;
  try {
    const items = await fs.readdir(canonical, { withFileTypes: true });
    for (const item of items) {
      // 目录选择器允许指向真实目录的符号链接或 Windows junction，自动过滤断链与文件链接。
      if (!item.isDirectory() && !item.isSymbolicLink()) continue;
      const childPath = join(canonical, item.name);
      const childStat = await statOrNull(childPath);
      if (!childStat || !childStat.isDirectory())
        continue;
      if (entries.length >= MAX_BROWSE_ENTRIES) {
        truncated = true;
        break;
      }
      entries.push({
        name: item.name,
        path: childPath,
        hidden: item.name.startsWith("."),
      });
    }
  } catch (caught) { const error = caught as CodedError;
    return {
      ok: false,
      error: `无法读取目录: ${canonical}`,
      code: "error.browse.unreadable",
      params: {
        path: canonical,
        error: String(error && error.message ? error.message : error),
      },
    };
  }
  entries.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      sensitivity: "base",
      numeric: true,
    }),
  );

  const crumbs = [];
  let cursor = canonical;
  for (;;) {
    const parent = dirname(cursor);
    crumbs.unshift({
      name: parent === cursor ? cursor : basename(cursor),
      path: cursor,
      hidden: false,
    });
    if (parent === cursor) break;
    cursor = parent;
  }
  return { path: canonical, home: homedir(), crumbs, entries, truncated };
}

function dshRootPath() {
  return userRoots().find((root) => root.key === "dsh")!.path;
}

const READONLY_ACTION_ZH: Record<string, string> = {
  create: "创建",
  import: "导入",
  upload: "上传",
  delete: "删除",
  restore: "恢复",
  toggle: "启用或停用",
};

/** 只读来源的拒绝结果；action 为可翻译语义值（toggle/delete/create/restore/import/upload）。 */
function readonlyError(action: string): OperationError {
  const actionLabel = READONLY_ACTION_ZH[action] || "启用或停用";
  return {
    ok: false,
    code: "error.root.readonly",
    params: { action },
    error: `该技能来源不允许${actionLabel}`,
  };
}

function rootDefinition(root: RootInput): SkillRoot | null {
  if (root && typeof root === "object" && typeof root.key === "string")
    return root;
  if (typeof root !== "string") return null;
  const resolved = resolve(root);
  return userRoots().find((item) => resolve(item.path) === resolved) || null;
}

function rootByKey(key: string): SkillRoot | null | undefined {
  return userRoots().find((item) => item.key === key) || null;
}

/** 只允许用户 DSH、Shared Agent，或由活动 Session 推导出的项目 DSH 根参与文件写入。 */
function writableRootDefinition(root: RootInput) {
  const definition = rootDefinition(root);
  // Shared Agent 统一开放管理，但仍必须是当前配置的规范目录。
  if (definition?.key === "agents") {
    const canonical = rootByKey("agents");
    return canonical && resolve(definition.path) === resolve(canonical.path)
      ? canonical
      : null;
  }
  if (!definition || definition.mutable !== true) return null;
  if (definition.key === "dsh")
    return resolve(definition.path) === resolve(dshRootPath())
      ? rootByKey("dsh")
      : null;
  // 自定义预设模式：必须是自定义的、mutable 为 true 的预设来源
  if (definition.kind === "preset" && definition.native === false) {
    return isAbsolute(definition.path) ? definition : null;
  }
  if (
    definition.scope !== "project" ||
    definition.kind !== "project-dsh" ||
    typeof definition.projectRoot !== "string" ||
    !isAbsolute(definition.projectRoot!) ||
    definition.key !==
      `project-dsh:${projectIdentity(definition.projectRoot!)}` ||
    resolve(definition.path) !==
      resolve(join(definition.projectRoot!, ".dsh", "skills"))
  )
    return null;
  return definition;
}

/** 用户级写入及安装目标允许追到真实目录的软链/junction；断链、循环或非目录链接拒绝。 */
async function checkedUserRootAncestors(definition: SkillRoot): Promise<SkillRoot | OperationError> {
  for (let path = resolve(definition.path); ; path = dirname(path)) {
    const st = await lstatOrNull(path);
    if (st) {
      const targetStat = await statOrNull(path);
      if (!targetStat || !targetStat.isDirectory())
        return { ok: false, error: `技能目录不安全，拒绝写入: ${path}`, code: "error.root.unsafe", params: { path } };
    }
    if (dirname(path) === path) break;
  }
  return definition;
}

async function checkedWritableRootDefinition(root: RootInput): Promise<SkillRoot | OperationError | null | undefined> {
  const definition = writableRootDefinition(root);
  if (definition?.key === "agents") {
    return checkedUserRootAncestors(definition);
  }
  if (definition?.kind === "preset" && definition.native === false) {
    if (await overlapsUserSkillRoot(definition.path)) {
      return {
        ok: false,
        error: `预设技能目录与用户技能目录重叠，拒绝写入: ${definition.path}`,
        code: "error.root.unsafe",
        params: { path: definition.path },
      };
    }
    return checkedUserRootAncestors(definition);
  }
  if (!definition || definition.scope !== "project") return definition;
  if (await overlapsUserSkillRoot(definition.path)) {
    return {
      ok: false,
      error: `项目技能目录与用户技能目录重叠，拒绝写入: ${definition.path}`,
      code: "error.root.unsafe",
      params: { path: definition.path },
    };
  }
  // 项目仓库内容不可信；拒绝通过 .dsh 或 skills 链接把写入重定向到项目之外。
  for (const path of [join(definition.projectRoot!, ".dsh"), definition.path]) {
    const st = await lstatOrNull(path);
    if (st && (!st.isDirectory() || st.isSymbolicLink())) {
      return {
        ok: false,
        error: `项目技能目录不安全，拒绝写入: ${path}`,
        code: "error.root.unsafe",
        params: { path },
      };
    }
  }
  return definition;
}

/** 仓库安装目标统一检查祖先路径；不改变普通 DSH 管理对迁移 Home 的兼容。 */
export async function checkedRepositoryRootDefinition(root: RootInput): Promise<SkillRoot | OperationError | null | undefined> {
  const definition = await checkedWritableRootDefinition(root);
  if (!definition || definition.ok === false || definition.scope === "project" || definition.key === "agents") return definition;
  return checkedUserRootAncestors(definition);
}

/** 仓库可选的安装位置：全局 DSH、公共 Agent，以及用户自建的自定义模式。 */
export async function repositoryDestinations(presetRoots?: SkillRoot[]): Promise<RepositoryDestination[]> {
  const result: RepositoryDestination[] = [];
  for (const root of userRoots().filter(item => item.key === "dsh" || item.key === "agents")) {
    let error: Diagnostic | undefined;
    try {
      const checked = await checkedRepositoryRootDefinition(root);
      if (!checked || checked.ok === false) error = checked || { code: "error.root.unsafe", error: "技能安装位置不可用" };
    } catch (caught) { const exception = caught as CodedError; error = { code: "error.root.unsafe", error: exception.message, params: { path: root.path } }; }
    result.push({ key: root.key as RepositoryDestination['key'], path: resolve(root.path), label: root.label, localeKey: root.localeKey, available: !error, ...(error ? { error } : {}) });
  }
  for (const root of (presetRoots || []).filter(item => item.kind === "preset" && item.mutable && item.native === false)) {
    let error: Diagnostic | undefined;
    try {
      const checked = await checkedRepositoryRootDefinition(root);
      if (!checked || checked.ok === false) error = checked || { code: "error.root.unsafe", error: "技能安装位置不可用" };
    } catch (caught) { const exception = caught as CodedError; error = { code: "error.root.unsafe", error: exception.message, params: { path: root.path } }; }
    result.push({ key: root.key as RepositoryDestination['key'], path: resolve(root.path), label: root.label, localeKey: root.localeKey, available: !error, ...(error ? { error } : {}) });
  }
  return result;
}

/** 判断 child 是否与 parent 相同或位于其内部。跨盘符时 relative 会返回绝对路径。 */
function isSameOrDescendant(parent: string, child: string) {
  const rel = relative(resolve(parent), resolve(child));
  return (
    rel === "" ||
    (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`))
  );
}

/** 解析真实路径；中间若有目录链接，按落地目录比较重叠。 */
async function resolvedPath(path: string) {
  try {
    return await fs.realpath(path);
  } catch {
    return resolve(path);
  }
}

/** 即使末级路径尚不存在，也解析最近既存祖先中的链接，供权限域重叠判断。 */
async function comparisonPath(path: string) {
  let current = resolve(path);
  const missing = [];
  for (;;) {
    try {
      return resolve(await fs.realpath(current), ...missing);
    } catch {
      const parent = dirname(current);
      if (parent === current) return resolve(path);
      missing.unshift(basename(current));
      current = parent;
    }
  }
}

async function overlapsUserSkillRoot(path: string) {
  const candidate = await comparisonPath(path);
  for (const root of userRoots()) {
    const userPath = await comparisonPath(root.path);
    if (
      isSameOrDescendant(candidate, userPath) ||
      isSameOrDescendant(userPath, candidate)
    )
      return true;
  }
  return false;
}

/** 两个路径重叠时，覆盖导入可能删除自身来源，必须拒绝。 */
async function pathsOverlap(a: string, b: string) {
  const left = await resolvedPath(a);
  const right = await resolvedPath(b);
  return isSameOrDescendant(left, right) || isSameOrDescendant(right, left);
}

/** 预解析技能根后的根内校验，供逐条目扫描复用同一次 realpath，减少重复 IO。 */
async function isInsideResolvedRoot(rootReal: string, path: string) {
  return isSameOrDescendant(rootReal, await resolvedPath(path));
}

function pathIdentity(path: string) {
  const canonical = resolve(path);
  return process.platform === "win32" ? canonical.toLowerCase() : canonical;
}

async function lstatOrNull(path: string) {
  try {
    return await fs.lstat(path);
  } catch {
    return null;
  }
}

async function statOrNull(path: string) {
  try {
    return await fs.stat(path);
  } catch {
    return null;
  }
}

function allowsLinkedUserRoot(root: RootInput, definition: SkillRoot | null, directory: string) {
  if (definition?.key === "dsh" || definition?.kind === "preset") return true;
  if (typeof root === "string" && resolve(directory) === resolve(dshRootPath())) return true;
  return false;
}

async function isAccessibleSkillRootDirectory(root: RootInput, definition: SkillRoot | null, directory: string) {
  const rootPath = resolve(directory);
  if (allowsLinkedUserRoot(root, definition, directory)) {
    const st = await statOrNull(rootPath);
    return !!(st && st.isDirectory());
  }
  const rootStat = await lstatOrNull(rootPath);
  return !!(rootStat && rootStat.isDirectory() && !rootStat.isSymbolicLink());
}

/** 名称只允许一个普通路径段；不把既有技能名称限制为 kebab-case。 */
export function entryPath(root: string, name: string) {
  if (
    typeof name !== "string" ||
    name === "" ||
    name === "." ||
    name === ".." ||
    name.startsWith(".") ||
    name.length > MAX_ENTRY_NAME_LENGTH ||
    /[\\/:*?"<>|\0]/.test(name) ||
    /[. ]$/.test(name) ||
    WINDOWS_DEVICE_NAME_RE.test(name) ||
    basename(name) !== name
  )
    return null;
  const rootPath = resolve(root);
  const path = resolve(rootPath, name);
  return isSameOrDescendant(rootPath, path) && rootPath !== path ? path : null;
}

// ── 命名规整 ────────────────────────────────────────────────────────────────

/** 尽量把英文变体规整为 kebab-case；包含非 ASCII 字符或无法生成合法名称时返回空串。 */
export function toKebab(s: string) {
  let t = String(s).trim();
  if (t === "" || /[^\x00-\x7F]/.test(t)) return "";
  t = t.replace(/([a-z0-9])([A-Z])/g, "$1-$2"); // camelCase 边界
  t = t.toLowerCase();
  t = t.replace(/[\s_.]+/g, "-");
  t = t.replace(/[^a-z0-9-]/g, "-");
  t = t.replace(/-+/g, "-").replace(/^-+|-+$/g, "");
  return t;
}

// ── frontmatter 解析 / 序列化（宽松 YAML 对象，保留键序）────────────────────

/** 剥离 UTF-8 BOM（Windows 工具常写入，不剥离会导致开头 --- 失配）。 */
function stripBom(text: string) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/** 解析 SKILL.md 的 frontmatter。返回 { fields, map, body }，map 保留键序。
 *  只识别顶层 key: value；缩进嵌套字段（如 metadata.source）不进入 map。 */
export function parseSkillDoc(text: string): ParsedSkill {
  const src = stripBom(String(text));
  const lines = src.split(/\r?\n/);
  const map: Record<string, string> = Object.create(null);
  const fields = [];
  let body = src;
  let hasFrontmatter = false;
  if (lines.length > 0 && lines[0].trim() === "---") {
    let end = -1;
    for (let i = 1; i < lines.length; i++) {
      // 缩进的 --- 可以是 YAML 块标量内容。
      if (/^---[ \t]*$/.test(lines[i])) {
        end = i;
        break;
      }
    }
    if (end >= 0) {
      hasFrontmatter = true;
      for (let i = 1; i < end; i++) {
        const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(lines[i]);
        if (m) {
          fields.push({ key: m[1], raw: m[2] });
          const block = /^([>|])(?:([1-9])[-+]?|[-+]([1-9])?)?\s*$/.exec(m[2]);
          if (block) {
            const content = [];
            while (
              i + 1 < end &&
              (/^\s/.test(lines[i + 1]) || lines[i + 1] === "")
            ) {
              i++;
              content.push(lines[i]);
            }
            const explicitIndentation = block[2] || block[3];
            const indentation = explicitIndentation
              ? Number(explicitIndentation)
              : content
                  .filter((line) => line.trim() !== "")
                  .reduce(
                    (min, line) =>
                      Math.min(min, (/^\s*/.exec(line) || [""])[0].length),
                    Infinity,
                  );
            const normalized = content.map((line) =>
              Number.isFinite(indentation)
                ? line.slice(Math.min(indentation, line.length))
                : line,
            );
            map[m[1]] =
              block[1] === ">"
                ? normalized.join(" ").replace(/\s+/g, " ").trim()
                : explicitIndentation
                  ? normalized.join("\n").replace(/^\n+|\n+$/g, "")
                  : normalized.join("\n").trim();
          } else {
            map[m[1]] = decodeYamlScalar(m[2]);
          }
        }
      }
      body = lines.slice(end + 1).join("\n");
    }
  }
  return { fields, map, body, hasFrontmatter };
}

/** 读取 YAML 标量的显示值；不依赖第三方 YAML 解析器。 */
function decodeYamlScalar(v: string) {
  const s = String(v == null ? "" : v).trim();
  if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
    try {
      const value: unknown = JSON.parse(s);
      if (typeof value === "string") return value;
    } catch {
      /* 保留无法解析的原始内容 */
    }
  }
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'")
    return s.slice(1, -1).replace(/''/g, "'");
  return s;
}

export function unquote(v: unknown) {
  const s = String(v == null ? "" : v).trim();
  if (
    s.length >= 2 &&
    ((s[0] === '"' && s[s.length - 1] === '"') ||
      (s[0] === "'" && s[s.length - 1] === "'"))
  ) {
    return s.slice(1, -1);
  }
  return s;
}

/** 同目录临时文件加 rename，避免写入中断时截断原 SKILL.md。 */
/** Windows 上杀毒软件或索引器可能短暂占用目录；只重试明确可恢复的 rename 错误。 */
export async function renameWithRetry(source: string, destination: string, options: RenameOptions = {}) {
  const rename =
    typeof options.rename === "function" ? options.rename : fs.rename;
  const maxAttempts =
    Number.isInteger(options.maxAttempts) && options.maxAttempts! > 0
      ? options.maxAttempts!
      : 6;
  const delayMs =
    Number.isFinite(options.delayMs) && options.delayMs! >= 0
      ? options.delayMs!
      : 40;
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(source, destination);
    } catch (caught) { const error = caught as CodedError;
      if (
        !TRANSIENT_RENAME_CODES.has(error && error.code || "") ||
        attempt >= maxAttempts
      )
        throw error;
      await new Promise((resolvePromise) =>
        setTimeout(resolvePromise, delayMs * attempt),
      );
    }
  }
}

async function removeMovedPath(path: string) {
  const st = await lstatOrNull(path);
  if (!st) return;
  if (st.isDirectory() && !st.isSymbolicLink())
    await fs.rm(path, { recursive: true, force: false });
  else await fs.unlink(path);
}

/** rename 跨盘返回 EXDEV 时：先完整复制，再在源盘原子隐藏源条目，最后清理隐藏副本。 */
async function movePathWithFallback(source: string, destination: string, options: RenameOptions = {}) {
  try {
    await renameWithRetry(source, destination, options);
    return { copied: false, cleanupError: null };
  } catch (caught) { const error = caught as CodedError;
    if (!error || error.code !== "EXDEV") throw error;
  }

  const quarantine = join(
    dirname(source),
    `.${basename(source)}.dssm-move-${randomUUID()}`,
  );
  try {
    await fs.cp(source, destination, {
      recursive: true,
      dereference: false,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
    });
    // 源与 quarantine 位于同一目录；成功后原技能名立即消失，避免递归删除留下半份可见条目。
    await renameWithRetry(source, quarantine, options);
  } catch (caught) { const error = caught as CodedError;
    await removeMovedPath(destination).catch(() => undefined);
    throw error;
  }

  let cleanupError = null;
  try {
    await removeMovedPath(quarantine);
  } catch (caught) { const error = caught as CodedError;
    cleanupError = error;
  }
  return { copied: true, cleanupError, quarantine };
}

async function writeFileAtomically(path: string, content: string) {
  const temp = join(
    dirname(path),
    `.${basename(path)}.dssm-${randomUUID()}.tmp`,
  );
  try {
    await fs.writeFile(temp, content, "utf8");
    await fs.rename(temp, path);
  } catch (caught) { const error = caught as CodedError;
    await fs.rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** 解析布尔字段值；合法布尔返回 true/false，非法返回 undefined。 */
export function parseBoolValue(raw: unknown) {
  const v = unquote(raw).trim().toLowerCase();
  if (v === "true" || v === "yes" || v === "on" || v === "1") return true;
  if (v === "false" || v === "no" || v === "off" || v === "0") return false;
  return undefined;
}

// ── 条目定位 / 扫描 ─────────────────────────────────────────────────────────

function linkedWriteError(path: string): OperationError {
  return {
    ok: false,
    error: `目录链接不能删除或覆盖: ${path}`,
    code: "error.skill.linked",
    params: { path },
  };
}

async function readlinkOrNull(path: string) {
  try {
    return await fs.readlink(path);
  } catch {
    return null;
  }
}

/** 目录软链接，或 Windows 上 readlink 能解开的 junction。文件链接和普通目录不是。 */
async function isDirectoryLink(path: string) {
  const st = await lstatOrNull(path);
  if (!st) return false;
  if (st.isSymbolicLink()) {
    try {
      return (await fs.stat(path)).isDirectory();
    } catch {
      return false;
    }
  }
  if (process.platform !== "win32" || !st.isDirectory()) return false;
  return (await readlinkOrNull(path)) !== null;
}

/**
 * 可写根的顶层目录链接。只接受指向目录、且 SKILL.md 本身是普通文件的 bundle。
 * 不是目录链接时返回 null，调用方继续按真实目录处理。
 */
async function linkedDirectoryBundle(directory: string, name: string): Promise<DiscoveredEntry | null> {
  const bundlePath = entryPath(directory, name);
  if (bundlePath === null || !(await isDirectoryLink(bundlePath))) return null;
  const docPath = join(bundlePath, "SKILL.md");
  const docStat = await lstatOrNull(docPath);
  if (!docStat?.isFile() || docStat.isSymbolicLink()) return null;
  return {
    kind: "bundle",
    docPath,
    entryPath: bundlePath,
    realDocPath: await fs.realpath(docPath),
    realEntryPath: await fs.realpath(bundlePath),
    linked: true,
  };
}

/** 按名称解析条目（bundle 优先，其次 flat）。找不到返回 null。 */
export async function resolveEntry(root: RootInput, name: string): Promise<DiscoveredEntry | null> {
  const definition = rootDefinition(root);
  if (definition && (!definition.mutable || definition.key === "agents")) {
    if (!validDiscoveryName(name)) return null;
    return (
      (await discoverReadonlyEntries(definition.path)).entries.find(
        (entry) => entry.name === name,
      ) || null
    );
  }
  const directory = definition ? definition.path : root as string;
  try {
    const bundlePath = entryPath(directory, name);
    if (bundlePath === null) return null;
    const rootPath = resolve(directory);
    if (!(await isAccessibleSkillRootDirectory(root, definition, directory)))
      return null;
    const rootReal = await resolvedPath(rootPath);
    const linked = await linkedDirectoryBundle(directory, name);
    if (linked) return linked;
    const bundleStat = await lstatOrNull(bundlePath);
    if (
      bundleStat &&
      bundleStat.isDirectory() &&
      !bundleStat.isSymbolicLink()
    ) {
      const bundleDoc = join(bundlePath, "SKILL.md");
      const docStat = await lstatOrNull(bundleDoc);
      if (
        docStat &&
        docStat.isFile() &&
        !docStat.isSymbolicLink() &&
        (await isInsideResolvedRoot(rootReal, bundleDoc))
      ) {
        return {
          kind: "bundle",
          docPath: bundleDoc,
          entryPath: bundlePath,
          realDocPath: await fs.realpath(bundleDoc),
          realEntryPath: await fs.realpath(bundlePath),
          linked: false,
        };
      }
    }
    const flatDoc = resolve(rootPath, `${name}.md`);
    if (!isSameOrDescendant(rootPath, flatDoc) || rootPath === flatDoc)
      return null;
    const flatStat = await lstatOrNull(flatDoc);
    if (
      flatStat &&
      flatStat.isFile() &&
      !flatStat.isSymbolicLink() &&
      (await isInsideResolvedRoot(rootReal, flatDoc))
    ) {
      const realDocPath = await fs.realpath(flatDoc);
      return {
        kind: "flat",
        docPath: flatDoc,
        entryPath: flatDoc,
        realDocPath,
        realEntryPath: realDocPath,
        linked: false,
      };
    }
    return null;
  } catch {
    // lstat 与 realpath/readFile 之间允许来源变化，调用方统一按不存在处理。
    return null;
  }
}

function isValidDeclaredName(name: string): boolean {
  if (typeof name !== "string") return false;
  const trimmed = name.trim();
  if (trimmed === "" || trimmed === "." || trimmed === ".." || trimmed.startsWith(".")) return false;
  if (trimmed.length > MAX_ENTRY_NAME_LENGTH) return false;
  if (/[\\/:*?"<>|\0]/.test(trimmed) || /[. ]$/.test(trimmed)) return false;
  return true;
}

function hostAcceptableSkillName(declaredName: string): string | null {
  const trimmed = String(declaredName || "").trim();
  if (trimmed === "" || !isValidDeclaredName(trimmed)) return null;
  if (KEBAB_RE.test(trimmed)) return trimmed;
  const kebab = toKebab(trimmed);
  if (kebab && KEBAB_RE.test(kebab)) return kebab;
  return null;
}

function entryOf(name: string, kind: string, docPath: string, doc: Pick<ParsedSkill, "map" | "hasFrontmatter"> & {body?: string}) {
  const declaredName = doc.map.name !== undefined ? unquote(doc.map.name) : "";
  const description =
    doc.map.description !== undefined ? unquote(doc.map.description) : "";
  const modelValue = parseBoolValue(doc.map["disable-model-invocation"]);
  const userValue = parseBoolValue(doc.map["user-invocable"]);
  const modelDisabled = modelValue === true;
  const userDisabled = userValue === false;
  const invocationPolicyValid =
    (doc.map["disable-model-invocation"] === undefined ||
      modelValue !== undefined) &&
    (doc.map["user-invocable"] === undefined || userValue !== undefined);
  const acceptableName = hostAcceptableSkillName(declaredName);
  const diagnostics = [];
  if (!doc.hasFrontmatter)
    diagnostics.push({
      level: "error",
      code: "diagnostic.frontmatter.missing",
    });
  if (doc.hasFrontmatter && !declaredName)
    diagnostics.push({ level: "error", code: "diagnostic.name.missing" });
  else if (declaredName && acceptableName === null)
    diagnostics.push({
      level: "error",
      code: "diagnostic.name.invalid",
      params: { name: declaredName },
    });
  if (doc.hasFrontmatter && !description)
    diagnostics.push({
      level: "error",
      code: "diagnostic.description.missing",
    });
  if (!invocationPolicyValid)
    diagnostics.push({ level: "error", code: "diagnostic.invocation.invalid" });
  return {
    name,
    declaredName,
    kind,
    docPath,
    description,
    // 完整扫描读到正文时同时估算简介与正文的近似 token 数；metadataOnly 扫描不读正文，不带该组字段。
    // 简介对齐宿主硬截断（超出 500 字符按宿主截断估算），反映常驻系统提示词真实成本。
    ...(doc.body === undefined
      ? {}
      : {
          descriptionTokens: estimateTokens(truncateCatalogDescription(description)),
          bodyTokens: estimateTokens(doc.body),
        }),
    modelInvocable: !modelDisabled,
    userInvocable: !userDisabled,
    invocationPolicyValid,
    hasFrontmatter: doc.hasFrontmatter,
    // 宿主不接受的格式不允许启用（loadable: false）
    loadable:
      doc.hasFrontmatter && description !== "" && acceptableName !== null,
    diagnostics,
  };
}

/** 只读来源递归发现。可写 DSH 根只扫一层；顶层目录链接只读列出，写入不跟随。 */
export function scanEntries(root: RootInput, options: {metadataOnly: true}): Promise<MetadataScan>;
export function scanEntries(root: RootInput, options?: {metadataOnly?: false}): Promise<Scan>;
export async function scanEntries(root: RootInput, options: {metadataOnly?: boolean} = {}): Promise<Scan | MetadataScan> {
  const definition = rootDefinition(root);
  if (definition && (!definition.mutable || definition.key === "agents")) {
    const discovered = await discoverReadonlyEntries(definition.path);
    if (options.metadataOnly) return discovered;
    const entries = [];
    for (const entry of discovered.entries) {
      try {
        entries.push({
          ...entryOf(
            entry.name,
            entry.kind,
            entry.docPath,
            parseSkillDoc(await fs.readFile(entry.realDocPath, "utf8")),
          ),
          ...entry,
        });
      } catch {
        /* 忽略已失效或不可读技能。 */
      }
    }
    return { ...discovered, entries };
  }
  const directory = definition ? definition.path : root as string;
  if (!(await isAccessibleSkillRootDirectory(root, definition, directory)))
    return { exists: false, entries: [] };
  let items;
  try {
    items = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return { exists: false, entries: [] };
  }
  const byName = new Map<string, SkillEntry>();
  const rootReal = await resolvedPath(directory);
  for (const it of items) {
    try {
      if (it.isSymbolicLink() || (process.platform === "win32" && it.isDirectory())) {
        const linked = await linkedDirectoryBundle(directory, it.name);
        if (linked) {
          const doc = options.metadataOnly
            ? { map: {}, hasFrontmatter: false }
            : parseSkillDoc(await fs.readFile(linked.realDocPath, "utf8"));
          byName.set(it.name, {
            ...entryOf(it.name, "bundle", linked.docPath, doc),
            ...linked,
          });
          continue;
        }
        if (it.isSymbolicLink()) continue;
      }
      if (it.isDirectory() && entryPath(directory, it.name) !== null) {
        const docPath = join(directory, it.name, "SKILL.md");
        const st = await lstatOrNull(docPath);
        if (
          !st ||
          !st.isFile() ||
          st.isSymbolicLink() ||
          !(await isInsideResolvedRoot(rootReal, docPath))
        )
          continue;
        const doc = options.metadataOnly
          ? { map: {}, hasFrontmatter: false }
          : parseSkillDoc(await fs.readFile(docPath, "utf8"));
        byName.set(it.name, {
          ...entryOf(it.name, "bundle", docPath, doc),
          entryPath: join(directory, it.name),
          realDocPath: await fs.realpath(docPath),
          realEntryPath: await fs.realpath(join(directory, it.name)),
          linked: false,
        });
      } else if (
        it.isFile() &&
        it.name.toLowerCase().endsWith(".md") &&
        it.name.toLowerCase() !== "skill.md" &&
        entryPath(directory, it.name.slice(0, -3)) !== null
      ) {
        const skillName = it.name.slice(0, -3);
        if (byName.has(skillName)) continue;
        const docPath = join(directory, it.name);
        if (!(await isInsideResolvedRoot(rootReal, docPath))) continue;
        const doc = options.metadataOnly
          ? { map: {}, hasFrontmatter: false }
          : parseSkillDoc(await fs.readFile(docPath, "utf8"));
        const realDocPath = await fs.realpath(docPath);
        byName.set(skillName, {
          ...entryOf(skillName, "flat", docPath, doc),
          entryPath: docPath,
          realDocPath,
          realEntryPath: realDocPath,
          linked: false,
        });
      }
    } catch {
      /* 跳过不可读条目 */
    }
  }
  const entries = [...byName.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  return { exists: true, entries };
}

/** 同一真实技能优先归属直接 SSOT；同类条目再按来源 rank 决胜。 */
function scanDeduplicatedRoots(roots: SkillRoot[], options: {metadataOnly: true}): Promise<Map<string, MetadataScan>>;
function scanDeduplicatedRoots(roots?: SkillRoot[], options?: {metadataOnly?: false}): Promise<Map<string, Scan>>;
async function scanDeduplicatedRoots(roots: SkillRoot[] = userRoots(), options: {metadataOnly?: boolean} = {}) {
  const results = await Promise.all(
    roots.map(async (root) => [root, options.metadataOnly ? await scanEntries(root, {metadataOnly: true}) : await scanEntries(root)] as const),
  );
  const scans = new Map<string, MetadataScan>();
  const groups = new Map<string, {root: SkillRoot; entry: MetadataEntry}[]>();
  for (const [root, scan] of results) {
    if (root.key === "dsh-office") {
      scan.entries = scan.entries.filter((entry) =>
        isOfficialOfficeSkillName(entry.name),
      );
    }
    scans.set(root.key, scan);
    for (const entry of scan.entries) {
      const identity = pathIdentity(
        entry.realEntryPath || entry.entryPath || entry.docPath,
      );
      const group = groups.get(identity) || [];
      group.push({ root, entry });
      groups.set(identity, group);
    }
  }
  const winners = new Set();
  for (const group of groups.values()) {
    group.sort(
      (left, right) =>
        Number(left.entry.linked) - Number(right.entry.linked) ||
        left.root.rank - right.root.rank,
    );
    const winner = group[0];
    winner.entry.providerRank = Math.min(
      ...group.map((item) => item.root.rank),
    );
    winner.entry.policyAliases = group.map((item) => ({
      rootKey: item.root.key,
      name: item.entry.name,
    }));
    winners.add(winner.entry);
  }
  for (const scan of scans.values()) {
    scan.entries = scan.entries.filter((entry) => winners.has(entry));
  }
  return scans;
}

/** 详情与列表共享路径去重，扫描定位信息时不读取无关技能正文。 */
async function visibleEntryForRoot(root: SkillRoot, name: string) {
  if (!validDiscoveryName(name)) return null;
  const roots = (root.scope === "project" || root.kind === "preset") ? [root] : userRoots();
  const scans = await scanDeduplicatedRoots(roots, { metadataOnly: true });
  return (
    scans.get(root.key)?.entries.find((entry) => entry.name === name) || null
  );
}

// ── Manager 本地策略（外部源只读，启停状态写入 DSH_HOME）────────────────────

function defaultManagerState(): ManagerState {
  const sources: ManagerState["sources"] = Object.create(null);
  const disabledSkills: ManagerState["disabledSkills"] = Object.create(null);
  const enabledSkills: ManagerState["enabledSkills"] = Object.create(null);
  for (const root of userRoots()) {
    sources[root.key] = true;
    disabledSkills[root.key] = [];
    enabledSkills[root.key] = [];
  }
  return { version: 1, sources, disabledSkills, enabledSkills, sourceSelections: Object.create(null), entryLocation: "settings", sidebarEntry: false, categories: Object.create(null), categoryMembers: Object.create(null), categoryOrder: Object.create(null), customNotes: Object.create(null) };
}

function validStateSkillName(name: unknown): name is string {
  return validDiscoveryName(name);
}

/** 状态文件已存在但不可用时一律关闭外部来源，避免损坏配置重新暴露技能。 */
function failClosedManagerState() {
  const state = defaultManagerState();
  for (const key of Object.keys(state.sources)) state.sources[key] = false;
  return state;
}

const PRESET_ROOT_KEY_RE = /^preset-[^\s/\\\0\u0000-\u001f\u007f]+$/;
function isValidPresetKeySyntax(key: string) {
  return key.length <= 200 && !key.includes("..") && PRESET_ROOT_KEY_RE.test(key);
}
function isBuiltinPresetKey(key: string) {
  return (
    key === "preset-cordis" ||
    key === "preset-standard" ||
    key === "preset-ptc" ||
    key === "preset-minimal" ||
    /^preset-(?:cordis|standard|ptc|minimal)-\d+$/.test(key)
  );
}
function isCustomPresetPolicyKey(key: string) {
  return isValidPresetKeySyntax(key) && !isBuiltinPresetKey(key);
}

function validPolicyLists(value: unknown, allowMissing = false) {
  if (value === undefined && allowMissing) return true;
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  for (const [key, list] of Object.entries(value)) {
    if (
      !userRoots().some((root) => root.key === key) &&
      !isProjectRootKey(key) &&
      !isCustomPresetPolicyKey(key)
    )
      continue;
    if (!Array.isArray(list) || list.some((name) => !validStateSkillName(name)))
      return false;
  }
  return true;
}

function validManagerStateDocument(value: ManagerState) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.version !== 1
  )
    return false;
  if (
    !value.sources ||
    typeof value.sources !== "object" ||
    Array.isArray(value.sources)
  )
    return false;
  if (
    !validPolicyLists(value.disabledSkills) ||
    !validPolicyLists(value.enabledSkills, true)
  )
    return false;
  if (value.sidebarEntry !== undefined && typeof value.sidebarEntry !== "boolean") return false;
  if (value.entryLocation !== undefined && value.entryLocation !== "both" && value.entryLocation !== "sidebar" && value.entryLocation !== "settings") return false;
  for (const root of userRoots()) {
    if (root.key === "dsh") {
      if (value.sources.dsh !== undefined && typeof value.sources.dsh !== "boolean") return false;
      continue;
    }
    if (typeof value.sources[root.key] !== "boolean") return false;
    const list = value.disabledSkills[root.key];
    if (!Array.isArray(list) || list.some((name) => !validStateSkillName(name)))
      return false;
  }
  // 项目来源与自定义预设来源键允许缺省（默认开启），但显式值必须与全局来源一样严格校验。
  for (const [key, flag] of Object.entries(value.sources)) {
    if ((isProjectRootKey(key) || isCustomPresetPolicyKey(key)) && typeof flag !== "boolean") return false;
  }
  const enabledSkills = value.enabledSkills || {};
  for (const key of new Set([
    ...Object.keys(value.disabledSkills),
    ...Object.keys(enabledSkills),
  ])) {
    const disabled = new Set(value.disabledSkills[key] || []);
    if ((enabledSkills[key] || []).some((name) => disabled.has(name)))
      return false;
  }
  if (value.sourceSelections !== undefined) {
    if (!value.sourceSelections || typeof value.sourceSelections !== "object" || Array.isArray(value.sourceSelections)) return false;
    for (const [key, record] of Object.entries(value.sourceSelections)) {
      if (!record || typeof record !== "object" || Array.isArray(record)) return false;
      const candidate = record as { rootPath?: unknown; names?: unknown };
      if (typeof candidate.rootPath !== "string" || !candidate.rootPath.trim() || !isAbsolute(candidate.rootPath.trim())) return false;
      if (!Array.isArray(candidate.names) || candidate.names.some((name) => !validStateSkillName(name))) return false;
      const knownKey =
        userRoots().some((root) => root.key === key && root.toggleable !== false && root.kind !== "project-dsh") ||
        (isProjectRootKey(key) && !key.startsWith("project-dsh:")) ||
        isCustomPresetPolicyKey(key);
      if (!knownKey && (key.startsWith("project-dsh:") || isBuiltinPresetKey(key))) return false;
    }
  }
  if (value.customNotes !== undefined) {
    if (!value.customNotes || typeof value.customNotes !== "object" || Array.isArray(value.customNotes)) return false;
    for (const [key, record] of Object.entries(value.customNotes)) {
      if (!record || typeof record !== "object" || Array.isArray(record)) return false;
      // 来源键如果不是当前已知来源或合规项目键，属于已移除/未加载来源，跳过内部校验不视为文件损坏
      if (!categoryRootKey(key)) continue;
      for (const [name, note] of Object.entries(record)) {
        if (!validStateSkillName(name) || typeof note !== "string" || note.length > SKILL_NOTE_MAX) return false;
      }
    }
  }
  return true;
}

const BASELINE_SOURCES = new Set([
  "dsh",
  "agents",
  "codex",
  "claude",
  "gemini",
  "opencode",
]);

/** 仅对可识别的 version 1 状态补齐新增只读来源键，其余结构仍交由严格校验失败关闭。 */
function migrateManagerStateDocument(value: ManagerState) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    value.version !== 1
  )
    return value;
  // version 1 没有记录引入来源的版本，只有确曾新增的只读来源允许补缺。
  // 原有 agents/codex/claude/gemini/opencode 字段缺失仍表示损坏配置。
  const addedSources = userRoots()
    .map((root) => root.key)
    .filter((key) => !BASELINE_SOURCES.has(key));
  for (const key of addedSources) {
    for (const field of ["sources", "disabledSkills", "enabledSkills"] as const) {
      if (
        value[field] &&
        typeof value[field] === "object" &&
        !Array.isArray(value[field]) &&
        value[field][key] === undefined
      )
        value[field][key] = field === "sources" ? true : [];
    }
  }
  return value;
}

function normalizeManagerState(value: ManagerState) {
  const normalized = defaultManagerState();
  if (!value || typeof value !== "object" || Array.isArray(value))
    return normalized;
  if (value.entryLocation === "both" || value.entryLocation === "sidebar" || value.entryLocation === "settings") {
    normalized.entryLocation = value.entryLocation;
    normalized.sidebarEntry = value.entryLocation !== "settings";
  } else if (typeof value.sidebarEntry === "boolean") {
    normalized.sidebarEntry = value.sidebarEntry;
    normalized.entryLocation = value.sidebarEntry ? "both" : "settings";
  }
  for (const root of userRoots()) {
    if (
      value.sources &&
      typeof value.sources[root.key] === "boolean"
    )
      normalized.sources[root.key] = value.sources[root.key];
    const list = value.disabledSkills && value.disabledSkills[root.key];
    if (Array.isArray(list))
      normalized.disabledSkills[root.key] = [
        ...new Set(list.filter((name) => validStateSkillName(name))),
      ].sort();
    const enabled = value.enabledSkills && value.enabledSkills[root.key];
    if (Array.isArray(enabled))
      normalized.enabledSkills[root.key] = [
        ...new Set(enabled.filter((name) => validStateSkillName(name))),
      ].sort();
  }
  if (value.sources && typeof value.sources === "object" && !Array.isArray(value.sources)) {
    for (const [key, flag] of Object.entries(value.sources)) {
      if (((isProjectRootKey(key) && !key.startsWith("project-dsh:")) || isCustomPresetPolicyKey(key)) && typeof flag === "boolean")
        normalized.sources[key] = flag;
    }
  }
  for (const field of ["disabledSkills", "enabledSkills"] as const) {
    const source = value[field];
    if (source && typeof source === "object" && !Array.isArray(source)) {
      for (const [key, list] of Object.entries(source)) {
        if ((!isProjectRootKey(key) && !isCustomPresetPolicyKey(key)) || !Array.isArray(list)) continue;
        normalized[field][key] = [
          ...new Set(list.filter(validStateSkillName)),
        ].sort();
      }
    }
  }
  normalized.categories = normalizeCategories(value.categories);
  normalized.categoryMembers = normalizeCategoryMembers(value.categoryMembers, normalized.categories);
  normalized.categoryOrder = normalizeCategoryOrder(value.categoryOrder, normalized.categories);
  normalized.customNotes = normalizeCustomNotes(value.customNotes);
  normalized.sourceSelections = normalizeSourceSelections(value.sourceSelections, normalized.sources);
  return normalized;
}

function isSelectableSourceKey(key: string) {
  return (
    userRoots().some((root) => root.key === key && root.toggleable !== false && root.kind !== "project-dsh") ||
    (isProjectRootKey(key) && !key.startsWith("project-dsh:")) ||
    isCustomPresetPolicyKey(key)
  );
}

function normalizeSourceSelections(
  value: ManagerState["sourceSelections"] | undefined,
  sources: ManagerState["sources"],
) {
  const result: NonNullable<ManagerState["sourceSelections"]> = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const [key, record] of Object.entries(value)) {
    if (!isSelectableSourceKey(key)) continue;
    // 常规启用来源上的残留选择在下次保存时丢弃；未打开工作区或非活动预设若未显式开启则保留合法记录。
    if (sources[key] === true) continue;
    if (!record || typeof record !== "object" || Array.isArray(record)) continue;
    const rootPath = typeof record.rootPath === "string" ? record.rootPath.trim() : "";
    if (!rootPath || !isAbsolute(rootPath) || !Array.isArray(record.names)) continue;
    const names = [...new Set(record.names.filter(validStateSkillName))].sort();
    if (!names.length) continue;
    result[key] = { rootPath: resolve(rootPath), names };
  }
  return result;
}

const CATEGORY_NAME_MAX = 64;
const SKILL_NOTE_MAX = 500;

function normalizeCustomNotes(value: ManagerState["customNotes"] | undefined) {
  const notes: NonNullable<ManagerState["customNotes"]> = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return notes;
  for (const [key, record] of Object.entries(value)) {
    if (!categoryRootKey(key) || !record || typeof record !== "object" || Array.isArray(record)) continue;
    notes[key] = Object.create(null);
    for (const [name, note] of Object.entries(record)) {
      if (validStateSkillName(name) && typeof note === "string") {
        const trimmed = note.trim();
        if (trimmed && trimmed.length <= SKILL_NOTE_MAX) {
          notes[key][name] = trimmed;
        }
      }
    }
  }
  return notes;
}

function categoryRootKey(key: string) {
  if (rootByKey(key) || isProjectRootKey(key) || isValidPresetKeySyntax(key)) return key;
  return null;
}

function normalizeCategories(value: ManagerState["categories"] | undefined) {
  const categories: ManagerState["categories"] = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return categories;
  for (const [key, list] of Object.entries(value)) {
    if (!categoryRootKey(key) || !Array.isArray(list)) continue;
    const seen = new Set<string>();
    categories[key] = [];
    for (const item of list) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const id = typeof item.id === "string" ? item.id : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      if (!/^[a-z0-9]{8,32}$/.test(id) || !name || name.length > CATEGORY_NAME_MAX || seen.has(id)) continue;
      seen.add(id);
      categories[key].push({ id, name });
    }
  }
  return categories;
}

function normalizeCategoryMembers(value: ManagerState["categoryMembers"] | undefined, categories: ManagerState["categories"]) {
  const members: ManagerState["categoryMembers"] = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return members;
  for (const [key, record] of Object.entries(value)) {
    if (!categoryRootKey(key) || !record || typeof record !== "object" || Array.isArray(record)) continue;
    const ids = new Set((categories[key] || []).map((item) => item.id));
    members[key] = Object.create(null);
    for (const [name, id] of Object.entries(record)) {
      if (validStateSkillName(name) && typeof id === "string" && ids.has(id)) members[key][name] = id;
    }
  }
  return members;
}

function normalizeCategoryOrder(value: ManagerState["categoryOrder"] | undefined, categories: ManagerState["categories"]) {
  const order: ManagerState["categoryOrder"] = Object.create(null);
  if (!value || typeof value !== "object" || Array.isArray(value)) return order;
  for (const [key, groups] of Object.entries(value)) {
    if (!categoryRootKey(key) || !groups || typeof groups !== "object" || Array.isArray(groups)) continue;
    const validIds = new Set(["", ...(categories[key] || []).map((item) => item.id)]);
    order[key] = Object.create(null);
    for (const [id, names] of Object.entries(groups)) {
      if (!validIds.has(id) || !Array.isArray(names)) continue;
      order[key][id] = [...new Set(names.filter(validStateSkillName))];
    }
  }
  return order;
}

export async function readManagerState(): Promise<PolicyResult> {
  try {
    const raw = await fs.readFile(managerStatePath(), "utf8");
    // 旧版状态迁移与下方 schema 校验仍是磁盘数据的信任边界。
    const parsed = migrateManagerStateDocument(JSON.parse(raw) as ManagerState);
    if (!validManagerStateDocument(parsed))
      throw codedError("invalid manager state schema", "error.state.invalid");
    return {
      state: normalizeManagerState(parsed),
      warning: null,
      writable: true,
    };
  } catch (caught) { const error = caught as CodedError;
    if (error && error.code === "ENOENT")
      return { state: defaultManagerState(), warning: null, writable: true };
    return {
      state: failClosedManagerState(),
      writable: false,
      warning: {
        code: "warning.state.invalid",
        params: { path: managerStatePath() },
        error: `技能管理器状态文件不可读，所有技能已安全停用且状态写入已锁定: ${managerStatePath()}`,
      },
    };
  }
}

async function writeManagerState(value: ManagerState) {
  await fs.mkdir(managerHomePath(), { recursive: true });
  const normalized = normalizeManagerState(value);
  const serialized: Partial<ManagerState> = { ...normalized };
  if (!normalized.sourceSelections || Object.keys(normalized.sourceSelections).length === 0) {
    delete serialized.sourceSelections;
  }
  await writeFileAtomically(
    managerStatePath(),
    `${JSON.stringify(serialized, null, 2)}\n`,
  );
}

function managerSkillOverride(policy: ManagerState, rootKey: string, name: string, policyAliases: {rootKey: string; name: string}[] = []) {
  if ((policy.enabledSkills[rootKey] || []).includes(name)) return true;
  if ((policy.disabledSkills[rootKey] || []).includes(name)) return false;
  let inheritedEnable = false;
  for (const alias of policyAliases) {
    if (alias.rootKey === rootKey && alias.name === name) continue;
    if ((policy.disabledSkills[alias.rootKey] || []).includes(alias.name))
      return false;
    if ((policy.enabledSkills[alias.rootKey] || []).includes(alias.name))
      inheritedEnable = true;
  }
  if (inheritedEnable) return true;
  return undefined;
}

function canSelectSkillsWhileSourceOff(root: SkillRoot | null | undefined): boolean {
  return !!(root && root.toggleable !== false && root.kind !== "project-dsh");
}

function activeSelectionSet(policyResult: PolicyResult, root: SkillRoot): Set<string> {
  if (policyResult.writable === false || !canSelectSkillsWhileSourceOff(root)) {
    return new Set();
  }
  if (policyResult.state.sources[root.key] !== false) {
    return new Set();
  }
  const record = policyResult.state.sourceSelections?.[root.key];
  if (!record || pathIdentity(record.rootPath) !== pathIdentity(root.path)) {
    return new Set();
  }
  return new Set(record.names);
}

function buildSelectionSets(policyResult: PolicyResult, roots: readonly SkillRoot[]): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const root of roots) {
    if (!map.has(root.key)) {
      map.set(root.key, activeSelectionSet(policyResult, root));
    }
  }
  return map;
}

function policyModeChangedError(): OperationError {
  return {
    ok: false,
    code: "error.policy.modeChanged",
    error: "来源状态已变化，请刷新后重试",
  };
}

function effectiveSkillPolicy(
  policyResult: PolicyResult,
  root: SkillRoot,
  entry: SkillEntry,
  selectionSet?: ReadonlySet<string>,
): Policy & { selectedWhileOff?: boolean } {
  const isReadonlyPreset = root.kind === "preset" && !root.toggleable;
  const sourceNormallyEnabled =
    isReadonlyPreset ||
    root.kind === "project-dsh" ||
    policyResult.state.sources[root.key] !== false;
  const selectedWhileOff =
    !isReadonlyPreset &&
    policyResult.writable !== false &&
    canSelectSkillsWhileSourceOff(root) &&
    !sourceNormallyEnabled &&
    (selectionSet ?? activeSelectionSet(policyResult, root)).has(entry.name);
  if (selectedWhileOff) {
    if (!entry.hasFrontmatter || !entry.loadable || !entry.invocationPolicyValid) {
      // 已选但失效时保持关闭并允许撤销，不提升权限、不穿透来源关闭状态。
      return {
        override: undefined,
        sourceEnabled: false,
        modelInvocable: false,
        userInvocable: false,
        enabled: false,
        selectedWhileOff: true,
      };
    }
    // 来源关闭期间仅对该条目临时应用与手动启用相同的优先级，仍遵守文件声明的调用限制。
    return {
      override: true,
      sourceEnabled: true,
      modelInvocable: entry.modelInvocable,
      userInvocable: entry.userInvocable,
      enabled: true,
      selectedWhileOff: true,
    };
  }
  const override = isReadonlyPreset
    ? undefined
    : managerSkillOverride(
        policyResult.state,
        root.key,
        entry.name,
        entry.policyAliases,
      );
  const sourceEnabled = sourceNormallyEnabled;
  if ((!isReadonlyPreset && policyResult.writable === false) || !sourceEnabled || override === false) {
    return {
      override,
      sourceEnabled,
      modelInvocable: false,
      userInvocable: false,
      enabled: false,
    };
  }
  const modelInvocable = entry.invocationPolicyValid ? entry.modelInvocable : true;
  const userInvocable = entry.invocationPolicyValid ? entry.userInvocable : true;
  return {
    override,
    sourceEnabled,
    modelInvocable,
    userInvocable,
    enabled: true,
  };
}

function invalidManagerStateWrite() {
  return {
    ok: false,
    code: "error.state.invalid",
    params: { path: managerStatePath() },
    error: `技能管理器状态文件不可读，已拒绝覆盖: ${managerStatePath()}`,
  };
}

export async function getEntryLocation(): Promise<EntryLocation> {
  const current = await readManagerState();
  if (current.state.entryLocation === "both" || current.state.entryLocation === "sidebar" || current.state.entryLocation === "settings") {
    return current.state.entryLocation;
  }
  return current.state.sidebarEntry === true ? "both" : "settings";
}

export async function setEntryLocation(location: EntryLocation): Promise<EntryLocation> {
  if (location !== "both" && location !== "sidebar" && location !== "settings") {
    throw codedError("entryLocation must be one of 'both', 'sidebar', or 'settings'", "error.proto.invalidParams");
  }
  const current = await readManagerState();
  if (current.writable === false) {
    throw codedError("manager state file is read-only", "error.state.invalid");
  }
  current.state.entryLocation = location;
  current.state.sidebarEntry = location !== "settings";
  await writeManagerState(current.state);
  return location;
}

// 向后兼容保留导出：供外部或旧版测试消费，内部统一走 getEntryLocation/setEntryLocation。
export async function getSidebarEntry(): Promise<boolean> {
  const location = await getEntryLocation();
  return location !== "settings";
}

export async function setSidebarEntry(enabled: boolean): Promise<boolean> {
  if (typeof enabled !== "boolean") {
    throw codedError("sidebarEntry must be a boolean", "error.proto.invalidParams");
  }
  await setEntryLocation(enabled ? "both" : "settings");
  return enabled;
}

export async function setSourceEnabled(key: string, enabled: boolean, log?: Log, options: ScopeOptions = {}) {
  let root = rootByKey(key);
  if (!root && isProjectRootKey(key) && !key.startsWith("project-dsh:"))
    root = (await projectRoots(options.projectCwds, undefined, { includeSelectionRoots: true })).find((item) => item.key === key);
  if (!root && options.presetRoots)
    root = options.presetRoots.find((item) => item.key === key);
  if (!root || root.kind === 'project-dsh' || !root.toggleable)
    return readonlyError("toggle");
  const current = await readManagerState();
  if (current.writable === false) return invalidManagerStateWrite();
  if (enabled === true && activeSelectionSet(current, root).size > 0) {
    return policyModeChangedError();
  }
  if (enabled !== true && current.state.sourceSelections && Object.prototype.hasOwnProperty.call(current.state.sourceSelections, root.key)) {
    delete current.state.sourceSelections[root.key];
  }
  current.state.sources[root.key] = enabled === true;
  await writeManagerState(current.state);
  if (log)
    log(
      enabled ? "source-enable" : "source-disable",
      `${enabled ? "启用" : "停用"}来源 ${root.key}: ${root.path}`,
    );
  return { root: root.key, enabled: enabled === true };
}

async function checkedPolicyRootDefinition(root: RootInput): Promise<SkillRoot | OperationError | null> {
  const definition = rootDefinition(root);
  if (!definition || !definition.toggleable) return null;
  if (definition.kind === "preset" || definition.key.startsWith("preset-")) {
    return definition.toggleable && isAbsolute(definition.path) ? definition : null;
  }
  if (definition.scope !== "project") {
    const canonical = rootByKey(definition.key);
    return canonical && resolve(canonical.path) === resolve(definition.path)
      ? canonical
      : null;
  }
  const customProjectRoot =
    definition.kind === "project-custom" &&
    PROJECT_CUSTOM_SOURCE_ID_RE.test(definition.key) &&
    typeof definition.projectRoot === "string" &&
    isAbsolute(definition.projectRoot!) &&
    loadRootPathConfig().projectCustomSources.some(
      (item) =>
        item.id === definition.key &&
        pathIdentity(item.projectRoot) === pathIdentity(definition.projectRoot!) &&
        resolve(item.path) === resolve(definition.path),
    );
  const source = projectSourceDefinition(definition.kind);
  const validProjectRoot =
    customProjectRoot ||
    (source &&
      PROJECT_ROOT_KEY_RE.test(definition.key) &&
      typeof definition.projectRoot === "string" &&
      isAbsolute(definition.projectRoot!) &&
      definition.key ===
        `${definition.kind}:${projectIdentity(definition.projectRoot!)}` &&
      resolve(definition.path) ===
        resolve(
          join(
            definition.projectRoot!,
            source.directory,
            "skills",
          ),
        ));
  if (!validProjectRoot) return null;
  if (!(await projectSourceSafe(definition))) {
    return {
      ok: false,
      error: `项目技能目录不安全，拒绝写入状态: ${definition.path}`,
      code: "error.root.unsafe",
      params: { path: definition.path },
    };
  }
  return definition;
}

async function applyPolicySkillEnabled(definition: SkillRoot, name: string, enabled: boolean, state: ManagerState) {
  const resolved = await resolveEntry(definition, name);
  if (resolved === null) {
    const explicitlyEnabled = new Set(state.enabledSkills[definition.key] || []);
    if (!enabled && explicitlyEnabled.has(name)) {
      explicitlyEnabled.delete(name);
      state.enabledSkills[definition.key] = [...explicitlyEnabled].sort();
      return { root: definition.key, name, enabled: false };
    }
    return {
      ok: false as const,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  let summary;
  try {
    summary = entryOf(
      name,
      resolved.kind,
      resolved.docPath,
      parseSkillDoc(
        await fs.readFile(resolved.realDocPath || resolved.docPath, "utf8"),
      ),
    );
  } catch {
    const explicitlyEnabled = new Set(state.enabledSkills[definition.key] || []);
    if (!enabled && explicitlyEnabled.has(name)) {
      explicitlyEnabled.delete(name);
      state.enabledSkills[definition.key] = [...explicitlyEnabled].sort();
      return { root: definition.key, name, enabled: false };
    }
    return {
      ok: false as const,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  const explicitlyEnabled = new Set(state.enabledSkills[definition.key] || []);
  const explicitlyDisabled = new Set(state.disabledSkills[definition.key] || []);
  const isAlreadyEnabled = explicitlyEnabled.has(name);
  const isAlreadyDisabled = explicitlyDisabled.has(name);

  // 幂等保护：不可加载技能若已处于停用状态，再次请求停用直接成功
  if (!enabled && isAlreadyDisabled) {
    return { root: definition.key, name, enabled: false };
  }

  if (!summary.hasFrontmatter && (enabled || !isAlreadyEnabled)) {
    return {
      ok: false as const,
      error: `技能缺少完整 frontmatter，无法${enabled ? "启用" : "停用"}: ${name}`,
      code: "error.skill.noFrontmatter",
      params: { name, action: enabled ? "enable" : "disable" },
    };
  }
  if (!summary.loadable && (enabled || !isAlreadyEnabled)) {
    return {
      ok: false as const,
      error: `技能结构不完整，无法${enabled ? "启用" : "停用"}: ${name}`,
      code: "error.skill.notLoadable",
      params: { name, action: enabled ? "enable" : "disable" },
    };
  }
  const disabled = explicitlyDisabled;
  if (enabled) {
    disabled.delete(name);
    explicitlyEnabled.add(name);
  } else {
    explicitlyEnabled.delete(name);
    disabled.add(name);
  }
  state.disabledSkills[definition.key] = [...disabled].sort();
  state.enabledSkills[definition.key] = [...explicitlyEnabled].sort();
  return { root: definition.key, name, enabled: enabled === true };
}

async function setPolicySkillEnabled(
  root: RootInput,
  name: string,
  enabled: boolean,
  log?: Log,
  options: { requireNormalSource?: boolean } = {},
) {
  const definition = await checkedPolicyRootDefinition(root);
  if (definition && definition.ok === false) return definition;
  if (!definition) return readonlyError("toggle");
  const current = await readManagerState();
  if (current.writable === false) return invalidManagerStateWrite();
  if (options.requireNormalSource && current.state.sources[definition.key] === false) {
    return policyModeChangedError();
  }
  const result = await applyPolicySkillEnabled(definition, name, enabled, current.state);
  if (result && result.ok === false) return result;
  await writeManagerState(current.state);
  if (log)
    log(
      enabled ? "policy-enable" : "policy-disable",
      `${enabled ? "启用" : "停用"} ${definition.key}/${name}（本地策略，源文件不变）`,
    );
  return result;
}

// ── 启用 / 停用（同时控制模型与 / 手动调用，非破坏）──────────────────────────

/** enabled=true 恢复模型与 / 手动调用；false 同时停用两种调用入口。 */
export async function setSkillEnabled(root: RootInput, name: string, enabled: boolean, log?: Log) {
  return setPolicySkillEnabled(root, name, enabled, log);
}

/** 仅允许在来源常规开启时更新常规启停列表，防止来源关闭后写入过期普通请求。 */
export async function setSkillEnabledNormal(root: RootInput, name: string, enabled: boolean, log?: Log) {
  return setPolicySkillEnabled(root, name, enabled, log, { requireNormalSource: true });
}

/** 仅在来源明确关闭时按需增删单项选择；不修改常规 enabledSkills / disabledSkills。 */
export async function setSkillSelection(root: RootInput, name: string, enabled: boolean, log?: Log) {
  const definition = await checkedPolicyRootDefinition(root);
  if (definition && definition.ok === false) return definition;
  if (!definition || !canSelectSkillsWhileSourceOff(definition)) return readonlyError("toggle");
  if (!validStateSkillName(name)) {
    return {
      ok: false as const,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  const current = await readManagerState();
  if (current.writable === false) return invalidManagerStateWrite();
  if (current.state.sources[definition.key] !== false) {
    return policyModeChangedError();
  }
  const selections =
    current.state.sourceSelections || (current.state.sourceSelections = Object.create(null));
  const resolvedRootPath = resolve(definition.path);
  const existing = selections[definition.key];
  const matchesRootPath =
    !!existing && pathIdentity(existing.rootPath) === pathIdentity(resolvedRootPath);

  if (!enabled) {
    if (matchesRootPath) {
      const names = existing.names.filter((item: string) => item !== name);
      if (names.length !== existing.names.length) {
        if (names.length > 0) {
          selections[definition.key] = { rootPath: resolvedRootPath, names: [...new Set(names)].sort() };
        } else {
          delete selections[definition.key];
        }
        await writeManagerState(current.state);
      }
    }
    if (log) {
      log("selection-disable", `取消按需启用 ${definition.key}/${name}（本地选择，常规配置不变）`);
    }
    return { root: definition.key, name, enabled: false };
  }

  const entry = await visibleEntryForRoot(definition, name);
  if (!entry) {
    return {
      ok: false as const,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  let summary;
  try {
    summary = entryOf(
      name,
      entry.kind,
      entry.docPath,
      parseSkillDoc(await fs.readFile(entry.realDocPath || entry.docPath, "utf8")),
    );
  } catch {
    return {
      ok: false as const,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  if (!summary.hasFrontmatter) {
    return {
      ok: false as const,
      error: `技能缺少完整 frontmatter，无法启用: ${name}`,
      code: "error.skill.noFrontmatter",
      params: { name, action: "enable" },
    };
  }
  if (!summary.loadable || !summary.invocationPolicyValid) {
    return {
      ok: false as const,
      error: `技能结构不完整或调用策略无效，无法启用: ${name}`,
      code: "error.skill.notLoadable",
      params: { name, action: "enable" },
    };
  }
  const nextNames = matchesRootPath ? [...existing.names, name] : [name];
  selections[definition.key] = {
    rootPath: resolvedRootPath,
    names: [...new Set(nextNames)].sort(),
  };
  await writeManagerState(current.state);
  if (log) {
    log("selection-enable", `按需启用 ${definition.key}/${name}（本地选择，常规配置不变）`);
  }
  return { root: definition.key, name, enabled: true };
}

function categoryError(code: string, error: string, params?: Record<string, unknown>): OperationError {
  return { ok: false, code, error, ...(params ? { params } : {}) };
}

export async function setSkillNote(key: string, skillName: string, noteText: string, log?: Log, options: ScopeOptions = {}) {
  const rootKey = categoryRootKey(key);
  if (!rootKey) return categoryError("error.note.root", `技能来源不存在: ${key}`, { root: key });
  const root = await resolvedCategoryRoot(rootKey, options);
  if (!root) return categoryError("error.note.root", `技能来源不存在: ${key}`, { root: key });
  if (!validStateSkillName(skillName))
    return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });

  const entry = await resolveEntry(root, skillName);
  if (!entry)
    return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });

  const text = String(noteText || "").trim();
  if (text.length > SKILL_NOTE_MAX)
    return categoryError("error.note.tooLarge", `自定义简介过长（最多 ${SKILL_NOTE_MAX} 个字符）`, { max: SKILL_NOTE_MAX });

  const current = await readManagerState();
  if (current.writable === false) return invalidManagerStateWrite();
  const customNotes = current.state.customNotes || (current.state.customNotes = Object.create(null));
  if (!customNotes[root.key]) customNotes[root.key] = Object.create(null);

  if (text) {
    customNotes[root.key][skillName] = text;
  } else {
    delete customNotes[root.key][skillName];
  }
  await writeManagerState(current.state);
  if (log) log("skill-note", `${root.key}/${skillName} 更新自定义简介: ${text ? `"${text}"` : "已清空"}`);
  return { root: root.key, name: skillName, note: text || null };
}

async function resolvedCategoryRoot(key: string, options: ScopeOptions = {}) {
  const rootKey = categoryRootKey(key);
  if (!rootKey) return null;
  const user = rootByKey(rootKey);
  if (user) return user;
  const preset = options.presetRoots?.find((item) => item.key === rootKey);
  if (preset) return preset;
  if (!isProjectRootKey(rootKey)) return null;
  return (await projectRoots(options.projectCwds)).find((item) => item.key === rootKey) || null;
}

async function writableCategoryState(key: string, options: ScopeOptions = {}) {
  const root = await resolvedCategoryRoot(key, options);
  if (!root) return categoryError("error.category.root", `技能来源不存在: ${key}`, { root: key });
  const current = await readManagerState();
  if (current.writable === false) return invalidManagerStateWrite();
  if (!current.state.categories[root.key]) current.state.categories[root.key] = [];
  if (!current.state.categoryMembers[root.key]) current.state.categoryMembers[root.key] = Object.create(null);
  if (!current.state.categoryOrder[root.key]) current.state.categoryOrder[root.key] = Object.create(null);
  return { rootKey: root.key, root, state: current.state };
}

export async function createCategory(key: string, name: string, log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const label = String(name || "").trim();
  if (!label || label.length > CATEGORY_NAME_MAX)
    return categoryError("error.category.name", "分类名称不能为空，且不能超过 64 个字符");
  if (ready.state.categories[ready.rootKey].some((item) => item.name === label))
    return categoryError("error.category.duplicate", `已有同名分类: ${label}`, { name: label });
  const category = { id: randomBytes(8).toString("hex"), name: label };
  ready.state.categories[ready.rootKey].push(category);
  ready.state.categoryOrder[ready.rootKey][category.id] = [];
  await writeManagerState(ready.state);
  if (log) log("category-create", `在 ${ready.rootKey} 添加分类 ${label}`);
  return { root: ready.rootKey, category };
}

export async function renameCategory(key: string, id: string, name: string, log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const label = String(name || "").trim();
  const list = ready.state.categories[ready.rootKey];
  const category = list.find((item) => item.id === id);
  if (!category) return categoryError("error.category.notFound", "分类不存在", { id });
  if (!label || label.length > CATEGORY_NAME_MAX)
    return categoryError("error.category.name", "分类名称不能为空，且不能超过 64 个字符");
  if (list.some((item) => item !== category && item.name === label))
    return categoryError("error.category.duplicate", `已有同名分类: ${label}`, { name: label });
  category.name = label;
  await writeManagerState(ready.state);
  if (log) log("category-rename", `重命名 ${ready.rootKey} 分类为 ${label}`);
  return { root: ready.rootKey, category };
}

export async function deleteCategory(key: string, id: string, log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const list = ready.state.categories[ready.rootKey];
  if (!list.some((item) => item.id === id)) return categoryError("error.category.notFound", "分类不存在", { id });
  ready.state.categories[ready.rootKey] = list.filter((item) => item.id !== id);
  delete ready.state.categoryOrder[ready.rootKey][id];
  for (const [skillName, categoryId] of Object.entries(ready.state.categoryMembers[ready.rootKey])) {
    if (categoryId === id) delete ready.state.categoryMembers[ready.rootKey][skillName];
  }
  await writeManagerState(ready.state);
  if (log) log("category-delete", `删除 ${ready.rootKey} 分类 ${id}，技能留在未分类`);
  return { root: ready.rootKey, id };
}

export async function moveCategory(key: string, id: string, targetId?: string, position: string = "before", log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const list = ready.state.categories[ready.rootKey] || [];
  const current = list.find((item) => item.id === id);
  if (!current) return categoryError("error.category.notFound", "分类不存在", { id });
  if (position !== "before" && position !== "after")
    return categoryError("error.category.position", "分类排序位置无效");
  if (targetId && !list.some((item) => item.id === targetId))
    return categoryError("error.category.notFound", "目标分类不存在", { id: targetId });
  if (targetId && targetId === id)
    return { root: ready.rootKey, categories: list };

  const remaining = list.filter((item) => item.id !== id);
  let index = targetId ? remaining.findIndex((item) => item.id === targetId) : -1;
  if (index < 0) index = remaining.length;
  else if (position === "after") index += 1;
  remaining.splice(index, 0, current);
  ready.state.categories[ready.rootKey] = remaining;
  await writeManagerState(ready.state);
  if (log) log("category-reorder", `调整 ${ready.rootKey} 分类顺序: ${current.name} -> ${position} ${targetId || "末尾"}`);
  return { root: ready.rootKey, categories: remaining };
}

export async function sortCategoriesByName(key: string, direction: "asc" | "desc" = "asc", log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const currentList = ready.state.categories[ready.rootKey] || [];
  const list = [...currentList];
  list.sort((a, b) => {
    const cmp = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
    return direction === "desc" ? -cmp : cmp;
  });
  const unchanged = list.length === currentList.length && list.every((item, i) => item.id === currentList[i]?.id);
  if (unchanged) {
    return { root: ready.rootKey, categories: currentList };
  }
  ready.state.categories[ready.rootKey] = list;
  await writeManagerState(ready.state);
  if (log) log("category-sort", `按名称${direction === "desc" ? "降序" : "升序"}排序 ${ready.rootKey} 的分类`);
  return { root: ready.rootKey, categories: list };
}

export async function assignSkillCategory(key: string, skillName: string, categoryId: string, log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  if (!validStateSkillName(skillName))
    return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });
  if (categoryId) {
    const entry = await resolveEntry(ready.root, skillName);
    if (!entry)
      return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });
    if (!ready.state.categories[ready.rootKey].some((item) => item.id === categoryId))
      return categoryError("error.category.notFound", "分类不存在", { id: categoryId });
    const previousId = ready.state.categoryMembers[ready.rootKey][skillName] || "";
    if (previousId !== categoryId) {
      ready.state.categoryOrder[ready.rootKey][previousId] = (ready.state.categoryOrder[ready.rootKey][previousId] || []).filter((name) => name !== skillName);
      const targetOrder = ready.state.categoryOrder[ready.rootKey][categoryId] || [];
      if (!targetOrder.includes(skillName)) targetOrder.push(skillName);
      ready.state.categoryOrder[ready.rootKey][categoryId] = targetOrder;
    }
    ready.state.categoryMembers[ready.rootKey][skillName] = categoryId;
  } else {
    const previousId = ready.state.categoryMembers[ready.rootKey][skillName] || "";
    if (previousId) {
      ready.state.categoryOrder[ready.rootKey][previousId] = (ready.state.categoryOrder[ready.rootKey][previousId] || []).filter((name) => name !== skillName);
      const looseOrder = ready.state.categoryOrder[ready.rootKey][""] || [];
      if (!looseOrder.includes(skillName)) looseOrder.push(skillName);
      ready.state.categoryOrder[ready.rootKey][""] = looseOrder;
    }
    delete ready.state.categoryMembers[ready.rootKey][skillName];
  }
  await writeManagerState(ready.state);
  if (log) log("category-assign", `${ready.rootKey}/${skillName} 归入 ${categoryId || "未分类"}`);
  return { root: ready.rootKey, name: skillName, categoryId: categoryId || null };
}

export async function moveSkillInCategory(key: string, skillName: string, categoryId: string, targetName?: string, position: string = "before", log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  if (!validStateSkillName(skillName))
    return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });
  if (categoryId && !ready.state.categories[ready.rootKey].some((item) => item.id === categoryId))
    return categoryError("error.category.notFound", "分类不存在", { id: categoryId });
  if (position !== "before" && position !== "after")
    return categoryError("error.category.position", "技能排序位置无效");

  const entries = (await scanEntries(ready.root)).entries.map((entry) => entry.name);
  if (!entries.includes(skillName))
    return categoryError("error.skill.notFound", `技能不存在: ${skillName}`, { name: skillName });
  if (targetName && (!validStateSkillName(targetName) || !entries.includes(targetName)))
    return categoryError("error.skill.notFound", `排序目标不存在: ${targetName}`, { name: targetName });

  const members = ready.state.categoryMembers[ready.rootKey];
  const orders = ready.state.categoryOrder[ready.rootKey];
  const previousId = members[skillName] || "";
  const orderedNames = (id: string) => {
    const available = entries.filter((name) => (members[name] || "") === id).sort((a, b) => a.localeCompare(b));
    const availableSet = new Set(available);
    const saved = (orders[id] || []).filter((name) => availableSet.has(name));
    return [...saved, ...available.filter((name) => !saved.includes(name))];
  };
  if (targetName && (members[targetName] || "") !== categoryId)
    return categoryError("error.category.target", "排序目标不属于目标分类", { name: targetName, category: categoryId });

  const sourceOrder = orderedNames(previousId).filter((name) => name !== skillName);
  const targetOrder = previousId === categoryId ? sourceOrder : orderedNames(categoryId).filter((name) => name !== skillName);
  let index = targetName ? targetOrder.indexOf(targetName) : -1;
  if (index < 0) index = targetOrder.length;
  else if (position === "after") index += 1;
  targetOrder.splice(index, 0, skillName);

  if (previousId !== categoryId) orders[previousId] = sourceOrder;
  orders[categoryId] = targetOrder;
  if (categoryId) members[skillName] = categoryId;
  else delete members[skillName];
  await writeManagerState(ready.state);
  if (log) log("category-order", `${ready.rootKey}/${skillName} 移至 ${categoryId || "未分类"} ${position} ${targetName || "末尾"}`);
  return { root: ready.rootKey, name: skillName, categoryId: categoryId || null, order: targetOrder };
}

export async function setCategoryEnabled(key: string, categoryId: string, enabled: boolean, log?: Log, options: ScopeOptions = {}) {
  const ready = await writableCategoryState(key, options);
  if ("ok" in ready) return ready;
  const root = ready.root;
  if (categoryId && categoryId !== "*" && !ready.state.categories[ready.rootKey].some((item) => item.id === categoryId))
    return categoryError("error.category.notFound", "分类不存在", { id: categoryId });
  const scanned = (await scanEntries(root)).entries.map((entry) => entry.name);
  const members = ready.state.categoryMembers[ready.rootKey];
  const names = categoryId === "*"
    ? scanned
    : categoryId
      ? Object.entries(members).filter(([, id]) => id === categoryId).map(([name]) => name)
      : scanned.filter((name) => !members[name]);
  const skipped: string[] = [];
  const changedNames: string[] = [];
  for (const name of names) {
    const result = await applyPolicySkillEnabled(root, name, enabled, ready.state);
    if (result && result.ok === false) {
      if (result.code === "error.skill.notLoadable" || result.code === "error.skill.noFrontmatter") skipped.push(name);
      else if (result.code !== "error.skill.notFound") return result;
      continue;
    }
    changedNames.push(name);
  }
  if (changedNames.length) await writeManagerState(ready.state);
  if (log)
    for (const name of changedNames)
      log(enabled ? "policy-enable" : "policy-disable", `${enabled ? "启用" : "停用"} ${ready.rootKey}/${name}（本地策略，源文件不变）`);
  return { root: ready.rootKey, categoryId: categoryId || null, enabled: enabled === true, changed: changedNames.length, skipped };
}

/** 检查从 root 到 target 之间每一级已存在的子路径是否安全（禁止符号链接，且祖先段须为目录）。 */
async function inspectIntermediateAncestor(
  root: string,
  target: string,
  requireDirectory: boolean,
): Promise<{ unsafe?: string; nonDirectory?: string }> {
  const rootPath = resolve(root);
  const targetPath = resolve(target);
  if (!isSameOrDescendant(rootPath, targetPath) || rootPath === targetPath) return {};
  const rel = relative(rootPath, targetPath);
  const parts = rel.split(sep).filter(Boolean);
  let cursor = rootPath;
  for (let i = 0; i < parts.length; i++) {
    cursor = join(cursor, parts[i]);
    const st = await lstatOrNull(cursor);
    if (!st) break;
    if (st.isSymbolicLink()) return { unsafe: cursor };
    if (requireDirectory && !st.isDirectory()) return { nonDirectory: cursor };
  }
  return {};
}

async function hasSymbolicLinkSegment(root: string, target: string): Promise<boolean> {
  const result = await inspectIntermediateAncestor(root, target, false);
  return Boolean(result.unsafe);
}

async function safeExistingEntryPaths(
  root: string,
  name: string,
  options: { allowNested?: boolean } = {},
) {
  const paths: {path: string; fileName: string; recursive: boolean}[] = [];
  const rootPath = resolve(root);
  let bundle: string | null = null;
  let allowFlat = false;

  if (options.allowNested) {
    if (!validDiscoveryName(name)) return paths;
    if (name === ".") {
      // 公共 Agent 根目录自带 SKILL.md 时，仅定位该文档本身，避免把整个根目录当技能移走。
      const rootDoc = join(rootPath, "SKILL.md");
      const rootDocStat = await lstatOrNull(rootDoc);
      if (rootDocStat && (rootDocStat.isFile() || rootDocStat.isSymbolicLink()))
        paths.push({ path: rootDoc, fileName: "SKILL.md", recursive: false });
      return paths;
    }
    const parts = name.split("/");
    const candidate = resolve(rootPath, ...parts);
    if (!isSameOrDescendant(rootPath, candidate) || rootPath === candidate) return paths;
    bundle = candidate;
    // discoverReadonlyEntries 仅在顶层（depth === 0）识别单文件 .md 技能，嵌套 .md 不作为技能删除。
    allowFlat = parts.length === 1;
  } else {
    bundle = entryPath(rootPath, name);
    if (bundle === null) return paths;
    allowFlat = true;
  }

  const bundleStat = await lstatOrNull(bundle);
  if (bundleStat && (bundleStat.isDirectory() || bundleStat.isSymbolicLink()))
    paths.push({ path: bundle, fileName: name, recursive: true });
  if (allowFlat) {
    const flat = resolve(rootPath, `${name}.md`);
    const flatStat = await lstatOrNull(flat);
    if (flatStat && (flatStat.isFile() || flatStat.isSymbolicLink()))
      paths.push({ path: flat, fileName: `${name}.md`, recursive: false });
  }
  return paths;
}

async function readTrashMetadata(id: string): Promise<TrashMetadata | null> {
  if (entryPath(trashRootPath(), id) === null) return null;
  try {
    const value: TrashMetadata = JSON.parse(
      await fs.readFile(join(trashRootPath(), id, "metadata.json"), "utf8"),
    );
    if (
      !value ||
      value.id !== id ||
      typeof value.name !== "string" ||
      !Array.isArray(value.entries)
    )
      return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Windows Defender / 索引器可能持续占用刚写入的 stage 目录，导致容器目录 rename
 * 在短重试窗口后仍返回 EPERM。此时保留 stage 作为唯一可回滚副本，逐项复制到最终目录，
 * 并最后写 metadata：listTrash() 在复制完整前不会暴露半成品。
 */
async function publishTrashStage(stage: string, finalPath: string, metadata: TrashMetadata, renameOptions?: RenameOptions) {
  try {
    await renameWithRetry(stage, finalPath, renameOptions);
    return { fallback: false, cleanupError: null };
  } catch (caught) { const error = caught as CodedError;
    if (!TRANSIENT_RENAME_CODES.has(error && error.code || "")) throw error;
  }

  await fs.mkdir(finalPath);
  try {
    for (const fileName of metadata.entries) {
      const destEntry = join(finalPath, fileName);
      await fs.mkdir(dirname(destEntry), { recursive: true });
      await fs.cp(join(stage, fileName), destEntry, {
        recursive: true,
        dereference: false,
        errorOnExist: true,
        force: false,
      });
    }
    await fs.writeFile(
      join(finalPath, "metadata.json"),
      `${JSON.stringify(metadata, null, 2)}\n`,
      "utf8",
    );
  } catch (caught) { const error = caught as CodedError;
    await fs
      .rm(finalPath, { recursive: true, force: true })
      .catch(() => undefined);
    throw error;
  }

  let cleanupError = null;
  try {
    await fs.rm(stage, { recursive: true, force: true });
  } catch (caught) { const error = caught as CodedError;
    cleanupError = error;
  }
  return { fallback: true, cleanupError };
}

function trashRootMetadata(definition: SkillRoot) {
  if (definition.kind === "preset") {
    return {
      key: definition.key,
      scope: "preset",
      kind: "preset",
      path: definition.path,
      label: definition.label,
      mutable: definition.mutable,
      ...(definition.localeKey ? { localeKey: definition.localeKey } : {}),
    };
  }
  if (definition.scope !== "project" && rootByKey(definition.key))
    return { key: definition.key, scope: "user", label: definition.label, ...(definition.localeKey ? { localeKey: definition.localeKey } : {}) };
  return {
    key: definition.key,
    scope: "project",
    kind: "project-dsh",
    projectRoot: definition.projectRoot!,
    projectName: definition.projectName,
    label: definition.label,
  };
}

async function restoreRootDefinition(metadata: TrashMetadata, options: MutationOptions = {}): Promise<SkillRoot | OperationError | null | undefined> {
  // version 1 entries predate scoped Trash and always belong to $DSH_HOME/skills.
  if (!metadata.root) return rootByKey("dsh");
  if (metadata.root.kind === "preset") {
    const presetRoot = (options.presetRoots || []).find((r) => r.key === metadata.root?.key);
    if (presetRoot) return checkedWritableRootDefinition(presetRoot);
    if (metadata.root.mutable === true && typeof metadata.root.path === "string" && isAbsolute(metadata.root.path)) {
      return checkedWritableRootDefinition({
        key: metadata.root.key,
        path: metadata.root.path,
        label: metadata.root.label || metadata.root.key,
        rank: 10000,
        mutable: true,
        native: false,
        toggleable: false,
        kind: "preset",
      });
    }
  }
  if (metadata.root.scope === "user" && rootByKey(metadata.root.key))
    return checkedWritableRootDefinition(rootByKey(metadata.root.key));
  if (
    metadata.root.scope !== "project" ||
    metadata.root.kind !== "project-dsh" ||
    typeof metadata.root.key !== "string" ||
    typeof metadata.root.projectRoot !== "string" ||
    !isAbsolute(metadata.root.projectRoot)
  )
    return {
      ok: false,
      error: `回收站条目来源非法: ${metadata.id}`,
      code: "error.trash.invalid",
      params: { id: metadata.id },
    };
  const target = await projectRootForRecord(metadata.root.projectRoot, options.registeredWorkspaces);
  if (!("root" in target)) return target;
  const scopedRoots = options.projectCwds === undefined ? null : await projectRoots(options.projectCwds);
  const root = target.root.key === metadata.root.key && (!scopedRoots || scopedRoots.some(item => item.key === target.root.key)) ? target.root : null;
  if (!root) {
    return {
      ok: false,
      error: `原项目当前不在活动工作区中，无法恢复: ${metadata.root.projectRoot}`,
      code: "error.trash.projectUnavailable",
      params: { path: metadata.root.projectRoot },
    };
  }
  return checkedWritableRootDefinition(root);
}

// 用对象身份保存仅限本进程的一次性凭据，绝不写入持久化状态。
const safeDeleteFailures = new WeakSet<object>();
export function isSafeDeleteFailure(value: unknown): boolean {
  return typeof value === "object" && value !== null && safeDeleteFailures.delete(value);
}

/** 把用户或活动项目的 DSH 根中的单个技能移入 manager-owned 回收站。 */
export async function deleteSkill(root: RootInput, name: string, log?: Log, options: MutationOptions = {}) {
  const result = await deleteSkillImpl(root, name, log, options);
  if ("ok" in result && result.ok === false) safeDeleteFailures.add(result);
  return result;
}

async function deleteSkillImpl(root: RootInput, name: string, log?: Log, options: MutationOptions = {}) {
  const definition = await checkedWritableRootDefinition(root);
  if (definition && definition.ok === false) return definition;
  if (!definition) return readonlyError("delete");
  const resolved = await resolveEntry(definition, name);
  if (resolved === null && !options.repositoryEntryOnly)
    return {
      ok: false,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  const allowNested = definition.key === "agents";
  const targets = (await safeExistingEntryPaths(definition.path, name, { allowNested }))
    .filter(target => !options.repositoryEntryOnly || target.fileName === name);
  if (!targets.length) return { ok: false, error: `技能不存在: ${name}`, code: "error.skill.notFound", params: { name } };
  if (allowNested) {
    for (const target of targets) {
      if (await hasSymbolicLinkSegment(definition.path, target.path))
        return { ok: false, error: `技能目录不安全，拒绝写入: ${target.path}`, code: "error.root.unsafe", params: { path: target.path } };
    }
  } else {
    const bundle = entryPath(definition.path, name);
    if (bundle && (await isDirectoryLink(bundle))) return linkedWriteError(bundle);
  }
  const id = options.repositoryTrash?.id || options.catalogTrash?.id || `${Date.now()}-${randomUUID()}`;
  if (!/^\d+-[a-f0-9-]{36}$/.test(id)) throw codedError("回收站条目编号非法", "error.trash.invalid", { id });
  const trashRoot = trashRootPath();
  const stage = join(trashRoot, `.stage-${options.repositoryTrash ? id : randomUUID()}`);
  const finalPath = join(trashRoot, id);
  const moved = [];
  let cleanupUncertain = false;
  let inFlight: string | undefined;
  await fs.mkdir(stage, { recursive: true });
  try {
    for (const target of targets) {
      const destination = join(stage, target.fileName);
      await fs.mkdir(dirname(destination), { recursive: true });
      inFlight = destination;
      const transferred = await movePathWithFallback(
        target.path,
        destination,
        options.renameOptions,
      );
      moved.push({ ...target, destination });
      inFlight = undefined;
      if (transferred.cleanupError) cleanupUncertain = true;
      if (transferred.cleanupError && log)
        log(
          "trash-source-warning",
          `技能已跨盘移入回收站，但源盘隐藏副本等待后续清理: ${transferred.quarantine}（${transferred.cleanupError.message || transferred.cleanupError}）`,
        );
    }
    const metadata = {
      version: 2,
      id,
      name,
      deletedAt: new Date().toISOString(),
      entries: moved.map((item) => item.fileName),
      root: trashRootMetadata(definition),
      ...(options.repositoryTrash ? { repository: options.repositoryTrash.repository } : {}),
      ...(options.catalogTrash ? { catalog: options.catalogTrash.ids } : {}),
    };
    await fs.writeFile(
      join(stage, "metadata.json"),
      `${JSON.stringify(metadata, null, 2)}\n`,
      "utf8",
    );
    const published = await publishTrashStage(
        stage,
        finalPath,
        metadata,
        options.renameOptions,
      );
    if (published.cleanupError && log)
      log(
        "trash-stage-warning",
        `回收站已发布，但临时目录等待后续清理: ${stage}（${published.cleanupError.message || published.cleanupError}）`,
      );
    if (log) log("trash", `移到回收站 ${name} -> ${finalPath}`);
    return { id, name, deletedAt: metadata.deletedAt, root: metadata.root };
  } catch (caught) { const error = caught as CodedError;
    const rollbackFailures = [];
    for (const item of moved.reverse()) {
      try {
        const restored = await movePathWithFallback(
          item.destination,
          item.path,
          options.renameOptions,
        );
        if (restored.cleanupError) cleanupUncertain = true;
      } catch (caught) { const rollbackError = caught as CodedError;
        rollbackFailures.push({
          path: item.destination,
          error: String(
            rollbackError && rollbackError.message
              ? rollbackError.message
              : rollbackError,
          ),
        });
      }
    }
    if (rollbackFailures.length) {
      const causeText = String(error && error.message ? error.message : error);
      throw codedError(
        `${causeText}；移入回收站回滚失败，未恢复内容保留在: ${stage}`,
        "error.trash.rollbackFailed",
        { path: stage, error: causeText },
      );
    }
    try {
      // 移动中途失败时源文件可能已丢失，此时不得签发安全回滚凭据。
      for (const target of targets) if (!await lstatOrNull(target.path)) cleanupUncertain = true;
      if (inFlight && await lstatOrNull(inFlight)) cleanupUncertain = true;
      if (!cleanupUncertain) await fs.rm(stage, { recursive: true, force: true });
    } catch { cleanupUncertain = true; }
    if (!cleanupUncertain) {
      const receipt = Object.assign(new Error(error?.message || String(error)), error);
      safeDeleteFailures.add(receipt);
      throw receipt;
    }
    throw error;
  }
}

export async function listTrash() {
  let items;
  try {
    items = await fs.readdir(trashRootPath(), { withFileTypes: true });
  } catch {
    return [];
  }
  const result = [];
  for (const item of items) {
    if (!item.isDirectory() || item.name.startsWith(".")) continue;
    const metadata = await readTrashMetadata(item.name);
    if (metadata) result.push(metadata);
  }
  return result.sort((a, b) =>
    String(b.deletedAt).localeCompare(String(a.deletedAt)),
  );
}

export async function restoreTrash(id: string, log?: Log, options: MutationOptions = {}) {
  const metadata = await readTrashMetadata(id);
  if (!metadata)
    return {
      ok: false,
      error: `回收站条目不存在: ${id}`,
      code: "error.trash.notFound",
      params: { id },
    };
  const definition = await restoreRootDefinition(metadata, options);
  if (!definition || definition.ok === false)
    return definition || readonlyError("restore");
  const root = definition.path;
  const allowNested = definition.key === "agents";
  const conflicts = await safeExistingEntryPaths(root, metadata.name, { allowNested });
  if (conflicts.length)
    return {
      ok: false,
      error: `无法恢复，同名技能已存在: ${metadata.name}`,
      code: "error.trash.conflict",
      params: { name: metadata.name },
    };
  const itemRoot = join(trashRootPath(), id);
  const resolvedRoot = resolve(root);
  if (
    !metadata.entries.length ||
    (allowNested ? !validDiscoveryName(metadata.name) : entryPath(resolvedRoot, metadata.name) === null)
  ) {
    throw codedError("回收站条目路径非法", "error.trash.invalid", { id });
  }
  const allowedEntries =
    metadata.name === "."
      ? new Set(["SKILL.md"])
      : allowNested && metadata.name.includes("/")
        ? new Set([metadata.name])
        : new Set([metadata.name, `${metadata.name}.md`]);
  const seenEntries = new Set<string>();
  const planned: { source: string; destination: string; destParent: string }[] = [];
  for (const fileName of metadata.entries) {
    const source = join(itemRoot, fileName);
    const destination = join(root, fileName);
    if (
      typeof fileName !== "string" ||
      !allowedEntries.has(fileName) ||
      seenEntries.has(fileName) ||
      !isSameOrDescendant(itemRoot, source) ||
      itemRoot === source ||
      !isSameOrDescendant(resolvedRoot, destination) ||
      resolvedRoot === destination
    )
      throw codedError("回收站条目路径非法", "error.trash.invalid", { id });
    seenEntries.add(fileName);
    const destParent = dirname(destination);
    if (allowNested && destParent !== resolvedRoot) {
      const parentCheck = await inspectIntermediateAncestor(resolvedRoot, destParent, true);
      if (parentCheck.unsafe) {
        return {
          ok: false,
          error: `技能目录不安全，拒绝写入: ${destParent}`,
          code: "error.root.unsafe",
          params: { path: destParent },
        };
      }
      if (parentCheck.nonDirectory) {
        return {
          ok: false,
          error: `无法恢复，同名技能已存在: ${metadata.name}`,
          code: "error.trash.conflict",
          params: { name: metadata.name },
        };
      }
    }
    if (await lstatOrNull(destination)) {
      return {
        ok: false,
        error: `无法恢复，同名技能已存在: ${metadata.name}`,
        code: "error.trash.conflict",
        params: { name: metadata.name },
      };
    }
    planned.push({ source, destination, destParent });
  }
  const rootAlreadyExisted = Boolean(await lstatOrNull(resolvedRoot));
  await fs.mkdir(root, { recursive: true });
  const createdDirs: string[] = [];
  const moved = [];
  let committed = false;
  try {
    for (const entry of planned) {
      if (allowNested && entry.destParent !== resolvedRoot) {
        // 仅记录本次实际新建的空祖先目录，失败回滚时按从深到浅顺序清理。
        let cursor = resolvedRoot;
        for (const part of relative(resolvedRoot, entry.destParent).split(sep).filter(Boolean)) {
          cursor = join(cursor, part);
          if (!(await lstatOrNull(cursor))) {
            await fs.mkdir(cursor);
            createdDirs.push(cursor);
          }
        }
      }
      await movePathWithFallback(entry.source, entry.destination, options.renameOptions);
      moved.push(entry);
    }
    if (options.repositoryRestore) {
      // Atomic success receipt: deleting a Trash entry is NOT evidence that its
      // files were restored. Keep this hidden receipt until provenance commits.
      await fs.rename(itemRoot, join(trashRootPath(), `.restored-${id}`));
    } else await fs.rm(itemRoot, { recursive: true, force: true });
    committed = true;
    if (log) log("restore", `从回收站恢复 ${metadata.name} -> ${root}`);
    return { id, name: metadata.name, root: trashRootMetadata(definition) };
  } catch (caught) { const error = caught as CodedError;
    if (committed) throw error;
    for (const item of moved.reverse())
      await movePathWithFallback(
        item.destination,
        item.source,
        options.renameOptions,
      ).catch(() => undefined);
    for (const dir of createdDirs.reverse())
      await fs.rmdir(dir).catch(() => undefined);
    if (!rootAlreadyExisted) await fs.rmdir(resolvedRoot).catch(() => undefined);
    throw error;
  }
}

async function forgetCategoryMember(metadata: TrashMetadata) {
  // 回收站目录已经删除。这里单独再写一次状态；写入失败时成员记录会留下，同名新建可能回到旧分类。不再回滚已删除的回收站目录。
  const key = metadata.root?.key;
  if (!key || !validStateSkillName(metadata.name)) return;
  // 如果当前来源下已经存在同名的现役技能，则保留现役技能的分类、排序与自定义备注，不予误删。
  if (key) {
    try {
      const root = await resolvedCategoryRoot(key, metadata.root?.projectRoot ? { projectCwds: [metadata.root.projectRoot] } : {});
      if (root) {
        const activeEntry = await resolveEntry(root, metadata.name);
        if (activeEntry) return;
      }
    } catch {
      // 容错处理：若检查异常则继续保守清理
    }
  }
  const current = await readManagerState();
  if (current.writable === false) return;
  const members = current.state.categoryMembers[key];
  const orders = current.state.categoryOrder[key];
  const hasMember = !!(members && members[metadata.name]);
  const hasOrder = !!(orders && Object.values(orders).some((names) => names.includes(metadata.name)));
  const hasNote = !!(current.state.customNotes?.[key]?.[metadata.name]);
  if (!hasMember && !hasOrder && !hasNote) return;
  if (members) delete members[metadata.name];
  if (orders) {
    for (const id of Object.keys(orders))
      orders[id] = orders[id].filter((name) => name !== metadata.name);
  }
  if (current.state.customNotes?.[key]?.[metadata.name]) {
    delete current.state.customNotes[key][metadata.name];
  }
  await writeManagerState(current.state);
}

export async function permanentlyDeleteTrash(id: string, log?: Log) {
  const metadata = await readTrashMetadata(id);
  if (!metadata)
    return {
      ok: false,
      error: `回收站条目不存在: ${id}`,
      code: "error.trash.notFound",
      params: { id },
    };
  await fs.rm(join(trashRootPath(), id), { recursive: true, force: true });
  await forgetCategoryMember(metadata);
  if (log) log("trash-delete", `永久删除回收站条目 ${metadata.name} (${id})`);
  return { id, name: metadata.name };
}

// ── 导入 ────────────────────────────────────────────────────────────────────

/** 分析来源：单 skill 目录 / 单 .md 文件 / 批量目录。 */
async function analyzeSource(source: string): Promise<SourceAnalysis> {
  const lst = await lstatOrNull(source);
  if (!lst) {
    return {
      kind: "none",
      error: `路径不存在: ${source}`,
      code: "error.source.notFound",
      params: { path: source },
    };
  }
  let st;
  try {
    st = await fs.stat(source);
  } catch {
    return {
      kind: "none",
      error: lst.isSymbolicLink()
        ? `技能来源包含无效或循环符号链接: ${source}`
        : `路径不存在: ${source}`,
      code: lst.isSymbolicLink() ? "error.source.symlink" : "error.source.notFound",
      params: { path: source },
    };
  }
  if (st.isDirectory()) {
    const sk = join(source, "SKILL.md");
    const skLst = await lstatOrNull(sk);
    if (skLst) {
      const skSt = await statOrNull(sk);
      if (!skSt) {
        return {
          kind: "none",
          error: `技能来源包含无效或循环符号链接: ${sk}`,
          code: "error.source.symlink",
          params: { path: sk },
        };
      }
      if (skSt.isFile()) {
        return {
          kind: "single",
          rawName: basename(source),
          kebab: toKebab(basename(source)),
          source,
          isDir: true,
          skillFile: sk,
        };
      }
    }
    return { kind: "batch", rawName: basename(source), source, isDir: true };
  }
  if (st.isFile() && source.toLowerCase().endsWith(".md")) {
    if (basename(source).toLowerCase() === "skill.md") {
      const parent = dirname(source);
      return {
        kind: "single",
        rawName: basename(parent),
        kebab: toKebab(basename(parent)),
        source: parent,
        isDir: true,
        skillFile: source,
      };
    }
    const rawName = basename(source).slice(0, -3);
    return {
      kind: "single",
      rawName,
      kebab: toKebab(rawName),
      source,
      isDir: false,
      skillFile: source,
    };
  }
  return {
    kind: "none",
    error: `无法识别的 skill 来源: ${source}`,
    code: "error.source.unrecognized",
    params: { path: source },
  };
}

async function collectCandidates(dir: string): Promise<ImportCandidate[]> {
  const items = await fs.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const it of items) {
    const itemPath = join(dir, it.name);
    const st = await statOrNull(itemPath);
    if (!st) {
      // 保留失效 .md 软链候选，交由 preflightCandidates 逐条报错而不阻断其它有效项。
      if (
        it.isSymbolicLink() &&
        it.name.toLowerCase().endsWith(".md") &&
        it.name.toLowerCase() !== "skill.md"
      ) {
        out.push({
          source: itemPath,
          kebab: toKebab(it.name.slice(0, -3)),
          rawName: it.name.slice(0, -3),
          isDir: false,
        });
      }
      continue;
    }
    if (st.isDirectory()) {
      const sk = join(itemPath, "SKILL.md");
      const skLst = await lstatOrNull(sk);
      const skSt = skLst ? await statOrNull(sk) : null;
      if (skSt?.isFile() || skLst?.isSymbolicLink()) {
        out.push({
          source: itemPath,
          kebab: toKebab(it.name),
          rawName: it.name,
          isDir: true,
        });
      }
    } else if (
      st.isFile() &&
      it.name.toLowerCase().endsWith(".md") &&
      it.name.toLowerCase() !== "skill.md"
    ) {
      out.push({
        source: itemPath,
        kebab: toKebab(it.name.slice(0, -3)),
        rawName: it.name.slice(0, -3),
        isDir: false,
      });
    }
  }
  return out;
}

/** 允许指向真实目录/文件的来源软链，但拒绝断链、循环引用、非常规文件与超深目录。 */
async function validateImportSourceTree(source: string) {
  const pending: { path: string; depth: number; ancestors: Set<string> }[] = [
    { path: source, depth: 0, ancestors: new Set<string>() },
  ];
  while (pending.length) {
    const current = pending.pop()!;
    let st;
    try {
      st = await fs.stat(current.path);
    } catch {
      const lst = await lstatOrNull(current.path);
      if (lst?.isSymbolicLink()) {
        throw codedError(
          `技能来源包含无效或循环符号链接: ${current.path}`,
          "error.source.symlink",
          { path: current.path },
        );
      }
      throw codedError(
        `路径不存在或不可读: ${current.path}`,
        "error.source.notFound",
        { path: current.path },
      );
    }
    if (st.isFile()) continue;
    if (!st.isDirectory()) {
      throw codedError(
        `技能来源包含无效或循环符号链接: ${current.path}`,
        "error.source.symlink",
        { path: current.path },
      );
    }
    if (current.depth > MAX_SOURCE_DEPTH)
      throw codedError(
        `skill 来源目录层级超过 ${MAX_SOURCE_DEPTH} 层: ${source}`,
        "error.source.tooDeep",
        { depth: MAX_SOURCE_DEPTH, path: source },
      );
    const realDir = pathIdentity(await fs.realpath(current.path));
    if (current.ancestors.has(realDir)) {
      throw codedError(
        `技能来源包含无效或循环符号链接: ${current.path}`,
        "error.source.symlink",
        { path: current.path },
      );
    }
    const nextAncestors = new Set(current.ancestors).add(realDir);
    const items = await fs.readdir(current.path, { withFileTypes: true });
    for (const item of items) {
      pending.push({
        path: join(current.path, item.name),
        depth: current.depth + 1,
        ancestors: nextAncestors,
      });
    }
  }
}

/** 确保复制进暂存目录的产物均为普通文件/目录，不包含遗留符号链接。 */
async function assertNoSymbolicLinksInStage(stageRoot: string) {
  const pending = [stageRoot];
  while (pending.length) {
    const current = pending.pop()!;
    const st = await fs.lstat(current);
    if (st.isSymbolicLink())
      throw codedError(
        `技能来源包含无效或循环符号链接: ${current}`,
        "error.source.symlink",
        { path: current },
      );
    if (!st.isDirectory()) continue;
    for (const item of await fs.readdir(current, { withFileTypes: true })) {
      const child = join(current, item.name);
      if (item.isSymbolicLink())
        throw codedError(
          `技能来源包含无效或循环符号链接: ${child}`,
          "error.source.symlink",
          { path: child },
        );
      if (item.isDirectory()) pending.push(child);
    }
  }
}

function temporaryPath(target: string, kind: string) {
  return join(
    dirname(target),
    `.${basename(target)}.dssm-${kind}-${randomUUID()}`,
  );
}

/** dry-run 预检执行与正式导入相同的有效性/深度检查，预检失败即结论，不再进入覆盖确认。
 *  预检与实导之间来源被替换的竞态仍由实导阶段的复制后校验兜底。 */
async function preflightCandidates(pending: ImportPending[], conflicts: ImportConflict[], failed: ImportFailure[]) {
  for (const group of [pending, conflicts]) {
    for (let i = group.length - 1; i >= 0; i--) {
      const candidate = group[i];
      try {
        await validateImportSourceTree(candidate.source);
      } catch (caught) { const error = caught as CodedError;
        failed.push(
          attachCode(
            {
              source: candidate.source,
              error: String(error && error.message ? error.message : error),
            },
            error,
          ),
        );
        group.splice(i, 1);
      }
    }
  }
}

/** 先解引用复制到同目录临时路径，使落盘技能自包含且复制失败时不触碰现有技能。 */
async function copyToTemporary(source: string, target: string, isDir: boolean) {
  const temp = temporaryPath(target, "stage");
  try {
    await validateImportSourceTree(source);
    if (isDir)
      await fs.cp(source, temp, { recursive: true, dereference: true });
    else await fs.copyFile(source, temp);
    await assertNoSymbolicLinksInStage(temp);
    return temp;
  } catch (caught) { const error = caught as CodedError;
    await fs.rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

/** 临时副本就绪后再替换；替换失败时尽力恢复旧条目。 */
async function replaceWithCopy(source: string, dest: string, isDir: boolean, existing: string[] = []) {
  for (const path of [dest, ...existing]) {
    if (await isDirectoryLink(path))
      throw codedError(`目录链接不能删除或覆盖: ${path}`, "error.skill.linked", { path });
  }
  const stage = await copyToTemporary(source, dest, isDir);
  const backups = [];
  try {
    for (const path of existing) {
      const backup = temporaryPath(path, "backup");
      await renameWithRetry(path, backup);
      backups.push({ path, backup });
    }
    await renameWithRetry(stage, dest);
  } catch (caught) { const error = caught as CodedError;
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
    const rollbackFailures = [];
    for (const item of backups.reverse()) {
      try {
        await renameWithRetry(item.backup, item.path);
      } catch {
        rollbackFailures.push(item.backup);
      }
    }
    if (rollbackFailures.length) {
      const causeText = String(error && error.message ? error.message : error);
      throw codedError(
        `${causeText}；覆盖导入回滚失败，备份保留在: ${rollbackFailures.join("、")}`,
        "error.import.rollbackFailed",
        { path: rollbackFailures.join("; "), error: causeText },
      );
    }
    throw error;
  }
  const warnings: Diagnostic[] = [];
  for (const item of backups) {
    try {
      await fs.rm(item.backup, { recursive: true, force: true });
    } catch (caught) { const error = caught as CodedError;
      warnings.push({
        code: "warning.backupUncleaned",
        params: {
          path: item.backup,
          error: String(error && error.message ? error.message : error),
        },
        error: `旧版本备份未清理: ${item.backup}（${String(error && error.message ? error.message : error)}）`,
      });
    }
  }
  return warnings;
}

/**
 * 导入技能到目标根。
 * options: { conflict: 'skip'|'overwrite', dryRun: boolean }
 * 成功返回 { kind, imported, skipped, failed }；失败返回 { ok:false, error }。
 */
export async function importSkill(source: string, log?: Log, options: MutationOptions = {}): Promise<ImportResult> {
  const requestedRoot = Object.prototype.hasOwnProperty.call(options, "root") ? options.root : rootByKey("dsh");
  const definition = await checkedWritableRootDefinition(requestedRoot);
  if (definition && definition.ok === false) return definition;
  if (!definition) return readonlyError("create");
  const targetRoot = definition.path;
  const conflict = options.conflict === "overwrite" ? "overwrite" : "skip";
  const dryRun = options.dryRun === true;

  const analysis = await analyzeSource(source);
  if (analysis.kind === "none")
    return {
      ok: false,
      error: analysis.error || "无法识别的 skill 来源",
      code: analysis.code || "error.source.unrecognized",
      params: analysis.params,
    };
  if (await pathsOverlap(analysis.source, targetRoot))
    return {
      ok: false,
      error: "导入来源不能与 DSH 技能目录相同、包含或位于其中",
      code: "error.import.overlap",
    };

  let candidates = [];
  if (analysis.kind === "single") {
    candidates = [
      {
        source: analysis.source,
        kebab: analysis.kebab,
        rawName: analysis.rawName,
        isDir: analysis.isDir,
      },
    ];
  } else {
    try {
      candidates = await collectCandidates(source);
    } catch (caught) { const error = caught as CodedError;
      return attachCode(
        {
          ok: false,
          error: String(error && error.message ? error.message : error),
        },
        error,
      );
    }
    if (candidates.length === 0)
      return {
        ok: false,
        error: `目录下未找到任何 skill 条目（需含 SKILL.md 的子目录或 .md 文件）: ${source}`,
        code: "error.import.emptySource",
        params: { path: source },
      };
  }

  const pending: ImportPending[] = [];
  const conflicts: ImportConflict[] = [];
  const failed: ImportFailure[] = [];
  const imported: NonNullable<ImportResult["imported"]> = [];
  const skipped: NonNullable<ImportResult["skipped"]> = [];

  const nameCount = new Map<string, number>();
  for (const candidate of candidates) {
    if (
      candidate.kebab &&
      KEBAB_RE.test(candidate.kebab) &&
      entryPath(targetRoot, candidate.kebab) !== null
    )
      nameCount.set(candidate.kebab, (nameCount.get(candidate.kebab) || 0) + 1);
  }

  function failureResult() {
    return {
      ok: false,
      // 聚合失败明细的原文；前端优先展示已翻译的 failed 明细，此处仅作兜底。
      error: failed.map((item) => item.error).join("；"),
      code: "error.import.failed",
      kind: analysis.kind,
      imported,
      skipped,
      failed,
    };
  }

  for (const c of candidates) {
    if (
      !c.kebab ||
      !KEBAB_RE.test(c.kebab) ||
      entryPath(targetRoot, c.kebab) === null
    ) {
      failed.push({
        source: c.source,
        error: `无法生成合法 kebab-case 名称（原始名: ${c.rawName || basename(c.source)}）`,
        code: "error.import.invalidName",
        params: { name: c.rawName || basename(c.source) },
      });
      continue;
    }
    if (nameCount.get(c.kebab)! > 1) {
      failed.push({
        source: c.source,
        error: `批量来源中存在多个同名插件: ${c.kebab}`,
        code: "error.import.duplicateName",
        params: { name: c.kebab },
      });
      continue;
    }
    const linkPath = join(targetRoot, c.kebab);
    if (await isDirectoryLink(linkPath)) {
      failed.push({
        source: c.source,
        error: `目录链接不能删除或覆盖: ${linkPath}`,
        code: "error.skill.linked",
        params: { path: linkPath },
      });
      continue;
    }
    const dest = c.isDir
      ? join(targetRoot, c.kebab)
      : join(targetRoot, `${c.kebab}.md`);
    const paths = [
      join(targetRoot, c.kebab),
      join(targetRoot, `${c.kebab}.md`),
    ];
    const existing = [];
    for (const path of paths) {
      try {
        await fs.stat(path);
        existing.push(path);
      } catch {}
    }
    if (existing.length) {
      conflicts.push({
        name: c.kebab,
        source: c.source,
        isDir: c.isDir,
        paths: existing,
      });
      continue;
    }
    pending.push({ name: c.kebab, source: c.source, isDir: c.isDir, dest });
  }

  if (pending.length === 0 && conflicts.length === 0) return failureResult();

  if (dryRun) {
    // 预检即结论：与正式导入同口径执行符号链接/深度检查，避免预检通过、确认覆盖后实导才失败。
    await preflightCandidates(pending, conflicts, failed);
    if (pending.length === 0 && conflicts.length === 0) return failureResult();
    return { kind: analysis.kind, pending, conflicts, failed };
  }

  if (!dryRun && options.beforeImport) await options.beforeImport(pending, conflicts, failed);

  if (
    pending.length > 0 ||
    (conflict === "overwrite" && conflicts.length > 0)
  ) {
    await fs.mkdir(targetRoot, { recursive: true });
  }

  for (const p of pending) {
    try {
      const warnings = await replaceWithCopy(p.source, p.dest, p.isDir);
      imported.push({ name: p.name, overwritten: false, warnings });
      if (log) log("import", `导入 ${p.source} -> ${p.dest}`);
    } catch (caught) { const e = caught as CodedError;
      failed.push(
        attachCode(
          { source: p.source, error: String(e && e.message ? e.message : e) },
          e,
        ),
      );
    }
  }

  if (conflict === "overwrite") {
    for (const c of conflicts) {
      try {
        const dest = c.isDir
          ? join(targetRoot, c.name)
          : join(targetRoot, `${c.name}.md`);
        const warnings = await replaceWithCopy(
          c.source,
          dest,
          c.isDir,
          c.paths,
        );
        imported.push({ name: c.name, overwritten: true, warnings });
        if (log) log("import-overwrite", `覆盖导入 ${c.source} -> ${dest}`);
      } catch (caught) { const e = caught as CodedError;
        failed.push(
          attachCode(
            { source: c.source, error: String(e && e.message ? e.message : e) },
            e,
          ),
        );
      }
    }
  } else {
    for (const c of conflicts) skipped.push({ name: c.name, source: c.source });
  }

  if (failed.length && imported.length === 0) return failureResult();
  return { kind: analysis.kind, imported, skipped, failed };
}

// ── 浏览器上传导入 ──────────────────────────────────────────────────────────

/**
 * 校验浏览器或 ZIP 提供的相对路径。上传内容始终写成普通文件，不解释 ZIP 的链接元数据。
 * 这样既不依赖浏览器泄露本机绝对路径，也不会让归档跨出管理器暂存目录。
 */
function normalizeUploadPath(input: string) {
  const raw = String(input == null ? "" : input).replace(/\\/g, "/");
  if (
    !raw ||
    raw.length > MAX_UPLOAD_PATH_LENGTH ||
    raw.includes("\0") ||
    raw.startsWith("/") ||
    /^[A-Za-z]:/.test(raw) ||
    raw.startsWith("//")
  ) {
    throw codedError(`上传条目路径非法: ${raw}`, "error.upload.path", {
      path: raw,
    });
  }
  const directory = raw.endsWith("/");
  const parts = raw
    .split("/")
    .filter((_, index, all) => !(directory && index === all.length - 1));
  if (
    !parts.length ||
    parts.length > MAX_SOURCE_DEPTH ||
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        part.length > MAX_ENTRY_NAME_LENGTH ||
        WINDOWS_DEVICE_NAME_RE.test(part),
    )
  ) {
    throw codedError(`上传条目路径非法: ${raw}`, "error.upload.path", {
      path: raw,
    });
  }
  return { path: parts.join("/"), directory };
}

function decodeUploadBase64(value: string, maxBytes: number, code = "error.upload.tooLarge") {
  const raw = String(value == null ? "" : value);
  const padding = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  const dataLength = raw.length - padding;
  const firstPadding = raw.indexOf("=");
  if (
    raw.length % 4 !== 0 ||
    (firstPadding !== -1 && firstPadding !== dataLength)
  ) {
    throw codedError("上传内容不是合法 Base64", "error.upload.encoding");
  }
  const decodedLength = (raw.length / 4) * 3 - padding;
  if (decodedLength > maxBytes)
    throw codedError(`上传内容超过 ${maxBytes} 字节限制`, code, {
      limit: maxBytes,
    });
  // 避免对数 MiB 字符串使用带重复分组的正则；V8 可能在合法大文件上耗尽调用栈。
  for (let index = 0; index < dataLength; index += 1) {
    const char = raw.charCodeAt(index);
    if (
      !(
        (char >= 65 && char <= 90) ||
        (char >= 97 && char <= 122) ||
        (char >= 48 && char <= 57) ||
        char === 43 ||
        char === 47
      )
    ) {
      throw codedError("上传内容不是合法 Base64", "error.upload.encoding");
    }
  }
  const bytes = Buffer.from(raw, "base64");
  return bytes;
}

function uploadError(error: CodedError): OperationError {
  return attachCode(
    {
      ok: false,
      error: String(error && error.message ? error.message : error),
    },
    error,
  );
}

async function writeUploadedEntries(contentRoot: string, entries: UploadInput["entries"]) {
  if (!Array.isArray(entries) || entries.length === 0)
    throw codedError("上传内容为空", "error.upload.empty");
  if (entries.length > MAX_UPLOAD_ENTRIES)
    throw codedError(
      `上传条目超过 ${MAX_UPLOAD_ENTRIES} 个`,
      "error.upload.tooMany",
      { limit: MAX_UPLOAD_ENTRIES },
    );
  let total = 0;
  const seen = new Set();
  for (const entry of entries) {
    const normalized = normalizeUploadPath(entry && entry.path);
    const key = normalized.path.toLowerCase();
    if (seen.has(key))
      throw codedError(
        `上传内容包含重复路径: ${normalized.path}`,
        "error.upload.duplicate",
        { path: normalized.path },
      );
    seen.add(key);
    if (normalized.directory) continue;
    const bytes = decodeUploadBase64(
      entry && entry.data,
      MAX_UPLOAD_ENTRY_BYTES,
    );
    total += bytes.length;
    if (total > MAX_UPLOAD_TOTAL_BYTES)
      throw codedError(
        `上传内容总大小超过 ${MAX_UPLOAD_TOTAL_BYTES} 字节`,
        "error.upload.tooLarge",
        { limit: MAX_UPLOAD_TOTAL_BYTES },
      );
    const target = join(contentRoot, ...normalized.path.split("/"));
    if (!isSameOrDescendant(contentRoot, target))
      throw codedError(
        `上传条目路径非法: ${normalized.path}`,
        "error.upload.path",
        { path: normalized.path },
      );
    await fs.mkdir(dirname(target), { recursive: true });
    await fs.writeFile(target, bytes);
  }
}

async function writeUploadedZip(contentRoot: string, encoded: string) {
  const archive = decodeUploadBase64(
    encoded,
    MAX_UPLOAD_ARCHIVE_BYTES,
    "error.upload.archiveTooLarge",
  );
  let count = 0;
  let total = 0;
  let files;
  try {
    files = unzipSync(archive, {
      filter(info) {
        const normalized = normalizeUploadPath(info.name);
        count += 1;
        if (count > MAX_UPLOAD_ENTRIES)
          throw codedError(
            `ZIP 条目超过 ${MAX_UPLOAD_ENTRIES} 个`,
            "error.upload.tooMany",
            { limit: MAX_UPLOAD_ENTRIES },
          );
        if (!normalized.directory && info.originalSize > MAX_UPLOAD_ENTRY_BYTES)
          throw codedError(
            `ZIP 条目过大: ${normalized.path}`,
            "error.upload.tooLarge",
            { limit: MAX_UPLOAD_ENTRY_BYTES },
          );
        total += normalized.directory ? 0 : info.originalSize;
        if (total > MAX_UPLOAD_TOTAL_BYTES)
          throw codedError(
            `ZIP 解压后总大小超过 ${MAX_UPLOAD_TOTAL_BYTES} 字节`,
            "error.upload.tooLarge",
            { limit: MAX_UPLOAD_TOTAL_BYTES },
          );
        return !normalized.directory;
      },
    });
  } catch (caught) { const error = caught as CodedError;
    if (error && /^error\./.test(String(error.code || ""))) throw error;
    throw codedError(
      `ZIP 无法解压: ${String(error && error.message ? error.message : error)}`,
      "error.upload.zipInvalid",
    );
  }
  const entries = Object.entries(files).map(([path, bytes]) => ({
    path,
    data: Buffer.from(bytes).toString("base64"),
  }));
  await writeUploadedEntries(contentRoot, entries);
}

async function prepareUploadedSource(sessionRoot: string, input: UploadInput) {
  const contentRoot = join(sessionRoot, "content");
  await fs.mkdir(contentRoot, { recursive: true });
  if (input && input.zip !== undefined)
    await writeUploadedZip(contentRoot, input.zip);
  else await writeUploadedEntries(contentRoot, input && input.entries);

  const rootSkill = join(contentRoot, "SKILL.md");
  const rootSkillStat = await lstatOrNull(rootSkill);
  if (!rootSkillStat || !rootSkillStat.isFile()) return contentRoot;

  const doc = parseSkillDoc(await fs.readFile(rootSkill, "utf8"));
  const fallback = String((input && input.name) || "uploaded-skill")
    .replace(/\.zip$/i, "")
    .replace(/^skill\.md$/i, "uploaded-skill");
  const skillName = toKebab(doc.map.name || fallback);
  if (
    !skillName ||
    !KEBAB_RE.test(skillName) ||
    entryPath(contentRoot, skillName) === null
  ) {
    throw codedError(
      `无法生成合法 kebab-case 名称（原始名: ${doc.map.name || fallback}）`,
      "error.import.invalidName",
      { name: doc.map.name || fallback },
    );
  }
  const batchRoot = join(sessionRoot, "batch");
  const wrappedRoot = join(batchRoot, skillName);
  await fs.mkdir(batchRoot, { recursive: true });
  await renameWithRetry(contentRoot, wrappedRoot);
  return batchRoot;
}

/** 在 manager 私有临时目录复用安全解压链路，回调返回后自动清理暂存目录。 */
export async function withStagedUpload<T>(input: UploadInput, handler: (skillDir: string, skillName: string) => Promise<T>): Promise<T> {
  const uploadHome = join(managerHomePath(), "uploads");
  const sessionRoot = join(uploadHome, `.upload-${randomUUID()}`);
  try {
    await fs.mkdir(sessionRoot, { recursive: true });
    const batchRoot = await prepareUploadedSource(sessionRoot, input || {});
    const entries = (await fs.readdir(batchRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory());
    if (entries.length !== 1) throw codedError("目录更新包必须是单个完整技能目录", "error.repo.conflict");
    const skillName = entries[0].name;
    return await handler(join(batchRoot, skillName), skillName);
  } finally {
    await fs
      .rm(sessionRoot, { recursive: true, force: true })
      .catch(() => undefined);
  }
}

/**
 * 接收浏览器读取后的内容，在 manager 私有目录暂存并复用现有原子导入链路。
 * input: { name, entries:[{path,data(base64)}] } 或 { name, zip:base64 }。
 */
export async function importUploadedSkill(input: UploadInput, log?: Log, options: MutationOptions = {}): Promise<ImportResult> {
  const uploadHome = join(managerHomePath(), "uploads");
  const sessionRoot = join(uploadHome, `.upload-${randomUUID()}`);
  try {
    await fs.mkdir(sessionRoot, { recursive: true });
    const source = await prepareUploadedSource(sessionRoot, input || {});
    return await importSkill(source, log, options);
  } catch (caught) { const error = caught as CodedError;
    return uploadError(error);
  } finally {
    await fs
      .rm(sessionRoot, { recursive: true, force: true })
      .catch(() => undefined);
  }
}

// ── 创建 / 详情 / Provider ─────────────────────────────────────────────────

function yamlString(value: string) {
  return JSON.stringify(String(value));
}

export async function createSkill(input: CreateInput, log?: Log, options: MutationOptions = {}) {
  const requestedRoot = Object.prototype.hasOwnProperty.call(options, "root")
    ? options.root
    : rootByKey("dsh");
  const definition = await checkedWritableRootDefinition(requestedRoot);
  if (definition && definition.ok === false) return definition;
  if (!definition) return readonlyError("create");
  const root = definition.path;
  const requestedName = String((input && input.name) || "").trim();
  const name = toKebab(requestedName);
  const description = String((input && input.description) || "").trim();
  const body = String((input && input.body) || "").trim();
  if (!name || !KEBAB_RE.test(name) || entryPath(root, name) === null)
    return {
      ok: false,
      error: `无法生成合法 kebab-case 名称（原始名: ${requestedName}）`,
      code: "error.import.invalidName",
      params: { name: requestedName },
    };
  if (!description)
    return {
      ok: false,
      error: "技能简介不能为空",
      code: "error.create.descriptionRequired",
    };
  if (!body)
    return {
      ok: false,
      error: "技能正文不能为空",
      code: "error.create.bodyRequired",
    };
  if (description.length > 500 || body.length > 1 << 18)
    return { ok: false, error: "技能内容过长", code: "error.create.tooLarge" };
  if (
    await safeExistingEntryPaths(root, name).then((items) => items.length > 0)
  )
    return {
      ok: false,
      error: `同名技能已存在: ${name}`,
      code: "error.create.conflict",
      params: { name },
    };
  await fs.mkdir(root, { recursive: true });
  const target = entryPath(root, name)!;
  const stage = temporaryPath(target, "create");
  try {
    await fs.mkdir(stage);
    const content = `---\nname: ${name}\ndescription: ${yamlString(description)}\n---\n\n${body}\n`;
    await fs.writeFile(join(stage, "SKILL.md"), content, "utf8");
    await renameWithRetry(stage, target);
  } catch (caught) { const error = caught as CodedError;
    await fs.rm(stage, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  if (log) log("create", `创建 ${join(target, "SKILL.md")}`);
  return { name, path: join(target, "SKILL.md"), root: definition.key };
}

export async function skillDetail(key: string, name: string, options: ScopeOptions & { workspaceBound?: boolean } = {}) {
  const scopedRoots = await projectRoots(options.projectCwds);
  const presets = options.presetRoots || [];
  const root = options.workspaceBound
    ? scopedRoots.find((item) => item.key === key)
    : rootByKey(key) || scopedRoots.find((item) => item.key === key) || presets.find((item) => item.key === key);
  if (!root)
    return {
      ok: false,
      error: `未知技能来源: ${key}`,
      code: "error.root.unknown",
      params: { root: key },
    };
  const entry = await visibleEntryForRoot(root, name);
  if (!entry)
    return {
      ok: false,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  let raw;
  try {
    raw = await fs.readFile(entry.realDocPath || entry.docPath, "utf8");
  } catch {
    return {
      ok: false,
      error: `技能不存在: ${name}`,
      code: "error.skill.notFound",
      params: { name },
    };
  }
  const doc = parseSkillDoc(raw);
  const summary = entryOf(name, entry.kind, entry.docPath, doc);
  const managerStateResult = await readManagerState();
  const customNote = managerStateResult.state?.customNotes?.[root.key]?.[name] || null;
  return {
    root: root.key,
    name,
    declaredName: summary.declaredName,
    description: summary.description,
    // 详情页直接展示；与扫描一致用估算器计算，不引入真实分词器。简介按宿主截断口径估算。
    descriptionTokens: estimateTokens(truncateCatalogDescription(summary.description)),
    bodyTokens: estimateTokens(doc.body),
    customNote,
    path: entry.docPath,
    kind: entry.kind,
    body: doc.body.trim(),
    document: raw,
    frontmatter: summary.hasFrontmatter
      ? Object.fromEntries(Object.entries(doc.map))
      : null,
    diagnostics: summary.diagnostics,
    loadable: summary.loadable,
    sourceReadOnly: !root.mutable || entry.linked === true,
  };
}

/** 选择未停用的最高优先级副本；全部停用时保留原生覆盖或显式禁用阻断。 */
export async function listProviderCandidates(options: ScopeOptions = {}) {
  const policyResult = await readManagerState();
  const candidates = [];
  const user = userRoots();
  const userScans = await scanDeduplicatedRoots(user);
  const userSelections = buildSelectionSets(policyResult, user);
  const items = user.flatMap((root) =>
    userScans.get(root.key)!.entries.map((entry) => ({
      root,
      entry,
      policy: effectiveSkillPolicy(policyResult, root, entry, userSelections.get(root.key)),
    })),
  );
  const cwd =
    options && typeof options.cwd === "string" ? options.cwd : undefined;
  if (cwd) {
    const roots = await projectRoots([cwd]);
    for (const root of roots) {
      const scanned = (await scanDeduplicatedRoots([root])).get(root.key)!;
      const selectionSet = activeSelectionSet(policyResult, root);
      for (const entry of scanned.entries) {
        items.push({ root, entry, policy: effectiveSkillPolicy(policyResult, root, entry, selectionSet) });
      }
    }
  }
  const activePresets = policyResult.writable === false
    ? []
    : (options.presetRoots || []).filter((root) => root.kind === "preset" && root.toggleable);
  if (activePresets.length > 0) {
    const presetScans = await scanDeduplicatedRoots(activePresets);
    for (const root of activePresets) {
      const scanned = presetScans.get(root.key);
      if (!scanned) continue;
      const selectionSet = activeSelectionSet(policyResult, root);
      for (const entry of scanned.entries) {
        items.push({ root, entry, policy: effectiveSkillPolicy(policyResult, root, entry, selectionSet) });
      }
    }
  }
  for (const group of groupLoadableSkillsByName(items).values()) {
    const { root, entry, policy } = selectSkillWinner(group);
    // 关闭的外部来源不覆盖其他插件；原生副本、预设原生来源、分发链接及显式单技能禁用仍需阻断。
    const hasNativeCopy = group.some(({ root, entry }) => root.native || root.kind === "preset" ||
      entry.policyAliases?.some((alias) => user.some((item) => item.key === alias.rootKey && item.native)));
    const hasExplicitDisable = group.some((item) => item.policy.override === false);
    if (!hasNativeCopy && !hasExplicitDisable && !policy.sourceEnabled) continue;
    const project = root.scope === "project";
    // Shared Agent 继续由 manager 提供递归发现与链接副本，不因开放文件管理而丢失调用候选。
    const policyOnly = (root.mutable && root.key !== "agents") || root.key === "dsh-office";
    // 回退副本也必须覆盖组内更高优先级的原生条目，防止宿主重新选中已停用副本。
    const overlayRank = group.length > 1
      ? Math.min(...group.map((item) => Math.min(item.root.rank, item.entry.providerRank ?? item.root.rank))) - 1
      : undefined;
    // 原生根与预设根由宿主自己的 provider 提供；来源停用或单技能停用必须发布覆盖层，否则停用不生效。
    const needsOverlay =
      !policyOnly ||
      group.length > 1 ||
      policy.override !== undefined ||
      !entry.invocationPolicyValid ||
      policyResult.writable === false ||
      !policy.sourceEnabled;
    if (!needsOverlay) continue;
    const candidateName = canonicalSkillName({ root, entry, policy });
    if (!KEBAB_RE.test(candidateName)) continue;
    candidates.push({
      name: candidateName,
      description: entry.description,
      invocation: {
        modelInvocable: policy.modelInvocable,
        userInvocable: policy.userInvocable,
      },
      provider: "dsh-skills-manager-external",
      source: project
        ? root.kind
        : root.key === "dsh"
          ? "user-dsh"
          : root.kind === "preset"
            ? root.key
            : `agent-${root.key}`,
      rank: overlayRank ?? (project
        ? root.rank - 1
        : root.kind === "preset"
          ? 299
          : root.key === "dsh"
            ? USER_DSH_POLICY_RANK
            : root.key === "dsh-office"
              ? userBundledPolicyRank(root.path)
              : (entry.providerRank ?? root.rank)),
      locator: {
        rootKey: root.key,
        entryName: entry.name,
        path: entry.docPath,
        realEntryPath: entry.realEntryPath,
        realDocPath: entry.realDocPath,
      },
      resourceBase: {
        kind: "directory",
        path: entry.kind === "bundle" ? entry.realEntryPath : root.path,
      },
      path: entry.docPath,
      metadata: {
        dshSkillsManager: {
          root: root.key,
          readOnly: !root.mutable || entry.linked === true,
          sourceReadOnly: !root.mutable || entry.linked === true,
          policyOnly,
        },
      },
    });
  }
  return candidates;
}

export async function getProviderSkill(candidate: ProviderCandidate, options: ScopeOptions = {}) {
  const locator = candidate && candidate.locator;
  if (
    !locator ||
    typeof locator.path !== "string" ||
    typeof locator.rootKey !== "string" ||
    typeof locator.realEntryPath !== "string" ||
    typeof locator.realDocPath !== "string"
  )
    return undefined;
  let root = rootByKey(locator.rootKey);
  if (
    !root &&
    isProjectRootKey(locator.rootKey) &&
    typeof options.cwd === "string"
  ) {
    root = (await projectRoots([options.cwd])).find(
      (item) => item.key === locator.rootKey,
    );
  }
  if (!root && options.presetRoots) {
    root = options.presetRoots.find((item) => item.key === locator.rootKey);
  }
  if (!root) return undefined;
  try {
    const entry = await resolveEntry(root, String(locator.entryName || ""));
    if (!entry || resolve(entry.docPath) !== resolve(locator.path))
      return undefined;
    if (
      pathIdentity(entry.realEntryPath) !== pathIdentity(locator.realEntryPath)
    )
      return undefined;
    if (pathIdentity(entry.realDocPath) !== pathIdentity(locator.realDocPath))
      return undefined;
    const doc = parseSkillDoc(
      await fs.readFile(entry.realDocPath || entry.docPath, "utf8"),
    );
    const summary = entryOf(locator.entryName, entry.kind, entry.docPath, doc);
    if (!summary.loadable) return undefined;
    const invocationName = KEBAB_RE.test(summary.declaredName) ? summary.declaredName : toKebab(summary.declaredName);
    if (invocationName !== candidate.name && summary.declaredName !== candidate.name) return undefined;
    return {
      name: candidate.name,
      description: candidate.description,
      invocation: candidate.invocation,
      provider: candidate.provider,
      source: candidate.source,
      resourceBase: candidate.resourceBase,
      path: candidate.path,
      metadata: candidate.metadata,
      content: doc.body.trim(),
    };
  } catch {
    return undefined;
  }
}

// ── 状态快照 ────────────────────────────────────────────────────────────────

function canonicalSkillName(item: SkillItem) {
  const declared = item.entry.declaredName || "";
  const acceptable = hostAcceptableSkillName(declared);
  return acceptable || declared || item.entry.name;
}

/** 真实路径去重后按声明名分组；管理页与当前工作区 provider 共用来源优先级。 */
function groupLoadableSkillsByName<T extends SkillItem>(items: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  // 同分时明确优先项目作用域，再按来源与条目标识决胜，不依赖调用方插入顺序。
  const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  for (const item of [...items].sort((a, b) =>
    a.root.rank - b.root.rank ||
    Number(b.root.scope === "project") - Number(a.root.scope === "project") ||
    compareText(a.root.key, b.root.key) ||
    compareText(a.entry.name, b.entry.name),
  )) {
    if (!item.entry.loadable) continue;
    const name = canonicalSkillName(item);
    const group = groups.get(name) || [];
    group.push(item);
    groups.set(name, group);
  }
  return groups;
}

// 只跳过 manager 明确停用的副本；frontmatter 的分通道限制和非法策略仍按原规则失败关闭。
function isCopyDisabled(item: SkillItem) {
  return !item.policy.sourceEnabled || item.policy.override === false;
}
function selectSkillWinner<T extends SkillItem>(group: T[]): T {
  return group.find((item) => !isCopyDisabled(item)) || group[0];
}
function markWinners(items: ViewItem[]) {
  const winners = new Map<string, ViewItem>();
  for (const [canonicalName, group] of groupLoadableSkillsByName(items)) {
    const winner = selectSkillWinner(group);
    winners.set(canonicalName, winner);
    for (const item of group) {
      delete item.view.winner;
      delete item.view.shadowedBy;
      delete item.view.fallbackTo;
      delete item.view.enabled;
      if (isCopyDisabled(item)) {
        item.view.enabled = false;
        if (item !== winner && (winner.policy.modelInvocable || winner.policy.userInvocable)) {
          item.view.fallbackTo = { root: winner.root.key, name: winner.entry.name, scope: winner.root.scope || "user" };
        }
      } else if (item !== winner) {
        item.view.shadowedBy = { root: winner.root.key, name: winner.entry.name };
      }
    }
    if (!isCopyDisabled(winner)) winner.view.winner = true;
    winner.view.enabled = winner.policy.enabled;
    winner.view.canonicalName = canonicalName;
  }
  return winners;
}

/** DSH、常见 Agent 与活动 Session 项目根的技能快照。 */
/** 项目页折叠行：一个项目根一行，只含名称、路径与技能数量，不读取技能正文。 */
export interface WorkspaceRow {
  name: string;
  path: string;
  projectRoot?: string;
  registeredPaths: string[];
  available: boolean;
  errorCode?: string;
  skillCount: number;
  /** 是否登记了工作区级自定义来源（即使当前 0 技能也需保留管理入口）。 */
  hasCustomSources?: boolean;
  /** 是否存在当前匹配配置目录的按需技能选择（即使当前 0 技能也需保留清空入口）。 */
  hasSkillSelections?: boolean;
}

/**
 * 按宿主登记的全部工作区生成折叠列表。子目录与仓库根解析到同一项目根时合并成一行；
 * 目录已不存在的登记项单独成行并标为不可用，不让整页失败。
 */
export async function listWorkspaces(registered: unknown): Promise<WorkspaceRow[]> {
  const paths = Array.isArray(registered)
    ? registered.filter((item): item is string => typeof item === "string" && isAbsolute(item))
    : [];
  const rows = new Map<string, WorkspaceRow & { roots: SkillRoot[] }>();
  // 折叠列表只读取一次管理状态，按来源键及当前配置目录匹配按需选择。
  const policyResult = await readManagerState();
  // 直接依据配置判断自定义来源登记状态，避免路径因配置漂移被安全过滤后丢失管理入口。
  const configuredCustomSources = loadRootPathConfig().projectCustomSources;
  for (const path of paths) {
    const found = await nearestProjectRoot(path);
    if (!found || !found.root) {
      const key = `missing:${pathIdentity(path)}`;
      if (!rows.has(key))
        rows.set(key, { name: basename(path) || path, path, registeredPaths: [path], available: false, errorCode: found?.code, skillCount: 0, hasCustomSources: false, hasSkillSelections: false, roots: [] });
      continue;
    }
    const key = pathIdentity(found.root);
    const existing = rows.get(key);
    if (existing) {
      if (!existing.registeredPaths.some((item) => sameWorkspace(item, path))) existing.registeredPaths.push(path);
      continue;
    }
    const roots = await projectRoots([found.cwd], undefined, { includeSelectionRoots: true, policyResult });
    rows.set(key, {
      name: basename(found.root) || found.root,
      path: found.root,
      projectRoot: found.root,
      registeredPaths: [path],
      available: true,
      skillCount: 0,
      hasCustomSources: configuredCustomSources.some((item) => pathIdentity(item.projectRoot) === key),
      hasSkillSelections:
        policyResult.writable !== false &&
        roots.some((root) => activeSelectionSet(policyResult, root).size > 0),
      roots,
    });
  }
  for (const row of rows.values()) {
    if (row.roots.length) {
      // 折叠行只需要数量：走仅元数据扫描，不解析正文。
      const scans = await scanDeduplicatedRoots(row.roots, { metadataOnly: true });
      row.skillCount = [...scans.values()].reduce((total, scan) => total + scan.entries.length, 0);
    }
  }
  return [...rows.values()]
    .map(({ roots: _roots, ...row }) => row)
    .sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}

/**
 * 展开某个已登记工作区：只扫描该项目，覆盖关系按该项目与用户级副本计算，
 * 不混入其他项目的来源。路径必须在登记列表内，否则与写入口一样拒绝。
 */
export async function workspaceSkills(workspace: unknown, registered: unknown) {
  const unregistered: OperationError = { ok: false, error: "请选择已登记的工作区", code: "error.workspace.unregistered" };
  if (typeof workspace !== "string" || !workspace.trim() || !isAbsolute(workspace.trim())) return unregistered;
  const requested = workspace.trim();
  const list = Array.isArray(registered)
    ? registered.filter((item): item is string => typeof item === "string" && isAbsolute(item))
    : [];
  if (!list.some((item) => sameWorkspace(item, requested))) return unregistered;
  const found = await nearestProjectRoot(requested);
  if (!found || !found.root)
    return { ok: false, error: `工作区目录不可用: ${requested}`, code: "error.workspace.unavailable", params: { path: requested, ...(found?.code ? { code: found.code } : {}) } } as OperationError;
  const snapshot = await state({ projectCwds: [found.cwd] });
  const identity = pathIdentity(found.root);
  const roots = snapshot.roots.filter((root) => root.scope === "project" && root.projectRoot && pathIdentity(root.projectRoot) === identity);
  return {
    project: { root: found.root, name: basename(found.root) || found.root, workspaceCwds: [found.cwd] },
    roots,
    warnings: snapshot.warnings,
  };
}

export async function state(options: ScopeOptions = {}) {
  const user = userRoots();
  const userScans = await scanDeduplicatedRoots(user);
  const policyResult = await readManagerState();
  const projectWarnings: Diagnostic[] = [];
  const scoped = await projectRoots(options.projectCwds, projectWarnings, { includeSelectionRoots: true, policyResult });
  const orphanedProjectCustomSources = await findOrphanProjectCustomSources(
    options.registeredWorkspaces,
    scoped.map((item) => item.projectRoot || "").filter(Boolean),
  );
  const presets = options.presetRoots || [];
  const presetScans = presets.length > 0 ? await scanDeduplicatedRoots(presets) : new Map();
  const trash = await listTrash();
  const result = {
    roots: [] as RootView[],
    // 创建、导入、仓库安装共用的用户级写入位置，由后端校验过可写性。
    writeDestinations: await repositoryDestinations(presets),
    projects: [] as {root?: string; name?: string; workspaceCwds?: string[]}[],
    orphanedProjectCustomSources,
    summary: {total: 0, enabled: 0, disabled: 0, issues: 0},
    trash,
    warnings: [
      ...(policyResult.warning ? [policyResult.warning] : []),
      ...projectWarnings,
      ...loadRootPathConfig().warnings,
      ...(orphanedProjectCustomSources.length > 0
        ? [{
            code: "warning.customSource.orphan",
            params: { count: orphanedProjectCustomSources.length },
            error: `检测到 ${orphanedProjectCustomSources.length} 个已失效或已移除工作区的自定义来源，可在「来源目录…」中清理。`,
          }]
        : []),
    ],
  };
  const all: ViewItem[] = [];
  for (const root of [...scoped, ...user, ...presets]) {
    const scanResult =
      root.scope === "project"
        ? (await scanDeduplicatedRoots([root])).get(root.key)!
        : (root.kind === "preset" ? presetScans.get(root.key) : userScans.get(root.key))!;
    if (!scanResult) continue;
    const { exists, entries, truncated } = scanResult;
    const selectionSet = activeSelectionSet(policyResult, root);
    // 即使项目 .dsh/skills 尚不存在，也要把可写根返回给创建表单；自定义目录不存在或仍有按需选择时也要保留以便管理或清空；只读内置项目根按实际存在性展示。
    if (root.scope === "project" && !exists && root.kind !== "project-dsh" && !root.custom && selectionSet.size === 0)
      continue;
    if (truncated)
      result.warnings.push({
        code: "warning.scan.truncated",
        params: { path: root.path },
        error: `技能扫描达到遍历上限，部分技能未显示: ${root.path}`,
      });
    // 自定义目录被删掉或改名时，来源仍保留在列表里，用户才有机会在这里改回去。
    if ((root.defaultPath || root.custom) && !exists)
      result.warnings.push({
        code: "warning.rootPath.missing",
        params: { path: root.path },
        error: `自定义技能目录不存在: ${root.path}`,
      });
    const skills: SkillView[] = [];
    for (const e of entries) {
      const policy = effectiveSkillPolicy(policyResult, root, e, selectionSet);
      const managerEnabled =
        policyResult.writable !== false &&
        policy.sourceEnabled &&
        policy.override !== false;
      skills.push({
        name: e.name,
        declaredName: e.declaredName,
        kind: e.kind,
        description: e.description,
        // /state 由完整扫描生成，条目自带近似 token 数；缺失时不补假值。
        ...(e.bodyTokens === undefined
          ? {}
          : {
              descriptionTokens: e.descriptionTokens,
              bodyTokens: e.bodyTokens,
            }),
        modelInvocable: e.modelInvocable,
        userInvocable: e.userInvocable,
        invocationPolicyValid: e.invocationPolicyValid,
        hasFrontmatter: e.hasFrontmatter,
        loadable: e.loadable,
        enabled: policy.enabled,
        managerEnabled,
        managerOverride: policy.override === undefined ? null : policy.override,
        effectiveModelInvocable: policy.modelInvocable,
        effectiveUserInvocable: policy.userInvocable,
        diagnostics: e.diagnostics,
        path: e.docPath,
        categoryId: policyResult.state.categoryMembers[root.key]?.[e.name] || null,
        customNote: policyResult.state.customNotes?.[root.key]?.[e.name] || null,
        linked: e.linked === true,
        ...(policy.selectedWhileOff ? { selectedWhileOff: true } : {}),
      });
      all.push({
        root,
        entry: e,
        managerEnabled,
        policy,
        view: skills[skills.length - 1],
      });
    }
    const supportsSelection = canSelectSkillsWhileSourceOff(root) && policyResult.writable !== false;
    let selectionMeta: { selectionCount?: number; unavailableSelectionCount?: number } = {};
    if (supportsSelection) {
      const entryByName = new Map<string, SkillEntry>(entries.map((item: SkillEntry) => [item.name, item]));
      let unavailableSelectionCount = 0;
      for (const selectedName of selectionSet) {
        const matched = entryByName.get(selectedName);
        if (!matched || !matched.hasFrontmatter || !matched.loadable || !matched.invocationPolicyValid) {
          unavailableSelectionCount++;
        }
      }
      selectionMeta = { selectionCount: selectionSet.size, unavailableSelectionCount };
    }
    result.roots.push({
      key: root.key,
      ...(root.kind ? { kind: root.kind } : {}),
      ...(root.localeKey ? { localeKey: root.localeKey } : {}),
      path: root.path,
      ...(root.defaultPath
        ? { defaultPath: root.defaultPath, overridden: true }
        : {}),
      label: root.label,
      mutable: root.mutable,
      toggleable: root.toggleable,
      native: root.native,
      rank: root.rank,
      scope: root.scope || "user",
      ...(root.custom ? { custom: true } : {}),
      ...(root.group ? { group: root.group } : {}),
      ...(root.projectRoot
        ? {
            projectRoot: root.projectRoot,
            projectName: root.projectName,
            workspaceCwds: root.workspaceCwds,
          }
        : {}),
      exists,
      truncated: truncated === true,
      enabled:
        root.kind === "preset" && !root.toggleable
          ? true
          : policyResult.writable !== false &&
            (root.kind === "project-dsh" ||
              policyResult.state.sources[root.key] !== false),
      ...selectionMeta,
      skills,
      categories: policyResult.state.categories[root.key] || [],
      categoryOrder: policyResult.state.categoryOrder[root.key] || {},
    });
  }
  const userItems = all.filter((item) => item.root.scope !== "project");
  markWinners(userItems);
  const projectGroups = new Map<string | undefined, ViewItem[]>();
  for (const item of all.filter(
    (candidate) => candidate.root.scope === "project",
  )) {
    const group = projectGroups.get(item.root.projectRoot) || [];
    group.push(item);
    projectGroups.set(item.root.projectRoot, group);
  }
  for (const projectItems of projectGroups.values()) {
    // 用户级条目参与该 workspace 的优先级判定，但不把其全局视图标记为“被某项目覆盖”。
    const userCopies = userItems.map((item) => ({
      ...item,
      view: { ...item.view },
    }));
    markWinners([...projectItems, ...userCopies]);
  }
  const seenProjects = new Set();
  for (const root of result.roots.filter((item) => item.scope === "project")) {
    if (seenProjects.has(root.projectRoot)) continue;
    seenProjects.add(root.projectRoot);
    result.projects.push({
      root: root.projectRoot,
      name: root.projectName,
      workspaceCwds: root.workspaceCwds,
    });
  }
  // 保留既有 HTTP 摘要契约；页面可独立计算当前 Tab 的互斥状态统计。
  result.summary = {
    total: all.length,
    enabled: all.filter((item) => item.view.enabled === true).length,
    disabled: all.filter((item) => item.entry.loadable && item.policy.enabled === false).length,
    issues: all.reduce((count, item) => count + item.entry.diagnostics.length + (item.view.shadowedBy ? 1 : 0), 0),
  };
  return result;
}

export { KEBAB_RE, collectPresetRoots, extractCustomSkillDirs };

export type ProviderCandidate = Awaited<ReturnType<typeof listProviderCandidates>>[number];

type SourceAnalysis = ({kind: "none"} & Diagnostic) | ({kind: "single"; skillFile: string} & ImportCandidate) | {kind: "batch"; rawName: string; source: string; isDir: boolean};
type MetadataEntry = DiscoveredEntry & {name: string; providerRank?: number; policyAliases?: {rootKey: string; name: string}[]};
interface MetadataScan {exists: boolean; entries: MetadataEntry[]; truncated?: boolean}
interface TrashMetadata { id: string; name: string; deletedAt: string; repository?: {id: string; path: string}; catalog?: string[]; root?: {key: string; scope: string; label: string; localeKey?: string; projectRoot?: string; projectName?: string; kind?: string; path?: string; mutable?: boolean}; entries: string[] }
