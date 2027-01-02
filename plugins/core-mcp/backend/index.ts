import path from 'node:path';
import type {
  BuiltinBackendModule,
  BuiltinModuleContext,
} from '@prismgate/core-contracts';
import {
  buildSkillBundleInfo,
  linkAgentSkill,
  linkAllDetectedSkills,
  refreshOutdatedSkillCopies,
  removeAgentMcp,
  resolveDefaultLibraryRoot,
  syncAgentMcp,
  syncAllDetectedMcp,
  unlinkAgentSkill,
} from './agent-skills.js';
import { filterMcpTools, resolveMcpPolicy } from './policy.js';

type TargetArgs = { targetId?: unknown };

function readTargetId(input: TargetArgs): string {
  return typeof input?.targetId === 'string' ? input.targetId.trim() : '';
}

function attachRevealTokens(ctx: BuiltinModuleContext, bundle: ReturnType<typeof buildSkillBundleInfo>) {
  const libraryRevealToken = bundle.library?.root
    ? ctx.reveal.register(bundle.library.root, { kind: 'dir', showItemInFolder: false })
    : null;
  const agents = (bundle.agents || []).map((agent) => {
    const installDir = agent.skill?.installDir;
    const revealToken =
      installDir && agent.skill?.supported
        ? ctx.reveal.register(path.join(installDir, 'SKILL.md'), {
            kind: 'file',
            showItemInFolder: true,
          })
        : null;
    return {
      ...agent,
      skill: {
        ...agent.skill,
        revealToken,
      },
    };
  });
  return {
    ...bundle,
    library: bundle.library
      ? {
          ...bundle.library,
          revealToken: libraryRevealToken,
        }
      : undefined,
    agents,
  };
}

function loadToolCatalog(): Array<{ name: string; title?: string; description?: string; category?: string }> {
  return require('../shared/mcp-tools.json');
}

export const mcpBackendModule: BuiltinBackendModule = {
  id: 'core.mcp',

  activate(ctx) {
    const entryPath = path.resolve(ctx.runtimeDir, 'mcp.mjs');
    const libraryRoot = resolveDefaultLibraryRoot(ctx.home);

    const buildInfo = (apiKeyFile: string | null) => {
      const apiPort = ctx.getApiPort();
      const baseUrl = apiPort > 0 ? `http://127.0.0.1:${apiPort}` : 'http://127.0.0.1:18998';
      const bundle = buildSkillBundleInfo({
        libraryRoot,
        baseUrl,
        entryPath,
        nodePath: ctx.nodePath,
        enabled: ctx.isEnabled(),
        config: ctx.getConfig(),
        apiKeyFile: apiKeyFile ?? undefined,
      });
      return attachRevealTokens(ctx, bundle);
    };

    const requireReadyPort = (actionLabel: string): string => {
      const apiPort = ctx.getApiPort();
      if (apiPort <= 0) throw Error(`本机网关端口未就绪，暂无法${actionLabel}`);
      return `http://127.0.0.1:${apiPort}`;
    };

    ctx.registerReadonlyRoute({
      method: 'GET',
      path: '/api/v1-gateway/mcp-policy',
      auth: 'subkey-readonly',
      handler: () => resolveMcpPolicy(ctx.isEnabled(), ctx.getConfig()),
    });

    ctx.registerAction('inspect', {
      kind: 'query',
      legacyNames: ['mcpConfig'],
      allowWhenDisabled: true,
      run: async () => {
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const allTools = loadToolCatalog();
        const policy = resolveMcpPolicy(enabled, config);
        const tools = filterMcpTools(allTools, policy);
        const apiPort = ctx.getApiPort();
        const portReady = apiPort > 0;
        const baseUrl = portReady ? `http://127.0.0.1:${apiPort}` : '';
        const apiKeyFile = ctx.managedKey.readExistingPath();
        return {
          enabled,
          apiPort,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          config,
          policy,
          tools,
          toolCatalog: allTools,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction('rotateKey', {
      kind: 'mutation',
      legacyNames: ['rotateAgentKey'],
      queueKey: () => 'mcp-write',
      run: async () => {
        const baseUrl = requireReadyPort('轮换子密钥');
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const apiKeyFile = await ctx.managedKey.ensure(true);
        refreshOutdatedSkillCopies({
          libraryRoot,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          enabled,
          config,
          apiKeyFile,
        });
        return {
          rotated: true,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction<TargetArgs>('linkSkill', {
      kind: 'mutation',
      legacyNames: ['linkAgentSkill', 'installAgentSkill'],
      queueKey: () => 'mcp-write',
      run: async (input) => {
        const baseUrl = requireReadyPort('接入 Agent Skill');
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const targetId = readTargetId(input);
        const apiKeyFile = await ctx.managedKey.ensure(false);
        const result = linkAgentSkill({
          targetId: targetId as any,
          libraryRoot,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          enabled,
          config,
          apiKeyFile,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction<TargetArgs>('unlinkSkill', {
      kind: 'mutation',
      legacyNames: ['unlinkAgentSkill', 'uninstallAgentSkill'],
      allowWhenDisabled: true,
      queueKey: () => 'mcp-write',
      run: async (input) => {
        const targetId = readTargetId(input);
        const apiKeyFile = ctx.managedKey.readExistingPath();
        const result = unlinkAgentSkill({
          targetId: targetId as any,
          libraryRoot,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction('linkAllSkills', {
      kind: 'mutation',
      legacyNames: ['linkAllDetectedSkills'],
      queueKey: () => 'mcp-write',
      run: async () => {
        const baseUrl = requireReadyPort('批量接入 Agent Skill');
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const apiKeyFile = await ctx.managedKey.ensure(false);
        const result = linkAllDetectedSkills({
          libraryRoot,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          enabled,
          config,
          apiKeyFile,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction('syncAllMcp', {
      kind: 'mutation',
      legacyNames: ['syncAllDetectedMcp'],
      queueKey: () => 'mcp-write',
      run: async () => {
        const baseUrl = requireReadyPort('批量同步 MCP 配置');
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const apiKeyFile = await ctx.managedKey.ensure(false);
        const result = syncAllDetectedMcp({
          libraryRoot,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          enabled,
          config,
          apiKeyFile,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction<TargetArgs>('syncMcp', {
      kind: 'mutation',
      legacyNames: ['syncAgentMcp'],
      queueKey: () => 'mcp-write',
      run: async (input) => {
        const baseUrl = requireReadyPort('写入 MCP 配置');
        const config = ctx.getConfig();
        const enabled = ctx.isEnabled();
        const targetId = readTargetId(input);
        const apiKeyFile = await ctx.managedKey.ensure(false);
        const result = syncAgentMcp({
          targetId: targetId as any,
          libraryRoot,
          baseUrl,
          entryPath,
          nodePath: ctx.nodePath,
          enabled,
          config,
          apiKeyFile,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });

    ctx.registerAction<TargetArgs>('removeMcp', {
      kind: 'mutation',
      legacyNames: ['removeAgentMcp'],
      allowWhenDisabled: true,
      queueKey: () => 'mcp-write',
      run: async (input) => {
        const targetId = readTargetId(input);
        const apiKeyFile = ctx.managedKey.readExistingPath();
        const result = removeAgentMcp({
          targetId: targetId as any,
        });
        return {
          ...result,
          skill: buildInfo(apiKeyFile),
        };
      },
    });
  },

  onStateChanged(ctx, change) {
    const apiPort = ctx.getApiPort();
    if (apiPort <= 0) return;
    try {
      const apiKeyFile = ctx.managedKey.readExistingPath();
      refreshOutdatedSkillCopies({
        libraryRoot: resolveDefaultLibraryRoot(ctx.home),
        baseUrl: `http://127.0.0.1:${apiPort}`,
        entryPath: path.resolve(ctx.runtimeDir, 'mcp.mjs'),
        nodePath: ctx.nodePath,
        enabled: change.enabled,
        config: change.config,
        apiKeyFile: apiKeyFile ?? undefined,
      });
    } catch {
      // 副本同步失败不阻断核心配置持久化，用户可在页面看到 outdated 状态并重试
    }
  },
};
