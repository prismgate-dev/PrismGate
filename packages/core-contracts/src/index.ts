export type CorePluginCategory = 'workspace' | 'manage' | 'protocol' | 'system' | 'theme';

export type CoreViewGroup = 'workspace' | 'manage';

export type CoreConfigField =
  | {
      key: string;
      label: string;
      type: 'boolean';
      default: boolean;
      description?: string;
    }
  | {
      key: string;
      label: string;
      type: 'number';
      default: number;
      min: number;
      max: number;
      description?: string;
    };

export type CoreConfig = Record<string, boolean | number>;

export type BuiltinViewMetadata = {
  title: string;
  index: number;
  glyph?: number;
  iconPath?: string;
  group?: CoreViewGroup;
  order?: number;
  aliases?: readonly string[];
  keywords?: readonly string[];
  commandTitle?: string;
  commandCategory?: string;
};

export type BuiltinModuleManifest = {
  id: string;
  dir: string;
  name: string;
  description: string;
  category: CorePluginCategory;
  pageKey?: string;
  featureKey?: string;
  defaultEnabled: boolean;
  disableImpact?: string;
  configSchema: readonly CoreConfigField[];
  view?: BuiltinViewMetadata;
};

export type BuiltinActionDef<I = Record<string, unknown>, O = unknown> = {
  kind: 'query' | 'mutation';
  /** 过渡期兼容旧管理 RPC 名称（例如 mcpConfig、linkAgentSkill） */
  legacyNames?: readonly string[];
  /** 模块停用时是否仍允许调用（如查询现状或安全卸载清理） */
  allowWhenDisabled?: boolean;
  /** 同一资源写操作串行化分组 key（可选） */
  queueKey?: (input: I) => string;
  run: (input: I) => Promise<O> | O;
};

export type BuiltinReadonlyRoute = {
  method: 'GET';
  path: string;
  auth: 'subkey-readonly';
  handler: () => Promise<unknown> | unknown;
};

export type ManagedKeyCapability = {
  readExistingPath: () => string | null;
  ensure: (forceRotate?: boolean) => Promise<string>;
};

export type RevealResourceKind = 'file' | 'dir';

export type RevealResourceEntry = {
  moduleId: string;
  targetPath: string;
  kind: RevealResourceKind;
  showItemInFolder: boolean;
  expiresAt: number;
};

export type RevealHandleCapability = {
  register: (
    targetPath: string,
    opts?: { kind?: RevealResourceKind; showItemInFolder?: boolean },
  ) => string;
};

export type BuiltinStateChangeReason = 'toggle' | 'config' | 'profile';

export type BuiltinStateChange = {
  reason: BuiltinStateChangeReason;
  enabled: boolean;
  config: CoreConfig;
};

export type BuiltinModuleContext = {
  readonly id: string;
  readonly home: string;
  readonly runtimeDir: string;
  readonly nodePath: string;
  getApiPort: () => number;
  isEnabled: () => boolean;
  getConfig: () => CoreConfig;
  managedKey: ManagedKeyCapability;
  reveal: RevealHandleCapability;
  registerAction: <I = Record<string, unknown>, O = unknown>(
    name: string,
    def: BuiltinActionDef<I, O>,
  ) => void;
  registerReadonlyRoute: (route: BuiltinReadonlyRoute) => void;
};

export type BuiltinBackendModule = {
  readonly id: string;
  activate: (ctx: BuiltinModuleContext) => void;
  onStateChanged?: (ctx: BuiltinModuleContext, change: BuiltinStateChange) => Promise<void> | void;
};

export type BuiltinWorkbenchSnapshot = {
  readonly online: boolean;
  readonly options: readonly any[];
  readonly products: readonly any[];
  readonly installed: readonly any[];
};

export type BuiltinMediaPreviewRequest = {
  url: string;
  kind: 'image' | 'audio' | 'video';
  taskId?: string;
};

export type BuiltinViewContext = {
  readonly moduleId: string;
  readonly pageKey: string;
  readonly apiPort: number;
  readonly loading: boolean;
  readonly enabled: boolean;
  readonly revision: number;
  readonly workbench: BuiltinWorkbenchSnapshot;
  invoke: <T = any>(action: string, input?: Record<string, unknown>) => Promise<T>;
  reveal: (token: string) => Promise<void>;
  notify: (message: string) => void;
  reportError: (message: string) => void;
  copyText: (text: string, msg?: string) => void;
  openConfig: () => void;
  enableSelf: () => Promise<void>;
  navigate: (pageKey: string) => void;
  openUrl: (url: string) => Promise<void>;
  fetchMediaPreview: (args: BuiltinMediaPreviewRequest) => Promise<any>;
  runModelTest: (args: { product: string; model: string; prompt: string }) => Promise<any>;
  onApiPortChange: (port: number) => void;
  runBusy: <T>(fn: () => Promise<T>, key?: string) => Promise<T | undefined>;
};
