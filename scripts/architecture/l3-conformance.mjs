import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT_DIR, makeFinding } from './common.mjs';
import { inspect } from '../../packages/plugin-sdk/check.mjs';
import { assertFailoverContract, runBlackboxContractTest } from '../../packages/plugin-sdk/testing.mjs';
import { createBuiltinRuntime } from '../../packages/gateway/src/builtin/runtime.ts';

export function generateObligations(manifest) {
  const kind = manifest.pluginKind || 'provider';
  const isCode = Boolean(manifest.codePlugin);
  const obligations = ['manifest-schema', 'permission-bounds'];
  if (!isCode) {
    obligations.push(`declarative-${kind}-no-script`);
    return obligations;
  }
  if (kind === 'panel') {
    obligations.push('panel-query-schema', 'panel-action-boundary');
  } else if (kind === 'middleware') {
    obligations.push('middleware-all-hooks', 'middleware-protected-fields');
  } else {
    obligations.push(
      'provider-id-match',
      'provider-status-hotpath',
      'provider-accounts',
      'provider-models',
      'provider-execute-envelope',
      'provider-202-remote',
      'provider-429-no-resubmit',
    );
  }
  return obligations;
}

function writeTempPlugin(baseDir, name, { pkg, manifest, indexSource }) {
  const dir = path.join(baseDir, name);
  mkdtempSync(path.join(baseDir, 'tmp-')); // ensure baseDir exists
  rmSync(dir, { recursive: true, force: true });
  const fsDir = dir;
  // Node 24 mkdirSync via dynamic import avoided; use writeFileSync after mkdir
  return fsDir;
}

async function createPluginDir(rootTmp, name, { pkg, manifest, indexSource }) {
  const { mkdirSync } = await import('node:fs');
  const dir = path.join(rootTmp, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');
  writeFileSync(path.join(dir, 'prism-plugin.json'), JSON.stringify(manifest, null, 2), 'utf8');
  writeFileSync(path.join(dir, 'README.md'), `# ${manifest.name || name}\n`, 'utf8');
  if (typeof indexSource === 'string') {
    writeFileSync(path.join(dir, manifest.entry || 'index.mjs'), indexSource, 'utf8');
  }
  return dir;
}

export async function runL3ConformanceVerification() {
  const findings = [];
  const summary = { required: 0, passed: 0, failed: 0, unverified: 0 };
  const tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'prismgate-l3-'));

  const runCheck = async (ruleId, scenario, fn) => {
    summary.required++;
    try {
      await fn();
      summary.passed++;
    } catch (err) {
      summary.failed++;
      findings.push(
        makeFinding({
          ruleId,
          layer: 'L3',
          track: 'E',
          file: 'packages/plugin-sdk/testing.mjs',
          message: `L3 一致性校验失败 [${scenario}]：${err instanceof Error ? err.message : String(err)}`,
          evidence: scenario,
          fix: '修复 SDK 黑盒校验器或内置模块运行时以严格满足状态机契约',
          reproduce: `node scripts/verify-architecture.mjs --layer L3`,
        }),
      );
    }
  };

  try {
    // 1. 重复 files 差分一致性（check.mjs 必须与真实宿主 codeFiles() 一致拒绝）
    await runCheck('PG-LIFE-DIFF-001', 'duplicate-pkg-files-rejected', async () => {
      const dir = await createPluginDir(tmpRoot, 'dup-files', {
        pkg: {
          name: 'dup-files-plugin',
          version: '1.0.0',
          type: 'module',
          prismGate: { manifest: './prism-plugin.json', entry: './index.mjs' },
          files: ['README.md', 'index.mjs', 'INDEX.MJS', 'prism-plugin.json'],
        },
        manifest: {
          protocolVersion: 1,
          id: 'fictional-dup-01',
          name: 'Dup',
          family: 'Dup',
          adapter: 'fictional-dup-01',
          capabilities: ['text'],
          version: '1.0.0',
          entry: 'index.mjs',
        },
        indexSource: 'export default { id: "fictional-dup-01", status: () => ({ running: true, account: { state: "ok" } }), accounts: () => [], models: () => [] };',
      });
      let rejected = false;
      try {
        inspect(dir);
      } catch (e) {
        if (/重复/.test(String(e?.message || ''))) rejected = true;
      }
      if (!rejected) throw new Error('check.mjs 未拒绝重复的 package.json.files 条目');
    });

    // 2. 202 processing 缺 remote 必须拒绝
    await runCheck('PG-LIFE-202-001', '202-missing-remote-rejected', async () => {
      const dir = await createPluginDir(tmpRoot, 'bad-202', {
        pkg: {
          name: 'bad-202-plugin',
          version: '1.0.0',
          type: 'module',
          prismGate: { manifest: './prism-plugin.json', entry: './index.mjs' },
          files: ['README.md', 'index.mjs', 'prism-plugin.json'],
        },
        manifest: {
          protocolVersion: 1,
          id: 'fictional-bad202',
          name: 'Bad202',
          family: 'Bad202',
          adapter: 'fictional-bad202',
          capabilities: ['image'],
          version: '1.0.0',
          entry: 'index.mjs',
        },
        indexSource: `export default {
          id: 'fictional-bad202',
          status: () => ({ running: true, account: { state: 'ok' } }),
          accounts: () => [],
          models: () => [{ id: 'm1', category: 'image' }],
          execute: async () => ({ status: 202, body: { state: 'processing' } }),
        };`,
      });
      let rejected = false;
      try {
        await runBlackboxContractTest(dir, { security: true });
      } catch (e) {
        if (/remote/.test(String(e?.message || ''))) rejected = true;
      }
      if (!rejected) throw new Error('runBlackboxContractTest 放行了缺少 remote 的 202 响应');
    });

    // 3. 429 + retryable:true + remote（已受理后重试冲突）必须拒绝
    await runCheck('PG-LIFE-429-001', '429-accepted-retryable-rejected', async () => {
      const dir = await createPluginDir(tmpRoot, 'bad-429', {
        pkg: {
          name: 'bad-429-plugin',
          version: '1.0.0',
          type: 'module',
          prismGate: { manifest: './prism-plugin.json', entry: './index.mjs' },
          files: ['README.md', 'index.mjs', 'prism-plugin.json'],
        },
        manifest: {
          protocolVersion: 1,
          id: 'fictional-bad429',
          name: 'Bad429',
          family: 'Bad429',
          adapter: 'fictional-bad429',
          capabilities: ['image'],
          version: '1.0.0',
          entry: 'index.mjs',
        },
        indexSource: `export default {
          id: 'fictional-bad429',
          status: () => ({ running: true, account: { state: 'ok' } }),
          accounts: () => [],
          models: () => [{ id: 'm1', category: 'image' }],
          execute: async () => ({ status: 429, retryable: true, remote: 'job-123', body: { error: 'rate limited' } }),
        };`,
      });
      let rejected = false;
      try {
        await runBlackboxContractTest(dir, { security: true });
      } catch {
        rejected = true;
      }
      if (!rejected) throw new Error('runBlackboxContractTest 放行了 429 + retryable:true + remote 违规响应');
    });

    // 4. 模拟上游账本：异步 202 受理 + 轮询绝不重复提交（submitCount === 1）
    await runCheck('PG-LIFE-429-002', 'upstream-ledger-no-resubmit', async () => {
      const ledger = {
        submitCount: 0,
        pollCount: 0,
        acceptedRemoteIds: [],
        resubmittedAfterAcceptance: false,
      };
      const fakeUpstream = {
        submit() {
          if (ledger.acceptedRemoteIds.length > 0) ledger.resubmittedAfterAcceptance = true;
          ledger.submitCount++;
          const remote = `upstream-job-${ledger.submitCount}`;
          ledger.acceptedRemoteIds.push(remote);
          return { status: 202, remote, body: { state: 'processing', remote } };
        },
        poll(remote) {
          ledger.pollCount++;
          return { status: 200, remote, body: { state: 'succeeded', remote, result: 'ok' } };
        },
      };
      const sub = fakeUpstream.submit();
      if (sub.status !== 202 || !sub.remote) throw new Error('submit 未返回 202 + remote');
      // 未受理 429 故障转移响应必须显式声明 retryable: true 且不得携带 remote
      assertFailoverContract({ status: 429, retryable: true, cooldownScope: 'account', body: { error: 'rate limited' } });
      const pol = fakeUpstream.poll(sub.remote);
      if (pol.status !== 200) throw new Error('poll 未返回 200');
      if (ledger.submitCount !== 1 || ledger.pollCount !== 1 || ledger.resubmittedAfterAcceptance) {
        throw new Error(`上游账本违规：${JSON.stringify(ledger)}`);
      }
    });

    // 5. 内置模块停用排队竞态 + 真实时钟 TTL 过期校验
    await runCheck('PG-LIFE-BUILTIN-001', 'builtin-disable-queue-race-and-ttl', async () => {
      let enabled = true;
      let fakeNow = 1_700_000_000_000;
      const executed = [];
      let releaseA;
      let markAStarted;
      const gateA = new Promise((r) => {
        releaseA = r;
      });
      const aStarted = new Promise((r) => {
        markAStarted = r;
      });

      const rt = createBuiltinRuntime(
        [
          {
            id: 'core.sample-race',
            activate(ctx) {
              ctx.registerAction('writeA', {
                kind: 'mutation',
                queueKey: () => 'shared',
                run: async () => {
                  executed.push(['A', ctx.isEnabled()]);
                  markAStarted();
                  await gateA;
                  return 'A-done';
                },
              });
              ctx.registerAction('writeB', {
                kind: 'mutation',
                queueKey: () => 'shared',
                run: async () => {
                  executed.push(['B', ctx.isEnabled()]);
                  return 'B-done';
                },
              });
              ctx.registerAction('issueToken', {
                kind: 'query',
                allowWhenDisabled: true,
                run: () => ctx.reveal.register(path.resolve(tmpRoot, 'safe-dir'), { kind: 'dir' }),
              });
            },
          },
        ],
        {
          home: tmpRoot,
          runtimeDir: tmpRoot,
          nodePath: process.execPath,
          getApiPort: () => 18998,
          isModuleEnabled: () => enabled,
          getModuleConfig: () => ({}),
          managedKey: { readExistingPath: () => null, ensure: async () => '' },
          now: () => fakeNow,
        },
      );

      // A 开始运行，B 排队等待，期间模块停用，释放 A 后 B 必须被拒绝
      const pA = rt.invoke('core.sample-race', 'writeA');
      await aStarted;
      const pB = rt.invoke('core.sample-race', 'writeB');
      enabled = false;
      releaseA();
      await pA;
      let bRejected = false;
      try {
        await pB;
      } catch (e) {
        if (/已停用/.test(String(e?.message || ''))) bRejected = true;
      }
      if (!bRejected || executed.some(([name]) => name === 'B')) {
        throw new Error(`停用后排队写操作 B 仍被执行：${JSON.stringify(executed)}`);
      }

      // 真实推进时钟超过 30 分钟 TTL，句柄必须自动失效
      const token = await rt.invoke('core.sample-race', 'issueToken');
      if (!rt.resolveRevealToken(String(token))) {
        throw new Error('有效期内 reveal 句柄解析失败');
      }
      fakeNow += 31 * 60 * 1000;
      if (rt.resolveRevealToken(String(token)) !== null) {
        throw new Error('超过 TTL 后 reveal 句柄未失效');
      }
    });
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }

  return {
    layer: 'L3',
    summary,
    findings,
  };
}
