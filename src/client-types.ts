import type { ClawHubPage, ClawHubSearchResponse } from './clawhub-catalog.js';
import type * as React from 'react';
import type { createRepositoryManager } from './repositories.js';
import type { state, skillDetail, createSkill, listTrash, listWorkspaces, workspaceSkills, addCustomSources, updateCustomSource, removeCustomSource, scanCustomSourceCandidates } from './core.js';
import type { ImportResult } from './types.js';
export type Translate = (key: string, params?: object) => string;
type Success<T> = T extends {
    error: string;
} ? never : T;
export type ManagerSnapshot = Awaited<ReturnType<typeof state>>;
export type Detail = Success<Awaited<ReturnType<typeof skillDetail>>>;
export type TrashItem = Awaited<ReturnType<typeof listTrash>>[number];
type Manager = ReturnType<typeof createRepositoryManager>;
export type RepositoryRoutes = {
    [K in keyof Manager as K extends 'sources' | 'catalogSources' | 'list' | 'restoreTrash' | 'rememberCatalogInstall' | 'forgetCatalogInstall' | 'installCatalog' | 'previewCatalogUpdate' | 'updateCatalog' | 'confirmCatalogVersion' | 'rollbackCatalog' | 'trashSkill' | 'permanentlyDeleteTrash' ? never : `/repositories/${K}`]: Awaited<ReturnType<Manager[K]>>;
};
export type ClawHubUpdateItem = {
    id: string;
    name: string;
    installedRoot: import('./types.js').RepositoryRoot;
    installedWorkspace?: string;
    currentVersion: string | null;
    latestVersion: string | null;
    changelog?: string;
    localModified?: boolean;
    canRollback: boolean;
    status: 'update' | 'current' | 'unknown' | 'error';
    error?: string;
    code?: string;
};
export type ClawHubPreviewResult = {
    token: string;
    fromVersion: string | null;
    toVersion: string | null;
    localModified: boolean;
    hasBaseline?: boolean;
    canMarkCurrent?: boolean;
    changes: { path: string; kind: string }[];
    rollback: boolean;
    changelog?: string;
};
type SkillsShSearchPath = `/skills-sh/search?q=${string}`;
type SkillsShSearchResult = { skills: { id: string; source: string; skillId: string; name: string; installs?: number }[] };
export type ApiRoutes = RepositoryRoutes & Record<SkillsShSearchPath, SkillsShSearchResult> & Record<`/clawhub/list?${string}`, ClawHubPage> & Record<`/clawhub/search?${string}`, ClawHubSearchResponse> & {
    '/repositories': Awaited<ReturnType<Manager['list']>>;
    '/state': ManagerSnapshot;
    '/workspaces': { items: Awaited<ReturnType<typeof listWorkspaces>> };
    '/workspace-skills': Success<Awaited<ReturnType<typeof workspaceSkills>>>;
    '/import': ImportResult;
    '/catalog/detail': { name: string; description: string; body: string; origin: string; descriptionTokens?: number; bodyTokens?: number };
    '/catalog/install': { name: string; root: string; version?: string };
    '/catalog/check-updates': { items: ClawHubUpdateItem[] };
    '/catalog/preview-update': ClawHubPreviewResult;
    '/catalog/update': { name: string; version: string | null };
    '/catalog/confirm-version': { name: string; version: string | null; canRollback: boolean };
    '/catalog/rollback': { name: string; version: string | null };
    '/detail': Detail;
    '/root-path': { ok: true; root: { key: string; path: string; defaultPath?: string } };
    '/custom-source-add': Success<Awaited<ReturnType<typeof addCustomSources>>>;
    '/custom-source-update': Success<Awaited<ReturnType<typeof updateCustomSource>>>;
    '/custom-source-remove': Success<Awaited<ReturnType<typeof removeCustomSource>>>;
    '/custom-source-scan': Success<Awaited<ReturnType<typeof scanCustomSourceCandidates>>>;
    '/create': Success<Awaited<ReturnType<typeof createSkill>>>;
    '/upload': ImportResult;
    '/delete': unknown;
    '/trash-restore': unknown;
    '/trash-delete': unknown;
    '/enable': unknown;
    '/disable': unknown;
    '/source-enable': unknown;
    '/source-disable': unknown;
    '/category-create': unknown;
    '/category-rename': unknown;
    '/category-delete': unknown;
    '/category-assign': unknown;
    '/category-move': unknown;
    '/category-reorder': unknown;
    '/category-enable': unknown;
    '/category-disable': unknown;
    '/skill-note': unknown;
    '/sidebar-entry': { enabled: boolean };
};
export type ApiCall = <K extends keyof ApiRoutes>(path: K, options?: RequestInit) => Promise<ApiRoutes[K]>;
export interface ModalProps {
    title: string;
    closeLabel: string;
    onClose: () => void;
    description?: string;
    footer?: React.ReactNode;
    children?: React.ReactNode;
    className?: string;
    contentClassName?: string;
}
export interface SourceSelectOption {
    value?: string;
    label?: React.ReactNode;
    disabled?: boolean;
    danger?: boolean;
    type?: "label" | "separator";
}

export interface SourceSelectProps {
    value?: string;
    values?: readonly string[];
    label: string;
    text?: React.ReactNode;
    ariaLabel?: string;
    disabled?: boolean;
    action?: boolean;
    icon?: React.ReactNode;
    options: SourceSelectOption[];
    onChange: (value: string) => void;
}
export interface SessionSnapshot {
    ids?: string[];
    byId?: Record<string, {
        retainedBy?: {
            mainView?: unknown;
        };
    }>;
}
export interface SectionProps {
    t: Translate;
    useSessions?: (selector: (snapshot?: SessionSnapshot) => string | undefined) => string | undefined;
}
export interface Filters {
    query: string;
    source: string;
    status: string;
    /** "" = 按来源目录（默认）；"repo" = 按来源仓库分组。旧存档没有该字段时按默认处理。 */
    group?: string;
}
export interface ViewProps extends SectionProps {
    sessionId?: string;
    scope: string;
    setScope: React.Dispatch<React.SetStateAction<string>>;
    savedFilters: Record<string, Filters>;
    setSavedFilters: React.Dispatch<React.SetStateAction<Record<string, Filters>>>;
    expanded: Record<string, boolean>;
    setExpanded: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
}
export interface WorkspaceDirectoryPicker {
    pickDirectory: () => Promise<string | null>;
}
export interface ClientContext {
    effect: (effect: () => void | (() => void), label?: string) => unknown;
    /** Cordis 的可选服务注入：工作区 UI 缺席时插件照常加载，只保留手动输入路径。 */
    inject?: (deps: string[], callback: (ctx: ClientContext & { uiWorkspace?: WorkspaceDirectoryPicker }) => void) => unknown;
    uiWorkspace?: WorkspaceDirectoryPicker;
    locale: {
        register: (namespace: string, dictionary: Record<string, Record<string, string>>) => () => void;
        bind: (namespace: string) => Translate;
        /** Public LocaleRuntime snapshot: already resolves locale.preference. */
        getLocale?: () => { active: string };
        getSnapshot?: () => { active: string };
        snapshot?: { active: string };
    };
    slots: {
        inject: (name: string, factory: () => unknown) => unknown;
        register: (options: Record<string, unknown>, component: (...args: any[]) => any) => unknown;
    };
}
interface Require {
    (id: 'react'): typeof React;
    (id: 'react-dom'): unknown;
    (id: 'react-dom/client'): unknown;
    (id: 'react/jsx-runtime'): unknown;
}
declare global {
    interface Window {
        __ModuleLoader__: {
            load: (module: {
                id: string;
                factory: (require: Require) => Record<string, unknown>;
            }) => void;
        };
    }
}
/** 文件夹选择器的非标准属性由 Chromium/DSH 提供。 */
declare module 'react' {
    interface InputHTMLAttributes<T> {
        webkitdirectory?: string;
        directory?: string;
    }
}
