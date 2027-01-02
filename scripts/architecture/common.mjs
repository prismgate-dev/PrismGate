import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');
export const DESKTOP_DIR = path.join(ROOT_DIR, 'desktop');

const desktopRequire = createRequire(path.join(DESKTOP_DIR, 'package.json'));
export const ts = desktopRequire('typescript');
export const esbuild = desktopRequire('esbuild');

export function toPosix(p) {
  return p.replaceAll('\\', '/');
}

export function relPosix(absPath, root = ROOT_DIR) {
  return toPosix(path.relative(root, absPath));
}

export function walkSourceFiles(dir, exts = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.mts', '.cts'])) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      entry.name === 'node_modules' ||
      entry.name === 'dist' ||
      entry.name === 'release' ||
      entry.name === '.git' ||
      entry.name === '.cache'
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSourceFiles(full, exts));
    } else if (exts.has(path.extname(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

export function fingerprintFinding(ruleId, file, evidence) {
  return createHash('sha256')
    .update(`${ruleId}\0${toPosix(String(file || ''))}\0${String(evidence || '').trim()}`)
    .digest('hex')
    .slice(0, 16);
}

export function makeFinding({
  ruleId,
  layer,
  severity = 'error',
  track = 'H',
  file = '',
  line = 0,
  message,
  evidence = '',
  fix = '',
  contract = 'ARCHITECTURE-PRINCIPLES.md',
  reproduce = '',
}) {
  const normFile = file ? toPosix(file) : '';
  return {
    ruleId,
    layer,
    severity,
    track,
    file: normFile,
    line,
    message,
    evidence,
    fix,
    contract,
    ...(reproduce ? { reproduce } : {}),
    fingerprint: fingerprintFinding(ruleId, normFile, evidence || message),
  };
}

const NEVER_EXEMPT_PREFIXES = ['PG-DELIVERY-', 'PG-SEC-', 'PG-LIFE-429-', 'PG-LIFE-202-'];

export function loadAllowlist(root = ROOT_DIR) {
  const file = path.join(root, 'scripts/architecture-allowlist.json');
  if (!existsSync(file)) return { exemptions: [], errors: [] };
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const exemptions = Array.isArray(raw?.exemptions) ? raw.exemptions : [];
  const errors = [];
  const now = Date.now();
  for (const item of exemptions) {
    if (!item || typeof item !== 'object') {
      errors.push(
        makeFinding({
          ruleId: 'PG-ALLOW-001',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: '豁免条目必须为对象',
          fix: '删除非法豁免条目并补充 ruleId / file / fingerprint / expires / reason / owner',
        }),
      );
      continue;
    }
    if (NEVER_EXEMPT_PREFIXES.some((p) => String(item.ruleId || '').startsWith(p))) {
      errors.push(
        makeFinding({
          ruleId: 'PG-ALLOW-002',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: `规则 ${item.ruleId} 属于安全/资金/交付闭集，严禁豁免`,
          evidence: JSON.stringify(item),
          fix: '修复根本问题并移除该豁免条目',
        }),
      );
    }
    if (!item.fingerprint || !item.file || !item.expires || !item.reason || !item.owner) {
      errors.push(
        makeFinding({
          ruleId: 'PG-ALLOW-003',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: '豁免条目缺少必填字段（ruleId / file / fingerprint / expires / reason / owner）',
          evidence: JSON.stringify(item),
          fix: '补全精确指纹与过期日期，禁止目录级或永久豁免',
        }),
      );
    }
    if (item.file && (item.file.endsWith('/') || item.file.includes('*'))) {
      errors.push(
        makeFinding({
          ruleId: 'PG-ALLOW-004',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: `禁止目录级或通配豁免：${item.file}`,
          evidence: item.file,
          fix: '改为精确到单个文件与具体指纹的短期豁免',
        }),
      );
    }
    const expMs = Date.parse(String(item.expires || ''));
    if (!Number.isFinite(expMs) || expMs < now) {
      errors.push(
        makeFinding({
          ruleId: 'PG-ALLOW-005',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: `豁免已过期或日期无效：${item.ruleId} (${item.file})`,
          evidence: String(item.expires || ''),
          fix: '修复对应违规并删除过期豁免',
        }),
      );
    }
  }
  return { exemptions, errors };
}

export function applyAllowlist(findings, allowlist) {
  const active = [];
  const usedFingerprints = new Set();
  const byFingerprint = new Map();
  for (const ex of allowlist.exemptions) {
    if (ex.fingerprint) byFingerprint.set(`${ex.ruleId}:${ex.fingerprint}`, ex);
  }
  for (const f of findings) {
    const key = `${f.ruleId}:${f.fingerprint}`;
    if (byFingerprint.has(key) && !NEVER_EXEMPT_PREFIXES.some((p) => f.ruleId.startsWith(p))) {
      usedFingerprints.add(key);
      continue;
    }
    active.push(f);
  }
  // 已消失的历史豁免必须清理
  for (const [key, ex] of byFingerprint) {
    if (!usedFingerprints.has(key)) {
      active.push(
        makeFinding({
          ruleId: 'PG-ALLOW-006',
          layer: 'L1',
          file: 'scripts/architecture-allowlist.json',
          message: `历史豁免已失效（对应违规已消除），请删除：${ex.ruleId} (${ex.file})`,
          evidence: key,
          fix: '从 scripts/architecture-allowlist.json 移除该条目',
        }),
      );
    }
  }
  return [...allowlist.errors, ...active];
}
