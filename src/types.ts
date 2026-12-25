/** 全局与项目来源共用的目录契约；项目字段只在项目来源存在。 */
export interface SkillRoot {
    key: string;
    path: string;
    label: string;
    rank: number;
    mutable: boolean;
    native: boolean;
    toggleable: boolean;
    scope?: string;
    kind?: string;
    localeKey?: string;
    projectRoot?: string;
    projectName?: string;
    workspaceCwds?: string[];
    ok?: true;
    /** 被 roots.json 改写前的默认目录；只有用户级外部来源会出现。 */
    defaultPath?: string;
    /** 用户在界面登记的自定义来源；只读扫描，不写入、不创建目录。 */
    custom?: boolean;
    /** 自定义来源的归属分组，通常是扫描到的产品总目录名，用于同源来源归拢显示。 */
    group?: string;
    /** 绑定的 Agent 预设 ID（如 cordis、minimal 等），用于多语言词条索引。 */
    presetId?: string;
}
export type RootInput = SkillRoot | string | null | undefined;
export interface Diagnostic {
    code?: string;
    params?: Record<string, unknown>;
    error?: string;
    level?: string;
}
export interface OperationError extends Diagnostic {
    ok: false;
    error: string;
}
export interface CodedError extends Error {
    code?: string;
    params?: Record<string, unknown>;
    statusCode?: number;
    httpStatus?: number;
}
export type Log = (event: string, detail: unknown) => void | Promise<void>;
export interface DiscoveredEntry {
    name?: string;
    kind: string;
    docPath: string;
    entryPath: string;
    realDocPath: string;
    realEntryPath: string;
    linked: boolean;
}
/** 技能简介与正文的近似 token 估算。两者在完整扫描时成对产出，metadataOnly 扫描时不携带。 */
export interface TokenEstimates {
    /** 简介的近似 token 数（按宿主规则截断后估算）。 */
    descriptionTokens: number;
    /** 正文的近似 token 数（技能被调用时才加载）。 */
    bodyTokens: number;
}

export interface SkillEntry extends DiscoveredEntry, Partial<TokenEstimates> {
    name: string;
    declaredName: string;
    description: string;
    modelInvocable: boolean;
    userInvocable: boolean;
    invocationPolicyValid: boolean;
    hasFrontmatter: boolean;
    loadable: boolean;
    diagnostics: Diagnostic[];
    providerRank?: number;
    policyAliases?: {
        rootKey: string;
        name: string;
    }[];
}
export interface ParsedSkill {
    fields: {
        key: string;
        raw: string;
    }[];
    map: Record<string, string>;
    body: string;
    hasFrontmatter: boolean;
}
export interface Scan {
    exists: boolean;
    entries: SkillEntry[];
    truncated?: boolean;
}
export interface SkillCategory {
    id: string;
    name: string;
}
export type EntryLocation = "both" | "sidebar" | "settings";

export interface SourceSelection {
    rootPath: string;
    names: string[];
}
export interface ManagerState {
    version: number;
    sources: Record<string, boolean>;
    disabledSkills: Record<string, string[]>;
    enabledSkills: Record<string, string[]>;
    /** 来源关闭期间的按需手动选择；仅保留有选择且未常规启用的来源记录。 */
    sourceSelections?: Record<string, SourceSelection>;
    /** 功能入口展示位置。默认 "settings"。 */
    entryLocation?: EntryLocation;
    /** 是否在左侧全局侧边栏显示技能直达入口。默认 false。 */
    sidebarEntry?: boolean;
    /** 每个来源自己的列表分类。旧状态文件可以没有这两个字段。 */
    categories: Record<string, SkillCategory[]>;
    categoryMembers: Record<string, Record<string, string>>;
    /** 每个来源、分类（空字符串代表未分类）里的手动排序；旧状态文件可以缺省。 */
    categoryOrder: Record<string, Record<string, string[]>>;
    /** 每个来源、技能的自定义简介/备注。不改写 SKILL.md，旧状态文件可缺省。 */
    customNotes?: Record<string, Record<string, string>>;
}
export interface PolicyResult {
    state: ManagerState;
    writable: boolean;
    warning: Diagnostic | null;
}
export interface Policy {
    override?: boolean;
    sourceEnabled: boolean;
    modelInvocable: boolean;
    userInvocable: boolean;
    enabled: boolean;
}
/**
 * 技能来源。`kind` 说明证据种类（顺序即优先级），`repo` 才是可用于分组的仓库或渠道名。
 * `root` 表示没有仓库证据、只能按目录落点归类，界面上必须与真实仓库区分开。
 */
export interface SkillProvenance {
    kind: 'install' | 'lock' | 'meta' | 'root';
    /** 仓库全名（owner/name）或渠道名；目录落点时为 null。 */
    repo: string | null;
    /** 唯一分组键；未知为 null。 */
    identity: string | null;
    /** 可安全展示的 HTTPS 链接；未知为 null。 */
    url: string | null;
    /** 仓库内类别目录（skillPath 的第一段，如 engineering）。 */
    category: string | null;
    /** 仓库内技能路径，如 skills/engineering/code-review。 */
    path: string | null;
}
export interface SkillView extends Omit<SkillEntry, 'docPath' | 'entryPath' | 'realDocPath' | 'realEntryPath' | 'linked'> {
    path: string;
    managerEnabled: boolean;
    managerOverride: boolean | null;
    effectiveModelInvocable: boolean;
    effectiveUserInvocable: boolean;
    enabled?: boolean;
    winner?: boolean;
    canonicalName?: string;
    shadowedBy?: {
        root: string;
        name: string;
    };
    fallbackTo?: {
        root: string;
        name: string;
        scope: string;
    };
    installSource?: InstallSource | null;
    /** ClawHub 目录技能轻量来源标识；独立于 Git 的 installSource。 */
    catalogSource?: CatalogSource | null;
    /** 来源证据；`/state` 与 `/workspace-skills` 都会返回，缺失表示尚未挂载。 */
    provenance?: SkillProvenance | null;
    categoryId?: string | null;
    /** 用户自定义简介/备注。若未设置则为 null。 */
    customNote?: string | null;
    /** 可写根里的顶层目录链接。详情和启停可用，删除与覆盖不可用。 */
    linked?: boolean;
    /** 来源关闭期间被手动按需选中（独立于是否被更高优先级副本覆盖）。 */
    selectedWhileOff?: boolean;
}
export interface RootView extends SkillRoot {
    exists: boolean;
    truncated: boolean;
    enabled: boolean;
    skills: SkillView[];
    categories: SkillCategory[];
    categoryOrder?: Record<string, string[]>;
    /** 该来源当前使用 roots.json 里的自定义目录。 */
    overridden?: boolean;
    /** 支持按需启用且策略可写的来源才返回（无选择也返回 0）。缺字段表示旧后端不支持新交互。 */
    selectionCount?: number;
    /** 已选但当前目录不可用或不符合加载条件的条目数。 */
    unavailableSelectionCount?: number;
}
export interface SkillItem {
    root: SkillRoot;
    entry: SkillEntry;
    policy: Policy;
}
export interface ViewItem extends SkillItem {
    view: SkillView;
    managerEnabled: boolean;
}
export interface FileDigest {
    path: string;
    hash: string;
}
export type Archive = Record<string, Uint8Array>;
export interface RepositorySource {
    owner: string;
    name: string;
    ref: string;
    subdirectory: string;
    url?: string;
}
export interface RepositorySkill extends Partial<TokenEstimates> {
    path: string;
    name: string;
    description: string;
    body: string;
    valid: boolean;
    documentHash: string;
    files?: FileDigest[];
}
export interface Repository extends RepositorySource {
    id: string;
    skills: RepositorySkill[];
    commit: string | null;
    /** 扫描时解析到的默认分支名；仅在未指定 ref 时记录，旧状态缺失表示未知。 */
    defaultBranch?: string | null;
    /** 最近一次成功获取的 GitHub 星标数，旧记录可能没有此值。 */
    stars?: number | null;
    /** 最近一次成功拉取星标的时间（ISO）；用于按 TTL 决定是否重拉。 */
    starsAt?: string | null;
    /** 最近一次失败时间，成功后清除，独立于成功缓存的有效期。 */
    starsFailedAt?: string;
    refreshedAt: string | null;
    error: Diagnostic | null;
}
export type RepositoryRoot = 'dsh' | 'agents' | (string & {});
export interface RepositoryDestination {
    key: RepositoryRoot;
    path: string;
    label: string;
    localeKey?: string;
    available: boolean;
    error?: Diagnostic;
}
export interface InstallSource extends RepositorySource {
    root?: RepositoryRoot;
    workspace?: string;
    id: string;
    path: string;
    commit: string | null;
}
/** 已安装 ClawHub 副本的轻量来源标识，供列表菜单发起单技能更新检查。 */
export interface CatalogSource {
    id: string;
    name: string;
    root: RepositoryRoot;
    workspace?: string;
    version?: string;
    canRollback?: boolean;
}
export interface InstallRecord {
    /** Missing in legacy records: defaults to DSH. */
    root?: RepositoryRoot;
    /** 安装到已登记工作区时保存的项目根；缺省表示用户目录。更新、回滚、卸载都按它定位。 */
    workspace?: string;
    id: string;
    path: string;
    name: string;
    commit: string | null;
    complete: boolean;
    /** Retired ownership: retained only for explicit Trash restore. */
    trashId?: string;
    uninstallFingerprint?: string;
    restoreFingerprint?: string;
    files: FileDigest[];
    source?: RepositorySource;
    backup?: {
        key: string;
        fingerprint: string;
        record: InstallRecord;
    };
}
export interface CatalogInstallRecord {
    id: string;
    name: string;
    /** 旧记录缺少位置时保留，但不猜测其安装归属。 */
    root?: RepositoryRoot;
    workspace?: string;
    /** 回收站中的副本不会把后来创建的同名技能认作原安装。 */
    trashId?: string;
    restoreFingerprint?: string;
    /** 文件落盘前记录精确摘要，确认失败后只恢复完全匹配的副本。 */
    complete?: boolean;
    files?: FileDigest[];
    /** 市场安装时记录的版本号（如 ClawHub 的 latestVersion.version）；缺省时不猜测。 */
    version?: string;
    /** 更新/回滚前完整备份，供恢复上一版使用。 */
    backup?: {
        key: string;
        fingerprint: string;
        version?: string;
        files: FileDigest[];
    };
}
export interface RepositoryState {
    version: number;
    repositories: Repository[];
    installs: InstallRecord[];
    catalogInstalls?: (CatalogInstallRecord | string)[];
    pendingTrashDeletes?: { id: string; installs: InstallRecord[]; catalogInstalls: CatalogInstallRecord[] }[];
}
export interface RepositoryInput {
    url?: string;
    ref?: string;
    subdirectory?: string;
    skipProbe?: boolean;
}
export interface SkillRequest {
    root?: RepositoryRoot;
    /** 宿主实际登记路径；每次管理重新解析后与记录保存的项目根匹配。 */
    workspace?: string;
    id: string;
    path: string;
    rollback?: boolean;
    token?: string;
    overwrite?: boolean;
}
export type Serialize = <T>(task: () => T | Promise<T>, recover?: boolean) => Promise<T>;
export interface RepositoryDependencies {
    registeredWorkspaces?: () => string[] | undefined;
    getPresetRoots?: () => Promise<SkillRoot[] | undefined>;
    /** 测试用来观察是否真的扫描了登记工作区；生产调用不传。 */
    onWorkspaceIndexBuild?: () => void;
    read: () => Promise<RepositoryState>;
    write: (state: RepositoryState) => Promise<void>;
    repository: (state: RepositoryState, id: string) => Repository;
    download: (repo: Repository, path?: string) => Promise<Archive>;
    serialize: Serialize;
    parseRepositoryInput: (input?: RepositoryInput) => RepositorySource;
}
export interface ScopeOptions {
    projectCwds?: string[];
    cwd?: string;
    signal?: AbortSignal;
    /** 宿主各 Agent 预设模式（内置创造模式与自定义模式）专属的技能根目录。 */
    presetRoots?: SkillRoot[];
    /** 宿主当前已登记的工作区路径，用于识别已失效/已移除工作区的孤儿自定义来源。 */
    registeredWorkspaces?: string[];
}
export interface RenameOptions {
    rename?: (source: string, destination: string) => Promise<void>;
    maxAttempts?: number;
    delayMs?: number;
}
export interface MutationOptions extends ScopeOptions {
    /** 宿主登记的工作区路径列表，由路由从 workspaceRegistry 读取；缺省表示不允许写项目。 */
    registeredWorkspaces?: string[];
    repositoryEntryOnly?: boolean;
    repositoryTrash?: { id: string; repository: { id: string; path: string } };
    /** 内部目录副本回收凭据，不从 HTTP 请求体读取。 */
    catalogTrash?: { id: string; ids: string[] };
    repositoryRestore?: boolean;
    root?: RootInput;
    renameOptions?: RenameOptions;
    conflict?: string;
    dryRun?: boolean;
    /** 内部安装事务在文件复制前持久化意图，不接受请求体回调。 */
    beforeImport?: (pending: ImportPending[], conflicts: ImportConflict[], failed: ImportFailure[]) => Promise<void>;
}
export interface UploadInput {
    name?: string;
    zip?: string;
    entries?: {
        path: string;
        data: string;
    }[];
}
export interface CreateInput {
    name?: string;
    description?: string;
    body?: string;
}
export interface ImportCandidate {
    source: string;
    kebab: string;
    rawName: string;
    isDir: boolean;
}
export interface ImportPending {
    name: string;
    source: string;
    isDir: boolean;
    dest: string;
}
export interface ImportConflict {
    name: string;
    source: string;
    isDir: boolean;
    paths: string[];
}
export interface ImportFailure extends Diagnostic {
    source: string;
    error: string;
}
export interface ImportResult extends Diagnostic {
    ok?: boolean;
    kind?: string;
    imported?: {
        name: string;
        overwritten: boolean;
        warnings: Diagnostic[];
    }[];
    skipped?: {
        name: string;
        source: string;
    }[];
    failed?: ImportFailure[];
    pending?: ImportPending[];
    conflicts?: ImportConflict[];
}
