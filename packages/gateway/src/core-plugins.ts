import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  BUILTIN_MANIFESTS,
  BUILTIN_WORKSPACE_PROFILES,
} from '../../core-contracts/src/registry.generated.js';

export type CorePluginCategory = 'workspace' | 'manage' | 'system' | 'protocol';

export type TabContribution = {
  id: string;
  pageKey: string;
  group: 'workspace' | 'manage';
  label: string;
  order: number;
};

export type ThemeContribution = {
  id: string;
  name: string;
  mode: 'dark' | 'light';
  builtin?: boolean;
  tokens?: Record<string, string>;
};

export type CommandContribution = {
  id: string;
  title: string;
  section: string;
  pageKey?: string;
};

export type HookStage = 'pre-route' | 'pre-generate' | 'post-generate' | 'on-task-error';

export type HookHandler<T = any> = (ctx: T, next: () => Promise<T> | T) => Promise<T> | T;

export type PluginContext = {
  registerTab: (tab: TabContribution) => () => void;
  registerTheme: (theme: ThemeContribution) => () => void;
  registerCommand: (command: CommandContribution) => () => void;
  hook: <T = any>(stage: HookStage, handler: HookHandler<T>, order?: number) => () => void;
  onDispose: (fn: () => void) => () => void;
};

export type CorePluginConfigField =
  | { key: string; label: string; type: 'boolean'; default: boolean }
  | { key: string; label: string; type: 'number'; min: number; max: number; default: number };

type CoreConfig = Record<string, boolean | number>;

type CoreManifest = {
  id: string;
  dir: string;
  name: string;
  description: string;
  category: CorePluginCategory;
  pageKey?: string;
  featureKey?: string;
  defaultEnabled: boolean;
  disableImpact: string;
  configSchema: CorePluginConfigField[];
};

export type CorePluginDefinition = CoreManifest & { apply: (ctx: PluginContext) => void };
export type CorePluginState = CoreManifest & { enabled: boolean; physicalDir: string; config: CoreConfig };

export type WorkspaceProfile = {
  id: string;
  name: string;
  description: string;
  enabledIds: string[];
};

export type PluginKernel = {
  mount: (def: Pick<CorePluginDefinition, 'id' | 'apply'>) => void;
  unmount: (id: string) => boolean;
  isMounted: (id: string) => boolean;
  listTabs: () => TabContribution[];
  listThemes: () => ThemeContribution[];
  listCommands: () => CommandContribution[];
  runHook: <T>(stage: HookStage, payload: T) => Promise<T>;
  disposeAll: () => void;
};

type ScopedEntry<T> = {
  pluginId: string;
  value: T;
  order?: number;
};

type PluginScope = {
  id: string;
  disposers: Array<() => void>;
};

function makeIdempotent(fn: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
}

export function createPluginKernel(): PluginKernel {
  const scopes = new Map<string, PluginScope>();
  const tabs: Array<ScopedEntry<TabContribution>> = [];
  const themes: Array<ScopedEntry<ThemeContribution>> = [
    { pluginId: 'kernel', value: { id: 'dark', name: '暗夜深色', mode: 'dark', builtin: true } },
    { pluginId: 'kernel', value: { id: 'light', name: '瓷白浅色', mode: 'light', builtin: true } },
  ];
  const commands: Array<ScopedEntry<CommandContribution>> = [];
  const hooks = new Map<HookStage, Array<ScopedEntry<HookHandler<any>>>>([
    ['pre-route', []],
    ['pre-generate', []],
    ['post-generate', []],
    ['on-task-error', []],
  ]);

  function removeFromList<T>(list: T[], item: T) {
    const idx = list.indexOf(item);
    if (idx >= 0) list.splice(idx, 1);
  }

  function unmount(id: string): boolean {
    const scope = scopes.get(id);
    if (!scope) return false;
    scopes.delete(id);
    for (let i = scope.disposers.length - 1; i >= 0; i--) {
      try {
        scope.disposers[i]();
      } catch {
        // 保证其余清理回调继续执行，避免资源泄漏
      }
    }
    scope.disposers.length = 0;
    return true;
  }

  function mount(def: Pick<CorePluginDefinition, 'id' | 'apply'>): void {
    if (scopes.has(def.id)) {
      unmount(def.id);
    }
    const scope: PluginScope = { id: def.id, disposers: [] };
    scopes.set(def.id, scope);

    const ctx: PluginContext = {
      registerTab(tab) {
        const entry: ScopedEntry<TabContribution> = { pluginId: def.id, value: { ...tab } };
        tabs.push(entry);
        const dispose = makeIdempotent(() => removeFromList(tabs, entry));
        scope.disposers.push(dispose);
        return dispose;
      },
      registerTheme(theme) {
        const entry: ScopedEntry<ThemeContribution> = {
          pluginId: def.id,
          value: theme.tokens ? { ...theme, tokens: { ...theme.tokens } } : { ...theme },
        };
        themes.push(entry);
        const dispose = makeIdempotent(() => removeFromList(themes, entry));
        scope.disposers.push(dispose);
        return dispose;
      },
      registerCommand(command) {
        const entry: ScopedEntry<CommandContribution> = { pluginId: def.id, value: { ...command } };
        commands.push(entry);
        const dispose = makeIdempotent(() => removeFromList(commands, entry));
        scope.disposers.push(dispose);
        return dispose;
      },
      hook<T = any>(stage: HookStage, handler: HookHandler<T>, order = 0) {
        let bucket = hooks.get(stage);
        if (!bucket) {
          bucket = [];
          hooks.set(stage, bucket);
        }
        const entry: ScopedEntry<HookHandler<any>> = { pluginId: def.id, value: handler, order };
        bucket.push(entry);
        bucket.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const targetBucket = bucket;
        const dispose = makeIdempotent(() => removeFromList(targetBucket, entry));
        scope.disposers.push(dispose);
        return dispose;
      },
      onDispose(fn) {
        const dispose = makeIdempotent(fn);
        scope.disposers.push(dispose);
        return dispose;
      },
    };

    try {
      def.apply(ctx);
    } catch (error) {
      unmount(def.id);
      throw error;
    }
  }

  function isMounted(id: string): boolean {
    return scopes.has(id);
  }

  function listTabs(): TabContribution[] {
    return tabs.map((item) => ({ ...item.value })).sort((a, b) => a.order - b.order);
  }

  function listThemes(): ThemeContribution[] {
    return themes.map((item) =>
      item.value.tokens ? { ...item.value, tokens: { ...item.value.tokens } } : { ...item.value },
    );
  }

  function listCommands(): CommandContribution[] {
    return commands.map((item) => ({ ...item.value }));
  }

  async function runHook<T>(stage: HookStage, payload: T): Promise<T> {
    const stack = [...(hooks.get(stage) || [])];
    let current = payload;
    const dispatch = async (index: number): Promise<T> => {
      if (index >= stack.length) return current;
      const entry = stack[index];
      if (!hooks.get(stage)?.includes(entry)) return dispatch(index + 1);
      let nextCalled = false;
      const next = async (): Promise<T> => {
        if (nextCalled) throw new Error('Hook next() called multiple times');
        nextCalled = true;
        return dispatch(index + 1);
      };
      const result = await entry.value(current, next);
      if (result !== undefined) {
        current = result;
      }
      return current;
    };
    return dispatch(0);
  }

  function disposeAll(): void {
    const ids = [...scopes.keys()].reverse();
    for (const id of ids) {
      unmount(id);
    }
  }

  return {
    mount,
    unmount,
    isMounted,
    listTabs,
    listThemes,
    listCommands,
    runHook,
    disposeAll,
  };
}

const embedded: CoreManifest[] = BUILTIN_MANIFESTS.map((m) => ({
  id: m.id,
  dir: m.dir,
  name: m.name,
  description: m.description,
  category: m.category as CorePluginCategory,
  ...(m.pageKey ? { pageKey: m.pageKey } : {}),
  ...(m.featureKey ? { featureKey: m.featureKey } : {}),
  defaultEnabled: m.defaultEnabled,
  disableImpact: m.disableImpact || '',
  configSchema: m.configSchema.map((f) => ({ ...f })),
}));

const pluginsRoot = process.env.PRISMGATE_PLUGINS_DIR || path.resolve(__dirname, '../../plugins');

function loadManifest(def: CoreManifest): CoreManifest {
  try {
    const raw = JSON.parse(readFileSync(path.join(pluginsRoot, def.dir, 'plugin.json'), 'utf8'));
    // 磁盘清单可补充文案，插件身份、默认开关和配置约束由宿主定义。
    if (raw.id !== def.id || raw.dir !== def.dir) return def;
    const result = { ...def };
    for (const key of ['name', 'description', 'disableImpact'] as const) {
      if (typeof raw[key] === 'string' && raw[key].trim()) result[key] = raw[key];
    }
    return result;
  } catch {
    return def;
  }
}

export const CORE_PLUGINS: readonly CorePluginDefinition[] = embedded.map((fallback, index) => {
  const manifest = loadManifest(fallback);
  const { id, pageKey, name, category } = manifest;
  return {
    ...manifest,
    apply(ctx) {
      if (!pageKey) return;
      const group = category === 'workspace' ? 'workspace' : 'manage';
      const label = pageKey === 'overview' ? '概览' : name;
      ctx.registerTab({ id, pageKey, group, label, order: index * 10 });
      ctx.registerCommand({
        id: 'nav.' + pageKey,
        title: '打开' + label,
        section: group === 'workspace' ? '工作区' : '管理',
        pageKey,
      });
    },
  };
});

export const CORE_PLUGIN_IDS: ReadonlySet<string> = new Set(CORE_PLUGINS.map((p) => p.id));

export const WORKSPACE_PROFILES: readonly WorkspaceProfile[] = BUILTIN_WORKSPACE_PROFILES.map((p) => ({
  id: p.id,
  name: p.name,
  description: p.description,
  enabledIds: [...p.enabledIds],
}));

// 历史版本曾暴露但无实际读取方的配置键：界面已隐藏，但允许旧已保存配置平滑兼容不报错。
const LEGACY_IGNORED_CONFIG_KEYS: Readonly<Record<string, ReadonlySet<string>>> = {
  'core.playground': new Set(['defaultTimeoutSec']),
  'core.routes': new Set(['cooldownSeconds']),
  'core.tasks': new Set(['autoArchiveDays']),
  'core.analytics': new Set(['defaultDays']),
  'core.storage': new Set(['assetMaxGb']),
};

function validValue(field: CorePluginConfigField, value: unknown): value is boolean | number {
  return field.type === 'boolean'
    ? typeof value === 'boolean'
    : typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max;
}

export function resolveCorePluginConfig(def: CorePluginDefinition, saved: unknown): CoreConfig {
  const config: CoreConfig = {};
  for (const field of def.configSchema) {
    const value =
      saved && typeof saved === 'object' ? (saved as Record<string, unknown>)[field.key] : undefined;
    config[field.key] = validValue(field, value) ? value : field.default;
  }
  return config;
}

export function validateCorePluginConfig(def: CorePluginDefinition, input: unknown): CoreConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('内置插件配置必须为对象');
  const legacyKeys = LEGACY_IGNORED_CONFIG_KEYS[def.id];
  for (const [key, value] of Object.entries(input)) {
    const field = def.configSchema.find((f) => f.key === key);
    if (!field) {
      if (legacyKeys?.has(key)) continue;
      throw Error('未知配置项：' + key);
    }
    if (!validValue(field, value))
      throw Error(
        field.label +
          (field.type === 'boolean' ? '必须为布尔值' : `必须为 ${field.min} 至 ${field.max} 的整数`),
      );
  }
  return resolveCorePluginConfig(def, input);
}

export function resolveCorePluginStates(
  savedMap?: Record<string, boolean> | null,
  configMap?: Record<string, unknown> | null,
): CorePluginState[] {
  return CORE_PLUGINS.map((plugin) => {
    const { apply: _apply, ...manifest } = plugin;
    const saved = savedMap?.[plugin.id];
    return {
      ...manifest,
      physicalDir: plugin.dir,
      enabled: typeof saved === 'boolean' ? saved : plugin.defaultEnabled,
      config: resolveCorePluginConfig(plugin, configMap?.[plugin.id]),
    };
  });
}
