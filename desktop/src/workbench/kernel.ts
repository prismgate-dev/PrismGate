import {
  BUILTIN_MANIFESTS,
  BUILTIN_VIEW_ENTRIES,
  BUILTIN_WORKSPACE_PROFILES,
} from '@prismgate/core-contracts/registry.generated.js';

export type CorePluginCategory = 'workspace' | 'manage' | 'protocol' | 'system' | 'theme';

export type CorePluginItem = {
  id: string;
  name: string;
  description: string;
  category: CorePluginCategory;
  pageKey?: string;
  featureKey?: string;
  enabled: boolean;
  defaultEnabled: boolean;
  disableImpact?: string;
  configSchema?: any[];
  config?: Record<string, any>;
};

export type WorkspaceProfile = {
  id: string;
  name: string;
  description: string;
  enabledIds: string[];
};

export const CORE_PLUGIN_CATEGORY_LABELS: Record<CorePluginCategory, string> = {
  workspace: '工作区页面',
  manage: '管理页面',
  protocol: '协议扩展',
  system: '系统能力',
  theme: '外观主题',
};

export const ALWAYS_ON_PAGE_KEYS = new Set<string>(['plugins', 'settings']);

export type CoreViewGroup = 'workspace' | 'manage';

export type CoreViewDescriptor = {
  pageKey: string;
  index: number;
  title: string;
  glyph: number;
  group: CoreViewGroup;
  aliases?: readonly string[];
};

const SHELL_VIEW_DESCRIPTORS: readonly (CoreViewDescriptor & { order: number })[] = [
  { pageKey: 'plugins', index: 1, title: '插件', glyph: 0, group: 'workspace', order: 10 },
  { pageKey: 'settings', index: 6, title: '设置', glyph: 3, group: 'manage', order: 30 },
];

/**
 * 核心视图声明表：语义化 pageKey 与宿主数字索引的唯一对照源。
 * 内置模块视图由 `packages/core-contracts/src/registry.generated.ts` 统一注入，
 * 宿主仅补充常驻壳页面（插件 / 设置）。
 */
export const CORE_VIEW_REGISTRY: readonly CoreViewDescriptor[] = [
  ...BUILTIN_VIEW_ENTRIES.map((v) => ({
    pageKey: v.pageKey,
    index: v.index,
    title: v.title,
    glyph: v.glyph,
    group: v.group,
    ...(v.aliases ? { aliases: v.aliases } : {}),
  })),
  ...SHELL_VIEW_DESCRIPTORS.map(({ order: _o, ...rest }) => rest),
].sort((a, b) => a.index - b.index);

const VIEW_ORDER_MAP = new Map<string, number>([
  ...BUILTIN_VIEW_ENTRIES.map((v) => [v.pageKey, v.order] as const),
  ...SHELL_VIEW_DESCRIPTORS.map((v) => [v.pageKey, v.order] as const),
]);

const PAGE_KEY_ALIASES: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const view of CORE_VIEW_REGISTRY) {
    map[view.pageKey] = view.pageKey;
    for (const alias of view.aliases || []) map[alias] = view.pageKey;
  }
  return map;
})();

export function canonicalizePageKey(pageKey: string): string {
  const raw = String(pageKey || '').trim();
  return PAGE_KEY_ALIASES[raw] || raw;
}

export function resolvePageKeyByIndex(index: number): string | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return CORE_VIEW_REGISTRY.find((view) => view.index === index)?.pageKey;
}

export function resolveIndexByPageKey(pageKey: string): number {
  const canonical = canonicalizePageKey(pageKey);
  const found = CORE_VIEW_REGISTRY.find((view) => view.pageKey === canonical);
  return found ? found.index : -1;
}

export function resolveCoreView(pageKey: string): CoreViewDescriptor | undefined {
  const canonical = canonicalizePageKey(pageKey);
  return CORE_VIEW_REGISTRY.find((view) => view.pageKey === canonical);
}

export function listCoreViewsByGroup(group: CoreViewGroup): CoreViewDescriptor[] {
  return CORE_VIEW_REGISTRY.filter((view) => view.group === group).sort(
    (a, b) => (VIEW_ORDER_MAP.get(a.pageKey) ?? 999) - (VIEW_ORDER_MAP.get(b.pageKey) ?? 999),
  );
}

/**
 * 页面 Key 到内置核心插件 ID 的映射（由构建期单一注册表自动派生）。
 */
export const PAGE_TO_CORE_PLUGIN: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const entry of BUILTIN_VIEW_ENTRIES) {
    map[entry.pageKey] = entry.moduleId;
    for (const alias of entry.aliases || []) {
      map[alias] = entry.moduleId;
    }
  }
  return map;
})();

/**
 * 前端内置插件元信息兜底常量（由单一事实源 `BUILTIN_MANIFESTS` 派生）。
 * 仅在后端 `catalog.corePlugins` 尚未返回（`undefined`）时兜底。
 */
export const DEFAULT_CORE_PLUGINS: CorePluginItem[] = BUILTIN_MANIFESTS.map((m) => ({
  id: m.id,
  name: m.name,
  description: m.description,
  category: m.category,
  ...(m.pageKey ? { pageKey: m.pageKey } : {}),
  ...(m.featureKey ? { featureKey: m.featureKey } : {}),
  ...(m.disableImpact ? { disableImpact: m.disableImpact } : {}),
  configSchema: [...m.configSchema],
  enabled: m.defaultEnabled,
  defaultEnabled: m.defaultEnabled,
}));

export const DEFAULT_WORKSPACE_PROFILES: WorkspaceProfile[] = BUILTIN_WORKSPACE_PROFILES.map((p) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  enabledIds: [...p.enabledIds],
}));

export function resolveCorePlugins(corePlugins?: CorePluginItem[]): CorePluginItem[] {
  if (corePlugins === undefined) {
    return DEFAULT_CORE_PLUGINS;
  }
  if (!Array.isArray(corePlugins)) {
    return DEFAULT_CORE_PLUGINS;
  }
  return corePlugins;
}

export function resolveWorkspaceProfiles(workspaceProfiles?: WorkspaceProfile[]): WorkspaceProfile[] {
  if (!Array.isArray(workspaceProfiles) || workspaceProfiles.length === 0) {
    return DEFAULT_WORKSPACE_PROFILES;
  }
  return workspaceProfiles;
}

export type WorkbenchState = {
  corePlugins: CorePluginItem[];
  isCoreEnabled: (id: string) => boolean;
  isPageEnabled: (pageKey: string) => boolean;
  enabledPageKeys: Set<string>;
  activeProfileId: (workspaceProfiles?: WorkspaceProfile[]) => string | null;
};

export function resolveWorkbenchState(corePlugins?: CorePluginItem[]): WorkbenchState {
  const catalogLoaded = Array.isArray(corePlugins);
  const list = resolveCorePlugins(corePlugins);
  const byId = new Map<string, CorePluginItem>();
  for (const item of list) {
    if (item?.id) byId.set(item.id, item);
  }

  const isCoreEnabled = (id: string): boolean => {
    const found = byId.get(id);
    if (!found) return !catalogLoaded;
    return found.enabled !== false;
  };

  const isPageEnabled = (pageKey: string): boolean => {
    const canonical = canonicalizePageKey(pageKey);
    if (ALWAYS_ON_PAGE_KEYS.has(canonical)) return true;
    const mappedId = PAGE_TO_CORE_PLUGIN[canonical] || PAGE_TO_CORE_PLUGIN[pageKey];
    if (!mappedId) return true;
    return isCoreEnabled(mappedId);
  };

  const enabledPageKeys = new Set<string>(ALWAYS_ON_PAGE_KEYS);
  for (const pageKey of Object.keys(PAGE_TO_CORE_PLUGIN)) {
    if (isPageEnabled(pageKey)) enabledPageKeys.add(pageKey);
  }
  for (const item of list) {
    if (item.pageKey && item.enabled !== false) {
      enabledPageKeys.add(item.pageKey);
    }
  }

  const enabledIdsSet = new Set<string>(
    list.filter((item) => item.enabled !== false).map((item) => item.id),
  );

  const activeProfileId = (workspaceProfiles?: WorkspaceProfile[]): string | null => {
    const profiles = resolveWorkspaceProfiles(workspaceProfiles);
    for (const profile of profiles) {
      const target = new Set<string>(Array.isArray(profile.enabledIds) ? profile.enabledIds : []);
      if (target.size !== enabledIdsSet.size) continue;
      let exact = true;
      for (const id of target) {
        if (!enabledIdsSet.has(id)) {
          exact = false;
          break;
        }
      }
      if (exact) return profile.id;
    }
    return null;
  };

  return {
    corePlugins: list,
    isCoreEnabled,
    isPageEnabled,
    enabledPageKeys,
    activeProfileId,
  };
}
