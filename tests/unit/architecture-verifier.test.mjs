import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyArchitecture } from '../../scripts/verify-architecture.mjs';

test('Architecture Verifier (L1 AST + L2 三图与双契约快照 + L3 自闭环差分 + L4 身份替换与守卫变异自检) 全部通过', async () => {
  const report = await verifyArchitecture({ profile: 'pr', mutation: true });
  assert.equal(
    report.verdict,
    'PASS',
    `Architecture Verifier 未通过：\n${JSON.stringify(report.findings, null, 2)}`,
  );
  assert.equal(report.summary.error, 0);
  assert.ok(report.layerMeta.L1.scannedFiles > 20);
  assert.ok(report.layerMeta.L2.stagedCheckedFiles >= 10);
  assert.ok(report.layerMeta.L3.passed >= 5);
  assert.equal(report.layerMeta.L4.mutation.total, 8);
  assert.equal(report.layerMeta.L4.mutation.caught, 8);
});
