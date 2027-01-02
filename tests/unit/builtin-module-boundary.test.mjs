import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBuiltinRuntime } from '../../packages/gateway/src/builtin/runtime.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

function walkFiles(dir, exts = new Set(['.ts', '.tsx', '.js', '.mjs'])) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

test('plugins/core-* 不得反向依赖 desktop/src 或 packages/gateway/src', () => {
  const pluginsRoot = path.join(rootDir, 'plugins');
  const violations = [];
  for (const entry of fs.readdirSync(pluginsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('core-')) continue;
    for (const file of walkFiles(path.join(pluginsRoot, entry.name))) {
      const text = fs.readFileSync(file, 'utf8');
      if (/(?:from|import)\s*['"][^'"]*desktop\/src\//.test(text)) {
        violations.push(`${path.relative(rootDir, file)} imports desktop/src`);
      }
      if (/(?:from|import)\s*['"][^'"]*packages\/gateway\/src\//.test(text)) {
        violations.push(`${path.relative(rootDir, file)} imports packages/gateway/src`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('宿主核心源码不得包含 core-mcp 专属业务耦合词', () => {
  const hostFiles = [
    'packages/gateway/src/service.ts',
    'packages/gateway/src/routes.ts',
    'packages/gateway/src/core-plugins.ts',
    'desktop/src/main.ts',
    'desktop/src/index.tsx',
    'desktop/src/workbench/kernel.ts',
    'desktop/src/workbench/commandRegistry.ts',
    'desktop/src/pages/PluginsPage.tsx',
  ];
  const forbidden = [
    'openSkillFolder',
    'linkAgentSkill',
    'syncAgentMcp',
    'rotateAgentKey',
    'AGENT_TARGETS',
    'exposeVideo',
    'refreshOutdatedSkillCopies',
    'agent-skills',
    'mcpConfig',
    'McpPage',
    'PlaygroundPage',
    'plugins/core-',
    '/api/v1-gateway/mcp-policy',
  ];
  const violations = [];
  for (const rel of hostFiles) {
    const text = fs.readFileSync(path.join(rootDir, rel), 'utf8');
    for (const token of forbidden) {
      if (text.includes(token)) {
        violations.push(`${rel} contains forbidden token "${token}"`);
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('公开 plugin-sdk 不得引入私有 core-contracts', () => {
  const sdkDir = path.join(rootDir, 'packages/plugin-sdk');
  const violations = [];
  for (const file of walkFiles(sdkDir, new Set(['.ts', '.js', '.mjs', '.d.ts', '.md']))) {
    const text = fs.readFileSync(file, 'utf8');
    if (text.includes('core-contracts')) {
      violations.push(path.relative(rootDir, file));
    }
  }
  assert.deepEqual(violations, []);
});

test('内置模块构建期注册表与 plugins/core-*/plugin.json 保持单一事实源同步', () => {
  const out = execFileSync(process.execPath, [path.join(rootDir, 'scripts/builtin-registry.mjs'), '--check'], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  assert.match(out, /builtin-registry: OK/);
});

test('createBuiltinRuntime 黑盒验证：陌生模块零宿主改动接入、停用拒写、句柄过期与只读路由', async () => {
  let enabled = true;
  let config = { maxItems: 5 };
  const stateLog = [];

  const sampleModule = {
    id: 'core.sample-notebook',
    activate(ctx) {
      ctx.registerReadonlyRoute({
        method: 'GET',
        path: '/api/v1-gateway/sample-policy',
        auth: 'subkey-readonly',
        handler: () => ({ enabled: ctx.isEnabled(), maxItems: ctx.getConfig().maxItems }),
      });
      ctx.registerAction('inspect', {
        kind: 'query',
        allowWhenDisabled: true,
        run: () => ({
          enabled: ctx.isEnabled(),
          token: ctx.reveal.register(path.resolve(ctx.home, 'sample-dir'), {
            kind: 'dir',
            showItemInFolder: false,
          }),
        }),
      });
      ctx.registerAction('writeNote', {
        kind: 'mutation',
        run: (input) => ({ saved: String(input.title || '') }),
      });
    },
    onStateChanged(_ctx, change) {
      stateLog.push(change);
    },
  };

  const runtime = createBuiltinRuntime([sampleModule], {
    home: path.resolve(rootDir, '.tmp-builtin-test'),
    runtimeDir: rootDir,
    nodePath: process.execPath,
    getApiPort: () => 18998,
    isModuleEnabled: () => enabled,
    getModuleConfig: () => config,
    managedKey: {
      readExistingPath: () => null,
      ensure: async () => path.resolve(rootDir, '.tmp-key'),
    },
  });

  // 1. 启用态查询与写入均正常，且能解析受控 reveal 句柄
  const inspected = await runtime.invoke('core.sample-notebook', 'inspect');
  assert.equal(inspected.enabled, true);
  assert.ok(typeof inspected.token === 'string' && inspected.token.length >= 16);
  const resolved = runtime.resolveRevealToken(inspected.token);
  assert.equal(resolved?.moduleId, 'core.sample-notebook');
  assert.equal(resolved?.kind, 'dir');
  assert.equal(runtime.resolveRevealToken('invalid-token'), null);

  const written = await runtime.invoke('core.sample-notebook', 'writeNote', { title: 'hello' });
  assert.deepEqual(written, { saved: 'hello' });

  // 2. 只读路由贡献正常
  const routes = runtime.getReadonlyRoutes();
  assert.equal(routes.length, 1);
  assert.equal(routes[0].path, '/api/v1-gateway/sample-policy');
  assert.deepEqual(await routes[0].handler(), { enabled: true, maxItems: 5 });

  // 3. 停用后：查询与只读策略仍可用，但写操作被拒绝
  enabled = false;
  await runtime.notifyStateChanged('core.sample-notebook', {
    reason: 'profile',
    enabled: false,
    config,
  });
  assert.equal(stateLog.length, 1);
  assert.equal(stateLog[0].reason, 'profile');
  assert.deepEqual(await routes[0].handler(), { enabled: false, maxItems: 5 });
  await assert.rejects(
    runtime.invoke('core.sample-notebook', 'writeNote', { title: 'blocked' }),
    /已停用/,
  );
  const disabledInspect = await runtime.invoke('core.sample-notebook', 'inspect');
  assert.equal(disabledInspect.enabled, false);
});
