import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type {
  BuiltinActionDef,
  BuiltinBackendModule,
  BuiltinModuleContext,
  BuiltinReadonlyRoute,
  BuiltinStateChange,
  CoreConfig,
  ManagedKeyCapability,
  RevealResourceEntry,
} from '@prismgate/core-contracts';

const REVEAL_TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_REVEAL_TOKENS = 512;

type RegisteredAction = {
  moduleId: string;
  actionName: string;
  def: BuiltinActionDef<any, any>;
};

export type BuiltinRuntimeHost = {
  home: string;
  runtimeDir: string;
  nodePath: string;
  getApiPort: () => number;
  isModuleEnabled: (id: string) => boolean;
  getModuleConfig: (id: string) => CoreConfig;
  managedKey: ManagedKeyCapability;
  now?: () => number;
};

export type BuiltinRuntime = {
  invoke: (moduleId: string, action: string, input?: Record<string, unknown>) => Promise<unknown>;
  hasLegacyAction: (legacyName: string) => boolean;
  invokeLegacy: (legacyName: string, input?: Record<string, unknown>) => Promise<unknown>;
  notifyStateChanged: (moduleId: string, change: BuiltinStateChange) => Promise<void>;
  resolveRevealToken: (token: string) => RevealResourceEntry | null;
  getReadonlyRoutes: () => readonly BuiltinReadonlyRoute[];
};

export function createBuiltinRuntime(
  modules: readonly BuiltinBackendModule[],
  host: BuiltinRuntimeHost,
): BuiltinRuntime {
  const getNow = host.now ?? Date.now;
  const actionsByKey = new Map<string, RegisteredAction>();
  const legacyActionMap = new Map<string, RegisteredAction>();
  const modulesById = new Map<string, { mod: BuiltinBackendModule; ctx: BuiltinModuleContext }>();
  const readonlyRoutes: BuiltinReadonlyRoute[] = [];
  const revealTokens = new Map<string, RevealResourceEntry>();
  const mutationQueues = new Map<string, Promise<unknown>>();

  const pruneRevealTokens = (now: number) => {
    for (const [token, entry] of revealTokens) {
      if (entry.expiresAt <= now) revealTokens.delete(token);
    }
    while (revealTokens.size > MAX_REVEAL_TOKENS) {
      const oldest = revealTokens.keys().next().value;
      if (!oldest) break;
      revealTokens.delete(oldest);
    }
  };

  const registerReveal = (
    moduleId: string,
    targetPath: string,
    opts?: { kind?: 'file' | 'dir'; showItemInFolder?: boolean },
  ): string => {
    const raw = String(targetPath || '').trim();
    if (!raw || !path.isAbsolute(raw) || /^(\\\\|\/\/)/.test(raw)) {
      throw Error('无效的受控资源路径');
    }
    const now = getNow();
    pruneRevealTokens(now);
    const token = randomBytes(18).toString('hex');
    revealTokens.set(token, {
      moduleId,
      targetPath: path.resolve(raw),
      kind: opts?.kind ?? 'dir',
      showItemInFolder: opts?.showItemInFolder === true,
      expiresAt: now + REVEAL_TOKEN_TTL_MS,
    });
    return token;
  };

  for (const mod of modules) {
    if (modulesById.has(mod.id)) {
      throw Error(`重复注册内置模块：${mod.id}`);
    }
    const ctx: BuiltinModuleContext = {
      id: mod.id,
      home: host.home,
      runtimeDir: host.runtimeDir,
      nodePath: host.nodePath,
      getApiPort: host.getApiPort,
      isEnabled: () => host.isModuleEnabled(mod.id),
      getConfig: () => host.getModuleConfig(mod.id),
      managedKey: host.managedKey,
      reveal: {
        register: (targetPath, opts) => registerReveal(mod.id, targetPath, opts),
      },
      registerAction: (name, def) => {
        const key = `${mod.id}:${name}`;
        if (actionsByKey.has(key)) throw Error(`重复注册内置模块动作：${key}`);
        const record: RegisteredAction = { moduleId: mod.id, actionName: name, def };
        actionsByKey.set(key, record);
        for (const legacy of def.legacyNames || []) {
          if (legacyActionMap.has(legacy)) throw Error(`重复注册兼容动作名：${legacy}`);
          legacyActionMap.set(legacy, record);
        }
      },
      registerReadonlyRoute: (route) => {
        if (route.method !== 'GET' || route.auth !== 'subkey-readonly') {
          throw Error(`内置模块只允许注册只读回环路由：${route.path}`);
        }
        if (readonlyRoutes.some((r) => r.path === route.path)) {
          throw Error(`重复注册内置模块路由：${route.path}`);
        }
        readonlyRoutes.push(route);
      },
    };
    modulesById.set(mod.id, { mod, ctx });
    mod.activate(ctx);
  }

  const executeRecord = async (
    record: RegisteredAction,
    input: Record<string, unknown>,
  ): Promise<unknown> => {
    const assertAllowed = () => {
      const enabled = host.isModuleEnabled(record.moduleId);
      if (!enabled && !record.def.allowWhenDisabled) {
        throw Error(`内置模块 ${record.moduleId} 已停用，请先在插件中心启用后再执行此操作`);
      }
    };
    assertAllowed();
    const runTask = () => {
      assertAllowed();
      return Promise.resolve(record.def.run(input));
    };
    if (record.def.kind !== 'mutation') {
      return runTask();
    }
    const queueId = `${record.moduleId}:${record.def.queueKey ? record.def.queueKey(input) : 'default'}`;
    const prev = mutationQueues.get(queueId) || Promise.resolve();
    const next = prev.catch(() => undefined).then(runTask);
    mutationQueues.set(queueId, next);
    try {
      return await next;
    } finally {
      if (mutationQueues.get(queueId) === next) {
        mutationQueues.delete(queueId);
      }
    }
  };

  return {
    async invoke(moduleId, action, input = {}) {
      const id = String(moduleId || '').trim();
      const act = String(action || '').trim();
      const record = actionsByKey.get(`${id}:${act}`);
      if (!record) throw Error(`未知的内置模块动作：${id}.${act}`);
      return executeRecord(record, input && typeof input === 'object' ? input : {});
    },
    hasLegacyAction(legacyName) {
      return legacyActionMap.has(legacyName);
    },
    async invokeLegacy(legacyName, input = {}) {
      const record = legacyActionMap.get(legacyName);
      if (!record) throw Error(`未知的内置模块动作：${legacyName}`);
      return executeRecord(record, input && typeof input === 'object' ? input : {});
    },
    async notifyStateChanged(moduleId, change) {
      const entry = modulesById.get(moduleId);
      if (!entry?.mod.onStateChanged) return;
      await entry.mod.onStateChanged(entry.ctx, change);
    },
    resolveRevealToken(token) {
      const key = String(token || '').trim();
      if (!key) return null;
      const entry = revealTokens.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= getNow()) {
        revealTokens.delete(key);
        return null;
      }
      return entry;
    },
    getReadonlyRoutes() {
      return readonlyRoutes;
    },
  };
}
