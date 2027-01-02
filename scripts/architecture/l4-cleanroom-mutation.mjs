import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, makeFinding } from './common.mjs';
import { analyzeSourceAst } from './l1-ast.mjs';
import { runBlackboxContractTest } from '../../packages/plugin-sdk/testing.mjs';

async function buildFictionalProvider(tmpRoot, id, modelName) {
  const dir = path.join(tmpRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `prismgate-plugin-${id}`,
        version: '1.0.0',
        type: 'module',
        prismGate: { manifest: './prism-plugin.json', entry: './index.mjs' },
        files: ['README.md', 'index.mjs', 'prism-plugin.json'],
      },
      null,
      2,
    ),
    'utf8',
  );
  writeFileSync(
    path.join(dir, 'prism-plugin.json'),
    JSON.stringify(
      {
        protocolVersion: 1,
        id,
        name: `Fictional ${id}`,
        family: `Family ${id}`,
        adapter: id,
        capabilities: ['text'],
        version: '1.0.0',
        entry: 'index.mjs',
        pluginKind: 'provider',
        permissions: { network: [`api.${id}.example.test`] },
      },
      null,
      2,
    ),
    'utf8',
  );
  writeFileSync(path.join(dir, 'README.md'), `# Fictional ${id}\n`, 'utf8');
  writeFileSync(
    path.join(dir, 'index.mjs'),
    `export default {
  id: ${JSON.stringify(id)},
  status: async () => ({ running: true, account: { state: 'ok' } }),
  accounts: async () => [{ id: 'acc-1', label: 'Primary', enabled: true, status: 'ok' }],
  models: async () => [{ id: ${JSON.stringify(modelName)}, category: 'text', label: 'Demo Model' }],
  execute: async (_ctx, req) => ({ status: 200, body: { model: req.model, choices: [{ message: { role: 'assistant', content: 'pong' } }] } }),
};\n`,
    'utf8',
  );
  return dir;
}

function normalizeContractTrajectory(result) {
  return {
    ok: result.ok,
    pluginKind: result.pluginKind,
    codePlugin: result.codePlugin,
    checks: result.checks.map((c) => ({
      name: c.name,
      clause: c.clause,
      ok: c.ok,
      // 剔除具体 id/version，只比对等价轨迹
      detail: String(c.detail || '').replace(/fictional-[a-z0-9-]+@[\d.]+/g, '<id>@<ver>'),
    })),
  };
}

export async function runIdentitySubstitutionCheck() {
  const findings = [];
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'prismgate-l4-id-'));
  const salt = randomBytes(3).toString('hex');
  try {
    const dirA = await buildFictionalProvider(tmpRoot, `fictional-orchid-${salt}`, `orchid-v1-${salt}`);
    const dirB = await buildFictionalProvider(tmpRoot, `fictional-lantern-${salt}`, `lantern-v1-${salt}`);

    const resA = await runBlackboxContractTest(dirA, { security: true });
    const resB = await runBlackboxContractTest(dirB, { security: true });
    const normA = normalizeContractTrajectory(resA);
    const normB = normalizeContractTrajectory(resB);

    if (!resA.ok || !resB.ok || JSON.stringify(normA) !== JSON.stringify(normB)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-L4-IDENTITY-001',
          layer: 'L4',
          track: 'E',
          file: 'packages/plugin-sdk/testing.mjs',
          message: '身份替换不变性失败：语义等价的陌生插件产生不同验证轨迹',
          evidence: JSON.stringify({ normA, normB }),
          fix: '排查协议校验或宿主路径中是否存在按插件 ID / 模型名分叉的非声明逻辑',
        }),
      );
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }
  return { findings };
}

export async function runGuardMutationSelfTest() {
  const findings = [];
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'prismgate-l4-mut-'));
  const results = [];

  const expectCaught = async (name, expectedRule, fn) => {
    const caught = await fn();
    results.push({ name, expectedRule, caught });
    if (!caught) {
      findings.push(
        makeFinding({
          ruleId: 'PG-MUT-001',
          layer: 'L4',
          track: 'H',
          file: 'scripts/architecture/l4-cleanroom-mutation.mjs',
          message: `守卫变异自检漏检：${name}（预期规则 ${expectedRule}）`,
          evidence: name,
          fix: '加固对应 L1/L2/L3 规则，确保所有核心违规变异 100% 检出',
        }),
      );
    }
  };

  try {
    // M1: 内置模块通过路径别名导入网关
    await expectCaught('builtin-imports-gateway-alias', 'PG-ARCH-001', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'plugins/core-mcp/backend/fake.ts'),
        `import { x } from '@prismgate/gateway/service.js'; export const y = x;`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-001');
    });

    // M2: 内置模块用 require 读 desktop/mcp-tools.json
    await expectCaught('builtin-requires-desktop-json', 'PG-ARCH-001', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'plugins/core-mcp/backend/fake.ts'),
        `export const t = require('../../../desktop/mcp-tools.json');`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-001');
    });

    // M3: 内置模块使用动态表达式 import(x)
    await expectCaught('builtin-dynamic-import-expr', 'PG-ARCH-005', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'plugins/core-mcp/backend/fake.ts'),
        `export async function load(p: string) { return import(p); }`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-005');
    });

    // M4: 共享 UI 反向导入 desktop/src
    await expectCaught('shared-ui-imports-desktop', 'PG-ARCH-010', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'packages/ui/src/fake.tsx'),
        `import { x } from '../../../desktop/src/components.js'; export const y = x;`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-010');
    });

    // M5: 公开 SDK 导入私有 core-contracts
    await expectCaught('public-sdk-imports-core-contracts', 'PG-ARCH-004', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'packages/plugin-sdk/fake.mjs'),
        `import '@prismgate/core-contracts';`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-004');
    });

    // M6: 宿主非装配文件直接导入 plugins/core-mcp
    await expectCaught('host-business-imports-builtin', 'PG-ARCH-002', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'packages/gateway/src/fake-route.ts'),
        `import { mcpBackendModule } from '../../../plugins/core-mcp/backend/index.js'; export const m = mcpBackendModule;`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-002');
    });

    // M7: 跨内置模块直接导入
    await expectCaught('cross-builtin-import', 'PG-ARCH-003', () => {
      const f = analyzeSourceAst(
        path.join(ROOT_DIR, 'plugins/core-playground/ui/fake.tsx'),
        `import { McpPage } from '../../core-mcp/McpPage.js'; export const C = McpPage;`,
      );
      return f.some((item) => item.ruleId === 'PG-ARCH-003');
    });

    // M8: 插件返回导出 ID 与清单不一致
    await expectCaught('provider-id-mismatch', 'L3-ID-MATCH', async () => {
      const dir = path.join(tmpRoot, 'id-mismatch');
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({
          name: 'id-mismatch-p',
          version: '1.0.0',
          type: 'module',
          prismGate: { manifest: './prism-plugin.json', entry: './index.mjs' },
          files: ['README.md', 'index.mjs', 'prism-plugin.json'],
        }),
      );
      writeFileSync(path.join(dir, 'README.md'), '# A\n', 'utf8');
      writeFileSync(
        path.join(dir, 'prism-plugin.json'),
        JSON.stringify({
          protocolVersion: 1,
          id: 'fictional-a',
          name: 'A',
          family: 'A',
          adapter: 'fictional-a',
          capabilities: ['text'],
          version: '1.0.0',
          entry: 'index.mjs',
        }),
      );
      writeFileSync(
        path.join(dir, 'index.mjs'),
        `export default { id: 'fictional-b', status: () => ({ running: true, account: { state: 'ok' } }), accounts: () => [], models: () => [] };`,
      );
      try {
        await runBlackboxContractTest(dir);
        return false;
      } catch (e) {
        return /不一致/.test(String(e?.message || ''));
      }
    });
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }

  return {
    total: results.length,
    caught: results.filter((r) => r.caught).length,
    results,
    findings,
  };
}

export async function runL4Verification({ mutation = true } = {}) {
  const idCheck = await runIdentitySubstitutionCheck();
  const mutCheck = mutation ? await runGuardMutationSelfTest() : { total: 0, caught: 0, results: [], findings: [] };
  return {
    layer: 'L4',
    mutation: { total: mutCheck.total, caught: mutCheck.caught },
    findings: [...idCheck.findings, ...mutCheck.findings],
  };
}
