type RepositoryAction = "add" | "remove" | "refresh" | "detail" | "install" | "installMany" | "uninstall" | "uninstallMany" | "preview" | "previewMany" | "update" | "updateMany" | "rollback";
import type * as React from 'react';
import type { ApiCall, ApiRoutes, ClawHubUpdateItem, Translate, ModalProps, SourceSelectProps } from './client-types.js';
import type { DestinationKit, DestinationValue, PresetDestination } from './destination-types.js';
import type { WorkspaceRow } from './core.js';
import type { InstallSource, CatalogSource, Diagnostic, RepositoryRoot, RepositoryDestination } from './types.js';
type RepoView = ApiRoutes['/repositories']['repositories'][number];
type RepoCopy = { installedRoot: RepositoryRoot | null; installedWorkspace?: string; tracked?: boolean; status: string; updateAvailable?: boolean; canRollback?: boolean; canUninstall?: boolean };
type RepoSkill = RepoView['skills'][number] & { installations?: RepoCopy[] };
type CopyTarget = { root?: RepositoryRoot; workspace?: string };
type Feedback = {error?: boolean; payload?: unknown; key?: string; name?: string; text?: string; params?: Record<string, unknown>};
type Installation = Feedback & CopyTarget & {id: string; path: string; pending?: boolean; action?: 'install' | 'uninstall'};
type CatalogCopy = { id: string; name: string; installedRoot: RepositoryRoot; installedWorkspace?: string; canUninstall?: boolean; version?: string; canRollback?: boolean; localModified?: boolean };
type RepoModal = {type: 'add' | 'manage'} | {type: 'remove'; repo: RepoView} | {type: 'install' | 'uninstall'; repo: RepoView; skill: RepoSkill; copy?: RepoCopy} | {type: 'detail'; repo: RepoView; detail?: ApiRoutes['/repositories/detail']; loading?: boolean; failed?: boolean} | {type: 'catalog-detail'; detail?: ApiRoutes['/catalog/detail']; loading?: boolean; failed?: boolean} | {type: 'catalog-install'; target: CatalogTarget} | {type: 'catalog-uninstall'; copy: CatalogCopy} | {type: 'catalog-review' | 'catalog-rollback'; copy: CatalogCopy; detail: ApiRoutes['/catalog/preview-update']} | {type: 'review' | 'rollback'; repo: RepoView; skill: RepoSkill; copy: RepoCopy; detail: ApiRoutes['/repositories/preview']} | {type: 'bulk-review'} | {type: 'bulk-done'};
type BulkBucket = PreviewBucket | 'available' | 'conflict' | 'uninstallable' | 'rollbackable' | 'unavailable' | 'error';
type BulkItem = { key: string; repo: RepoView; skill: RepoSkill; copy?: RepoCopy; token?: string; bucket: BulkBucket; error?: unknown };
type BulkPolicy = { localModified: 'skip' | 'overwrite' };
type BulkResult = { key: string; label: string; detail: string; status: BatchStatus; error?: unknown; reason?: string };
type BulkState = { op: BatchOp; phase: 'preflight' | 'running' | 'done'; items: BulkItem[]; results: BulkResult[]; policy: BulkPolicy };
interface Dependencies {react: typeof React; Modal: React.ComponentType<ModalProps>; Input: React.ComponentType<any> & { TextArea: React.ComponentType<any> }; Button: React.ComponentType<any>; Checkbox: React.ComponentType<{ checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; className?: string }>; SourceSelect: React.ComponentType<SourceSelectProps>; destination: DestinationKit; api: ApiCall; headers: Record<string, string>; translateError: (t: Translate, error: unknown) => string; getLocale?: () => string | undefined; countKey?: (key: string, count: number) => string; IconLoading?: React.ComponentType<any>; IconRefresh?: React.ComponentType<any>;}
import type { CodedError } from "./types.js";
// 这里必须带 .ts 后缀：用例直接用 Node 加载 src/*.ts（类型剥离），
// Node 的解析器不做 .js→.ts 映射，所以 tsconfig 打开了 allowImportingTsExtensions。
import { classifyPreview } from "./repository-batch.ts";
import type { BatchOp, BatchOutcome, BatchStatus, PreviewBucket } from "./repository-batch.ts";
// 仓库页复用宿主技能面板组件；只在进入页签时读取本地目录缓存。
export const repositoryLocales = {
  zh: {
    "repo.catalog.unknownLocation": "位置未知",
    "repo.catalog.reassociate": "选择位置并重关联安装",
    "repo.catalog.unknownHint": "有旧目录安装记录位置未知；找到对应技能后可选择位置重关联安装。",
    "repo.catalog.loadMore": "再加载 10 条",
    "repo.catalog.installRefreshWarning": "技能已安装并启用，但列表刷新失败。请重新打开发现页；不要重复安装。",
    "repo.catalog.uninstallRefreshWarning": "技能已移入回收站，但列表刷新失败。请刷新技能列表或重新打开设置页；不要重复卸载。",
    "repo.catalog.checkUpdates": "检查 ClawHub 更新",
    "repo.catalog.checkingUpdates": "检查中…",
    "repo.catalog.installedPanel": "已安装的 ClawHub 技能：{count}",
    "repo.catalog.installedSub": "检查最新版后可预览差异并备份更新",
    "repo.catalog.unknownVersion": "版本未记录",
    "repo.catalog.noVersionCompare": "版本未记录（远端 v{version}）",
    "repo.catalog.checkVersion": "核对版本",
    "repo.catalog.checkSingleUpdate": "检查更新",
    "repo.catalog.markCurrentHint": "当前文件内容已与 v{version} 一致，仅缺少版本记录。确认后将只补写版本号，不替换文件、不创建备份。",
    "repo.catalog.confirmMarkCurrent": "标记为已是最新",
    "repo.catalog.markCurrentProgress": "正在核验并写入版本记录，请稍候…",
    "repo.catalog.markCurrentSuccess": "已标记为已是最新。",
    "repo.catalog.alreadyCurrent": "{name} 已是最新版本（v{version}）。",
    "repo.catalog.alreadyCurrentNoVersion": "{name} 已是最新版本。",
    "repo.catalog.alreadyCurrentHint": "当前文件内容已与目标版本一致，无需更新。",
    "repo.catalog.unknownVersionHint": "历史安装记录缺少版本号；请查看下方提示与文件差异后确认处理方式。",
    "repo.catalog.current": "已是最新",
    "repo.catalog.localModifiedTag": "本地已修改",
    "repo.catalog.legacyBaselineWarning": "历史安装记录缺少原始文件基线，无法自动判断是否改过本地文件；确认后将先完整备份当前目录再替换。",
    "repo.catalog.legacyBaselineNoChanges": "历史安装记录缺少原始文件基线，无法自动判断是否改过本地文件；当前文件内容已与目标包一致，无需替换。",
    "repo.catalog.checkFailed": "检查失败",
    "repo.catalog.changelog": "更新说明",
    "error.catalog.handoff": "该技能由外部 GitHub 分发，暂不支持市场包在线更新。",
    "error.catalog.tooMany": "单次最多检查 50 个 ClawHub 技能，请卸载部分后重试。",
    "error.catalog.stalePreview": "文件或版本已变化，请重新预览。",
    "error.catalog.noBaseline": "历史安装记录缺少原始文件基线，无法仅标记版本，请使用备份并更新。",
    "error.catalog.localModified": "存在本地修改，无法仅标记版本，请使用备份并替换。",
    "error.catalog.markInvalid": "仅支持为缺少版本记录的副本补齐已核验版本。",
    "error.catalog.markMismatch": "文件内容与目标版本不一致，请使用备份并更新。",
    "error.catalog.notFound": "未找到可更新的 ClawHub 安装记录。",
    "repo.installElsewhere": "安装到其他位置", "repo.destinationUnavailable": "原项目未登记或目录不可用，无法管理此副本。请在侧栏重新登记原项目后刷新。", "repo.scope.user": "全局", "repo.scope.project": "项目", "repo.scope.preset": "预设", "repo.source.dsh": "DSH", "repo.source.agents": "Shared Agent",
    "repo.refreshing": "正在检查更新…", "repo.refreshed": "刷新与更新检查完成", "repo.partialRefreshFailed": "部分仓库检查更新失败（{names}），其余已完成", "repo.listSeparator": "、", "repo.brandTitle": "{brand} 仓库", "repo.detailLoading": "正在读取技能说明…",
    "repo.local": "本机", "repo.source": "安装来源", "repo.update": "可更新", "repo.review": "查看更新", "repo.rollback": "恢复上一版", "repo.confirmUpdate": "备份并更新", "repo.confirmRollback": "备份并恢复", "repo.overwrite": "备份本地修改并替换", "repo.modified": "检测到本地修改。替换会覆盖当前文件，原文件将完整备份，可恢复。", "repo.noChanges": "文件内容没有变化。", "repo.added": "新增", "repo.removed": "删除", "repo.modifiedFile": "修改", "repo.updating": "更新中…", "repo.updateProgress": "正在校验、备份并替换，请稍候…", "repo.updateSuccess": "更新完成，已保留上一版备份。", "repo.rollbackSuccess": "已恢复上一版。", "repo.manageUpdate": "管理更新", "error.repo.modified": "存在本地修改，请预览并确认备份后替换。",
    "scope.repositories": "发现技能", "repo.add": "添加仓库", "repo.manage": "管理仓库", "repo.refresh": "刷新并检查更新", "repo.checkUpdates": "检查更新", "repo.updPanel.title": "{count} 个技能可更新", "repo.updPanel.sub": "{copies} 个安装副本 · {repos} 个仓库", "repo.updPanel.bulk": "批量更新 {count} 个副本", "repo.updPanel.hint": "更新前自动备份旧版本，可随时恢复上一版；本地有改动的技能会先提示确认。", "repo.openRemote": "打开仓库主页 {name}", "repo.save": "添加并扫描",
    "repo.subsource.github": "Git 仓库", "repo.subsource.skillsh": "skills.sh", "repo.subsource.clawhub": "ClawHub", "repo.subsource.popular": "热门下载 Top 100", "repo.catalog.states": "全部状态", "repo.catalog.uninstalled": "未安装", "repo.catalog.searchClawhub": "搜索 ClawHub 技能", "repo.catalog.searchLoading": "正在搜索 ClawHub…", "repo.catalog.searchEmpty": "没有找到匹配的 ClawHub 技能。", "repo.catalog.searchError": "ClawHub 搜索失败，请重试。", "repo.catalog.searchSkillsh": "搜索 skills.sh 技能", "repo.catalog.skillshLoading": "正在搜索 skills.sh…", "repo.catalog.skillshEmpty": "没有找到匹配的 skills.sh 技能。", "repo.catalog.skillshError": "skills.sh 搜索失败，请重试。", "repo.sort.installs": "安装量从高到低", "repo.sort.name": "名称 A-Z", "repo.subsource.catalogNote": "ClawHub 下载量榜 · 最多 100 条，仅对当前显示条目排序", "repo.catalog.empty": "ClawHub 当前没有匹配的技能。", "repo.catalog.loading": "正在加载 ClawHub 榜单…", "repo.catalog.loadError": "ClawHub 榜单加载失败。请检查网络后重试。", "repo.catalog.retry": "重试", "repo.catalog.loadingMore": "正在加载更多…", "repo.catalog.downloads": "下载", "repo.catalog.installs": "安装", "repo.catalog.stars": "星标",
    "repo.hint": "从已订阅的 Git 仓库或第三方目录发现技能，安装到用户目录的 DSH skills 或 Shared Agent，或已登记项目的 .dsh/skills。", "repo.footer": "刷新会检查仓库与技能更新，不会自动替换本地文件。历史备份不会自动清理，占用空间会随更新增加。",
    "repo.search": "搜索仓库技能", "repo.all": "全部仓库", "repo.states": "全部状态", "repo.available": "可安装", "repo.installed": "已安装", "repo.conflict": "同名冲突", "repo.invalid": "格式无效", "repo.install": "安装", "repo.detail": "详情",
    "repo.installing": "安装中…", "repo.installProgress": "正在读取并校验技能文件，请稍候…", "repo.installSuccess": "安装成功并已启用，可在对话中用斜杠调用。", "repo.installCancelled": "安装已取消。",
    "repo.installDestination": "安装位置", "repo.rootDsh": "DSH skills", "repo.rootAgents": "Shared Agent", "repo.rootDshHint": "仅供 DSH 使用，路径以当前 DSH_HOME 为准。", "repo.rootExternalHint": "使用该目录的其他 Agent 也能读取此技能。", "repo.installLocationsHint": "用户目录可选 DSH skills 或 Shared Agent；已登记项目仅写入 .dsh/skills。选择器显示实际路径。缺少的目录会在确认安装后创建。不安全的路径不可选。",
    "repo.uninstall": "卸载", "repo.confirmUninstall": "移至回收站", "repo.uninstallHint": "仅将此仓库已跟踪的安装副本移至回收站，包括本地修改。之后可在回收站恢复。", "repo.uninstallExternalWarning": "卸载该技能也会影响使用所选目录的其他 Agent。", "repo.uninstalling": "卸载中…", "repo.uninstallProgress": "正在将已安装的技能移至回收站，请稍候…", "repo.uninstallSuccess": "技能已移至回收站，可在回收站恢复。",
    "repo.empty": "还没有技能仓库，添加一个 Git 仓库开始。", "repo.noSkills": "没有匹配的技能。可刷新仓库或调整筛选。",
    "repo.url": "仓库地址", "repo.urlPlaceholder": "owner/repo 或完整 Git 地址", "repo.ref": "分支或标签（可选）", "repo.directory": "技能子目录（可选）", "repo.defaultBranch": "留空使用默认分支", "repo.directoryHint": "例如 skills，留空扫描整个仓库", "repo.skillCount.one": "{count} 个技能", "repo.skillCount.other": "{count} 个技能",
    "repo.remove": "移除仓库", "repo.removeHint": "仅移除仓库订阅，已安装的技能会保留。", "repo.removeConfirm": "确认移除", "repo.cancel": "取消", "repo.close": "关闭", "repo.loading": "处理中…", "repo.success": "操作完成", "repo.installHint": "技能可能包含脚本，请先查看说明并确认信任来源。安装会保留资源文件，不会执行脚本。", "repo.commit": "扫描版本", "repo.notScanned": "尚未扫描", "repo.updated": "上次刷新", "repo.copyBody": "复制正文", "repo.copied": "已复制", "repo.copyFailed": "复制失败",
    "error.repo.tooLarge": "仓库超过大小限制，请选择较小的技能仓库。", "error.repo.transientTooLarge": "仓库临时下载体积过大（包含 Git 历史对象），请选择较小的技能仓库。", "error.repo.disk": "磁盘剩余空间不足，无法检出该仓库。请清理磁盘空间后重试。", "error.repo.noGit": "未检测到 Git 命令行工具，请先安装 Git 后重试。", "error.repo.installState": "技能文件已保留，但来源状态未确认。请恢复磁盘写入后重新打开仓库页，系统会校验文件并恢复记录。", "error.repo.capacity": "安装来源状态超过 16 MiB。请先清理不需要的回收记录或旧身份，仍有效的安装副本会保留。",
    "error.repo.invalid": "仓库地址、路径或内容无效，请检查输入及仓库大小。", "error.repo.network": "仓库访问失败，请检查网络或稍后重试。上次列表已保留。", "error.repo.aborted": "插件已停用，仓库拉取已中止。", "error.repo.state": "仓库状态文件损坏或无法读取，请保留文件并修复后重试。", "error.repo.conflict": "同名技能已存在或安装失败，本地文件未被覆盖。", "error.repo.enableState": "技能文件已撤销，但启用状态无法写入。请恢复磁盘写入后重试安装。",
    "error.repo.empty": "批量操作没有可处理的项目。", "error.repo.tooMany": "单次批量操作最多 1000 项，请减少选择。", "error.repo.duplicate": "批量操作包含重复项目。", "repo.bulk.limit": "单次操作最多 1000 项，请减少选择。", "repo.bulk.scope": "操作包含所有已选项目，包括筛选隐藏的项目。",
    "repo.bulk.toolbar": "批量操作", "repo.bulk.selected": "已选 {count} 项", "repo.bulk.install": "安装 {count}", "repo.bulk.update": "检查更新 {count}", "repo.bulk.uninstall": "卸载 {count}", "repo.bulk.rollback": "恢复上一版 {count}", "repo.bulk.selectRepo": "全选 {name} 中的技能", "repo.bulk.selectRepoShort": "全选", "repo.bulk.clear": "清除选择",
    "repo.bulk.selectSkill": "选择技能 {name}", "repo.bulk.selectCopy": "选择 {name} 的位置 {target}", "repo.bulk.checkingAll": "正在预检 {total} 项…", "repo.bulk.replacing": "正在批量替换技能文件…",
    "repo.bulk.preflightTitle": "批量预检", "repo.bulk.preflightHint": "预检不会修改文件。执行时按顺序逐个处理，单项失败不会影响其余项。", "repo.bulk.blockingHint": "批量操作进行中，请勿关闭窗口或刷新页面。", "repo.bulk.failed": "操作失败", "repo.bulk.noUpdates": "没有可更新的技能（已检查 {total} 项）",
    "repo.bulk.installTitle": "批量安装 {count} 个技能", "repo.bulk.updateTitle": "批量更新 {count} 个副本", "repo.bulk.uninstallTitle": "批量卸载 {count} 个技能", "repo.bulk.rollbackTitle": "批量恢复 {count} 个技能",
    "repo.bulk.bucket.available": "可安装", "repo.bulk.bucket.conflict": "同名冲突", "repo.bulk.bucket.updatable": "可更新", "repo.bulk.bucket.rollbackable": "可恢复", "repo.bulk.bucket.unchanged": "无变化", "repo.bulk.bucket.localModified": "本地已修改", "repo.bulk.bucket.uninstallable": "可卸载", "repo.bulk.bucket.unavailable": "位置不可用", "repo.bulk.bucket.error": "预检失败",
    "repo.bulk.policyLocalModified": "本地已修改项：备份后覆盖", "repo.bulk.apply": "开始执行", "repo.bulk.executable": "将执行 {count} 项，跳过 {skipped} 项",
    "repo.bulk.doneTitle": "批量结果", "repo.bulk.result": "批量完成：成功 {ok} · 失败 {failed} · 跳过 {skipped} · 未执行 {notRun}", "repo.bulk.retry": "重试失败项", "repo.bulk.refreshWarning": "批量操作已完成，但列表刷新失败；请手动刷新确认。", "repo.bulk.nothingToRetry": "失败项已不可重试（状态已变化），请刷新列表后重新选择。",
    "repo.bulk.status.ok": "成功", "repo.bulk.status.failed": "失败", "repo.bulk.status.skipped": "跳过", "repo.bulk.status.notRun": "未执行",
    "repo.bulk.reason.conflict": "同名冲突", "repo.bulk.reason.unchanged": "无变化", "repo.bulk.reason.localModified": "本地已修改", "repo.bulk.reason.unavailable": "位置不可用", "repo.bulk.reason.error": "预检失败", "repo.bulk.reason.cancelled": "已停止",
    "repo.bulk.stop": "停止", "repo.bulk.stopping": "正在停止…", "repo.stop": "停止", "repo.stopping": "正在停止…", "repo.bulk.progressRunning": "{op} {current}/{total} · {name}",
    "token.detailLine": "简介 ≈{description} token · 正文 ≈{body} token",
  },
  en: {
    "repo.catalog.unknownLocation": "Location unknown",
    "repo.catalog.reassociate": "Choose destination and reinstall to reassociate",
    "repo.catalog.unknownHint": "Some legacy catalog installs have unknown locations. Find the skill and choose a destination to reinstall and reassociate.",
    "repo.catalog.loadMore": "Load 10 more",
    "repo.catalog.installRefreshWarning": "Installed and enabled, but the list could not refresh. Reopen Discover Skills; do not install again.",
    "repo.catalog.uninstallRefreshWarning": "Moved to trash, but the list could not refresh. Refresh the skill list or reopen Settings; do not uninstall again.",
    "repo.catalog.checkUpdates": "Check ClawHub updates",
    "repo.catalog.checkingUpdates": "Checking…",
    "repo.catalog.installedPanel": "Installed ClawHub skills: {count}",
    "repo.catalog.installedSub": "Check for the latest version, preview changes, and back up before updating",
    "repo.catalog.unknownVersion": "Version unrecorded",
    "repo.catalog.noVersionCompare": "Version unrecorded (latest v{version})",
    "repo.catalog.checkVersion": "Verify version",
    "repo.catalog.checkSingleUpdate": "Check for updates",
    "repo.catalog.markCurrentHint": "Current files already match v{version}; only the version record is missing. Confirming records the version without replacing files or creating a backup.",
    "repo.catalog.confirmMarkCurrent": "Mark as up to date",
    "repo.catalog.markCurrentProgress": "Verifying and recording version. Please wait…",
    "repo.catalog.markCurrentSuccess": "Marked as up to date.",
    "repo.catalog.alreadyCurrent": "{name} is already up to date (v{version}).",
    "repo.catalog.alreadyCurrentNoVersion": "{name} is already up to date.",
    "repo.catalog.alreadyCurrentHint": "Current files already match the target version. No update is needed.",
    "repo.catalog.unknownVersionHint": "This install has no recorded version. Review the notice and file changes below to choose the next step.",
    "repo.catalog.current": "Up to date",
    "repo.catalog.localModifiedTag": "Locally modified",
    "repo.catalog.legacyBaselineWarning": "This legacy install has no original file baseline, so local edits cannot be detected automatically. Confirming backs up the current directory before replacing it.",
    "repo.catalog.legacyBaselineNoChanges": "This legacy install has no original file baseline, so local edits cannot be detected automatically. Current files already match the target package, so no replacement is needed.",
    "repo.catalog.checkFailed": "Check failed",
    "repo.catalog.changelog": "Release notes",
    "error.catalog.handoff": "This skill is distributed via external GitHub and cannot be updated as a ClawHub package.",
    "error.catalog.tooMany": "At most 50 ClawHub skills can be checked at once. Remove some skills and try again.",
    "error.catalog.stalePreview": "Files or version changed. Please preview again.",
    "error.catalog.noBaseline": "This install record has no original file baseline, so the version cannot be marked alone. Use back up and update instead.",
    "error.catalog.localModified": "Local modifications were detected, so the version cannot be marked alone. Use back up and replace instead.",
    "error.catalog.markInvalid": "Only copies with an unrecorded version can be confirmed with a verified version.",
    "error.catalog.markMismatch": "Local files do not match the target version. Use back up and update instead.",
    "error.catalog.notFound": "No updatable ClawHub installation record was found.",
    "repo.installElsewhere": "Install elsewhere", "repo.destinationUnavailable": "The original project is unregistered or unavailable. Re-register it in the sidebar and refresh to manage this copy.", "repo.scope.user": "Global", "repo.scope.project": "Project", "repo.scope.preset": "Preset", "repo.source.dsh": "DSH", "repo.source.agents": "Shared Agent",
    "repo.refreshing": "Checking updates…", "repo.refreshed": "Refresh and update check completed", "repo.partialRefreshFailed": "Failed to check updates for some repositories ({names}); others completed.", "repo.listSeparator": ", ", "repo.brandTitle": "{brand} repository", "repo.detailLoading": "Loading skill instructions…",
    "repo.local": "Local", "repo.source": "Installed from", "repo.update": "Update available", "repo.review": "Review update", "repo.rollback": "Restore previous version", "repo.confirmUpdate": "Back up and update", "repo.confirmRollback": "Back up and restore", "repo.overwrite": "Back up local edits and replace", "repo.modified": "Local edits detected. Replacement overwrites current files and keeps a complete backup for restoration.", "repo.noChanges": "No file changes.", "repo.added": "Added", "repo.removed": "Removed", "repo.modifiedFile": "Modified", "repo.updating": "Updating…", "repo.updateProgress": "Verifying, backing up and replacing files. Please wait…", "repo.updateSuccess": "Updated. Previous version backed up.", "repo.rollbackSuccess": "Previous version restored.", "repo.manageUpdate": "Manage updates", "error.repo.modified": "Local edits detected. Review and confirm replacement with a backup.",
    "scope.repositories": "Discover Skills", "repo.add": "Add repository", "repo.manage": "Manage repositories", "repo.refresh": "Refresh & check updates", "repo.checkUpdates": "Check updates", "repo.updPanel.title": "Skills with updates: {count}", "repo.updPanel.sub": "Installed copies: {copies} · Repositories: {repos}", "repo.updPanel.bulk": "Update copies ({count})", "repo.updPanel.hint": "Old versions are backed up before updating and can be restored; locally modified skills ask for confirmation first.", "repo.openRemote": "Open repository home {name}", "repo.save": "Add and scan",
    "repo.subsource.github": "Git Repos", "repo.subsource.skillsh": "skills.sh", "repo.subsource.clawhub": "ClawHub", "repo.subsource.popular": "Top 100 by downloads", "repo.catalog.states": "All statuses", "repo.catalog.uninstalled": "Not installed", "repo.catalog.searchClawhub": "Search ClawHub skills", "repo.catalog.searchLoading": "Searching ClawHub…", "repo.catalog.searchEmpty": "No matching ClawHub skills were found.", "repo.catalog.searchError": "ClawHub search failed. Please retry.", "repo.catalog.searchSkillsh": "Search skills.sh", "repo.catalog.skillshLoading": "Searching skills.sh…", "repo.catalog.skillshEmpty": "No matching skills.sh skills were found.", "repo.catalog.skillshError": "skills.sh search failed. Please retry.", "repo.sort.installs": "Installs: high to low", "repo.sort.name": "Name A–Z", "repo.subsource.catalogNote": "ClawHub download ranking · Up to 100; sort only displayed items", "repo.catalog.empty": "No matching skills were returned by ClawHub.", "repo.catalog.loading": "Loading ClawHub ranking…", "repo.catalog.loadError": "Failed to load the ClawHub ranking. Check your connection and retry.", "repo.catalog.retry": "Retry", "repo.catalog.loadingMore": "Loading more…", "repo.catalog.downloads": "downloads", "repo.catalog.installs": "installs", "repo.catalog.stars": "stars",
    "repo.hint": "Discover skills from subscribed Git repositories or community registries, and install them to user DSH skills or Shared Agent, or a registered project's .dsh/skills.", "repo.footer": "Refresh checks repositories and skill updates without replacing local files. Historical backups are not cleaned automatically and use additional disk space.",
    "repo.search": "Search repository skills", "repo.all": "All repositories", "repo.states": "All statuses", "repo.available": "Available", "repo.installed": "Installed", "repo.conflict": "Name conflict", "repo.invalid": "Invalid format", "repo.install": "Install", "repo.detail": "Details",
    "repo.installing": "Installing…", "repo.installProgress": "Reading and verifying skill files. Please wait…", "repo.installSuccess": "Installed and enabled. Invoke it from the slash menu.", "repo.installCancelled": "Installation cancelled.",
    "repo.installDestination": "Installation destination", "repo.rootDsh": "DSH skills", "repo.rootAgents": "Shared Agent", "repo.rootDshHint": "For DSH only. The path uses your current DSH_HOME.", "repo.rootExternalHint": "Other agents using this directory can read this skill too.", "repo.installLocationsHint": "User directories offer DSH skills or Shared Agent; registered projects write only to .dsh/skills. The chooser shows actual paths. Missing directories are created after confirmation. Unsafe paths cannot be selected.",
    "repo.uninstall": "Uninstall", "repo.confirmUninstall": "Move to Trash", "repo.uninstallHint": "Move only this repository’s tracked installed copy, including local edits, to Trash. You can restore it from Trash later.", "repo.uninstallExternalWarning": "Uninstalling this skill also affects other agents that use the selected directory.", "repo.uninstalling": "Uninstalling…", "repo.uninstallProgress": "Moving the installed skill to Trash. Please wait…", "repo.uninstallSuccess": "Skill moved to Trash. You can restore it from Trash.",
    "repo.empty": "No repositories yet. Add a Git repository to get started.", "repo.noSkills": "No matching skills. Refresh the repository or adjust your filters.",
    "repo.url": "Repository URL", "repo.urlPlaceholder": "owner/repo or full Git repository URL", "repo.ref": "Branch or tag (optional)", "repo.directory": "Skill subdirectory (optional)", "repo.defaultBranch": "Leave empty for the default branch", "repo.directoryHint": "For example: skills. Leave empty to scan the repository.", "repo.skillCount.one": "{count} skill", "repo.skillCount.other": "{count} skills",
    "repo.remove": "Remove repository", "repo.removeHint": "This removes the subscription only. Installed skills are kept.", "repo.removeConfirm": "Confirm removal", "repo.cancel": "Cancel", "repo.close": "Close", "repo.loading": "Working…", "repo.success": "Completed", "repo.installHint": "Skills may include scripts. Read the instructions and trust the source before installing. Resources are copied; scripts are not executed.", "repo.commit": "Snapshot version", "repo.notScanned": "Not scanned yet", "repo.updated": "Last refreshed", "repo.copyBody": "Copy body", "repo.copied": "Copied", "repo.copyFailed": "Copy failed",
    "error.repo.tooLarge": "Repository exceeds size limit. Choose a smaller repository.", "error.repo.transientTooLarge": "Repository transient download size exceeds limit (including Git objects). Choose a smaller repository.", "error.repo.disk": "Not enough free disk space to check out this repository. Free up space and retry.", "error.repo.noGit": "Git command-line tool not found. Please install Git and retry.", "error.repo.installState": "Skill files were preserved but source tracking could not be saved. Restore disk write access and reopen Repositories to verify files and recover the record.", "error.repo.capacity": "Source tracking exceeds 16 MiB. Remove unneeded Trash records or legacy identities first. Active installation copies are kept.",
    "error.repo.invalid": "Invalid repository URL, path or contents. Check the input and repository size.", "error.repo.network": "Repository request failed. Check your connection or retry later. The previous catalog was kept.", "error.repo.aborted": "Plugin was disabled; repository fetch aborted.", "error.repo.state": "Repository state is corrupt or unreadable. Preserve the file and repair it before retrying.", "error.repo.conflict": "A skill with this name exists or installation failed. Local files were not overwritten.", "error.repo.enableState": "The copied skill was removed because its enabled state could not be saved. Restore disk write access and install again.",
    "error.repo.empty": "No items to process.", "error.repo.tooMany": "A batch can contain at most 1000 items. Reduce the selection.", "error.repo.duplicate": "The batch contains a duplicate item.", "repo.bulk.limit": "A batch can contain at most 1000 items. Reduce the selection.", "repo.bulk.scope": "Actions include all selected items, including those hidden by filters.",
    "repo.bulk.toolbar": "Bulk actions", "repo.bulk.selected": "{count} selected", "repo.bulk.install": "Install {count}", "repo.bulk.update": "Check updates {count}", "repo.bulk.uninstall": "Uninstall {count}", "repo.bulk.rollback": "Restore previous {count}", "repo.bulk.selectRepo": "Select all skills in {name}", "repo.bulk.selectRepoShort": "Select all", "repo.bulk.clear": "Clear selection",
    "repo.bulk.selectSkill": "Select skill {name}", "repo.bulk.selectCopy": "Select location {target} for {name}", "repo.bulk.checkingAll": "Preflighting {total} items…", "repo.bulk.replacing": "Replacing skill files…",
    "repo.bulk.preflightTitle": "Bulk preflight", "repo.bulk.preflightHint": "Preflight only reads state and changes nothing. Items run one by one; a failed item does not stop the rest.", "repo.bulk.blockingHint": "The batch is running. Keep this window open and do not refresh.", "repo.bulk.failed": "Operation failed", "repo.bulk.noUpdates": "No updates available (checked {total})",
    "repo.bulk.installTitle": "Install {count} skills", "repo.bulk.updateTitle": "Update copies ({count})", "repo.bulk.uninstallTitle": "Uninstall {count} skills", "repo.bulk.rollbackTitle": "Restore {count} skills",
    "repo.bulk.bucket.available": "Installable", "repo.bulk.bucket.conflict": "Name conflict", "repo.bulk.bucket.updatable": "Updatable", "repo.bulk.bucket.rollbackable": "Restorable", "repo.bulk.bucket.unchanged": "No changes", "repo.bulk.bucket.localModified": "Locally modified", "repo.bulk.bucket.uninstallable": "Uninstallable", "repo.bulk.bucket.unavailable": "Location unavailable", "repo.bulk.bucket.error": "Preflight failed",
    "repo.bulk.policyLocalModified": "Locally modified items: back up and overwrite", "repo.bulk.apply": "Run batch", "repo.bulk.executable": "{count} will run, {skipped} will be skipped",
    "repo.bulk.doneTitle": "Bulk results", "repo.bulk.result": "Batch finished: {ok} succeeded · {failed} failed · {skipped} skipped · {notRun} not run", "repo.bulk.retry": "Retry failed items", "repo.bulk.refreshWarning": "The batch finished but the list refresh failed. Refresh manually to confirm.", "repo.bulk.nothingToRetry": "These items can no longer be retried (their state changed). Refresh the list and select again.",
    "repo.bulk.status.ok": "Done", "repo.bulk.status.failed": "Failed", "repo.bulk.status.skipped": "Skipped", "repo.bulk.status.notRun": "Not run",
    "repo.bulk.reason.conflict": "Name conflict", "repo.bulk.reason.unchanged": "No changes", "repo.bulk.reason.localModified": "Locally modified", "repo.bulk.reason.unavailable": "Location unavailable", "repo.bulk.reason.error": "Preflight failed", "repo.bulk.reason.cancelled": "Stopped",
    "repo.bulk.stop": "Stop", "repo.bulk.stopping": "Stopping…", "repo.stop": "Stop", "repo.stopping": "Stopping…", "repo.bulk.progressRunning": "{op} {current}/{total} · {name}",
    "token.detailLine": "Description ≈{description} tokens · Body ≈{body} tokens",
  },
  ru: {
    "repo.catalog.unknownLocation": "Расположение неизвестно",
    "repo.catalog.reassociate": "Выберите место установки и переустановите навык, чтобы привязать его заново",
    "repo.catalog.unknownHint": "У некоторых навыков, установленных из каталога ранее, расположение неизвестно. Найдите навык и выберите место установки, чтобы переустановить его и привязать заново.",
    "repo.catalog.loadMore": "Загрузить ещё 10",
    "repo.catalog.installRefreshWarning": "Установлен и включён, но список не удалось обновить. Откройте «Обзор» заново; не устанавливайте навык повторно.",
    "repo.catalog.uninstallRefreshWarning": "Перемещено в Корзину, но список не удалось обновить. Обновите список навыков или откройте настройки заново; не удаляйте навык повторно.",
    "repo.catalog.checkUpdates": "Проверить обновления ClawHub",
    "repo.catalog.checkingUpdates": "Проверка…",
    "repo.catalog.installedPanel": "Установленные навыки ClawHub: {count}",
    "repo.catalog.installedSub": "Проверьте последнюю версию, просмотрите изменения и создайте резервную копию перед обновлением",
    "repo.catalog.unknownVersion": "Версия не записана",
    "repo.catalog.noVersionCompare": "Версия не записана (доступна v{version})",
    "repo.catalog.checkVersion": "Проверить версию",
    "repo.catalog.checkSingleUpdate": "Проверить обновления",
    "repo.catalog.markCurrentHint": "Текущие файлы уже совпадают с v{version}; отсутствует только запись версии. Подтверждение запишет версию без замены файлов и создания резервной копии.",
    "repo.catalog.confirmMarkCurrent": "Отметить как актуальную",
    "repo.catalog.markCurrentProgress": "Проверка и запись версии. Пожалуйста, подождите…",
    "repo.catalog.markCurrentSuccess": "Отмечено как актуальная версия.",
    "repo.catalog.alreadyCurrent": "{name} уже обновлён до последней версии (v{version}).",
    "repo.catalog.alreadyCurrentNoVersion": "{name} уже обновлён до последней версии.",
    "repo.catalog.alreadyCurrentHint": "Текущие файлы уже совпадают с целевой версией. Обновление не требуется.",
    "repo.catalog.unknownVersionHint": "Для этой установки версия не записана. Проверьте уведомление и изменения файлов ниже, чтобы выбрать дальнейшее действие.",
    "repo.catalog.current": "Актуальная версия",
    "repo.catalog.localModifiedTag": "Изменён локально",
    "repo.catalog.legacyBaselineWarning": "Для этой старой установки отсутствует исходный снимок файлов, поэтому локальные изменения нельзя определить автоматически. Перед заменой текущий каталог будет полностью сохранён в резервную копию.",
    "repo.catalog.legacyBaselineNoChanges": "Для этой старой установки отсутствует исходный снимок файлов, поэтому локальные изменения нельзя определить автоматически. Текущие файлы уже совпадают с целевым пакетом, замена не требуется.",
    "repo.catalog.checkFailed": "Ошибка проверки",
    "repo.catalog.changelog": "Описание изменений",
    "error.catalog.handoff": "Этот навык распространяется через внешний GitHub и не поддерживает онлайн-обновление пакетом ClawHub.",
    "error.catalog.tooMany": "За один раз можно проверить не более 50 навыков ClawHub. Удалите часть навыков и повторите попытку.",
    "error.catalog.stalePreview": "Файлы или версия изменились. Выполните предварительный просмотр заново.",
    "error.catalog.noBaseline": "В записи установки нет исходного снимка файлов, поэтому нельзя отметить только версию. Используйте резервное копирование и обновление.",
    "error.catalog.localModified": "Обнаружены локальные изменения, поэтому нельзя отметить только версию. Используйте резервное копирование и замену.",
    "error.catalog.markInvalid": "Подтвердить проверенную версию можно только для копий без записанной версии.",
    "error.catalog.markMismatch": "Локальные файлы не совпадают с целевой версией. Используйте резервное копирование и обновление.",
    "error.catalog.notFound": "Не найдена запись установки ClawHub, доступная для обновления.",
    "repo.installElsewhere": "Установить в другое место",
    "repo.destinationUnavailable": "Исходный проект не зарегистрирован или недоступен. Зарегистрируйте его заново в боковой панели и обновите список, чтобы управлять этой копией.",
    "repo.scope.user": "Глобальные",
    "repo.scope.project": "Проектные",
    "repo.scope.preset": "Пресет",
    "repo.source.dsh": "DSH",
    "repo.source.agents": "Shared Agent",
    "repo.refreshing": "Проверка обновлений…",
    "repo.refreshed": "Обновление списка и проверка обновлений завершены",
    "repo.partialRefreshFailed": "Не удалось проверить обновления для некоторых репозиториев ({names}); остальные завершены.",
    "repo.listSeparator": ", ",
    "repo.brandTitle": "Репозиторий {brand}",
    "repo.detailLoading": "Загрузка инструкций навыка…",
    "repo.local": "Локальный",
    "repo.source": "Установлено из",
    "repo.update": "Доступно обновление",
    "repo.review": "Просмотреть обновление",
    "repo.rollback": "Восстановить предыдущую версию",
    "repo.confirmUpdate": "Создать резервную копию и обновить",
    "repo.confirmRollback": "Создать резервную копию и восстановить",
    "repo.overwrite": "Создать резервную копию локальных изменений и заменить",
    "repo.modified": "Обнаружены локальные изменения. Замена перезапишет текущие файлы и сохранит полную резервную копию для восстановления.",
    "repo.noChanges": "Изменений в файлах нет.",
    "repo.added": "Добавлено",
    "repo.removed": "Удалено",
    "repo.modifiedFile": "Изменено",
    "repo.updating": "Обновление…",
    "repo.updateProgress": "Проверка, резервное копирование и замена файлов. Пожалуйста, подождите…",
    "repo.updateSuccess": "Обновлено. Предыдущая версия сохранена в резервную копию.",
    "repo.rollbackSuccess": "Предыдущая версия восстановлена.",
    "repo.manageUpdate": "Управление обновлениями",
    "error.repo.modified": "Обнаружены локальные изменения. Проверьте и подтвердите замену с созданием резервной копии.",
    "scope.repositories": "Обзор",
    "repo.add": "Добавить репозиторий",
    "repo.manage": "Управление репозиториями",
    "repo.refresh": "Обновить и проверить обновления",
    "repo.checkUpdates": "Проверить обновления",
    "repo.updPanel.title": "Навыки с обновлениями: {count}",
    "repo.updPanel.sub": "Установленных копий: {copies} · Репозиториев: {repos}",
    "repo.updPanel.bulk": "Обновить копии ({count})",
    "repo.updPanel.hint": "Старые версии сохраняются в резервную копию перед обновлением и могут быть восстановлены; для навыков с локальными изменениями сначала запрашивается подтверждение.",
    "repo.openRemote": "Открыть главную страницу репозитория {name}",
    "repo.save": "Добавить и просканировать",
    "repo.subsource.github": "Git-репозитории",
    "repo.subsource.skillsh": "skills.sh",
    "repo.subsource.clawhub": "ClawHub",
    "repo.subsource.popular": "Топ-100 по скачиваниям",
    "repo.catalog.states": "Все статусы",
    "repo.catalog.uninstalled": "Не установлен",
    "repo.catalog.searchClawhub": "Поиск навыков в ClawHub",
    "repo.catalog.searchLoading": "Поиск в ClawHub…",
    "repo.catalog.searchEmpty": "Подходящих навыков в ClawHub не найдено.",
    "repo.catalog.searchError": "Поиск в ClawHub завершился ошибкой. Повторите попытку.",
    "repo.catalog.searchSkillsh": "Поиск в skills.sh",
    "repo.catalog.skillshLoading": "Поиск в skills.sh…",
    "repo.catalog.skillshEmpty": "Подходящих навыков в skills.sh не найдено.",
    "repo.catalog.skillshError": "Поиск в skills.sh завершился ошибкой. Повторите попытку.",
    "repo.sort.installs": "Установки: по убыванию",
    "repo.sort.name": "Имя: А–Я",
    "repo.subsource.catalogNote": "Рейтинг по скачиваниям в ClawHub · До 100; сортировка только среди отображаемых элементов",
    "repo.catalog.empty": "ClawHub не вернул подходящих навыков.",
    "repo.catalog.loading": "Загрузка рейтинга ClawHub…",
    "repo.catalog.loadError": "Не удалось загрузить рейтинг ClawHub. Проверьте подключение и повторите попытку.",
    "repo.catalog.retry": "Повторить",
    "repo.catalog.loadingMore": "Загружаем ещё…",
    "repo.catalog.downloads": "скачивания",
    "repo.catalog.installs": "установки",
    "repo.catalog.stars": "звёзды",
    "repo.hint": "Находите навыки в Git-репозиториях, на которые вы подписаны, и в каталогах сообщества и устанавливайте их в DSH skills пользователя, в Shared Agent или в .dsh/skills зарегистрированного проекта.",
    "repo.footer": "Обновление проверяет репозитории и обновления навыков, не заменяя локальные файлы. Старые резервные копии не удаляются автоматически и занимают дополнительное место на диске.",
    "repo.search": "Поиск навыков в репозиториях",
    "repo.all": "Все репозитории",
    "repo.states": "Все статусы",
    "repo.available": "Доступен",
    "repo.installed": "Установлен",
    "repo.conflict": "Конфликт имён",
    "repo.invalid": "Неверный формат",
    "repo.install": "Установить",
    "repo.detail": "Подробнее",
    "repo.installing": "Установка…",
    "repo.installProgress": "Чтение и проверка файлов навыка. Пожалуйста, подождите…",
    "repo.installSuccess": "Установлен и включён. Вызовите его через меню «/».",
    "repo.installCancelled": "Установка отменена.",
    "repo.installDestination": "Место установки",
    "repo.rootDsh": "Навыки DSH",
    "repo.rootAgents": "Shared Agent",
    "repo.rootDshHint": "Только для DSH. В пути используется ваш текущий DSH_HOME.",
    "repo.rootExternalHint": "Другие агенты, использующие этот каталог, тоже могут читать этот навык.",
    "repo.installLocationsHint": "Пользовательские каталоги предлагают навыки DSH или Shared Agent; зарегистрированные проекты — только .dsh/skills. В выборе показаны фактические пути. Отсутствующие каталоги создаются после подтверждения. Небезопасные пути выбрать нельзя.",
    "repo.uninstall": "Удалить",
    "repo.confirmUninstall": "Переместить в Корзину",
    "repo.uninstallHint": "В Корзину будет перемещена только отслеживаемая установленная копия этого репозитория, включая локальные изменения. Позже её можно восстановить из Корзины.",
    "repo.uninstallExternalWarning": "Удаление этого навыка также затрагивает других агентов, использующих выбранный каталог.",
    "repo.uninstalling": "Удаление…",
    "repo.uninstallProgress": "Перемещение установленного навыка в Корзину. Пожалуйста, подождите…",
    "repo.uninstallSuccess": "Навык перемещён в Корзину. Его можно восстановить из Корзины.",
    "repo.empty": "Репозиториев пока нет. Добавьте Git-репозиторий, чтобы начать.",
    "repo.noSkills": "Подходящих навыков нет. Обновите репозиторий или измените фильтры.",
    "repo.url": "URL репозитория",
    "repo.urlPlaceholder": "owner/repo или полный URL Git-репозитория",
    "repo.ref": "Ветка или тег (необязательно)",
    "repo.directory": "Подкаталог навыка (необязательно)",
    "repo.defaultBranch": "Оставьте пустым для ветки по умолчанию",
    "repo.directoryHint": "Например: skills. Оставьте пустым, чтобы просканировать репозиторий.",
    "repo.skillCount.one": "{count} навык",
    "repo.skillCount.few": "{count} навыка",
    "repo.skillCount.many": "{count} навыков",
    "repo.skillCount.other": "{count} навыков",
    "repo.remove": "Удалить репозиторий",
    "repo.removeHint": "Удаляется только подписка. Установленные навыки сохраняются.",
    "repo.removeConfirm": "Подтвердить удаление",
    "repo.cancel": "Отмена",
    "repo.close": "Закрыть",
    "repo.loading": "Выполняется…",
    "repo.success": "Завершено",
    "repo.installHint": "Навыки могут содержать скрипты. Прочитайте инструкции и убедитесь в надёжности источника перед установкой. Ресурсы копируются; скрипты не выполняются.",
    "repo.commit": "Снимок версии",
    "repo.notScanned": "Ещё не просканирован",
    "repo.updated": "Последнее обновление",
    "repo.copyBody": "Копировать тело",
    "repo.copied": "Скопировано",
    "repo.copyFailed": "Не удалось скопировать",
    "error.repo.tooLarge": "Репозиторий превышает лимит размера. Выберите репозиторий поменьше.",
    "error.repo.transientTooLarge": "Временный размер загрузки репозитория превышает лимит (включая объекты Git). Выберите репозиторий поменьше.",
    "error.repo.disk": "Недостаточно свободного места на диске, чтобы выгрузить этот репозиторий. Освободите место и повторите попытку.",
    "error.repo.noGit": "Инструмент командной строки Git не найден. Установите Git и повторите попытку.",
    "error.repo.installState": "Файлы навыка сохранены, но запись об источнике не сохранилась. Восстановите доступ на запись на диск и снова откройте страницу репозиториев, чтобы проверить файлы и восстановить запись.",
    "error.repo.capacity": "Данные об источниках превышают 16 МиБ. Сначала удалите ненужные записи Корзины или устаревшие идентификаторы. Активные копии установок сохраняются.",
    "error.repo.invalid": "Неверный URL, путь или содержимое репозитория. Проверьте введённые данные и размер репозитория.",
    "error.repo.network": "Запрос репозитория не выполнен. Проверьте подключение или повторите попытку позже. Предыдущий каталог сохранён.",
    "error.repo.aborted": "Плагин был отключён; загрузка репозитория прервана.",
    "error.repo.state": "Состояние репозитория повреждено или недоступно для чтения. Не удаляйте файл и восстановите его работоспособность перед повторной попыткой.",
    "error.repo.conflict": "Навык с таким именем уже существует или установка не удалась. Локальные файлы не перезаписаны.",
    "error.repo.enableState": "Скопированный навык был удалён, потому что не удалось сохранить его состояние включения. Восстановите доступ на запись на диск и установите навык заново.",
    "error.repo.empty": "Нет элементов для обработки.",
    "error.repo.tooMany": "Пакет может содержать не более 1000 элементов. Уменьшите выборку.",
    "error.repo.duplicate": "В пакете есть дублирующийся элемент.",
    "repo.bulk.limit": "Пакет может содержать не более 1000 элементов. Уменьшите выборку.",
    "repo.bulk.scope": "Действия затрагивают все выбранные элементы, включая скрытые фильтрами.",
    "repo.bulk.toolbar": "Массовые действия",
    "repo.bulk.selected": "Выбрано: {count}",
    "repo.bulk.install": "Установить {count}",
    "repo.bulk.update": "Проверить обновления {count}",
    "repo.bulk.uninstall": "Удалить {count}",
    "repo.bulk.rollback": "Восстановить предыдущие версии: {count}",
    "repo.bulk.selectRepo": "Выбрать все навыки в {name}",
    "repo.bulk.selectRepoShort": "Выбрать все",
    "repo.bulk.clear": "Очистить выбор",
    "repo.bulk.selectSkill": "Выбрать навык {name}",
    "repo.bulk.selectCopy": "Выбрать расположение {target} для {name}",
    "repo.bulk.checkingAll": "Предварительная проверка {total} элементов…",
    "repo.bulk.replacing": "Замена файлов навыка…",
    "repo.bulk.preflightTitle": "Массовая предварительная проверка",
    "repo.bulk.preflightHint": "Предварительная проверка только считывает состояние и ничего не меняет. Элементы обрабатываются по одному; сбой одного элемента не останавливает остальные.",
    "repo.bulk.blockingHint": "Пакет выполняется. Держите это окно открытым и не обновляйте список.",
    "repo.bulk.failed": "Операция не удалась",
    "repo.bulk.noUpdates": "Обновлений нет (проверено: {total})",
    "repo.bulk.installTitle": "Установка навыков ({count})",
    "repo.bulk.updateTitle": "Обновление копий ({count})",
    "repo.bulk.uninstallTitle": "Удаление навыков ({count})",
    "repo.bulk.rollbackTitle": "Восстановление навыков ({count})",
    "repo.bulk.bucket.available": "Можно установить",
    "repo.bulk.bucket.conflict": "Конфликт имён",
    "repo.bulk.bucket.updatable": "Можно обновить",
    "repo.bulk.bucket.rollbackable": "Можно восстановить",
    "repo.bulk.bucket.unchanged": "Без изменений",
    "repo.bulk.bucket.localModified": "Изменены локально",
    "repo.bulk.bucket.uninstallable": "Можно удалить",
    "repo.bulk.bucket.unavailable": "Расположение недоступно",
    "repo.bulk.bucket.error": "Предварительная проверка не удалась",
    "repo.bulk.policyLocalModified": "Элементы с локальными изменениями: создать резервную копию и перезаписать",
    "repo.bulk.apply": "Запустить пакет",
    "repo.bulk.executable": "Будет выполнено: {count}, пропущено: {skipped}",
    "repo.bulk.doneTitle": "Результаты массовых действий",
    "repo.bulk.result": "Пакет завершён: выполнено: {ok} · ошибок: {failed} · пропущено: {skipped} · не выполнялось: {notRun}",
    "repo.bulk.retry": "Повторить элементы с ошибками",
    "repo.bulk.refreshWarning": "Пакет завершён, но обновление списка не удалось. Обновите список вручную, чтобы проверить результат.",
    "repo.bulk.nothingToRetry": "Эти элементы больше нельзя повторить (их состояние изменилось). Обновите список и выберите их заново.",
    "repo.bulk.status.ok": "Готово",
    "repo.bulk.status.failed": "Ошибка",
    "repo.bulk.status.skipped": "Пропущено",
    "repo.bulk.status.notRun": "Не выполнялось",
    "repo.bulk.reason.conflict": "Конфликт имён",
    "repo.bulk.reason.unchanged": "Без изменений",
    "repo.bulk.reason.localModified": "Изменены локально",
    "repo.bulk.reason.unavailable": "Расположение недоступно",
    "repo.bulk.reason.error": "Предварительная проверка не удалась",
    "repo.bulk.reason.cancelled": "Остановлено",
    "repo.bulk.stop": "Остановить",
    "repo.bulk.stopping": "Остановка…",
    "repo.stop": "Остановить",
    "repo.stopping": "Остановка…",
    "repo.bulk.progressRunning": "{op} {current}/{total} · {name}",
    "token.detailLine": "Описание ≈{description} токенов · Тело ≈{body} токенов",
  }
};

const CSS = `
.dssm-subsources{display:flex;align-items:center;gap:6px;margin:0;border-bottom:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);padding-bottom:6px}
.dssm-subsource-btn{padding:5px 12px;border:0.5px solid var(--dsw-alias-border-l2,#494949);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-secondary,#b9b9b9);border-radius:var(--dsw-radius-sm,8px);font-size:12px;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.dssm-subsource-btn:hover{background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-primary,#eee)}
.dssm-subsource-btn.on{background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-primary,#eee);border-color:var(--dsw-alias-border-l3,#555);font-weight:600}
.dssm-subsource-btn:focus-visible{outline:2px solid var(--dsw-alias-border-l3,#555);outline-offset:2px}
.dssm-catalog-list{border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);overflow:hidden;background:transparent;margin-bottom:12px}.dssm-filters.dssm-catalog-filters .dssm-search{flex:1 1 160px;min-width:0;max-width:none}.dssm-catalog-installed{color:var(--dsw-alias-state-success-primary,#51b976);font-size:12px;white-space:nowrap}
.dssm-catalog-list .dssm-repo-row{border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a)}
.dssm-catalog-list > div:first-child{border-top:0}
.dssm-catalog-sentinel{height:1px}.dssm-catalog-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:12px 13px;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a)}.dssm-catalog-loading .dssm-repo-spinner{margin-right:0}
.dssm-meta-origin{color:var(--dsw-alias-label-secondary,#8e8e8e);font-size:11px;margin-top:2px}
.dssm-btn-danger:not(:disabled){color:var(--dsw-alias-state-error-primary,#ef7272)}
.dssm-status-badge{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:var(--dsw-radius-sm,8px)}
.dssm-repo-row .dssm-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:650;color:var(--dsw-alias-label-primary,#eeeeee)}.dssm-repo-row{display:flex;flex-direction:column;gap:6px;padding:11px 13px;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);background:transparent}.dssm-repo-head{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap}.dssm-repo-actions{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:nowrap}.dssm-repo-actions button{flex:none}.dssm-repo-actions .dssm-repo-copy-actions{gap:8px;margin-left:0}.dssm-repo-main{flex:1;min-width:0}.dssm-repo-main>.dssm-repo-metadata{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-repo-description{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;line-height:18px}.dssm-repo-copies{display:flex;flex-direction:column;gap:2px;min-width:0}.dssm-repo-copy{display:flex;align-items:center;gap:8px;min-width:0;padding:0;border:0;background:transparent}.dssm-repo-copy .dssm-repo-metadata{font-size:12px;line-height:18px}.dssm-repo-copy-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex:none}.dssm-repo-spinner{display:inline-flex;align-items:center;justify-content:center;animation:dssm-spin .8s linear infinite;transform-origin:center;flex:none}.dssm-icon-action .dssm-repo-spinner{margin:0}button:not(.dssm-icon-action) .dssm-repo-spinner{margin-right:6px}@keyframes dssm-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.dssm-repo-spinner{animation:none}}.dssm-repo-commit-badge{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,\"Liberation Mono\",\"Courier New\",monospace;font-size:11px;line-height:16px;padding:1px 6px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary,#b9b9b9);border:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);margin-left:12px;white-space:nowrap;user-select:all}.dssm-repo-panel{display:flex;flex-direction:column;gap:12px;min-width:0}.dssm-repo-panel .dssm-desc{margin:0}.dssm-repo-metadata{font-size:11px;color:var(--dsw-alias-label-tertiary,#a0a0a0);overflow-wrap:anywhere}.dssm-repo-panel .dssm-source{flex-shrink:0;overflow:hidden;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);background:transparent}.dssm-repo-panel .dssm-source-title{font-size:14px;font-weight:650;overflow-wrap:anywhere;display:inline-flex;align-items:center;gap:7px}.dssm-repo-panel .dssm-source-brand{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex-shrink:0;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-repo-panel .dssm-source-brand svg{width:16px;height:16px;display:block}.dssm-repo-panel .dssm-source-path{min-width:0;margin-left:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px}.dssm-repo-panel .dssm-count{padding:1px 6px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,0.08));font-size:11px;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-repo-manage-row{flex-direction:row;align-items:center;justify-content:space-between;gap:12px}.dssm-repo-manage-row .dssm-repo-main{flex:1}.dssm-repo-manage-row .dssm-repo-actions{margin-left:auto}.dssm-repo-manage-row .dssm-repo-actions button{width:auto;flex:none}.dssm-repo-head .dssm-repo-actions{gap:8px}.dssm-repo-actions>.dssm-repo-copy-actions{display:contents}.dssm-icon-action{width:22px;min-width:22px;height:22px;padding:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,#b9b9b9);border-color:var(--dsw-alias-border-l2,#494949)}.dssm-icon-action:not(:disabled):not(.dssm-icon-danger):hover{color:var(--dsw-alias-link,#4176e6)!important;border-color:var(--dsw-alias-link,#4176e6)!important}.dssm-icon-action.dssm-icon-danger{color:var(--dsw-alias-state-error-primary,#ef7272);border-color:var(--dsw-alias-state-error-primary,#ef7272)}.dssm-repo-copies{display:flex;flex-direction:column;gap:4px;width:100%;margin-top:2px}.dssm-repo-copy{display:flex;align-items:center;gap:8px;width:100%;min-width:0;box-sizing:border-box;padding:4px 4px 4px 8px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,0.04))}.dssm-repo-copy .dssm-repo-metadata{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-repo-copy .dssm-repo-copy-actions{margin-left:0}.dssm-repo-copy .dssm-icon-action.dssm-icon-danger{border-color:var(--dsw-alias-border-l2,#494949)}.dssm-repo-copy .dssm-icon-action.dssm-icon-danger:not(:disabled):hover{color:var(--dsw-alias-state-error-primary,#ef7272)!important;border-color:var(--dsw-alias-state-error-primary,#ef7272)!important}.dssm-repo-copy .dssm-repo-metadata{display:flex;align-items:center;min-width:0;flex:1;overflow:hidden;white-space:nowrap}.dssm-location-lead{flex:0 1 auto;max-width:50%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-location-path{margin-left:auto;min-width:0;max-width:50%;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}`;

/** 批量选择与结果矩阵的样式；与主样式分开，避免影响其他面板。 */
const BULK_CSS = `
.dssm-bulk-check{flex:none;gap:0!important;font-size:0;line-height:0}
/* 仅视觉隐藏宿主末尾的文字标签 span，避免误伤前置复选框控件 span（如 CeB8Fa_control）；font-size 归零用于兼容 DOM 结构不同的旧宿主。 */
.dssm-bulk-check>span:last-child,.dssm-bulk-check>span:last-child *{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}

.dssm-bulk-repo{display:inline-flex;align-items:center;gap:5px;flex:none;font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9b9);user-select:none;white-space:nowrap}
.dssm-bulk-repo:hover{color:var(--dsw-alias-label-primary,#eeeeee)}
.dssm-bulk-bar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:8px 10px;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-md,10px);background:var(--dsw-alias-bg-layer-1,transparent);margin:0 0 10px}
.dssm-bulk-count{font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9b9);margin-right:4px}
.dssm-bulk-bar button{flex:none}
.dssm-bulk-summary{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px}
.dssm-bulk-summary li{font-size:12px;padding:2px 8px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-interactive-bg-hover,transparent);color:var(--dsw-alias-label-secondary,#b9b9b9)}
.dssm-bulk-policy{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9b9);margin:6px 0;cursor:pointer}
.dssm-bulk-results{display:flex;flex-direction:column;gap:4px;max-height:260px;overflow:auto;margin:6px 0;padding:0;list-style:none}
.dssm-bulk-results li{display:flex;align-items:flex-start;flex-wrap:wrap;min-width:0;overflow-wrap:anywhere;gap:8px;font-size:12px;padding:4px 6px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-interactive-bg-hover,transparent)}
.dssm-bulk-results .dssm-bulk-status{flex:none;font-weight:600}
.dssm-bulk-results .dssm-bulk-status.ok{color:var(--dsw-alias-state-success-primary,#51b976)}
.dssm-bulk-results .dssm-bulk-status.failed{color:var(--dsw-alias-state-error-primary,#ef7272)}
.dssm-bulk-results .dssm-bulk-detail{margin-left:auto;min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-tertiary,#a0a0a0);max-width:50%}
.dssm-bulk-results .dssm-bulk-name,.dssm-bulk-results .dssm-bulk-reason{min-width:0;overflow-wrap:anywhere}
.dssm-bulk-progress{display:flex;align-items:center;gap:8px;margin:8px 0 2px;min-width:0}
.dssm-bulk-progress-text{font-size:12px;color:var(--dsw-alias-label-secondary,#b9b9b9);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
`;

/** 检查更新主按钮、可更新汇总折叠面板、仓库标题外链的样式。 */
const UPD_CSS = `
.dssm-filter-actions .dssm-refresh-action{display:inline-flex;align-items:center;gap:4px;width:auto;min-width:0;height:22px;padding:0 8px;flex:none}
.dssm-refresh-action .dssm-repo-spinner{margin:0}
.dssm-repo-source-head{cursor:pointer}
.dssm-repo-source-head .dssm-source-toggle{flex:none}
.dssm-repo-source-head .dssm-source-title,.dssm-upd-group-head .dssm-source-title{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dssm-source-link{display:inline-flex;align-items:center;gap:4px;min-width:0;flex:0 1 auto;color:inherit;text-decoration:none;border-radius:var(--dsw-radius-xs,4px);padding:0 2px}
.dssm-source-link:hover{color:var(--dsw-alias-brand-primary,#4d8df9)}
.dssm-source-link:hover .dssm-source-title{text-decoration:underline;text-underline-offset:3px}
.dssm-source-link:focus-visible{outline:2px solid var(--dsw-alias-border-l3,#555);outline-offset:2px}
.dssm-source-ext{opacity:0;font-size:11px;flex:none;transition:opacity .12s}
.dssm-source-link:hover .dssm-source-ext,.dssm-source-link:focus-visible .dssm-source-ext{opacity:1}
.dssm-repo-meta{display:inline-flex;max-width:100%;align-items:center;vertical-align:middle;font-variant-numeric:tabular-nums}
.dssm-repo-version{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dssm-version-sep{display:inline-block;flex:none;width:3px;height:3px;margin:0 4px;border-radius:50%;background:currentColor;opacity:.55;vertical-align:middle}
.dssm-repo-stars{display:inline-flex;flex:none;align-items:center;gap:3px}
.dssm-star-icon{display:block;flex:none;color:var(--dsw-alias-state-warn-primary,#f59e0b)}
.dssm-source-head.dssm-repo-source-head{gap:10px}
.dssm-repo-source-head .dssm-count{padding:0}
.dssm-upd-panel{border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);background:transparent;margin:0 0 10px;overflow:hidden}
.dssm-upd-head{display:flex;align-items:center;gap:8px;width:100%;padding:9px 12px;border:0;background:transparent;color:var(--dsw-alias-label-primary,#eee);cursor:pointer;font-size:13px;text-align:left}
.dssm-upd-head:hover{background:var(--dsw-alias-interactive-bg-hover,transparent)}
.dssm-upd-dot{width:8px;height:8px;border-radius:50%;background:var(--dsw-static-deepseek-450,#4D6BFE);flex:none}
.dssm-upd-title{font-weight:650}
.dssm-upd-sub{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px}
.dssm-upd-chev{margin-left:auto;color:var(--dsw-alias-label-tertiary,#a0a0a0);display:inline-flex}
.dssm-upd-body{border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);padding:6px 12px 10px}
.dssm-upd-group-head{display:flex;align-items:center;gap:8px;padding:6px 0 4px;font-size:13px;font-weight:650;min-width:0}
.dssm-upd-item{display:flex;align-items:center;gap:10px;padding:7px 0 7px 24px;border-top:0.5px dashed var(--dsw-alias-border-l1,#3a3a3a);min-width:0}
.dssm-upd-name{font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dssm-upd-loc{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0}
.dssm-upd-tag{font-size:11px;font-weight:700;color:color-mix(in srgb, var(--dsw-static-deepseek-450,#4D6BFE) 70%, var(--dsw-alias-label-primary,#1F2023));border:0.5px solid var(--dsw-static-deepseek-450,#4D6BFE);background:color-mix(in srgb, var(--dsw-static-deepseek-450,#4D6BFE) 8%, transparent);border-radius:999px;padding:1px 8px;flex:none}
.dssm-upd-item button{flex:none;margin-left:auto}
.dssm-upd-foot{display:flex;align-items:center;gap:10px;margin-top:8px;padding-top:8px;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a)}
.dssm-upd-hint{color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;flex:1;min-width:0}
.dssm-upd-foot button{flex:none}
@media(prefers-reduced-motion:reduce){.dssm-source-ext{transition:none}}
`;

/** 返回动作区与内容区，使现有标题、页签顺序保持不变。 */

interface CatalogSkillItem {
  id: string;
  owner: string;
  slug: string;
  name: string;
  source: string;
  description: string;
  downloads?: number;
  installs?: number;
  stars?: number;
}
type CatalogTarget = { catalog: "clawhub"; owner: string; slug: string; name: string } | { catalog: "skillsh"; source: string; skillId: string; name: string };


type SkillsShCatalogItem = { id: string; source: string; skillId: string; name: string; installs?: number };

type ClawHubApiPage = {
  items?: Array<{
    ownerHandle?: unknown;
    slug?: unknown;
    displayName?: unknown;
    summary?: unknown;
    stats?: { downloads?: unknown; installs?: unknown; stars?: unknown };
  }>;
  nextCursor?: unknown;
};

type ClawHubApiSearchResult = {
  source?: unknown;
  id?: unknown;
  slug?: unknown;
  displayName?: unknown;
  ownerHandle?: unknown;
  owner?: { handle?: unknown };
  summary?: unknown;
  downloads?: unknown;
  stats?: { downloads?: unknown; installs?: unknown; stars?: unknown };
};
type ClawHubApiSearchResponse = { results?: ClawHubApiSearchResult[] };

/** 仓库分支名：显式 ref 优先，其次扫描到的默认分支；都没有时返回空串（界面只剩提交与子目录）。 */
export function repositoryBranchName(repo: { ref?: string | null; defaultBranch?: string | null }): string {
  return repo.ref || repo.defaultBranch || "";
}

/** 发现页仓库行的星标数：只接受宿主写入的合法非负整数。 */
export function repositoryStars(repo: { stars?: number | null }): number | null {
  const stars = repo.stars;
  return typeof stars === "number" && Number.isSafeInteger(stars) && stars >= 0 ? stars : null;
}

/** 发现页仓库行的版本标签分段：分支名、短提交、子目录；分支未知时只保留提交。 */
export function repositoryVersionParts(repo: { ref?: string | null; defaultBranch?: string | null; commit?: string | null; subdirectory?: string | null }, notScanned: string): string[] {
  const commit = repo.commit ? repo.commit.slice(0, 7) : notScanned;
  return [repositoryBranchName(repo), commit, repo.subdirectory || ""].filter(Boolean);
}


export function createRepositoryUI({ react, Modal, Input, Button, Checkbox, SourceSelect, destination, api, headers, translateError, getLocale, countKey, IconLoading, IconRefresh }: Dependencies) {
  const h = react.createElement;
  const LoadingIconComponent = IconLoading || function FallbackLoadingIcon(props: { size?: number; className?: string }) {
    const size = props?.size || 14;
    return h("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", className: props?.className, "aria-hidden": "true", strokeWidth: 1.3 },
      h("path", {
        d: "M12.596 12.596C11.687 13.5049 10.5288 14.1239 9.26798 14.3747C8.00716 14.6255 6.70028 14.4968 5.51261 14.0048C4.32494 13.5129 3.30981 12.6798 2.59557 11.611C1.88134 10.5421 1.50008 9.2855 1.5 7.99998C1.50008 6.71446 1.88134 5.45783 2.59557 4.38898C3.30981 3.32013 4.32494 2.48707 5.51261 1.99513C6.70028 1.50319 8.00716 1.37447 9.26798 1.62524C10.5288 1.87602 11.687 2.49502 12.596 3.40398",
        stroke: "currentColor"
      })
    );
  };
  const RefreshIconComponent = IconRefresh || function FallbackRefreshIcon(props: { size?: number; className?: string }) {
    const size = props?.size || 14;
    return h("svg", { width: size, height: size, viewBox: "0 0 16 16", fill: "none", className: props?.className, "aria-hidden": "true", strokeWidth: 1.3 },
      h("path", { d: "M14.5001 8C14.5 9.28552 14.1188 10.5422 13.4045 11.611C12.6903 12.6799 11.6752 13.5129 10.4875 14.0049C9.29982 14.4968 7.99295 14.6255 6.73212 14.3747C5.4713 14.124 4.31314 13.505 3.4041 12.596C2.49514 11.687 1.87614 10.5288 1.62537 9.26798C1.37459 8.00716 1.50331 6.70028 1.99525 5.51261C2.48719 4.32494 3.32025 3.30981 4.3891 2.59557C5.45795 1.88134 6.71458 1.50008 8.0001 1.5C9.9001 1.5 11.7001 2.3 13.0001 3.6L14.5001 5.1", stroke: "currentColor" }),
      h("path", { d: "M14.4999 1.5V5.1H10.8999", stroke: "currentColor" })
    );
  };
  function foldChevron(open: boolean) {
    return h("svg", { className: "dssm-fold-chevron" + (open ? " is-open" : ""), viewBox: "0 0 16 16", width: 12, height: 12, fill: "none", stroke: "currentColor", strokeWidth: 1.5, "aria-hidden": true }, h("path", { d: "M4 6l4 4 4-4", strokeLinecap: "round", strokeLinejoin: "round" }));
  }
  const PrimitiveButton = Button;
  const { DestinationPicker, defaultDestination, destinationPayload, destinationReady } = destination;
  return function useRepositoryUI({ active, t, onInstalled, onCatalogNotice, presetDestinations = [] }: {active: boolean; t: Translate; onInstalled?: () => unknown; onCatalogNotice?: (notice: { ok: boolean; text: string }) => void; presetDestinations?: readonly PresetDestination[]}) {
    const [repos, setRepos] = react.useState<RepoView[]>([]);
    const [installRoots, setInstallRoots] = react.useState<RepositoryDestination[]>([]);
    const [allInstallRoots, setAllInstallRoots] = react.useState<RepositoryDestination[]>([]);
    const [busy, setBusy] = react.useState(false);
    const [refreshing, setRefreshing] = react.useState<{id: string; name: string; index: number; total: number} | null>(null);
    const [feedback, setFeedback] = react.useState<Feedback | null>(null);
    const [installation, setInstallation] = react.useState<Installation | null>(null);
    const [query, setQuery] = react.useState("");
    const [source, setSource] = react.useState("");
    const [status, setStatus] = react.useState("");
    const [expanded, setExpanded] = react.useState<Record<string, boolean>>({});
    const [modal, setModal] = react.useState<RepoModal | null>(null);
    const [selectedKeys, setSelectedKeys] = react.useState<Record<string, true>>(() => {
      // 批量勾选随会话持久化：刷新页面后不丢失；存储不可用时静默降级为内存态。
      try { const stored = sessionStorage.getItem("dssm-bulk-selection"); return stored ? JSON.parse(stored) as Record<string, true> : {}; } catch { return {}; }
    });
    // 写入放在 effect 里，保持 state updater 是纯函数（StrictMode 会重复调用 updater）。
    react.useEffect(() => {
      try { sessionStorage.setItem("dssm-bulk-selection", JSON.stringify(selectedKeys)); } catch { /* 忽略配额/隐私模式失败 */ }
    }, [selectedKeys]);
    const [bulk, setBulk] = react.useState<BulkState | null>(null);
    const [bulkPolicy, setBulkPolicy] = react.useState<BulkPolicy>({ localModified: 'skip' });
    const abortRef = react.useRef(false);
    const [runningProgress, setRunningProgress] = react.useState<{ current: number; total: number; name?: string } | null>(null);
    const [stopping, setStopping] = react.useState(false);
    const installAbortRef = react.useRef<AbortController | null>(null);
    const [installStopping, setInstallStopping] = react.useState(false);
    function cancelCurrentInstall() {
      if (installAbortRef.current) {
        setInstallStopping(true);
        installAbortRef.current.abort();
      }
    }
    const [destination, setDestination] = react.useState<DestinationValue>(defaultDestination());
    const [workspaces, setWorkspaces] = react.useState<WorkspaceRow[]>([]);
    const [subsource, setSubsource] = react.useState<'github' | 'skillsh' | 'clawhub'>('github');
    const [updPanelCollapsed, setUpdPanelCollapsed] = react.useState(false);
    const [catalogQuery, setCatalogQuery] = react.useState("");
    const [catalogSort, setCatalogSort] = react.useState("");
    const [catalogStatus, setCatalogStatus] = react.useState("");
    const [catalogItems, setCatalogItems] = react.useState<CatalogSkillItem[]>([]);
    const [catalogInstallIds, setCatalogInstallIds] = react.useState<string[]>([]);
    const [catalogCopies, setCatalogCopies] = react.useState<CatalogCopy[]>([]);
    const [catalogUnknownIds, setCatalogUnknownIds] = react.useState<string[]>([]);
    const [catalogWarnings, setCatalogWarnings] = react.useState<Array<{id: string; code: string; error: string}>>([]);
    const [clawhubUpdateMap, setClawhubUpdateMap] = react.useState<Record<string, ClawHubUpdateItem>>({});
    const [clawhubChecking, setClawhubChecking] = react.useState(false);
    const [clawhubPanelCollapsed, setClawhubPanelCollapsed] = react.useState(false);
    const [copyState, setCopyState] = react.useState<"idle" | "copied" | "failed">("idle");
    function copyText(text: string) {
      if (typeof navigator === "undefined" || !navigator.clipboard) { setCopyState("failed"); return; }
      navigator.clipboard.writeText(text).then(() => {
        setCopyState("copied");
        setTimeout(() => setCopyState("idle"), 1500);
      }).catch(() => setCopyState("failed"));
    }
    const [catalogHasMore, setCatalogHasMore] = react.useState(true);
    const [catalogLoading, setCatalogLoading] = react.useState(false);
    const [catalogError, setCatalogError] = react.useState(false);
    const [clawhubSearchItems, setClawhubSearchItems] = react.useState<CatalogSkillItem[]>([]);
    const [clawhubSearchLoading, setClawhubSearchLoading] = react.useState(false);
    const [clawhubSearchError, setClawhubSearchError] = react.useState(false);
    const clawhubSearchRequest = react.useRef(0);
    const clawhubSearchAbort = react.useRef<AbortController | null>(null);
    const clawhubSearchTimer = react.useRef<ReturnType<typeof setTimeout> | null>(null);
    const [skillshQuery, setSkillshQuery] = react.useState("");
    const [skillshStatus, setSkillshStatus] = react.useState("");
    const [skillshItems, setSkillshItems] = react.useState<SkillsShCatalogItem[]>([]);
    const [skillshLoading, setSkillshLoading] = react.useState(false);
    const [skillshError, setSkillshError] = react.useState(false);
    const skillshRequest = react.useRef(0);
    const skillshAbort = react.useRef<AbortController | null>(null);
    const skillshTimer = react.useRef<ReturnType<typeof setTimeout> | null>(null);
    const catalogPager = react.useRef<{cursor: string | null; count: number; hasMore: boolean}>({ cursor: null, count: 0, hasMore: true });
    const catalogRequest = react.useRef<AbortController | null>(null);
    const catalogSentinel = react.useRef<HTMLDivElement | null>(null);
    const [form, setForm] = react.useState<Record<string, string>>({ url: "", ref: "", subdirectory: "" });
    const locked = react.useRef(false);
    const mounted = react.useRef(true);
    const activeRef = react.useRef(active);
    activeRef.current = active;
    const pendingCheckUpdates = react.useRef(false);
    const [starsRevision, setStarsRevision] = react.useState(0);
    const listRevision = react.useRef(0);
    // 等待后台结果时只读取星标，列表替换后丢弃旧请求，离开页面即停止。
    react.useEffect(() => {
      if (!active || !starsRevision || subsource !== "github") return;
      const controller = new AbortController();
      let timer = setTimeout(checkStars, 1000);
      async function checkStars() {
        try {
          const result = await api("/repositories/stars", { signal: controller.signal });
          if (controller.signal.aborted || starsRevision !== listRevision.current) return;
          const byId = new Map(result.repositories.map(repo => [repo.id, repo.stars]));
          setRepos(previous => previous.map(repo => byId.has(repo.id) ? { ...repo, stars: byId.get(repo.id) } : repo));
          if (result.starsPending) timer = setTimeout(checkStars, 1000);
          else setStarsRevision(0);
        } catch {
          // 展示信息读取失败时保留当前值，下次加载列表再同步。
          if (!controller.signal.aborted && starsRevision === listRevision.current) setStarsRevision(0);
        }
      }
      return () => { controller.abort(); clearTimeout(timer); };
    }, [active, starsRevision, subsource]);
    react.useEffect(() => { mounted.current = true; return () => { mounted.current = false; pendingCheckUpdates.current = false; }; }, []);
    async function load() {
      const data = await api("/repositories") as ApiRoutes["/repositories"];
      if (mounted.current) {
        const fullRoots = data.installRoots || [];
        listRevision.current++;
        setStarsRevision(data.starsPending ? listRevision.current : 0);
        const roots = fullRoots.filter(root => root.key === "dsh" || root.key === "agents");
        setRepos(data.repositories || []); setInstallRoots(roots); setAllInstallRoots(fullRoots); setCatalogInstallIds(data.catalogInstalls || []); setCatalogCopies(data.catalogCopies || []);
        setCatalogUnknownIds(data.catalogUnknownIds || []); setCatalogWarnings(data.catalogWarnings || []);
        pruneSelection(data.repositories || []);
        if (destination.scope === 'user' && !roots.some(root => root.key === destination.location && root.available))
          setDestination({ ...destination, location: (roots.find(root => root.available)?.key as "dsh" | "agents") || 'dsh' });
        // 工作区列表只读登记信息，失败不影响仓库列表本身。
        api('/workspaces').then(listed => { if (mounted.current) setWorkspaces(listed.items || []); }).catch(() => undefined);
      }
      return data;
    }
    /**
     * 中断后核对目录安装是否真的落盘。
     * 写盘与读状态是两条并发路径，紧跟 abort 的第一次读取可能读不到刚写好的副本，
     * 因此按短间隔重试三次再下结论；每次读取失败都只算「暂时没读到」，不当作未落盘。
     */
    async function catalogInstallLanded(match: (copy: ApiRoutes["/repositories"]["catalogCopies"][number]) => boolean) {
      for (const delay of [0, 350, 900]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        try {
          const data = await load();
          if ((data?.catalogCopies || []).some(match)) return true;
        } catch { /* 单次读取失败不足以判定未落盘，继续下一轮重试 */ }
      }
      return false;
    }
    function findPresetDestination(key: string): RepositoryDestination | undefined {
      const fromRepo = allInstallRoots.find((item) => item.key === key);
      const fromState = (presetDestinations || []).find((item) => item.key === key);
      if (fromRepo) {
        return {
          ...fromRepo,
          ...(fromState ? { label: fromState.name || fromRepo.label, path: fromRepo.path || fromState.path || "" } : {}),
        };
      }
      if (fromState) {
        return {
          key: fromState.key as RepositoryDestination["key"],
          path: fromState.path || "",
          label: fromState.name,
          available: fromState.available !== false,
        };
      }
      return undefined;
    }
    function destinationName(root: Pick<RepositoryDestination, 'key' | 'label' | 'localeKey'>) {
      if (root.key === 'dsh' || root.key === 'agents') return t(root.key === 'dsh' ? 'repo.rootDsh' : 'repo.rootAgents');
      const key = 'root.' + (root.localeKey || root.key), name = t(key);
      return name === key ? root.label : name;
    }
    function installedDestination(key: RepositoryRoot) {
      const root = key.startsWith("preset-") ? findPresetDestination(key) : installRoots.find(root => root.key === key);
      if (root) return destinationName(root);
      if (key.startsWith("preset-")) return t("repo.scope.preset") + " · " + key.replace(/^preset-/, "");
      const labelKey = "root." + key;
      const label = t(labelKey);
      return label === labelKey ? key : label;
    }
    function copyTarget(copy: RepoCopy): CopyTarget | null {
      if (copy.installedWorkspace) {
        const identity = (path: string) => { const value = path.replace(/\\/g, '/').replace(/\/+$/, ''); return /^(?:[a-z]:\/|\/\/)/i.test(value) ? value.toLowerCase() : value; };
        const row = workspaces.find(row => row.projectRoot && identity(row.projectRoot) === identity(copy.installedWorkspace!));
        return row?.available && row.registeredPaths[0] ? { workspace: row.registeredPaths[0] } : null;
      }
      if (copy.installedRoot && copy.installedRoot.startsWith("preset-")) {
        const matched = findPresetDestination(copy.installedRoot);
        return matched && matched.available ? { root: copy.installedRoot } : null;
      }
      return copy.installedRoot === 'dsh' || copy.installedRoot === 'agents' ? { root: copy.installedRoot } : null;
    }
    function copyName(copy: RepoCopy) { return copy.installedWorkspace || copy.installedRoot ? locationLabel(copy) : ''; }
        function pathIdentity(path: string) { const value = path.replace(/\\/g, "/").replace(/\/+$/, ""); return /^(?:[a-z]:\/|\/\/)/i.test(value) ? value.toLowerCase() : value; }
        function workspaceName(installedWorkspace: string) {
          const row = workspaces.find(item => item.projectRoot && pathIdentity(item.projectRoot) === pathIdentity(installedWorkspace));
          if (row?.name) return row.name;
          const trimmed = installedWorkspace.replace(/[\\/]+$/, "");
          const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
          return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
        }
        function locationParts(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const project = !!copy.installedWorkspace;
          const root = project ? "dsh" : copy.installedRoot;
          if (!project && root && root.startsWith("preset-")) {
            const matched = findPresetDestination(root);
            const rawLabel = matched ? destinationName(matched) : root.replace(/^preset-/, "");
            const cleanName = rawLabel.replace(/^(?:预设:\s*|Preset:\s*)/, "");
            const scope = t("repo.scope.preset");
            const path = matched?.path || "";
            const lead = [scope, cleanName].filter(Boolean).join(" · ");
            return { lead, path };
          }
          const source = root === "agents" ? t("repo.source.agents") : t("repo.source.dsh");
          const scope = project ? t("repo.scope.project") : t("repo.scope.user");
          const path = project ? copy.installedWorkspace || "" : installRoots.find(item => item.key === root)?.path || "";
          const lead = project ? [scope, workspaceName(copy.installedWorkspace || ""), source].filter(Boolean).join(" · ") : [scope, source].filter(Boolean).join(" · ");
          return { lead, path };
        }
        function locationLabel(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const parts = locationParts(copy);
          return parts.path ? parts.lead + " " + parts.path : parts.lead;
        }
        function renderLocation(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const parts = locationParts(copy);
          return h("div", { className: "dssm-repo-metadata", title: locationLabel(copy) },
            h("span", { className: "dssm-location-lead" }, parts.lead),
            parts.path ? h("span", { className: "dssm-location-path", title: parts.path }, parts.path) : null);
        }
    function sortCopies<T extends { installedWorkspace?: string }>(copies: T[]): T[] {
      return copies.slice().sort((left, right) => Number(!!left.installedWorkspace) - Number(!!right.installedWorkspace));
    }
    function copiesOf(skill: RepoSkill): RepoCopy[] { return sortCopies((skill.installations ?? (skill.installedRoot ? [skill] : [])).filter(copy => copy.tracked === true)); }
    function canBulkInstallSkill(skill: RepoSkill) {
      return skill.valid !== false && skill.status !== "invalid" && (skill.status === "available" || copiesOf(skill).length > 0);
    }
    function installKey(repo: RepoView, skill: RepoSkill) { return 'install\u0001' + repo.id + '\u0001' + skill.path; }
    function copyKey(repo: RepoView, skill: RepoSkill, copy: RepoCopy) { return 'copy\u0001' + repo.id + '\u0001' + skill.path + '\u0001' + (copy.installedRoot || '') + '\u0001' + (copy.installedWorkspace || ''); }
    function toggleSelected(key: string) {
      setSelectedKeys(prev => { const next = { ...prev }; if (next[key]) delete next[key]; else next[key] = true; return next; });
    }
    function clearSelection() { setSelectedKeys({}); }
    function pruneSelection(next: RepoView[]) {
      setSelectedKeys(prev => {
        const valid: Record<string, true> = {};
        for (const repo of next) for (const skill of repo.skills) {
          if (skill.status === 'available') valid[installKey(repo, skill)] = true;
          for (const copy of copiesOf(skill)) valid[copyKey(repo, skill, copy)] = true;
        }
        const kept: Record<string, true> = {};
        let changed = false;
        for (const key of Object.keys(prev)) { if (valid[key]) kept[key] = true; else changed = true; }
        return changed ? kept : prev;
      });
    }
    function message(error: unknown) {
      const item = error as Diagnostic & {message?: string};
      const translated = translateError(t, error) || item.message || String(error);
      const path = item?.params?.path;
      return typeof path === 'string' && path && !translated.includes(path) ? translated + ' · ' + path : translated;
    }
    function feedbackText(value: Feedback) {
      if (value.payload) return message(value.payload);
      if (value.key) {
        const params = value.params || (value.name ? { name: value.name, names: value.name } : undefined);
        const text = t(value.key, params);
        const nameSuffix = value.name && !text.includes(value.name) ? " · " + value.name : "";
        return text + nameSuffix;
      }
      return value.text || "";
    }
    async function perform(task: () => Promise<unknown>, reload = true, quiet = false) {
      if (locked.current) return;
      locked.current = true; if (!quiet) { setBusy(true); setFeedback(null); }
      try { await task(); if (reload) await load(); }
      catch (caught) { const error = caught as CodedError; if (mounted.current) setFeedback({ error: true, payload: error }); }
      finally { locked.current = false; if (mounted.current) setBusy(false); }
    }
    function post<K extends RepositoryAction>(action: K, body: unknown) { return api(`/repositories/${action}` as `/repositories/${K}`, { method: "POST", headers, body: JSON.stringify(body) }); }
    const catalogScrollGate = react.useRef(false);
    async function loadClawHubPage(reset = false, fromScroll = false, query = catalogQuery) {
      if (!active || query.trim() || catalogRequest.current) return;
      if (fromScroll && catalogScrollGate.current) return;
      const current = catalogPager.current;
      if (!reset && (!current.hasMore || current.count >= 100)) return;
      if (fromScroll) catalogScrollGate.current = true;
      const offset = reset ? 0 : current.count;
      const controller = new AbortController();
      catalogRequest.current = controller;
      setCatalogLoading(true);
      setCatalogError(false);
      if (reset) {
        catalogPager.current = { cursor: null, count: 0, hasMore: true };
        setCatalogItems([]);
      }
      try {
        const params = new URLSearchParams({ sort: "downloads", limit: String(Math.min(10, 100 - offset)) });
        const cursor = reset ? null : current.cursor;
        if (cursor) params.set("cursor", cursor);
        const page = await api(`/clawhub/list?${params.toString()}`, { signal: controller.signal }) as ClawHubApiPage;
        if (catalogRequest.current !== controller || controller.signal.aborted || !mounted.current) return;
        if (!Array.isArray(page.items)) throw new Error("ClawHub response has no items array");
        const items = page.items.flatMap((item): CatalogSkillItem[] => {
          if (typeof item.ownerHandle !== "string" || !item.ownerHandle || typeof item.slug !== "string" || !item.slug) return [];
          const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
          return [{
            id: item.ownerHandle + "/" + item.slug,
            owner: item.ownerHandle,
            slug: item.slug,
            name: typeof item.displayName === "string" && item.displayName ? item.displayName : item.slug,
            source: item.ownerHandle + "/" + item.slug,
            description: typeof item.summary === "string" ? item.summary : "",
            downloads: count(item.stats?.downloads),
            installs: count(item.stats?.installs),
            stars: count(item.stats?.stars),
          }];
        }).slice(0, Math.max(0, 100 - offset));
        const nextCursor = typeof page.nextCursor === "string" && page.nextCursor ? page.nextCursor : null;
        const count = offset + items.length;
        catalogPager.current = { cursor: nextCursor, count, hasMore: !!nextCursor && count < 100 };
        if (!mounted.current) return;
        setCatalogItems(previous => [...(reset ? [] : previous), ...items].slice(0, 100));
        setCatalogHasMore(catalogPager.current.hasMore);
      } catch {
        if (catalogRequest.current === controller && !controller.signal.aborted && mounted.current) setCatalogError(true);
      } finally {
        if (catalogRequest.current === controller) {
          catalogRequest.current = null;
          catalogScrollGate.current = false;
          if (mounted.current) setCatalogLoading(false);
        }
      }
    }
    function cancelClawHubSearch() {
      if (clawhubSearchTimer.current) clearTimeout(clawhubSearchTimer.current);
      clawhubSearchTimer.current = null;
      clawhubSearchRequest.current++;
      clawhubSearchAbort.current?.abort();
      clawhubSearchAbort.current = null;
      if (mounted.current) setClawhubSearchLoading(false);
    }
    async function fetchClawHubSearch(query: string) {
      const request = ++clawhubSearchRequest.current;
      const controller = new AbortController();
      clawhubSearchAbort.current?.abort();
      clawhubSearchAbort.current = controller;
      setClawhubSearchItems([]);
      setClawhubSearchLoading(true);
      setClawhubSearchError(false);
      try {
        const params = new URLSearchParams({ q: query, limit: "100" });
        const result = await api(`/clawhub/search?${params.toString()}`, { signal: controller.signal }) as ClawHubApiSearchResponse;
        if (!Array.isArray(result.results)) throw new Error("ClawHub search response has no results array");
        const count = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : undefined;
        const items = result.results.flatMap((item): CatalogSkillItem[] => {
          if (typeof item.source === "string" && item.source !== "clawhub") return [];
          const owner = typeof item.ownerHandle === "string" ? item.ownerHandle : item.owner?.handle;
          if (typeof owner !== "string" || !owner || typeof item.slug !== "string" || !item.slug) return [];
          return [{
            id: typeof item.id === "string" ? item.id : owner + "/" + item.slug,
            owner,
            slug: item.slug,
            name: typeof item.displayName === "string" && item.displayName ? item.displayName : item.slug,
            source: owner + "/" + item.slug,
            description: typeof item.summary === "string" ? item.summary : "",
            downloads: count(item.downloads) ?? count(item.stats?.downloads),
            installs: count(item.stats?.installs),
            stars: count(item.stats?.stars),
          }];
        });
        if (request === clawhubSearchRequest.current && mounted.current) setClawhubSearchItems(items);
      } catch (error) {
        const aborted = (error as { name?: string })?.name === "AbortError";
        if (request === clawhubSearchRequest.current && mounted.current && !aborted) setClawhubSearchError(true);
      } finally {
        if (request === clawhubSearchRequest.current) {
          clawhubSearchAbort.current = null;
          if (mounted.current) setClawhubSearchLoading(false);
        }
      }
    }
    function updateClawHubQuery(value: string) {
      setCatalogQuery(value);
      cancelClawHubSearch();
      setClawhubSearchItems([]);
      setClawhubSearchError(false);
      const normalized = value.trim().slice(0, 100);
      if (!normalized) {
        // setState 尚未提交时仍在旧闭包内，显式传入已清空的查询值。
        if (subsource === "clawhub" && !catalogItems.length && !catalogLoading) void loadClawHubPage(true, false, normalized);
        return;
      }
      setClawhubSearchLoading(true);
      clawhubSearchTimer.current = setTimeout(() => {
        clawhubSearchTimer.current = null;
        void fetchClawHubSearch(normalized);
      }, 300);
    }
    function cancelSkillshSearch() {
      if (skillshTimer.current) clearTimeout(skillshTimer.current);
      skillshTimer.current = null;
      skillshRequest.current++;
      skillshAbort.current?.abort();
      skillshAbort.current = null;
      if (mounted.current) setSkillshLoading(false);
    }
    async function fetchSkillshResults(query: string) {
      const request = ++skillshRequest.current;
      const controller = new AbortController();
      skillshAbort.current?.abort();
      skillshAbort.current = controller;
      setSkillshItems([]);
      setSkillshLoading(true);
      setSkillshError(false);
      try {
        const result = await api(`/skills-sh/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (request === skillshRequest.current && mounted.current) setSkillshItems(result.skills);
      } catch (error) {
        const aborted = (error as { name?: string })?.name === "AbortError";
        if (request === skillshRequest.current && mounted.current && !aborted) setSkillshError(true);
      } finally {
        if (request === skillshRequest.current) {
          skillshAbort.current = null;
          if (mounted.current) setSkillshLoading(false);
        }
      }
    }
    function updateSkillshQuery(value: string) {
      setSkillshQuery(value);
      if (skillshTimer.current) clearTimeout(skillshTimer.current);
      skillshTimer.current = null;
      skillshRequest.current++;
      skillshAbort.current?.abort();
      skillshAbort.current = null;
      setSkillshItems([]);
      setSkillshLoading(false);
      setSkillshError(false);
      const normalized = value.trim();
      if (!normalized) return;
      skillshTimer.current = setTimeout(() => {
        skillshTimer.current = null;
        void fetchSkillshResults(normalized);
      }, 300);
    }
    function selectSubsource(next: 'github' | 'skillsh' | 'clawhub') {
      setModal(null);
      setSubsource(next);
      clearSelection();
    }
    function catalogNearBottom(node: HTMLElement) {
      const rect = node.getBoundingClientRect();
      let parent = node.parentElement;
      while (parent) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`) && parent.scrollHeight > parent.clientHeight + 1) {
          const bounds = parent.getBoundingClientRect();
          return rect.top <= bounds.bottom + 80 && rect.bottom >= bounds.top;
        }
        parent = parent.parentElement;
      }
      return rect.top <= window.innerHeight + 80;
    }
    function onCatalogWheel(event: React.WheelEvent<HTMLDivElement>) {
      if (modal || event.defaultPrevented || event.deltaY <= 0 || subsource !== "clawhub" || catalogQuery.trim() || !catalogHasMore || catalogError) return;
      // React portal 的事件也会沿组件树冒泡，必须排除列表外的真实 DOM 目标。
      if (!event.target || !event.currentTarget.contains(event.target as Node)) return;
      const node = catalogSentinel.current;
      if (!node || typeof node.getBoundingClientRect !== "function" || !catalogNearBottom(node)) return;
      void loadClawHubPage(false, true);
    }
    async function refreshRepo(id: string) {
      const result = await post("refresh", { id });
      const err = result.error || (result as any).data?.error;
      if (err) setFeedback({ error: true, payload: err });
    }
    async function runRefresh(selected: RepoView[]) {
      const failed: string[] = [];
      let lastError: unknown;
      try {
        for (let i = 0; i < selected.length; i++) {
          const repo = selected[i];
          setRefreshing({ id: repo.id, name: repo.owner + "/" + repo.name, index: i + 1, total: selected.length });
          const result = await post("refresh", { id: repo.id });
          const err = result.error || (result as any).data?.error;
          if (err) {
            failed.push(repo.owner + "/" + repo.name);
            lastError = err;
          }
        }
        await load();
        if (mounted.current) {
          if (failed.length === 0) {
            setFeedback({ key: "repo.refreshed" });
          } else if (failed.length === selected.length) {
            setFeedback({ error: true, payload: lastError });
          } else {
            setFeedback({ error: true, key: "repo.partialRefreshFailed", params: { names: failed.join(t("repo.listSeparator")) } });
          }
        }
      } finally {
        if (mounted.current) setRefreshing(null);
      }
    }
    function refresh(selected: RepoView[]) {
      setUpdPanelCollapsed(false);
      return perform(() => runRefresh(selected), false, true);
    }
    function runCheckUpdatesAll() {
      return perform(async () => {
        const data = await load();
        const list = data?.repositories || [];
        // 无已订阅仓库时只加载列表，不触发空的完成提示。
        if (!list.length || !mounted.current) return;
        await runRefresh(list);
      }, false, false);
    }
    function checkUpdates() {
      setSubsource("github");
      setUpdPanelCollapsed(false);
      if (locked.current || refreshing) return;
      if (active) {
        void runCheckUpdatesAll();
      } else {
        // 从全局/项目页跳转时先排队，交由激活 effect 在首次 load 后顺序执行，避免抢锁。
        pendingCheckUpdates.current = true;
      }
    }
    function openDetail(repo: RepoView, skill: RepoSkill) {
      return perform(async () => {
        setCopyState("idle");
        setModal({ type: "detail", repo, loading: true });
        try {
          const detail = await post("detail", { id: repo.id, path: skill.path });
          if (mounted.current) setModal({ type: "detail", detail, repo });
        } catch (caught) { const error = caught as CodedError; if (mounted.current) setModal({ type: "detail", repo, failed: true }); throw error; }
      }, false, true);
    }
    function openCatalogDetail(target: CatalogTarget) {
      return perform(async () => {
        setCopyState("idle");
        setModal({ type: "catalog-detail", loading: true });
        try {
          const detail = await api("/catalog/detail", { method: "POST", headers, body: JSON.stringify(target) });
          if (mounted.current) setModal({ type: "catalog-detail", detail });
        } catch (caught) { const error = caught as CodedError; if (mounted.current) setModal({ type: "catalog-detail", failed: true }); throw error; }
      }, false, true);
    }
    function openCatalogInstall(target: CatalogTarget) {
      if (locked.current) return;
      setFeedback(null);
      setModal({ type: "catalog-install", target });
    }
    function confirmCatalogInstall() {
      if (!modal || modal.type !== "catalog-install" || !destinationReady(destination, workspaces, installRoots, presetDestinations)) return;
      const target = modal.target;
      const scope = destinationPayload(destination);
      const catalogId = target.catalog === "skillsh" ? `skillsh:${target.source}/${target.skillId}` : `clawhub:${target.owner}/${target.slug}`;
      const installedRoot = scope.root || "dsh";
      return perform(async () => {
        const controller = new AbortController();
        installAbortRef.current = controller;
        setInstallStopping(false);
        try {
          const installed = await api("/catalog/install", { method: "POST", headers, body: JSON.stringify({ ...target, ...scope }), signal: controller.signal });
          if (!mounted.current) return;
          setCatalogInstallIds(prev => prev.includes(catalogId) ? prev : [...prev, catalogId]);
          setCatalogCopies(prev => prev.some(copy => copy.id === catalogId && copy.installedRoot === installedRoot && copy.installedWorkspace === scope.workspace) ? prev : [...prev, { id: catalogId, name: installed.name, installedRoot, ...(scope.workspace ? { installedWorkspace: scope.workspace } : {}), canUninstall: true, ...(installed.version ? { version: installed.version } : {}), canRollback: false }]);
          setFeedback({ key: "repo.installSuccess", name: target.name });
          setModal(null);
          const refreshed = await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
          if (mounted.current && refreshed.some(result => result.status === "rejected")) setFeedback({ key: "repo.catalog.installRefreshWarning", name: target.name });
        } catch (caught) {
          if (controller.signal.aborted) {
            // 客户端中断只代表放弃了响应：下载被服务端同步中止，但中断若正好落在写盘阶段，
            // 服务端仍会完成原子导入。先带重试核对真实结果，再决定报成功还是已取消。
            const landed = await catalogInstallLanded(copy => copy.id === catalogId && copy.installedRoot === installedRoot && copy.installedWorkspace === scope.workspace);
            if (!mounted.current) return;
            if (landed) {
              setFeedback({ key: "repo.installSuccess", name: target.name });
              setModal(null);
            } else {
              setFeedback({ key: "repo.installCancelled", name: target.name });
            }
            return;
          }
          throw caught;
        } finally {
          installAbortRef.current = null;
          if (mounted.current) setInstallStopping(false);
        }
      }, false);
    }
    react.useEffect(() => {
      if (!active) return;
      if (pendingCheckUpdates.current) {
        pendingCheckUpdates.current = false;
        void runCheckUpdatesAll();
        return;
      }
      perform(load, false);
    }, [active]);
    react.useEffect(() => {
      if (active) {
        if (subsource === "clawhub") {
          if (catalogQuery.trim()) void fetchClawHubSearch(catalogQuery.trim());
          else if (!catalogItems.length) void loadClawHubPage(true);
        } else if (subsource === "skillsh" && skillshQuery.trim()) void fetchSkillshResults(skillshQuery.trim());
      }
      return () => {
        cancelClawHubSearch();
        cancelSkillshSearch();
        catalogRequest.current?.abort();
        catalogRequest.current = null;
        catalogScrollGate.current = false;
        if (mounted.current) setCatalogLoading(false);
      };
    }, [active, subsource]);
    function button(key: string, action: () => unknown, secondary = true, disabled = false, danger = false) {
      const className = danger ? "dssm-btn-danger" : undefined;
      return h(PrimitiveButton, { variant: secondary ? "outline" : "primary", className: className, disabled: busy || disabled, onClick: action }, t(key));
    }
    function stopButton(key: string, action: () => unknown, disabled = false) {
      return h(PrimitiveButton, { variant: "outline", className: "dssm-btn-danger", disabled: disabled, onClick: action }, t(key));
    }
    function rowGlyph(d: string) {
      return h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": true, focusable: "false" }, h("path", { d: d, fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" }));
    }
    // GitHub 星标：实心小星 + 数字，仅在宿主拉到星标时渲染。
    function starBadge(count: number) {
      const value = count.toLocaleString(getLocale?.() || undefined);
      const label = t("repo.catalog.stars") + " · " + value;
      return h("span", { key: "stars", className: "dssm-repo-stars", role: "img", "aria-label": label, title: label },
        // viewBox 收紧成以星星墨迹中心（8.0, 7.71）为中心的方形，容器居中后星星与数字字符同处一条水平线。
        h("svg", { viewBox: "1.6 1.31 12.8 12.8", width: 13, height: 13, "aria-hidden": true, focusable: "false", className: "dssm-star-icon" },
          h("path", { d: "M8 1.7l1.94 3.93 4.34.63-3.14 3.06.74 4.32L8 11.67l-3.88 2.04.74-4.32L1.72 6.26l4.34-.63z", fill: "currentColor" })),
        h("span", null, value));
    }
    // 版本标签分段之间的圆点：用 span 绘制，避免 11px 字号下的「·」过小。
    function versionSeparator(key: string) {
      return h("span", { key, className: "dssm-version-sep", "aria-hidden": true });
    }
    function rowIcon(key: string, action: () => unknown, disabled = false, hint?: string) {
      var danger = key === "repo.uninstall" || key === "repo.uninstalling" || key === "repo.remove";
      var isSuccess = key === "repo.installed" || key === "repo.installedSuccess";
      var isWarn = key === "repo.conflict";
      var isRefresh = key === "repo.refresh" || key === "repo.refreshing";
      var icon = isRefresh ? null : key === "repo.detail" ? "M4 2.5h5.2L12.5 5.8V13.5H4zM9.2 2.8V6h3.2" : key === "repo.installElsewhere" ? "M8 3v10M3 8h10" : key === "repo.installed" ? "M3.5 8.2 6.5 11.2 12.5 4.8" : key === "repo.review" ? "M2.5 8s2.2-3.5 5.5-3.5S13.5 8 13.5 8s-2.2 3.5-5.5 3.5S2.5 8 2.5 8M8 6.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4" : key === "repo.rollback" ? "M3.5 6.5A4.5 4.5 0 1 1 5 11.5M3.5 3.5v3h3" : danger ? "M3.5 4.5h9M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8h6l.6-8" : isWarn ? "M8 2.5l5.5 10.5H2.5L8 2.5zm0 3.5v3.5m0 2v.5" : "M8 2.5v7M5.2 7.2 8 10l2.8-2.8M3.5 13.5h9";
      var iconNode = isRefresh ? h(RefreshIconComponent, { size: 14 }) : rowGlyph(icon as string);
      return h(PrimitiveButton, Object.assign({ variant: "outline", size: "sm", className: "dssm-icon-action" + (danger ? " dssm-icon-danger" : isSuccess ? " dssm-icon-success" : isWarn ? " dssm-icon-warn" : ""), "aria-label": t(key), title: hint || t(key), icon: iconNode, disabled: busy || disabled, onClick: action, style: Object.assign({ width: 22, minWidth: 22, height: 22, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--dsw-radius-sm, 8px)" }, danger ? { color: "var(--dsw-alias-state-error-primary, #ef7272)" } : {}) }, danger ? { danger: true } : {}));
    }
    function openRemove(repo: RepoView) {
      setModal({ type: "remove", repo });
    }
    // 仓库/目录技能详情里的近似 token 数展示；旧状态文件里的条目可能没有该字段，缺失时不渲染。
    function repoTokenDetailLine(descriptionTokens?: number, bodyTokens?: number) {
      if (typeof descriptionTokens !== "number" && typeof bodyTokens !== "number") return null;
      var loc = getLocale?.() || t("format.locale");
      var descStr = typeof descriptionTokens === "number" ? descriptionTokens.toLocaleString(loc) : "0";
      var bodyStr = typeof bodyTokens === "number" ? bodyTokens.toLocaleString(loc) : "0";
      return h("div", { className: "dssm-repo-metadata" }, t("token.detailLine", { description: descStr, body: bodyStr }));
    }
    function renderRepoBrandIcon(repo: RepoView, size = 16) {
      const url = repo.url || "";
      let brand = "GitHub";
      // GitHub 官方 favicon 的 32×32 路径边界正好落在视窗内；旧 16×16 变体实际画到 x≈17.6，右侧会被裁掉。
      let viewBox = "0 0 32 32";
      let path = "M16 0C7.16 0 0 7.16 0 16C0 23.08 4.58 29.06 10.94 31.18C11.74 31.32 12.04 30.84 12.04 30.42C12.04 30.04 12.02 28.78 12.02 27.44C8 28.18 6.96 26.46 6.64 25.56C6.46 25.1 5.68 23.68 5 23.3C4.44 23 3.64 22.26 4.98 22.24C6.24 22.22 7.14 23.4 7.44 23.88C8.88 26.3 11.18 25.62 12.1 25.2C12.24 24.16 12.66 23.46 13.12 23.06C9.56 22.66 5.84 21.28 5.84 15.16C5.84 13.42 6.46 11.98 7.48 10.86C7.32 10.46 6.76 8.82 7.64 6.62C7.64 6.62 8.98 6.2 12.04 8.26C13.32 7.9 14.68 7.72 16.04 7.72C17.4 7.72 18.76 7.9 20.04 8.26C23.1 6.18 24.44 6.62 24.44 6.62C25.32 8.82 24.76 10.46 24.6 10.86C25.62 11.98 26.24 13.4 26.24 15.16C26.24 21.3 22.5 22.66 18.94 23.06C19.52 23.56 20.02 24.52 20.02 26.02C20.02 28.16 20 29.88 20 30.42C20 30.84 20.3 31.34 21.1 31.18C27.42 29.06 32 23.06 32 16C32 7.16 24.84 0 16 0V0Z";

      if (/gitee\.com/i.test(url)) {
        brand = "Gitee";
        viewBox = "0 0 24 24";
        path = "M11.984 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12a12 12 0 0 0 12-12A12 12 0 0 0 12 0zm6.09 5.333c.328 0 .593.266.592.593v1.482a.594.594 0 0 1-.593.592H9.777c-.982 0-1.778.796-1.778 1.778v5.63c0 .327.266.592.593.592h5.63c.982 0 1.778-.796 1.778-1.778v-.296a.593.593 0 0 0-.592-.593h-4.15a.59.59 0 0 1-.592-.592v-1.482a.593.593 0 0 1 .593-.592h6.815c.327 0 .593.265.593.592v3.408a4 4 0 0 1-4 4H5.926a.593.593 0 0 1-.593-.593V9.778a4.444 4.444 0 0 1 4.445-4.444h8.296Z";
      } else if (/gitlab(\.|\/)/i.test(url)) {
        brand = "GitLab";
        viewBox = "0 0 24 24";
        path = "m23.6 9.593l-.033-.086L20.3.98a.85.85 0 0 0-.336-.405a.875.875 0 0 0-1 .054a.9.9 0 0 0-.29.44L16.47 7.818H7.537L5.333 1.07a.86.86 0 0 0-.29-.441a.875.875 0 0 0-1-.054a.86.86 0 0 0-.336.405L.433 9.502l-.032.086a6.066 6.066 0 0 0 2.012 7.01l.01.009l.03.021l4.977 3.727l2.462 1.863l1.5 1.132a1.01 1.01 0 0 0 1.22 0l1.499-1.132l2.461-1.863l5.006-3.75l.013-.01a6.07 6.07 0 0 0 2.01-7.002";
      } else if (url && !/github\.com/i.test(url)) {
        brand = "Git";
        viewBox = "0 0 24 24";
        path = "M23.546 10.93L13.067.452a1.55 1.55 0 0 0-2.188 0L8.708 2.627l2.76 2.76a1.838 1.838 0 0 1 2.327 2.341l2.658 2.66a1.838 1.838 0 0 1 1.9 3.039a1.837 1.837 0 0 1-2.6 0a1.85 1.85 0 0 1-.404-1.996L12.86 8.955v6.525c.176.086.342.203.488.348a1.85 1.85 0 0 1 0 2.6a1.844 1.844 0 0 1-2.609 0a1.834 1.834 0 0 1 0-2.598c.182-.18.387-.316.605-.406V8.835a1.834 1.834 0 0 1-.996-2.41L7.636 3.7L.45 10.881c-.6.605-.6 1.584 0 2.189l10.48 10.477a1.545 1.545 0 0 0 2.186 0l10.43-10.43a1.544 1.544 0 0 0 0-2.187";
      }

      const [vx, vy, vw, vh] = viewBox.split(" ").map(Number);
      const paddedViewBox = `${vx - 1} ${vy - 1} ${vw + 2} ${vh + 2}`;
      return h("span", { className: "dssm-source-brand", title: t("repo.brandTitle", { brand }) },
        h("svg", { viewBox: paddedViewBox, width: size, height: size, fill: "currentColor", "aria-hidden": true, style: { overflow: "visible" } },
          h("path", { d: path })
        )
      );
    }
    function manageRefreshIcon(repo: RepoView) {
      const pending = refreshing && refreshing.id === repo.id;
      if (!pending) return rowIcon("repo.refresh", () => refresh([repo]));
      return h(PrimitiveButton, {
        variant: "outline",
        size: "sm",
        className: "dssm-icon-action",
        disabled: true,
        "aria-busy": true,
        "aria-label": t("repo.refreshing"),
        title: t("repo.refreshing"),
        icon: h(LoadingIconComponent, { size: 14, className: "dssm-repo-spinner" }),
        style: { width: 22, minWidth: 22, height: 22, padding: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: "var(--dsw-radius-sm, 8px)" }
      });
    }
    // 分支展示：显式 ref 或扫描到的默认分支直接显示分支名，不再加「默认分支」前缀。
    function branchLabelOf(repo: RepoView) {
      return repositoryBranchName(repo);
    }
    function manageRows() {
      if (!repos.length) return h("div", { className: "dssm-empty" }, t("repo.empty"));
      return repos.map((repo) => h("div", { key: repo.id, className: "dssm-repo-row dssm-repo-manage-row" },
        h("div", { className: "dssm-repo-main" },
          h("div", { className: "dssm-name", style: { display: "flex", alignItems: "center", gap: "6px" } },
            renderRepoBrandIcon(repo),
            h("span", null, repo.owner + "/" + repo.name)
          ),
          h("div", { className: "dssm-note" }, [branchLabelOf(repo), repo.subdirectory].filter(Boolean).join(" · ")),
          h("div", { className: "dssm-repo-metadata" }, repo.refreshedAt ? t("repo.updated") + " · " + new Date(repo.refreshedAt).toLocaleString(getLocale?.() || t("format.locale")) : t("repo.notScanned"))
        ),
        h("div", { className: "dssm-repo-actions" }, manageRefreshIcon(repo), rowIcon("repo.remove", () => openRemove(repo)))
      ));
    }
    function refreshButton(selected: RepoView[], row = false) {
      const pending = refreshing && (!row || refreshing.id === selected[0]?.id);
      return h(PrimitiveButton, { variant: "outline", disabled: busy || !!refreshing || !selected.length, "aria-busy": !!pending, onClick: () => refresh(selected) },
        pending ? h(LoadingIconComponent, { size: 14, className: "dssm-repo-spinner" }) : null, t(pending ? "repo.refreshing" : "repo.refresh"));
    }
    function isBusyModal(m: RepoModal | null) {
      if (!m) return false;
      if (m.type === "bulk-review") return bulk?.phase === "running";
      return m.type === "install" || m.type === "uninstall" || m.type === "catalog-install" || m.type === "catalog-uninstall" || m.type === "catalog-review" || m.type === "catalog-rollback" || m.type === "review" || m.type === "rollback";
    }
    function close() { if (locked.current && isBusyModal(modal)) return; setCopyState("idle"); if (modal && (modal.type === "bulk-review" || modal.type === "bulk-done")) setBulk(null); if (!activeRef.current) setFeedback(null); setModal(null); }
    function openInstallation(type: 'install' | 'uninstall', repo: RepoView, skill: RepoSkill, copy?: RepoCopy) {
      if (locked.current || type === 'uninstall' && (!copy || !copy.canUninstall || !copyTarget(copy))) return;
      setFeedback(null); setModal({ type, repo, skill, copy });
    }
    function changeInstallation() {
      if (!modal || (modal.type !== 'install' && modal.type !== 'uninstall')) return;
      const selected = modal, action = selected.type, chosen = destination;
      if (action === 'install' && !destinationReady(chosen, workspaces, installRoots, presetDestinations)) return;
      const scope = action === 'install' ? destinationPayload(chosen) : selected.copy && copyTarget(selected.copy);
      if (!scope) return;
      return perform(async () => {
        const target = { id: selected.repo.id, path: selected.skill.path, ...scope };
        setInstallation({ ...target, action, pending: true, key: 'repo.' + action + 'Progress' });
        try {
          // 本地写入（原子导入 + 意图记录）不可中断：中途放弃会留下半成品或意图残影，
          // 因此这里不接 signal，也不提供停止按钮，界面只如实显示进度。
          await api(`/repositories/${action}` as `/repositories/${typeof action}`, { method: "POST", headers, body: JSON.stringify(target) });
        } catch (caught) {
          const error = caught as CodedError;
          if (mounted.current) setInstallation({ ...target, action, error: true, payload: error });
          throw error;
        }
        if (!mounted.current) return;
        const key = 'repo.' + action + 'Success';
        setInstallation({ ...target, action, key });
        setFeedback({ key, name: selected.skill.name }); setModal(null);
        // 独立刷新仓库与宿主列表；刷新失败不改变已经完成的安装/卸载结果。
        const results = await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
        for (const result of results) if (result.status === 'rejected') throw result.reason;
      }, false);
    }
    function preview(repo: RepoView, skill: RepoSkill, copy: RepoCopy, rollback = false) {
      const scope = copyTarget(copy);
      if (!scope || (rollback ? !copy.canRollback : !copy.tracked)) return;
      return perform(async () => {
        const detail = await post("preview", { id: repo.id, path: skill.path, ...scope, rollback });
        setModal({ type: rollback ? "rollback" : "review", repo, skill, copy, detail });
      });
    }
    function update() {
      if (!modal || (modal.type !== "review" && modal.type !== "rollback")) return;
      const selected = modal, rollback = selected.type === "rollback";
      const scope = copyTarget(selected.copy);
      if (!scope) return;
      return perform(async () => {
        const target = { id: selected.repo.id, path: selected.skill.path, ...scope };
        setInstallation({ ...target, pending: true, key: "repo.updateProgress" });
        try {
          await post(rollback ? "rollback" : "update", { ...target, token: selected.detail.token, overwrite: selected.detail.localModified });
        } catch (caught) { const error = caught as CodedError;
          if (mounted.current) setInstallation({ ...target, error: true, payload: error });
          throw error;
        }
        if (!mounted.current) return;
        const key = rollback ? "repo.rollbackSuccess" : "repo.updateSuccess";
        setInstallation({ ...target, key }); setFeedback({ key }); setModal(null);
        if (onInstalled) await onInstalled();
      });
    }
    function destinationLabel() {
      if (destination.scope === 'user') return installedDestination(destination.location);
      if (destination.scope === 'preset') return destination.presetKey ? installedDestination(destination.presetKey as RepositoryRoot) : "";
      const row = workspaces.find(item => item.registeredPaths.includes(destination.workspace) || item.projectRoot === destination.workspace);
      return (row ? row.name : t('repo.scope.project')) + ' · .dsh/skills';
    }
    function bucketLabel(bucket: BulkBucket) { const suffix = bucket === 'local-modified' ? 'localModified' : bucket; return t('repo.bulk.bucket.' + suffix); }
    function bucketCounts(items: BulkItem[]) {
      const counts: Record<string, number> = {};
      for (const item of items) counts[item.bucket] = (counts[item.bucket] || 0) + 1;
      return counts;
    }
    function bulkSkipReason(item: BulkItem, op: BatchOp, policy: BulkPolicy): string | null {
      if (item.bucket === 'error') return 'error';
      if (op === 'install') return item.bucket === 'available' ? null : 'conflict';
      if (op === 'uninstall') return item.bucket === 'uninstallable' ? null : 'unavailable';
      if (item.bucket === 'updatable' || item.bucket === 'rollbackable') return null;
      if (item.bucket === 'unchanged') return 'unchanged';
      if (item.bucket === 'local-modified') return policy.localModified === 'overwrite' ? null : 'localModified';
      return 'unavailable';
    }
    function bulkExecutableCount(state: BulkState) {
      return state.items.filter(item => bulkSkipReason(item, state.op, state.policy) === null).length;
    }
    function hasCopyAtDestination(skill: RepoSkill, scope: { root?: string; workspace?: string }): boolean {
      const copies = copiesOf(skill);
      if (!copies.length) return false;
      if (scope.workspace) {
        const targetId = pathIdentity(scope.workspace);
        const matchedRow = workspaces.find(row =>
          row.registeredPaths.some(item => pathIdentity(item) === targetId) ||
          (!!row.projectRoot && pathIdentity(row.projectRoot) === targetId)
        );
        const rootId = matchedRow?.projectRoot ? pathIdentity(matchedRow.projectRoot) : null;
        return copies.some(copy => {
          if (!copy.installedWorkspace) return false;
          const copyId = pathIdentity(copy.installedWorkspace);
          return copyId === targetId || (!!rootId && copyId === rootId);
        });
      }
      if (scope.root) {
        return copies.some(copy => !copy.installedWorkspace && (copy.installedRoot || 'dsh') === scope.root);
      }
      return false;
    }
    function resolveInstallItems(items: BulkItem[]): BulkItem[] {
      const scope = destinationPayload(destination);
      return items.map(item => {
        if (item.bucket !== 'available' && item.bucket !== 'conflict') return item;
        const bucket: BulkBucket = hasCopyAtDestination(item.skill, scope) ? 'conflict' : 'available';
        return bucket === item.bucket ? item : { ...item, bucket };
      });
    }
    function scheduleBulk(op: BatchOp, items: BulkItem[]) {
      setBulk({ op, phase: 'preflight', items, results: [], policy: bulkPolicy });
      setModal({ type: 'bulk-review' });
    }
    function openBulkInstall(picked: Array<{ repo: RepoView; skill: RepoSkill }> = selection.installTargets) {
      const items: BulkItem[] = [];
      const seen = new Set<string>();
      for (const item of picked) {
        if (!canBulkInstallSkill(item.skill)) continue;
        const key = installKey(item.repo, item.skill);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({ key, repo: item.repo, skill: item.skill, bucket: 'available' as BulkBucket });
      }
      if (items.length) scheduleBulk('install', items);
    }
    function openBulkCopies(op: 'update' | 'uninstall' | 'rollback', picked = selection.copies) {
      const items: BulkItem[] = [];
      for (const item of picked) {
        const copy = item.copy;
        if (!copyTarget(copy)) continue;
        if (op === 'update' && !copy.tracked) continue;
        if (op === 'uninstall' && !copy.canUninstall) continue;
        if (op === 'rollback' && !copy.canRollback) continue;
        items.push({ key: copyKey(item.repo, item.skill, copy), repo: item.repo, skill: item.skill, copy, bucket: op === 'uninstall' ? 'uninstallable' : 'available' });
      }
      return preflightBulk(op, items);
    }
    function preflightBulk(op: 'update' | 'uninstall' | 'rollback', rawItems: BulkItem[]) {
      if (!rawItems.length) return;
      const items = op === 'uninstall' ? rawItems.map(item => ({ ...item, bucket: 'uninstallable' as BulkBucket })) : rawItems;
      if (op === 'uninstall') { scheduleBulk(op, items); return; }
      return perform(async () => {
        // 一次 previewMany 拿回全部预检结果：格式校验在本地先做（拿不到 scope 的直接标 unavailable）。
        const checked: BulkItem[] = new Array(items.length);
        const slots: number[] = new Array(items.length);
        const requests: Array<{ item: BulkItem; scope: NonNullable<CopyTarget>; rollback: boolean }> = [];
        for (let index = 0; index < items.length; index++) {
          const item = items[index];
          const scope = copyTarget(item.copy!);
          if (!scope) { checked[index] = { ...item, bucket: 'unavailable' }; continue; }
          slots[index] = requests.length;
          requests.push({ item, scope, rollback: op === 'rollback' });
        }
        if (requests.length) {
          if (mounted.current) setFeedback({ key: 'repo.bulk.checkingAll', params: { total: requests.length } });
          try {
            const CHUNK_SIZE = 100;
            const results: Array<{ id: string; path: string; rollback?: boolean; ok: boolean; token?: string; commit?: string | null; localModified?: boolean; changes?: unknown; error?: string; code?: string; params?: unknown }> = [];
            for (let i = 0; i < requests.length; i += CHUNK_SIZE) {
              const chunk = requests.slice(i, i + CHUNK_SIZE);
              const body = await post('previewMany', { items: chunk.map(entry => ({ id: entry.item.repo.id, path: entry.item.skill.path, ...entry.scope, rollback: entry.rollback })) });
              const chunkResults = body && Array.isArray((body as { results?: unknown[] }).results) ? (body as { results: Array<{ id: string; path: string; rollback?: boolean; ok: boolean; token?: string; commit?: string | null; localModified?: boolean; changes?: unknown; error?: string; code?: string; params?: unknown }> }).results : [];
              results.push(...chunkResults);
            }
            for (let index = 0; index < items.length; index++) {
              if (checked[index]) continue;
              const entry = requests[slots[index]];
              const result = results[slots[index]];
              if (!result || !result.ok) {
                checked[index] = { ...entry.item, bucket: 'error', error: Object.assign(new Error(result?.error || t('repo.bulk.failed')), { code: result?.code || 'error.repo.invalid', params: result?.params }) };
                continue;
              }
              const classified = classifyPreview(result as unknown as ApiRoutes['/repositories/preview']);
              checked[index] = { ...entry.item, token: result.token, bucket: entry.rollback && classified === 'updatable' ? 'rollbackable' : classified };
            }
          } catch (caught) {
            for (let index = 0; index < items.length; index++) { if (!checked[index]) checked[index] = { ...items[index], bucket: 'error', error: caught }; }
          }
        }
        if (!mounted.current) return;
        if (op === 'update' && checked.every(item => item.bucket === 'unchanged')) {
          // 没有可更新的技能时不弹窗，直接在反馈条说明结果。
          setFeedback({ key: 'repo.bulk.noUpdates', params: { total: checked.length } });
          return;
        }
        setFeedback(null);
        scheduleBulk(op, checked);
      }, false, true);
    }
    function stopBulk() {
      abortRef.current = true;
      if (mounted.current) setStopping(true);
    }
    async function applyBulk() {
      const state = bulk;
      if (!state || state.phase !== 'preflight' || locked.current) return;
      const items = state.op === 'install' ? resolveInstallItems(state.items) : state.items;
      abortRef.current = false;
      setStopping(false);
      // 执行期间保持预检弹窗并锁定关闭，避免用户干预仍在进行的批量操作。
      setBulk({ ...state, phase: 'running', items });
      const task = perform(async () => {
        const outcomes = new Map<string, BatchOutcome>();
        const runnable: BulkItem[] = [];
        for (const item of items) {
          const reason = bulkSkipReason(item, state.op, state.policy);
          if (reason === 'error') { outcomes.set(item.key, { status: 'failed', error: item.error }); continue; }
          if (reason) { outcomes.set(item.key, { status: 'skipped', reason }); continue; }
          runnable.push(item);
        }
        if (runnable.length && mounted.current) {
          setRunningProgress({ current: 0, total: runnable.length, name: runnable[0]?.skill.name });
        }
        const scope = state.op === 'install' ? destinationPayload(destination) : null;
        if (state.op === 'install' && runnable.length && scope) {
          for (let index = 0; index < runnable.length; index++) {
            if (abortRef.current) {
              for (let remaining = index; remaining < runnable.length; remaining++) {
                outcomes.set(runnable[remaining].key, { status: 'notRun', reason: 'cancelled' });
              }
              break;
            }
            const item = runnable[index];
            if (mounted.current) setRunningProgress({ current: index + 1, total: runnable.length, name: item.skill.name });
            try {
              const body = await post('installMany', { items: [{ id: item.repo.id, path: item.skill.path }], ...scope });
              const results = body && Array.isArray((body as { results?: unknown[] }).results) ? (body as { results: Array<{ id: string; path: string; ok: boolean; error?: string; code?: string; params?: unknown }> }).results : [];
              const result = results[0];
              if (!result) outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(t('repo.bulk.failed')), { code: 'error.repo.invalid' }) });
              else if (result.ok) outcomes.set(item.key, { status: 'ok' });
              else outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(result.error || t('repo.bulk.failed')), { code: result.code, params: result.params }) });
            } catch (caught) {
              outcomes.set(item.key, { status: 'failed', error: caught });
            }
          }
        } else if (state.op === 'uninstall' && runnable.length) {
          for (let index = 0; index < runnable.length; index++) {
            if (abortRef.current) {
              for (let remaining = index; remaining < runnable.length; remaining++) {
                outcomes.set(runnable[remaining].key, { status: 'notRun', reason: 'cancelled' });
              }
              break;
            }
            const item = runnable[index];
            if (mounted.current) setRunningProgress({ current: index + 1, total: runnable.length, name: item.skill.name });
            try {
              const body = await post('uninstallMany', { items: [{ id: item.repo.id, path: item.skill.path, ...(item.copy?.installedRoot ? { root: item.copy.installedRoot } : {}), ...(item.copy?.installedWorkspace ? { workspace: item.copy.installedWorkspace } : {}) }] });
              const results = body && Array.isArray((body as { results?: unknown[] }).results) ? (body as { results: Array<{ id: string; path: string; root?: string; workspace?: string; ok: boolean; error?: string; code?: string; params?: unknown }> }).results : [];
              const result = results[0];
              if (!result) outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(t('repo.bulk.failed')), { code: 'error.repo.invalid' }) });
              else if (result.ok) outcomes.set(item.key, { status: 'ok' });
              else outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(result.error || t('repo.bulk.failed')), { code: result.code, params: result.params }) });
            } catch (caught) {
              outcomes.set(item.key, { status: 'failed', error: caught });
            }
          }
        } else if (runnable.length) {
          for (let index = 0; index < runnable.length; index++) {
            if (abortRef.current) {
              for (let remaining = index; remaining < runnable.length; remaining++) {
                outcomes.set(runnable[remaining].key, { status: 'notRun', reason: 'cancelled' });
              }
              break;
            }
            const item = runnable[index];
            if (mounted.current) setRunningProgress({ current: index + 1, total: runnable.length, name: item.skill.name });
            try {
              const body = await post('updateMany', { items: [{ id: item.repo.id, path: item.skill.path, ...(copyTarget(item.copy!) || {}), rollback: state.op === 'rollback', token: item.token, overwrite: item.bucket === 'local-modified' && state.policy.localModified === 'overwrite' }] });
              const results = body && Array.isArray((body as { results?: unknown[] }).results) ? (body as { results: Array<{ id: string; path: string; ok: boolean; error?: string; code?: string; params?: unknown }> }).results : [];
              const result = results[0];
              if (!result) outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(t('repo.bulk.failed')), { code: 'error.repo.invalid' }) });
              else if (result.ok) outcomes.set(item.key, { status: 'ok' });
              else outcomes.set(item.key, { status: 'failed', error: Object.assign(new Error(result.error || t('repo.bulk.failed')), { code: result.code, params: result.params }) });
            } catch (caught) {
              outcomes.set(item.key, { status: 'failed', error: caught });
            }
          }
        }
        if (mounted.current) {
          setRunningProgress(null);
          setStopping(false);
        }
        const mapped: BulkResult[] = items.map(item => {
          const outcome = outcomes.get(item.key) || { status: 'notRun' as const };
          return { key: item.key, label: item.skill.name, detail: item.copy ? locationLabel(item.copy) : destinationLabel(), status: outcome.status, error: outcome.error, reason: outcome.reason };
        });
        if (!mounted.current) return;
        const refreshed = await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
        if (!mounted.current) return;
        setBulk({ ...state, phase: 'done', items, results: mapped });
        setModal({ type: 'bulk-done' });
        // 结果摘要已显示在结果弹窗中，页面反馈条只保留刷新失败提示，避免同一摘要出现两次。
        setFeedback(refreshed.some(result => result.status === 'rejected') ? { key: 'repo.bulk.refreshWarning' } : null);
      }, false);
      return task;
    }
    function retryBulk() {
      const state = bulk;
      if (!state || state.phase !== 'done') return;
      const failed = new Set(state.results.filter(item => item.status === 'failed').map(item => item.key));
      const items = state.items.filter(item => failed.has(item.key));
      if (!items.length) return;
      const op = state.op;
      setBulk(null); setModal(null);
      if (op === 'install') {
        // 状态可能在批次失败后变化（已失效、已移除或变成无副本冲突）；从当前仓库列表取最新状态再筛选。
        const targetable = items.flatMap(item => {
          const currentRepo = repos.find(r => r.id === item.repo.id);
          const currentSkill = currentRepo?.skills.find(s => s.path === item.skill.path);
          return currentRepo && currentSkill && canBulkInstallSkill(currentSkill) ? [{ repo: currentRepo, skill: currentSkill }] : [];
        });
        if (!targetable.length) { setFeedback({ key: 'repo.bulk.nothingToRetry' }); return; }
        openBulkInstall(targetable);
        return;
      }
      return preflightBulk(op as 'update' | 'uninstall' | 'rollback', items.map(item => ({ ...item, token: undefined, bucket: 'available' as BulkBucket, error: undefined })));
    }
    function repoHref(repo: RepoView): string | null {
      if (repo.url) {
        try {
          const url = new URL(repo.url);
          if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
          return url.href;
        } catch { return null; }
      }
      const base = "https://github.com/" + repo.owner + "/" + repo.name;
      const sub = (repo.subdirectory || "").split("/").map(encodeURIComponent).join("/");
      return repo.ref || sub ? base + "/tree/" + (repo.ref || "HEAD") + (sub ? "/" + sub : "") : base;
    }
    function renderRepoTitle(repo: RepoView, showIcon = false) {
      const name = repo.owner + "/" + repo.name;
      const title = h("span", { className: "dssm-source-title" }, name);
      const href = repoHref(repo);
      if (!href) return title;
      return h("a", {
        className: "dssm-source-link", href, target: "_blank", rel: "noopener noreferrer",
        title: t("repo.openRemote", { name }), onClick: (event: React.MouseEvent) => event.stopPropagation(),
      }, title, showIcon ? h("span", { className: "dssm-source-ext", "aria-hidden": true }, "↗") : null);
    }
    function renderUpdatePanel() {
      if (refreshing) return null;
      let skillCount = 0;
      const groups = visibleRepos.flatMap(({ repo, skills }) => {
        const entries = skills.flatMap(skill => {
          const copies = copiesOf(skill).filter(copy => copy.updateAvailable && copy.status !== "invalid" && copyTarget(copy));
          if (copies.length) skillCount++;
          return copies.map(copy => ({ repo, skill, copy }));
        });
        return entries.length ? [{ repo, entries }] : [];
      });
      if (!groups.length) return null;
      const items = groups.flatMap(group => group.entries);
      const open = !updPanelCollapsed;
      return h("div", { className: "dssm-upd-panel" + (open ? " open" : "") },
        h("button", { type: "button", className: "dssm-upd-head", "aria-expanded": open, onClick: () => setUpdPanelCollapsed(value => !value) },
          h("span", { className: "dssm-upd-dot", "aria-hidden": true }),
          h("span", { className: "dssm-upd-title" }, t("repo.updPanel.title", { count: skillCount })),
          h("span", { className: "dssm-upd-sub" }, t("repo.updPanel.sub", { copies: items.length, repos: groups.length })),
          h("span", { className: "dssm-upd-chev", "aria-hidden": true }, foldChevron(open))),
        open ? h("div", { className: "dssm-upd-body", role: "region", "aria-label": t("repo.updPanel.title", { count: skillCount }) },
          groups.map(group => h("div", { key: group.repo.id, className: "dssm-upd-group" },
            h("div", { className: "dssm-upd-group-head" },
              renderRepoBrandIcon(group.repo, 18),
              renderRepoTitle(group.repo, true),
              h("span", { className: "dssm-repo-commit-badge", title: group.repo.commit || t("repo.notScanned") }, group.repo.commit ? group.repo.commit.slice(0, 7) : t("repo.notScanned"))),
            group.entries.map(item => h("div", { key: copyKey(item.repo, item.skill, item.copy), className: "dssm-upd-item" },
              h("span", { className: "dssm-upd-name" }, item.skill.name),
              h("span", { className: "dssm-upd-loc" }, locationLabel(item.copy)),
              h("span", { className: "dssm-upd-tag" }, t("repo.update")),
              h(PrimitiveButton, { variant: "outline", size: "sm", disabled: busy,
                "aria-label": [t("repo.review"), item.skill.name, locationLabel(item.copy)].join(" · "),
                onClick: () => preview(item.repo, item.skill, item.copy) }, t("repo.review")))))),
          h("div", { className: "dssm-upd-foot" },
            h("span", { className: "dssm-upd-hint" }, t("repo.updPanel.hint")),
            h(PrimitiveButton, { variant: "primary", size: "sm", disabled: busy || (!!bulk && bulk.phase === "running"), onClick: () => openBulkCopies("update", items) }, t("repo.updPanel.bulk", { count: items.length })))) : null);
    }
    function toolbarIconButton(key: string, iconD: string, action: () => unknown) {
      return h(PrimitiveButton, {
        className: "dssm-icon-action",
        variant: "outline",
        size: "sm",
        disabled: busy,
        "aria-label": t(key),
        title: t(key),
        icon: rowGlyph(iconD),
        style: {
          width: 22,
          minWidth: 22,
          height: 22,
          padding: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "var(--dsw-radius-sm, 8px)"
        },
        onClick: action
      });
    }
    function refreshIconButton(selected: RepoView[]) {
      const pending = !!refreshing;
      return h(PrimitiveButton, {
        className: "dssm-refresh-action",
        variant: "outline",
        size: "sm",
        disabled: busy || pending || !selected.length,
        "aria-busy": pending,
        "aria-label": t(pending ? "repo.refreshing" : "repo.checkUpdates"),
        title: t(pending ? "repo.refreshing" : "repo.refresh"),
        onClick: () => refresh(selected)
      },
        pending ? h(LoadingIconComponent, { size: 14, className: "dssm-repo-spinner" }) : h(RefreshIconComponent, { size: 14 }),
        t(pending ? "repo.refreshing" : "repo.checkUpdates"));
    }
    function repositoryFilterActions() {
      return h("div", { className: "dssm-filter-actions" },
        refreshIconButton(repos),
        toolbarIconButton("repo.add", "M8 2.5v11M2.5 8h11", () => { setFeedback(null); setForm({ url: "", ref: "", subdirectory: "" }); setModal({ type: "add" }); }),
        toolbarIconButton("repo.manage", "M2.5 4.5h11M2.5 8h11M2.5 11.5h11", () => { setFeedback(null); setModal({ type: "manage" }); })
      );
    }
    const actions = h("div", { key: "repository-actions", className: "dssm-actions" },
      refreshButton(repos),
      button("repo.add", () => { setFeedback(null); setForm({ url: "", ref: "", subdirectory: "" }); setModal({ type: "add" }); }, false),
      button("repo.manage", () => { setFeedback(null); setModal({ type: "manage" }); }));
    // 列表与汇总面板共享同一批筛选结果，手动勾选的跨筛选操作仍由 selection 管理。
    const search = query.trim().toLowerCase();
    const visibleRepos = repos.filter(repo => !source || repo.id === source).map(repo => ({
      repo,
      skills: repo.skills.filter(skill => (!status || skill.status === status) &&
        (!search || `${skill.name} ${skill.description} ${repo.owner}/${repo.name}`.toLowerCase().includes(search))),
    }));
    const selection = (() => {
      const installs: Array<{ repo: RepoView; skill: RepoSkill }> = [];
      const copies: Array<{ repo: RepoView; skill: RepoSkill; copy: RepoCopy }> = [];
      const installTargets: Array<{ repo: RepoView; skill: RepoSkill }> = [];
      const seenInstallTargets = new Set<string>();
      for (const repo of repos) for (const skill of repo.skills) {
        const iKey = installKey(repo, skill);
        const hasInstallKey = !!selectedKeys[iKey];
        if (hasInstallKey) installs.push({ repo, skill });
        let hasCopyKey = false;
        for (const copy of copiesOf(skill)) {
          if (selectedKeys[copyKey(repo, skill, copy)]) {
            copies.push({ repo, skill, copy });
            hasCopyKey = true;
          }
        }
        // 已勾选的副本所属技能也计入可批量安装的去重列表，支持二次批量安装到其他工作区。
        if ((hasInstallKey || hasCopyKey) && !seenInstallTargets.has(iKey)) {
          seenInstallTargets.add(iKey);
          installTargets.push({ repo, skill });
        }
      }
      return { installs, copies, installTargets };
    })();
    const selectionCount = selection.installs.length + selection.copies.length;

    function renderCopyActions(repo: RepoView, skill: RepoSkill, copy: RepoCopy) {
      const target = copyTarget(copy);
      const pending = installation?.id === repo.id && installation.path === skill.path && installation.pending && target && installation.root === target.root && installation.workspace === target.workspace;
      return h('div', { className: 'dssm-repo-copy-actions' },
          copy.tracked && (copy.updateAvailable || copy.status === 'conflict') ? rowIcon('repo.review', () => preview(repo, skill, copy), !target) : null,
          copy.canRollback ? rowIcon('repo.rollback', () => preview(repo, skill, copy, true), !target) : null,
          copy.canUninstall ? rowIcon(pending && installation.action === 'uninstall' ? 'repo.uninstalling' : 'repo.uninstall', () => openInstallation('uninstall', repo, skill, copy), !target, locationLabel(copy)) : null);
    }
    function renderCopy(repo: RepoView, skill: RepoSkill, copy: RepoCopy) {
      const target = copyTarget(copy);
      const key = copyKey(repo, skill, copy);
      return h("div", { className: "dssm-repo-copy", key: JSON.stringify([copy.installedRoot, copy.installedWorkspace || ""]) },
              h(Checkbox, { className: "dssm-bulk-check", checked: !!selectedKeys[key], disabled: busy || !target, label: t("repo.bulk.selectCopy", { name: skill.name, target: locationLabel(copy) }), onChange: () => toggleSelected(key) }),
              renderLocation(copy),
              renderCopyActions(repo, skill, copy),
              !target ? h("div", { className: "dssm-note", role: "status" }, t("repo.destinationUnavailable")) : null);
    }
    const groups = visibleRepos.map(({ repo, skills }) => {
      const open = expanded[repo.id] === undefined ? !!search || !!status : expanded[repo.id];
      // 分支名、扫描版本与子目录合成一项；分支未知时只显示提交，不再用「默认分支」占位。
      const branchLabel = branchLabelOf(repo);
      const versionParts = repositoryVersionParts(repo, t("repo.notScanned"));
      const versionNodes: React.ReactNode[] = [];
      versionParts.forEach((part, index) => {
        if (index) versionNodes.push(versionSeparator("sep-" + index));
        versionNodes.push(part);
      });
      const versionTitle = [branchLabel, repo.commit || t("repo.notScanned"), repo.subdirectory].filter(Boolean).join(" · ");
      const repoStars = repositoryStars(repo);

      const bulkKeys: string[] = [];
      for (const skill of skills) {
        const skillCopies = copiesOf(skill);
        const selectable = skillCopies.filter(copy => copyTarget(copy));
        if (selectable.length) { for (const copy of selectable) bulkKeys.push(copyKey(repo, skill, copy)); }
        else if (!skillCopies.length && skill.status === 'available') bulkKeys.push(installKey(repo, skill));
      }
      const repoAllSelected = bulkKeys.length > 0 && bulkKeys.every(key => selectedKeys[key]);
      const toggleRepoSelection = () => setSelectedKeys(prev => {
        const next = { ...prev };
        if (repoAllSelected) for (const key of bulkKeys) delete next[key];
        else for (const key of bulkKeys) next[key] = true;
        return next;
      });
      const body = open ? (skills.length ? skills.map((skill) => {
        const copies = copiesOf(skill);
        const singleCopy = copies.length === 1 ? copies[0] : undefined;
        const selectableCopies = copies.filter(copy => copyTarget(copy));
        const skillKeys = selectableCopies.map(copy => copyKey(repo, skill, copy));
        const skillSelected = copies.length ? skillKeys.length > 0 && skillKeys.every(key => selectedKeys[key]) : !!selectedKeys[installKey(repo, skill)];
        const skillSelectable = copies.length ? skillKeys.length > 0 : skill.status === "available";
        const toggleSkill = () => {
          if (!copies.length) { toggleSelected(installKey(repo, skill)); return; }
          setSelectedKeys(prev => {
            const next = { ...prev };
            if (skillSelected) for (const key of skillKeys) delete next[key];
            else for (const key of skillKeys) next[key] = true;
            return next;
          });
        };
        return h("div", { key: skill.path, className: "dssm-repo-row" },
          h("div", { className: "dssm-repo-head" },
            h(Checkbox, { className: "dssm-bulk-check", checked: skillSelected, disabled: busy || !skillSelectable, label: t("repo.bulk.selectSkill", { name: skill.name }), onChange: toggleSkill }),
            h("div", { className: "dssm-repo-main" }, h("div", { className: "dssm-name" }, skill.name), h("div", { className: "dssm-repo-description", title: skill.description }, skill.description),
                          singleCopy && !copyTarget(singleCopy) ? h("div", { className: "dssm-note", role: "status" }, t("repo.destinationUnavailable")) : null,
                          installation?.id === repo.id && installation.path === skill.path ? h("div", { className: "dssm-note" + (installation.error ? " dssm-error" : ""), role: installation.error ? "alert" : "status", "aria-live": "polite" }, feedbackText(installation)) : null),
                        h("div", { className: "dssm-repo-actions" },
                          rowIcon("repo.detail", () => openDetail(repo, skill)),
                          rowIcon(installation?.id === repo.id && installation.path === skill.path && installation.pending && installation.action === "install" ? "repo.installing" : copies.length ? "repo.installElsewhere" : "repo." + (skill.status === "available" ? "install" : skill.status), () => openInstallation("install", repo, skill), !copies.length && skill.status !== "available"))),
                      copies.length ? h("div", { className: "dssm-repo-copies" }, copies.map(copy => renderCopy(repo, skill, copy))) : null);
      }) : h("div", { className: "dssm-empty" }, t("repo.noSkills"))) : null;
      return h("div", { key: repo.id },
        h("section", { className: "dssm-source" },
          h("div", { className: "dssm-source-head dssm-repo-source-head", onClick: () => setExpanded({ ...expanded, [repo.id]: !open }) },
            h("button", { type: "button", className: "dssm-source-toggle", "aria-label": repo.owner + "/" + repo.name, "aria-expanded": open, onClick: (e?: React.MouseEvent) => { e?.stopPropagation(); setExpanded({ ...expanded, [repo.id]: !open }); } }, foldChevron(open), renderRepoBrandIcon(repo)),
            renderRepoTitle(repo),
            h("span", { className: "dssm-count" }, t(countKey ? countKey("repo.skillCount", skills.length) : (skills.length === 1 ? "repo.skillCount.one" : "repo.skillCount.other"), { count: skills.length })),
            h("span", { className: "dssm-source-path", title: versionTitle, onClick: (e?: React.MouseEvent) => e?.stopPropagation() },
              h("span", { className: "dssm-repo-meta" },
                h("span", { className: "dssm-repo-version" }, versionNodes),
                repoStars !== null ? versionSeparator("sep-stars") : null,
                repoStars !== null ? starBadge(repoStars) : null)),
            h("div", { className: "dssm-bulk-repo", role: "group", "aria-label": t("repo.bulk.selectRepo", { name: repo.owner + "/" + repo.name }), onClick: (e?: React.MouseEvent) => e?.stopPropagation() },
              h(Checkbox, { checked: repoAllSelected, disabled: busy || !bulkKeys.length, label: t("repo.bulk.selectRepoShort"), onChange: toggleRepoSelection }))),
          open ? h("div", { className: "dssm-source-body", role: "region" }, body) : null),
        repo.error ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, message(repo.error)) : null);
    });
    function select(label: string, value: string, change: (value: string) => void, options: string[][]) {
      return h(SourceSelect, { label: t(label), value, onChange: change, options: [{ value: "", label: t(label) }, ...options.map(([id, text]) => ({ value: id, label: text }))] });
    }
    const feedbackNode = feedback ? h("div", { className: "dssm-feedback" + (feedback.error ? " dssm-error" : ""), role: feedback.error ? "alert" : "status" }, feedbackText(feedback)) : null;
    const refreshProgress = refreshing ? h("div", { className: "dssm-note", role: "status", "aria-live": "polite" }, t("repo.refreshing") + " " + refreshing.index + "/" + refreshing.total + " · " + refreshing.name) : null;
    let dialog;
    if (modal) {
      let body: React.ReactNode;
            let description: string | undefined;
            let footer: React.ReactNode;
            if (modal.type === 'install') body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
              h('div', { className: 'dssm-name' }, modal.skill.name),
              h(DestinationPicker, { t, value: destination, disabled: busy, allowAgents: true, workspaces, userDestinations: installRoots, presetDestinations,
                onChange: (next: Partial<DestinationValue>) => { if (!locked.current) setDestination({ ...destination, ...next }); } }),
              h('p', { className: 'dssm-note' }, t('repo.installLocationsHint')),
              h('p', { className: 'dssm-note' }, t('repo.installHint')),
              busy ? h('div', { role: 'status', 'aria-live': 'polite' }, t('repo.installProgress')) : null, feedbackNode,
              h('div', { className: 'dssm-modal-actions' }, button('repo.cancel', close), button(busy ? 'repo.installing' : 'repo.install', changeInstallation, false, busy || !destinationReady(destination, workspaces, installRoots, presetDestinations))));
            if (modal.type === 'uninstall') {
              description = t('repo.uninstallHint');
              body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
                h('div', { className: 'dssm-name' }, modal.skill.name),
                modal.copy ? h('div', { className: 'dssm-repo-metadata' }, copyName(modal.copy)) : null,
                modal.copy?.installedRoot === 'agents' && !modal.copy.installedWorkspace ? h('p', { className: 'dssm-feedback dssm-warning', role: 'alert' }, t('repo.uninstallExternalWarning')) : null,
                busy ? h('div', { role: 'status', 'aria-live': 'polite' }, t('repo.uninstallProgress')) : null, feedbackNode);
              footer = h(react.Fragment, null, button('repo.cancel', close), button(busy ? 'repo.uninstalling' : 'repo.confirmUninstall', changeInstallation, true, busy || !modal.copy || !copyTarget(modal.copy), true));
            }
            if (modal.type === "review" || modal.type === "rollback") {
              body = h("div", { className: "dssm-repo-panel" },
                h("div", { className: "dssm-name" }, modal.skill.name),
                h('div', { className: 'dssm-repo-metadata' }, copyName(modal.copy)),
                h("div", { className: "dssm-repo-metadata" }, modal.repo.owner + "/" + modal.repo.name + " · " + modal.detail.commit?.slice(0, 7)),
                modal.detail.localModified ? h("p", { className: "dssm-feedback dssm-warning", role: "alert" }, t("repo.modified")) : null,
                modal.detail.changes.length ? h("ul", { style: { maxHeight: "240px", overflow: "auto", overflowWrap: "anywhere", paddingLeft: "20px" } }, modal.detail.changes.map(change => h("li", { key: change.path }, t("repo." + (change.kind === "modified" ? "modifiedFile" : change.kind)) + " · " + change.path))) : h("p", null, t("repo.noChanges")),
                busy ? h("div", { role: "status" }, t("repo.updateProgress")) : null, feedbackNode);
              footer = h(react.Fragment, null, button("repo.cancel", close), button(modal.detail.localModified ? "repo.overwrite" : modal.type === "rollback" ? "repo.confirmRollback" : "repo.confirmUpdate", update, false, !modal.detail.changes.length || !copyTarget(modal.copy)));
            }
      if (modal.type === "bulk-review" && bulk) {
        const state = bulk.op === "install" ? { ...bulk, items: resolveInstallItems(bulk.items) } : bulk;
        const running = state.phase === "running";
        const counts = bucketCounts(state.items);
        const executable = bulkExecutableCount(state);
        const kickoffDisabled = !executable || busy || (state.op === "install" && !destinationReady(destination, workspaces, installRoots, presetDestinations));
        const opText = state.op === "install" ? t("repo.installing") : state.op === "uninstall" ? t("repo.uninstalling") : t("repo.bulk.replacing");
        const progressText = stopping || abortRef.current
          ? t("repo.bulk.stopping")
          : (runningProgress && runningProgress.total > 0
              ? t("repo.bulk.progressRunning", { op: opText, current: runningProgress.current, total: runningProgress.total, name: runningProgress.name || "" })
              : opText);
        description = t("repo.bulk.preflightHint");
        body = h("div", { className: "dssm-repo-panel", "aria-busy": busy || running },
          h("div", { className: "dssm-name" }, t("repo.bulk." + state.op + "Title", { count: state.items.length })),
          running ? h("div", { role: "status", "aria-live": "polite", className: "dssm-bulk-progress" },
            h(LoadingIconComponent, { size: 14, className: "dssm-repo-spinner" }),
            h("span", { className: "dssm-bulk-progress-text" }, progressText)) : null,
          running ? h("p", { className: "dssm-note" }, t("repo.bulk.blockingHint")) : null,
          h("ul", { className: "dssm-bulk-summary" }, Object.keys(counts).map(bucket => h("li", { key: bucket }, bucketLabel(bucket as BulkBucket) + " · " + counts[bucket]))),
          h("ul", { className: "dssm-bulk-results" }, state.items.map(item => h("li", { key: item.key },
            h("span", { className: "dssm-bulk-name" }, item.skill.name),
            h("span", { className: "dssm-bulk-detail" }, item.repo.owner + "/" + item.repo.name + " · " + item.skill.path + (item.copy ? " · " + locationLabel(item.copy) : "")),
            h("span", { className: "dssm-bulk-reason" }, bucketLabel(item.bucket)),
            item.error ? h("span", { className: "dssm-bulk-reason" }, message(item.error)) : null))),
          state.op === "install" ? h(DestinationPicker, { t, value: destination, disabled: busy || running, allowAgents: true, workspaces, userDestinations: installRoots, presetDestinations,
            onChange: (next: Partial<DestinationValue>) => { if (!locked.current && !running) setDestination({ ...destination, ...next }); } }) : null,
          state.op === "install" ? h("p", { className: "dssm-note" }, t("repo.installHint")) : null,
          counts["local-modified"] ? h(Checkbox, { className: "dssm-bulk-policy", checked: state.policy.localModified === "overwrite", disabled: busy || running,
              label: t("repo.bulk.policyLocalModified"), onChange: (checked: boolean) => { const policy = { ...state.policy, localModified: checked ? "overwrite" as const : "skip" as const }; setBulkPolicy(policy); setBulk(prev => prev ? { ...prev, policy } : prev); } }) : null,
          running ? null : h("p", { className: "dssm-note", role: "status" }, t("repo.bulk.executable", { count: executable, skipped: state.items.length - executable })),
          feedbackNode);
        footer = running
          ? h(react.Fragment, null, stopButton(stopping ? "repo.bulk.stopping" : "repo.bulk.stop", stopBulk, stopping))
          : h(react.Fragment, null, button("repo.cancel", close), button("repo.bulk.apply", applyBulk, false, kickoffDisabled));
      }
      if (modal.type === "bulk-done" && bulk) {
        const state = bulk;
        const summary: Record<BatchStatus, number> = { ok: 0, failed: 0, skipped: 0, notRun: 0 };
        for (const result of state.results) summary[result.status]++;
        body = h("div", { className: "dssm-repo-panel" },
          h("div", { className: "dssm-name" }, t("repo.bulk.result", { ...summary })),
          h("ul", { className: "dssm-bulk-results" }, state.results.map(result => h("li", { key: result.key },
            h("span", { className: "dssm-bulk-status " + result.status }, t("repo.bulk.status." + result.status)),
            h("span", { className: "dssm-bulk-name" }, result.label),
            h("span", { className: "dssm-bulk-detail", title: result.detail }, result.detail),
            result.reason ? h("span", { className: "dssm-bulk-reason" }, t("repo.bulk.reason." + result.reason)) : null,
            result.error ? h("span", { className: "dssm-bulk-reason", title: message(result.error) }, message(result.error)) : null))))
        footer = h(react.Fragment, null, button("repo.close", close), state.results.some(item => item.status === "failed") ? button("repo.bulk.retry", retryBulk, true) : null);
      }
      if (modal.type === "add") body = h("form", { className: "dssm-form", onSubmit: (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); if (!form.url.trim()) return; perform(async () => { const repo = await post("add", form); await refreshRepo(repo.id); setModal(null); }); } },
        [["url", "repo.url", t("repo.urlPlaceholder")], ["ref", "repo.ref", t("repo.defaultBranch")], ["subdirectory", "repo.directory", t("repo.directoryHint")]].map(([key, label, placeholder]) => h("label", { className: "dssm-field", key }, h("span", { className: "dssm-label" }, t(label)), h(Input, { "aria-label": t(label), value: form[key], placeholder, maxLength: key === "url" ? 2048 : 512, required: key === "url", disabled: busy, onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) }))),
        feedbackNode, h("div", { className: "dssm-modal-actions" }, button("repo.cancel", close), button("repo.save", () => { if (form.url.trim()) perform(async () => { const repo = await post("add", form); await refreshRepo(repo.id); setModal(null); }); }, false, !form.url.trim())));
      if (modal.type === "manage") body = h("div", { className: "dssm-repo-panel" }, h("p", { className: "dssm-desc" }, t("repo.removeHint")), refreshProgress, feedbackNode, manageRows());
      if (modal.type === "remove") {
              description = t("repo.removeHint");
              body = h("div", null, h("div", { className: "dssm-name" }, modal.repo.owner + "/" + modal.repo.name), feedbackNode);
              footer = h(react.Fragment, null, button("repo.cancel", () => setModal({ type: "manage" })), button("repo.removeConfirm", () => perform(async () => { await post("remove", { id: (modal as Extract<RepoModal, {type: "remove"}>).repo.id }); if (source === (modal as Extract<RepoModal, {type: "remove"}>).repo.id) setSource(""); setModal({ type: "manage" }); }), true, false, true));
            }
      if (modal.type === "catalog-detail" && modal.detail) {
        const detail = modal.detail;
        body = h("div", { className: "dssm-repo-panel" },
          h("div", { className: "dssm-detail-head" },
            h("div", { className: "dssm-name", title: detail.name }, detail.name),
            detail.body ? h(PrimitiveButton, {
              variant: "outline",
              size: "sm",
              "aria-live": "polite",
              onClick: () => copyText(detail.body)
            }, copyState === "copied" ? t("repo.copied") : copyState === "failed" ? t("repo.copyFailed") : t("repo.copyBody")) : null
          ),
          h("p", { className: "dssm-desc" }, detail.description),
          repoTokenDetailLine(detail.descriptionTokens, detail.bodyTokens),
          h("div", { className: "dssm-detail-path" }, detail.origin),
          h("p", { className: "dssm-note" }, t("repo.installHint")),
          h(Input.TextArea, { className: "dssm-detail-body", readOnly: true, value: detail.body || "", rows: 16 })
        );
      }
      if (modal.type === "catalog-detail" && !modal.detail) body = h("div", { role: "status", className: "dssm-repo-panel" }, modal.loading ? t("repo.detailLoading") : null, modal.failed ? feedbackNode : null);
      if (modal.type === "catalog-install") body = h("div", { className: "dssm-repo-panel", "aria-busy": busy },
        h("div", { className: "dssm-name" }, modal.target.name),
        h(DestinationPicker, { t, value: destination, disabled: busy, allowAgents: true, workspaces, userDestinations: installRoots, presetDestinations, onChange: (next: Partial<DestinationValue>) => { if (!locked.current) setDestination({ ...destination, ...next }); } }),
        h("p", { className: "dssm-note" }, t("repo.installLocationsHint")),
        h("p", { className: "dssm-note" }, t("repo.installHint")),
        busy ? h("div", { role: "status", "aria-live": "polite" }, t("repo.installProgress")) : null, feedbackNode,
        h("div", { className: "dssm-modal-actions" },
          busy
            ? stopButton(installStopping ? "repo.stopping" : "repo.stop", cancelCurrentInstall, installStopping)
            : button("repo.cancel", close),
          button(busy ? "repo.installing" : "repo.install", confirmCatalogInstall, false, busy || !destinationReady(destination, workspaces, installRoots, presetDestinations))));
      if (modal.type === "catalog-uninstall") {
        description = t('repo.uninstallHint');
        body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
          h('div', { className: 'dssm-name' }, modal.copy.name),
          h('div', { className: 'dssm-repo-metadata' }, catalogCopyName(modal.copy)),
          modal.copy.installedRoot === "agents" && !modal.copy.installedWorkspace ? h('p', { className: 'dssm-feedback dssm-warning', role: 'alert' }, t('repo.uninstallExternalWarning')) : null,
          busy ? h('div', { role: 'status', 'aria-live': 'polite' }, t('repo.uninstallProgress')) : null, feedbackNode);
        footer = h(react.Fragment, null, button('repo.cancel', close), button(busy ? 'repo.uninstalling' : 'repo.confirmUninstall', confirmCatalogUninstall, true, busy, true));
      }
      if (modal.type === "catalog-review" || modal.type === "catalog-rollback") {
        const isRollback = modal.type === "catalog-rollback";
        const d = modal.detail;
        const canMarkCurrent = !isRollback && d.canMarkCurrent === true && !!d.toVersion;
        const noChangesUpdate = !isRollback && !canMarkCurrent && d.changes.length === 0;
        const alreadyCurrent = noChangesUpdate && !d.localModified && d.fromVersion !== null && d.fromVersion === d.toVersion;
        const sameVersionNoChanges = noChangesUpdate && d.fromVersion !== null && d.fromVersion === d.toVersion;
        const legacyNoBaseline = d.hasBaseline !== undefined ? !d.hasBaseline : (modal.copy.localModified === undefined && d.localModified);
        const legacyNoBaselineNoChanges = noChangesUpdate && legacyNoBaseline;
        const versionLine = sameVersionNoChanges
          ? "v" + d.toVersion
          : !isRollback && d.fromVersion === null && d.toVersion
            ? t("repo.catalog.noVersionCompare", { version: d.toVersion })
            : (d.fromVersion ? "v" + d.fromVersion : t("repo.catalog.unknownVersion")) + " → " + (d.toVersion ? "v" + d.toVersion : t("repo.catalog.unknownVersion"));
        body = h("div", { className: "dssm-repo-panel", "aria-busy": busy },
          h("div", { className: "dssm-name" }, modal.copy.name),
          h("div", { className: "dssm-repo-metadata" }, catalogCopyName(modal.copy)),
          h("div", { className: "dssm-repo-metadata" }, modal.copy.id + " · " + versionLine),
          d.changelog ? h("p", { className: "dssm-desc" }, t("repo.catalog.changelog") + " · " + d.changelog) : null,
          canMarkCurrent
            ? h("p", { className: "dssm-feedback", role: "status" }, t("repo.catalog.markCurrentHint", { version: d.toVersion! }))
            : h(react.Fragment, null,
                d.fromVersion === null && !isRollback ? h("p", { className: "dssm-note" }, t("repo.catalog.unknownVersionHint")) : null,
                d.localModified ? h("p", { className: "dssm-feedback dssm-warning", role: "alert" }, t(legacyNoBaselineNoChanges ? "repo.catalog.legacyBaselineNoChanges" : legacyNoBaseline ? "repo.catalog.legacyBaselineWarning" : "repo.modified")) : null,
                d.changes.length ? h("ul", { style: { maxHeight: "240px", overflow: "auto", overflowWrap: "anywhere", paddingLeft: "20px" } }, d.changes.map(change => h("li", { key: change.path }, t("repo." + (change.kind === "modified" ? "modifiedFile" : change.kind)) + " · " + change.path))) : legacyNoBaselineNoChanges ? null : h("p", alreadyCurrent ? { className: "dssm-feedback", role: "status" } : null, t(alreadyCurrent ? "repo.catalog.alreadyCurrentHint" : "repo.noChanges"))),
          busy ? h("div", { role: "status" }, t(canMarkCurrent ? "repo.catalog.markCurrentProgress" : "repo.updateProgress")) : null, feedbackNode);
        footer = canMarkCurrent
          ? h(react.Fragment, null, button("repo.cancel", close), button("repo.catalog.confirmMarkCurrent", confirmCatalogVersion, false, busy))
          : noChangesUpdate
            ? button("repo.close", close)
            : h(react.Fragment, null, button("repo.cancel", close), button(d.localModified ? "repo.overwrite" : isRollback ? "repo.confirmRollback" : "repo.confirmUpdate", confirmCatalogUpdate, false, busy || !d.changes.length));
      }
      if (modal.type === "detail" && modal.detail) {
        const detail = modal.detail;
        body = h("div", { className: "dssm-repo-panel" },
          h("div", { className: "dssm-detail-head" },
            h("div", { className: "dssm-name", title: detail.name }, detail.name),
            detail.body ? h(PrimitiveButton, {
              variant: "outline",
              size: "sm",
              "aria-live": "polite",
              onClick: () => copyText(detail.body)
            }, copyState === "copied" ? t("repo.copied") : copyState === "failed" ? t("repo.copyFailed") : t("repo.copyBody")) : null
          ),
          h("p", { className: "dssm-desc" }, detail.description),
          repoTokenDetailLine(detail.descriptionTokens, detail.bodyTokens),
          h("div", { className: "dssm-detail-path" }, modal.repo.owner + "/" + modal.repo.name + " · " + detail.path),
          h("div", { className: "dssm-repo-metadata" }, t("repo.commit") + " · " + detail.commit),
          h("p", { className: "dssm-note" }, t("repo.installHint")),
          h(Input.TextArea, { className: "dssm-detail-body", readOnly: true, value: detail.body || "", rows: 16 })
        );
      }
      if (modal.type === "detail" && !modal.detail) body = h("div", { role: "status", className: "dssm-repo-panel" }, modal.loading ? t("repo.detailLoading") : null, modal.failed ? feedbackNode : null);
      dialog = h(Modal, { className: (modal.type === "detail" || modal.type === "catalog-detail" || modal.type === "bulk-review" || modal.type === "bulk-done") ? "dssm-modal-wide" : undefined, title: modal.type === "bulk-review" ? t("repo.bulk.preflightTitle") : modal.type === "bulk-done" ? t("repo.bulk.doneTitle") : modal.type === "catalog-review" && modal.detail.fromVersion === null ? t("repo.catalog.checkVersion") : t("repo." + (modal.type === "catalog-detail" ? "detail" : modal.type === "catalog-install" ? "install" : modal.type === "catalog-uninstall" ? "uninstall" : modal.type === "catalog-review" ? "review" : modal.type === "catalog-rollback" ? "rollback" : modal.type === "remove" ? "remove" : modal.type)), description, footer, closeLabel: t("repo.close"), onClose: close }, body);
    }

    function catalogInstalled(id: string) { return catalogInstallIds.includes(id) || catalogCopiesOf(id).length > 0; }
    function catalogCopiesOf(id: string) { return sortCopies(catalogCopies.filter(copy => copy.id === id)); }
        function catalogCopyName(copy: CatalogCopy) { return locationLabel(copy); }
        function openCatalogUninstall(copy: CatalogCopy) { if (!locked.current && copy.canUninstall) { setFeedback(null); setModal({ type: "catalog-uninstall", copy }); } }
        function confirmCatalogUninstall() {
          if (!modal || modal.type !== "catalog-uninstall") return;
          const copy = modal.copy;
          return perform(async () => {
            // 软删除把副本整体移入回收站，属原子目录操作，不接 signal 也不提供停止按钮。
            await api("/delete", { method: "POST", headers, body: JSON.stringify({ name: copy.name, root: copy.installedRoot, ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}) }) });
            if (!mounted.current) return;
            setCatalogCopies(prev => prev.filter(item => item !== copy && !(item.id === copy.id && item.installedRoot === copy.installedRoot && item.installedWorkspace === copy.installedWorkspace)));
            setClawhubUpdateMap(prev => {
              const copyK = catalogCopyKey(copy);
              if (!(copyK in prev)) return prev;
              const next = { ...prev };
              delete next[copyK];
              return next;
            });
            setFeedback({ key: "repo.uninstallSuccess", name: copy.name });
            setModal(null);
            const refreshed = await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
            if (mounted.current && refreshed.some(result => result.status === "rejected")) setFeedback({ key: "repo.catalog.uninstallRefreshWarning", name: copy.name });
          }, false);
        }
        function catalogCopyKey(copy: CatalogCopy) { return JSON.stringify([copy.id, copy.installedRoot, copy.installedWorkspace || ""]); }
        function checkClawHubUpdates() {
          return perform(async () => {
            setClawhubChecking(true);
            try {
              const result = await api("/catalog/check-updates", { method: "POST", headers, body: JSON.stringify({}) });
              if (!mounted.current) return;
              const next: Record<string, ClawHubUpdateItem> = {};
              for (const item of result.items || []) {
                next[catalogCopyKey(item)] = item;
              }
              setClawhubUpdateMap(next);
              setClawhubPanelCollapsed(false);
            } finally {
              if (mounted.current) setClawhubChecking(false);
            }
          }, false);
        }
        function openCatalogPreview(copy: CatalogCopy, rollback = false) {
          return perform(async () => {
            const known = clawhubUpdateMap[catalogCopyKey(copy)];
            const body: Record<string, unknown> = {
              id: copy.id,
              name: copy.name,
              root: copy.installedRoot,
              ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}),
            };
            if (rollback) {
              body.rollback = true;
            } else if (known?.latestVersion) {
              body.version = known.latestVersion;
            }
            const detail = await api("/catalog/preview-update", { method: "POST", headers, body: JSON.stringify(body) });
            if (mounted.current) setModal({ type: rollback ? "catalog-rollback" : "catalog-review", copy, detail });
          }, false);
        }
        function openCatalogUpdate(source: CatalogSource) {
          if (locked.current) return Promise.resolve();
          return (async () => {
            locked.current = true;
            setBusy(true);
            setFeedback(null);
            try {
              const result = await api("/catalog/check-updates", { method: "POST", headers, body: JSON.stringify({ id: source.id }) });
              if (!mounted.current) return;
              const items = result.items || [];
              setClawhubUpdateMap(prev => {
                const next = { ...prev };
                for (const item of items) next[catalogCopyKey(item)] = item;
                return next;
              });
              const match = items.find(item =>
                item.id === source.id &&
                item.name === source.name &&
                item.installedRoot === source.root &&
                (item.installedWorkspace || "") === (source.workspace || "")
              );
              if (!match) {
                throw Object.assign(new Error("未找到可更新的 ClawHub 安装记录"), { code: "error.catalog.notFound" });
              }
              if (match.status === "error") {
                throw Object.assign(new Error(match.error || t("repo.catalog.checkFailed")), { code: match.code || "error.catalog.upstream" });
              }
              if (match.status === "current" && match.localModified === false) {
                const version = match.currentVersion || match.latestVersion;
                const notice = version
                  ? { key: "repo.catalog.alreadyCurrent", params: { name: match.name, version } }
                  : { key: "repo.catalog.alreadyCurrentNoVersion", params: { name: match.name } };
                if (activeRef.current) setFeedback(notice);
                else onCatalogNotice?.({ ok: true, text: feedbackText(notice) });
                return;
              }
              const copy: CatalogCopy = {
                id: match.id,
                name: match.name,
                installedRoot: match.installedRoot,
                ...(match.installedWorkspace !== undefined ? { installedWorkspace: match.installedWorkspace } : {}),
                canUninstall: true,
                ...(match.currentVersion ? { version: match.currentVersion } : {}),
                canRollback: !!match.canRollback,
                ...(match.localModified !== undefined ? { localModified: match.localModified } : {}),
              };
              const body: Record<string, unknown> = {
                id: copy.id,
                name: copy.name,
                root: copy.installedRoot,
                ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}),
                ...(match.latestVersion ? { version: match.latestVersion } : {}),
              };
              const detail = await api("/catalog/preview-update", { method: "POST", headers, body: JSON.stringify(body) });
              if (!mounted.current) return;
              setModal({ type: "catalog-review", copy, detail });
            } catch (caught) {
              if (mounted.current) {
                if (activeRef.current) setFeedback({ error: true, payload: caught });
                else onCatalogNotice?.({ ok: false, text: message(caught) });
              }
            } finally {
              locked.current = false;
              if (mounted.current) setBusy(false);
            }
          })();
        }
        function confirmCatalogVersion() {
          if (!modal || modal.type !== "catalog-review") return;
          const { copy, detail } = modal;
          if (!detail.canMarkCurrent || !detail.toVersion) return;
          return perform(async () => {
            const res = await api("/catalog/confirm-version", {
              method: "POST",
              headers,
              body: JSON.stringify({
                id: copy.id,
                name: copy.name,
                root: copy.installedRoot,
                ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}),
                token: detail.token,
                version: detail.toVersion,
              }),
            });
            if (!mounted.current) return;
            const notice = { key: "repo.catalog.markCurrentSuccess", name: copy.name };
            setModal(null);
            if (activeRef.current) setFeedback(notice);
            else onCatalogNotice?.({ ok: true, text: feedbackText(notice) });
            setClawhubUpdateMap(prev => {
              const copyK = catalogCopyKey(copy);
              if (!prev[copyK]) return prev;
              const existing = prev[copyK];
              const updated = { ...prev };
              updated[copyK] = {
                ...existing,
                currentVersion: res.version ?? null,
                localModified: false,
                // 以服务端返回的权威 canRollback 为准；仅补写版本号不创建备份。
                canRollback: typeof res.canRollback === "boolean" ? res.canRollback : existing.canRollback,
                status: existing.latestVersion && res.version && existing.latestVersion === res.version ? "current" : existing.latestVersion ? "update" : "unknown",
              };
              return updated;
            });
            await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
          }, false);
        }
        function confirmCatalogUpdate() {
          if (!modal || (modal.type !== "catalog-review" && modal.type !== "catalog-rollback")) return;
          const isRollback = modal.type === "catalog-rollback";
          const { copy, detail } = modal;
          return perform(async () => {
            const payload: Record<string, unknown> = {
              id: copy.id,
              name: copy.name,
              root: copy.installedRoot,
              ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}),
              token: detail.token,
              ...(detail.localModified ? { overwrite: true } : {}),
            };
            if (!isRollback) payload.version = detail.toVersion;
            const res = await api(isRollback ? "/catalog/rollback" : "/catalog/update", { method: "POST", headers, body: JSON.stringify(payload) });
            if (!mounted.current) return;
            const notice = { key: isRollback ? "repo.rollbackSuccess" : "repo.updateSuccess", name: copy.name };
            setModal(null);
            if (activeRef.current) setFeedback(notice);
            else onCatalogNotice?.({ ok: true, text: feedbackText(notice) });
            setClawhubUpdateMap(prev => {
              const copyK = catalogCopyKey(copy);
              if (!prev[copyK]) return prev;
              const updated = { ...prev };
              updated[copyK] = {
                ...prev[copyK],
                currentVersion: res.version ?? null,
                localModified: false,
                canRollback: true,
                status: prev[copyK].latestVersion && res.version && prev[copyK].latestVersion === res.version ? "current" : prev[copyK].latestVersion ? "update" : "unknown",
              };
              return updated;
            });
            await Promise.allSettled([load(), Promise.resolve().then(() => onInstalled?.())]);
          }, false);
        }
        function renderClawHubUpdatePanel() {
          const copies = sortCopies(catalogCopies.filter(copy => copy.id.startsWith("clawhub:")));
          if (!copies.length) return null;
          const open = !clawhubPanelCollapsed;
          return h("div", { className: "dssm-upd-panel" + (open ? " open" : "") },
            h("div", { className: "dssm-upd-head", style: { display: "flex", alignItems: "center", gap: 8 } },
              h("button", { type: "button", className: "dssm-upd-head", style: { flex: 1, padding: 0, border: 0, background: "transparent" }, "aria-expanded": open, onClick: () => setClawhubPanelCollapsed(value => !value) },
                h("span", { className: "dssm-upd-dot", "aria-hidden": true }),
                h("span", { className: "dssm-upd-title" }, t("repo.catalog.installedPanel", { count: copies.length })),
                h("span", { className: "dssm-upd-sub" }, t("repo.catalog.installedSub")),
                h("span", { className: "dssm-upd-chev", "aria-hidden": true }, foldChevron(open))),
              h(PrimitiveButton, { variant: "outline", size: "sm", disabled: busy || clawhubChecking, onClick: () => { void checkClawHubUpdates(); } }, clawhubChecking ? t("repo.catalog.checkingUpdates") : t("repo.catalog.checkUpdates"))),
            open ? h("div", { className: "dssm-upd-body", role: "region", "aria-label": t("repo.catalog.installedPanel", { count: copies.length }) },
              copies.map(copy => {
                const key = catalogCopyKey(copy);
                const checked = clawhubUpdateMap[key];
                const curVer = checked ? checked.currentVersion : (copy.version ?? null);
                const latestVer = checked?.latestVersion ?? null;
                const isUnknownVer = curVer === null;
                const isUnknownStatus = checked?.status === "unknown";
                const versionText = curVer
                  ? "v" + curVer + (latestVer && latestVer !== curVer ? " → v" + latestVer : "")
                  : latestVer
                    ? t("repo.catalog.noVersionCompare", { version: latestVer })
                    : t("repo.catalog.unknownVersion");
                const reviewKey = isUnknownStatus || isUnknownVer ? "repo.catalog.checkVersion" : "repo.review";
                const statusTag = checked
                  ? checked.status === "update" ? h("span", { className: "dssm-upd-tag" }, t("repo.update"))
                    : checked.status === "unknown" ? h("span", { className: "dssm-upd-tag" }, t("repo.catalog.unknownVersion"))
                    : checked.status === "current" ? h("span", { className: "dssm-catalog-installed" }, t("repo.catalog.current"))
                    : h("span", { className: "dssm-bulk-reason", title: checked.error }, t("repo.catalog.checkFailed") + (checked.error ? " · " + checked.error : ""))
                  : copy.localModified ? h("span", { className: "dssm-bulk-reason" }, t("repo.catalog.localModifiedTag")) : null;
                return h("div", { key, className: "dssm-upd-item" },
                  h("span", { className: "dssm-upd-name" }, copy.name),
                  h("span", { className: "dssm-upd-loc" }, catalogCopyName(copy)),
                  h("span", { className: "dssm-repo-commit-badge" }, versionText),
                  statusTag,
                  h(PrimitiveButton, {
                    variant: "outline",
                    size: "sm",
                    disabled: busy || clawhubChecking,
                    "aria-label": [t(reviewKey), copy.name, catalogCopyName(copy)].join(" · "),
                    onClick: () => { void openCatalogPreview(copy, false); },
                  }, t(reviewKey)),
                  copy.canRollback ? h(PrimitiveButton, {
                    variant: "outline",
                    size: "sm",
                    disabled: busy || clawhubChecking,
                    "aria-label": [t("repo.rollback"), copy.name, catalogCopyName(copy)].join(" · "),
                    onClick: () => { void openCatalogPreview(copy, true); },
                  }, t("repo.rollback")) : null);
              })) : null);
        }
        function renderCatalogActions(id: string, unknown: boolean, openDetail: () => void, openInstall: () => void) {
          const copies = catalogCopiesOf(id);
          return h("div", { className: "dssm-repo-actions" },
            rowIcon("repo.detail", openDetail),
            unknown && !copies.length ? h("span", { className: "dssm-note", role: "status" }, t("repo.catalog.unknownLocation")) : null,
            copies.length ? rowIcon("repo.installElsewhere", openInstall) : catalogInstalled(id) ? h("span", { className: "dssm-catalog-installed", role: "status" }, t("repo.installed")) : rowIcon(unknown ? "repo.catalog.reassociate" : "repo.install", openInstall));
        }
        function renderCatalogLocations(id: string) {
          const copies = catalogCopiesOf(id);
          if (!copies.length) return null;
          return h("div", { className: "dssm-repo-copies" }, copies.map(copy => {
            const isClawHub = copy.id.startsWith("clawhub:");
            const checked = isClawHub ? clawhubUpdateMap[catalogCopyKey(copy)] : undefined;
            return h("div", { className: "dssm-repo-copy", key: catalogCopyKey(copy) },
              renderLocation(copy),
              isClawHub && copy.version ? h("span", { className: "dssm-repo-commit-badge" }, "v" + copy.version) : null,
              isClawHub && checked?.status === "update" ? h("span", { className: "dssm-upd-tag" }, t("repo.update")) : null,
              isClawHub ? rowIcon("repo.review", () => openCatalogPreview(copy, false), false, locationLabel(copy)) : null,
              isClawHub && copy.canRollback ? rowIcon("repo.rollback", () => openCatalogPreview(copy, true), false, locationLabel(copy)) : null,
              copy.canUninstall ? rowIcon("repo.uninstall", () => openCatalogUninstall(copy), false, locationLabel(copy)) : null);
          }));
        }
    const filteredCatalogItems = catalogItems.filter(item => {
      const installed = catalogInstalled(`clawhub:${item.owner}/${item.slug}`);
      const matchesStatus = !catalogStatus || (catalogStatus === "installed" ? installed : !installed);
      return matchesStatus;
    });
    const catalogList = catalogSort === "installs" ? filteredCatalogItems.slice().sort((left, right) => (right.installs || 0) - (left.installs || 0)) :
      catalogSort === "name" ? filteredCatalogItems.slice().sort((left, right) => left.name.localeCompare(right.name)) : filteredCatalogItems;
    const renderCatalogItem = (item: CatalogSkillItem) => {
      const unknown = catalogUnknownIds.includes(`clawhub:${item.owner}/${item.slug}`);
      const metadata = [
        item.source,
        item.downloads === undefined ? null : item.downloads.toLocaleString() + " " + t("repo.catalog.downloads"),
        item.installs === undefined ? null : item.installs.toLocaleString() + " " + t("repo.catalog.installs"),
        item.stars === undefined ? null : item.stars.toLocaleString() + " " + t("repo.catalog.stars"),
      ].filter(Boolean).join(" · ");
      return h("div", { key: item.id, className: "dssm-repo-row" },
              h("div", { className: "dssm-repo-head" },
                h("div", { className: "dssm-repo-main" },
                  h("div", { className: "dssm-name" }, item.name),
                  item.description ? h("div", { className: "dssm-repo-description", title: item.description }, item.description) : null,
                  h("div", { className: "dssm-meta-origin" }, metadata)
                ),
                renderCatalogActions(`clawhub:${item.owner}/${item.slug}`, unknown, () => openCatalogDetail({ catalog: "clawhub", owner: item.owner, slug: item.slug, name: item.name }), () => openCatalogInstall({ catalog: "clawhub", owner: item.owner, slug: item.slug, name: item.name }))
              ),
              renderCatalogLocations(`clawhub:${item.owner}/${item.slug}`)
            );
    };
    const catalogView = h("div", { className: "dssm-catalog-list", onWheel: onCatalogWheel },
      catalogList.map(renderCatalogItem),
      !catalogList.length && !catalogLoading && !catalogError ? h("div", { className: "dssm-empty" }, t("repo.catalog.empty")) : null,
      catalogLoading ? h("div", { className: "dssm-catalog-loading", role: "status", "aria-live": "polite" }, h("span", { className: "dssm-repo-spinner", "aria-hidden": true }), catalogItems.length ? t("repo.catalog.loadingMore") : t("repo.catalog.loading")) : null,
      catalogError ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("repo.catalog.loadError"), h(PrimitiveButton, { variant: "ghost", size: "sm", onClick: () => { void loadClawHubPage(); } }, t("repo.catalog.retry"))) : null,
      subsource === "clawhub" && !catalogQuery.trim() && catalogHasMore && !catalogError ? h("div", { className: "dssm-catalog-sentinel", ref: catalogSentinel, "aria-hidden": true }) : null,
      subsource === "clawhub" && !catalogQuery.trim() && catalogHasMore && !catalogError && !catalogLoading ? h("div", { className: "dssm-catalog-loading" }, h(PrimitiveButton, { variant: "ghost", size: "sm", onClick: () => { void loadClawHubPage(false, true); } }, t("repo.catalog.loadMore"))) : null
    );
    const clawhubSearchView = h("div", { className: "dssm-catalog-list" },
      clawhubSearchItems.map(renderCatalogItem),
      catalogQuery.trim() && !clawhubSearchItems.length && !clawhubSearchLoading && !clawhubSearchError ? h("div", { className: "dssm-empty" }, t("repo.catalog.searchEmpty")) : null,
      clawhubSearchLoading ? h("div", { className: "dssm-note", role: "status", "aria-live": "polite" }, t("repo.catalog.searchLoading")) : null,
      clawhubSearchError ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("repo.catalog.searchError"), h(PrimitiveButton, { variant: "ghost", size: "sm", onClick: () => { void fetchClawHubSearch(catalogQuery.trim()); } }, t("repo.catalog.retry"))) : null
    );

    const skillshVisible = skillshItems.filter(item => {
          if (!skillshStatus) return true;
          const installed = catalogInstalled(`skillsh:${item.source}/${item.skillId}`);
          return skillshStatus === "installed" ? installed : !installed;
        });
        const skillshView = h("div", { className: "dssm-catalog-list" },
          skillshVisible.map(item => {
            const skillshId = `skillsh:${item.source}/${item.skillId}`;
            const unknown = catalogUnknownIds.includes(skillshId);
            const metadata = [item.source, item.installs === undefined ? null : item.installs.toLocaleString() + " " + t("repo.catalog.installs")].filter(Boolean).join(" · ");
            return h("div", { key: item.id, className: "dssm-repo-row" },
              h("div", { className: "dssm-repo-head" },
                h("div", { className: "dssm-repo-main" },
                  h("div", { className: "dssm-name" }, item.name),
                  h("div", { className: "dssm-meta-origin" }, metadata)
                ),
                renderCatalogActions(skillshId, unknown, () => openCatalogDetail({ catalog: "skillsh", source: item.source, skillId: item.skillId, name: item.name }), () => openCatalogInstall({ catalog: "skillsh", source: item.source, skillId: item.skillId, name: item.name }))
              ),
              renderCatalogLocations(skillshId)
            );
          }),
          skillshQuery.trim() && !skillshVisible.length && !skillshLoading && !skillshError ? h("div", { className: "dssm-empty" }, t("repo.catalog.skillshEmpty")) : null,
          skillshLoading ? h("div", { className: "dssm-note", role: "status", "aria-live": "polite" }, t("repo.catalog.skillshLoading")) : null,
          skillshError ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("repo.catalog.skillshError"), h(PrimitiveButton, { variant: "ghost", size: "sm", onClick: () => { void fetchSkillshResults(skillshQuery.trim()); } }, t("repo.catalog.retry"))) : null
        );

    const subsourceToolbar = h("div", { className: "dssm-subsources" },
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "github" ? " on" : ""), "aria-pressed": subsource === "github", onClick: () => selectSubsource("github") }, t("repo.subsource.github") + " (" + repos.length + ")"),
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "clawhub" ? " on" : ""), "aria-pressed": subsource === "clawhub", onClick: () => selectSubsource("clawhub") }, t("repo.subsource.clawhub")),
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "skillsh" ? " on" : ""), "aria-pressed": subsource === "skillsh", onClick: () => selectSubsource("skillsh") }, t("repo.subsource.skillsh"))
    );

    const filtersRow = subsource === "github" ? h("div", { className: "dssm-filters" },
        h("div", { className: "dssm-source-filter" }, select("repo.all", source, (value) => { setSource(value); }, repos.map((r) => [r.id, r.owner + "/" + r.name]))),
        h("div", { className: "dssm-status-filter" }, select("repo.states", status, (value) => { setStatus(value); setExpanded({}); }, ["available", "installed", "update", "conflict", "invalid"].map((s) => [s, t("repo." + s)]))),
        h(Input, { className: "dssm-search", allowClear: true, "aria-label": t("repo.search"), placeholder: t("repo.search"), value: query, onChange: (e: { target: { value: string } }) => { setQuery(e.target.value); setExpanded({}); } }),
        repositoryFilterActions()
      ) : subsource === "clawhub" ? h("div", { className: "dssm-filters dssm-catalog-filters" },
              !catalogQuery.trim() ? h("div", { className: "dssm-catalog-sort-filter" }, select("repo.subsource.popular", catalogSort, setCatalogSort, [["installs", t("repo.sort.installs")], ["name", t("repo.sort.name")]])) : null,
              !catalogQuery.trim() ? h("div", { className: "dssm-catalog-status-filter" }, select("repo.catalog.states", catalogStatus, setCatalogStatus, [["available", t("repo.available")], ["installed", t("repo.installed")]])) : null,
              h(Input, { className: "dssm-search", allowClear: true, maxLength: 100, "aria-label": t("repo.catalog.searchClawhub"), placeholder: t("repo.catalog.searchClawhub"), value: catalogQuery, onChange: (e: { target: { value: string } }) => updateClawHubQuery(e.target.value) })
            ) : subsource === "skillsh" ? h("div", { className: "dssm-filters dssm-catalog-filters dssm-skillsh-filters" },
              h("div", { className: "dssm-catalog-status-filter" }, select("repo.catalog.states", skillshStatus, setSkillshStatus, [["available", t("repo.catalog.uninstalled")], ["installed", t("repo.installed")]])),
              h(Input, { className: "dssm-search", allowClear: true, maxLength: 100, "aria-label": t("repo.catalog.searchSkillsh"), placeholder: t("repo.catalog.searchSkillsh"), value: skillshQuery, onChange: (e: { target: { value: string } }) => updateSkillshQuery(e.target.value) })
            ) : null;

    const bulkProgress = bulk && bulk.phase === 'running' ? h('div', { className: 'dssm-note', role: 'status', 'aria-live': 'polite' }, bulk.op === 'install' ? t('repo.installing') : bulk.op === 'uninstall' ? t('repo.uninstalling') : t('repo.bulk.replacing')) : null;
    const bulkEligible = {
      install: selection.installTargets.filter(item => canBulkInstallSkill(item.skill)).length,
      update: selection.copies.filter(item => item.copy.tracked && copyTarget(item.copy)).length,
      uninstall: selection.copies.filter(item => item.copy.canUninstall && copyTarget(item.copy)).length,
      rollback: selection.copies.filter(item => item.copy.canRollback && copyTarget(item.copy)).length,
    };
    const bulkDisabled = busy || (!!bulk && bulk.phase === 'running');
    const bulkBar = subsource === 'github' && selectionCount > 0 ? h('div', { className: 'dssm-bulk-bar', role: 'toolbar', 'aria-label': t('repo.bulk.toolbar') },
      h('span', { className: 'dssm-bulk-count' }, t('repo.bulk.selected', { count: selectionCount })),
      h('span', { className: 'dssm-bulk-count' }, t('repo.bulk.scope')),
      bulkEligible.install > 0 ? h(PrimitiveButton, { variant: 'outline', size: 'sm', disabled: bulkDisabled, onClick: () => openBulkInstall() }, t('repo.bulk.install', { count: bulkEligible.install })) : null,
      selection.copies.length ? h(PrimitiveButton, { variant: 'outline', size: 'sm', disabled: bulkDisabled || !bulkEligible.update, onClick: () => openBulkCopies('update') }, t('repo.bulk.update', { count: bulkEligible.update })) : null,
      selection.copies.length ? h(PrimitiveButton, { variant: 'outline', size: 'sm', disabled: bulkDisabled || !bulkEligible.uninstall, onClick: () => openBulkCopies('uninstall') }, t('repo.bulk.uninstall', { count: bulkEligible.uninstall })) : null,
      selection.copies.length ? h(PrimitiveButton, { variant: 'outline', size: 'sm', disabled: bulkDisabled || !bulkEligible.rollback, onClick: () => openBulkCopies('rollback') }, t('repo.bulk.rollback', { count: bulkEligible.rollback })) : null,
      h(PrimitiveButton, { variant: 'ghost', size: 'sm', disabled: busy, onClick: clearSelection }, t('repo.bulk.clear'))
    ) : null;

    const content = h("div", { key: "repositories", id: "dssm-scope-panel", role: "tabpanel", "aria-labelledby": "dssm-tab-repositories", className: "dssm-repo-panel", "aria-busy": busy || !!refreshing }, h("style", null, CSS + BULK_CSS + UPD_CSS),
      subsourceToolbar,
      subsource === "github" ? h("p", { className: "dssm-desc" }, t("repo.hint")) : subsource === "clawhub" && !catalogQuery.trim() ? h("p", { className: "dssm-desc" }, t("repo.subsource.catalogNote")) : null,
      filtersRow,
      subsource === "github" ? renderUpdatePanel() : subsource === "clawhub" ? renderClawHubUpdatePanel() : null,
      bulkBar,
      catalogUnknownIds.length ? h("div", { className: "dssm-note", role: "status" }, t("repo.catalog.unknownHint")) : null,
      catalogWarnings.map(warning => h("div", { key: warning.id, className: "dssm-feedback dssm-error", role: "alert" }, warning.id + " · " + message(warning))),
      feedbackNode, bulkProgress, !modal ? refreshProgress : null, busy && !refreshing ? h("div", { className: "dssm-note", role: "status" }, t("repo.loading")) : null,
      subsource === "github" ? (repos.length ? groups : h("div", { className: "dssm-empty" }, t("repo.empty"))) :
        subsource === "skillsh" ? skillshView : catalogQuery.trim() ? clawhubSearchView : catalogView,
      h("p", { className: "dssm-note" }, t("repo.footer")), dialog);
    const catalogDialog = modal && (modal.type === "catalog-review" || modal.type === "catalog-rollback")
      ? h(react.Fragment, null, h("style", null, CSS), dialog)
      : null;
    return { actions, content, catalogDialog, busy: busy || !!refreshing, focusSource: (origin: InstallSource, name: string) => { setSource(origin.id); setQuery(name); setStatus(""); setExpanded({ [origin.id]: true }); }, checkUpdates, openCatalogUpdate };
  };
}
