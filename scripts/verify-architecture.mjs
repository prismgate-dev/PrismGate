#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT_DIR, applyAllowlist, loadAllowlist } from './architecture/common.mjs';
import { runL1AstVerification } from './architecture/l1-ast.mjs';
import { runL2Verification } from './architecture/l2-graphs-and-contracts.mjs';
import { runL3ConformanceVerification } from './architecture/l3-conformance.mjs';
import { runL4Verification } from './architecture/l4-cleanroom-mutation.mjs';

function parseArgs(argv) {
  const opts = {
    profile: 'local',
    layer: null,
    json: false,
    out: null,
    mutation: false,
    updateSnapshots: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--profile' && argv[i + 1]) opts.profile = argv[++i];
    else if (arg === '--layer' && argv[i + 1]) opts.layer = argv[++i].toUpperCase();
    else if (arg === '--out' && argv[i + 1]) opts.out = argv[++i];
    else if (arg === '--json') opts.json = true;
    else if (arg === '--mutation') opts.mutation = true;
    else if (arg === '--update-snapshots') opts.updateSnapshots = true;
  }
  return opts;
}

export async function verifyArchitecture(options = {}) {
  const startedAt = Date.now();
  const profile = options.profile || 'local';
  const requestedLayer = options.layer || null;
  const runLayers = requestedLayer
    ? new Set([requestedLayer])
    : profile === 'local'
      ? new Set(['L1', 'L2'])
      : profile === 'pr'
        ? new Set(['L1', 'L2', 'L3', 'L4'])
        : new Set(['L1', 'L2', 'L3', 'L4']);

  const pkg = JSON.parse(readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));
  const allowlist = loadAllowlist(ROOT_DIR);
  const rawFindings = [];
  const layerMeta = {};

  if (runLayers.has('L1')) {
    const l1 = runL1AstVerification(ROOT_DIR);
    layerMeta.L1 = { scannedFiles: l1.scannedFiles, findings: l1.findings.length };
    rawFindings.push(...l1.findings);
  }

  if (runLayers.has('L2')) {
    const l2 = await runL2Verification(ROOT_DIR, { updateSnapshots: Boolean(options.updateSnapshots) });
    layerMeta.L2 = {
      graphStats: l2.graphStats,
      stagedCheckedFiles: l2.stagedCheckedFiles,
      coreDirs: l2.diskCoreDirs.length,
      findings: l2.findings.length,
    };
    rawFindings.push(...l2.findings);
  }

  if (runLayers.has('L3')) {
    const l3 = await runL3ConformanceVerification();
    layerMeta.L3 = { ...l3.summary, findings: l3.findings.length };
    rawFindings.push(...l3.findings);
  }

  if (runLayers.has('L4')) {
    const l4 = await runL4Verification({
      mutation: options.mutation || profile === 'pr' || profile === 'release' || requestedLayer === 'L4',
    });
    layerMeta.L4 = { mutation: l4.mutation, findings: l4.findings.length };
    rawFindings.push(...l4.findings);
  }

  const findings = applyAllowlist(rawFindings, allowlist);
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warn');
  const verdict = errors.length > 0 ? 'FAIL' : 'PASS';

  return {
    schemaVersion: 1,
    profile,
    verdict,
    durationMs: Date.now() - startedAt,
    layers: [...runLayers],
    layerMeta,
    summary: {
      error: errors.length,
      warn: warnings.length,
      total: findings.length,
    },
    findings,
    evidence: {
      hostVersion: pkg.version,
      protocolVersion: 1,
      platform: process.platform,
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const report = await verifyArchitecture(opts);
  if (opts.out) {
    const outAbs = path.resolve(ROOT_DIR, opts.out);
    mkdirSync(path.dirname(outAbs), { recursive: true });
    writeFileSync(outAbs, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }
  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const icon = report.verdict === 'PASS' ? '✔' : '✖';
    console.log(
      `${icon} Architecture Verifier [${report.profile}] ${report.verdict} (${report.durationMs}ms) — layers=${report.layers.join(',')} errors=${report.summary.error} warnings=${report.summary.warn}`,
    );
    for (const f of report.findings) {
      console.error(
        `  [${f.ruleId}] (${f.layer}/${f.track}) ${f.file}${f.line ? ':' + f.line : ''} — ${f.message}\n    fix: ${f.fix}`,
      );
    }
  }
  process.exit(report.verdict === 'PASS' ? 0 : 1);
}
