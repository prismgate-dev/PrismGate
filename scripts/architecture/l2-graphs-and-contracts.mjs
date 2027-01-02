import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DESKTOP_DIR,
  ROOT_DIR,
  esbuild,
  makeFinding,
  relPosix,
  toPosix,
  ts,
} from './common.mjs';

const SNAPSHOT_DIR = path.join(ROOT_DIR, 'scripts/architecture/snapshots');
const PUBLIC_SNAPSHOT_PATH = path.join(SNAPSHOT_DIR, 'public-plugin-v1.snapshot.json');
const PRIVATE_SNAPSHOT_PATH = path.join(SNAPSHOT_DIR, 'private-builtin.snapshot.json');

const BUILD_ASSEMBLY_WHITELIST = new Set([
  'packages/gateway/src/builtin/registry.ts',
  'desktop/src/workbench/builtin-views.ts',
]);

function zoneOf(rel) {
  const p = toPosix(rel);
  if (p.startsWith('plugins/core-')) return `builtin:${p.split('/')[1]}`;
  if (p.startsWith('packages/core-contracts/')) return 'core-contracts';
  if (p.startsWith('packages/ui/')) return 'shared-ui';
  if (p.startsWith('packages/plugin-sdk/')) return 'plugin-sdk';
  if (p.startsWith('packages/gateway/')) return 'gateway';
  if (p.startsWith('desktop/')) return 'desktop';
  return 'external';
}

function isForbiddenMetaEdge(fromRel, toRel) {
  const fz = zoneOf(fromRel);
  const tz = zoneOf(toRel);
  if (fz === 'external' || tz === 'external') return null;

  if (fz.startsWith('builtin:')) {
    if (tz === 'desktop' || tz === 'gateway') {
      return {
        ruleId: 'PG-GRAPH-001',
        message: `实际打包依赖图中内置模块反向依赖宿主：${fromRel} -> ${toRel}`,
        fix: '消除内置模块到 desktop/ 或 packages/gateway/ 的所有静态/动态依赖',
      };
    }
    if (tz === 'plugin-sdk') {
      return {
        ruleId: 'PG-GRAPH-002',
        message: `实际打包依赖图中内置模块依赖公开 SDK：${fromRel} -> ${toRel}`,
        fix: '内置模块只允许依赖 @prismgate/core-contracts 与 @prismgate/ui',
      };
    }
    if (tz.startsWith('builtin:') && tz !== fz) {
      return {
        ruleId: 'PG-GRAPH-003',
        message: `实际打包依赖图中存在跨内置模块直接依赖：${fromRel} -> ${toRel}`,
        fix: '公共契约提取到 @prismgate/core-contracts，共享组件提取到 @prismgate/ui',
      };
    }
  }

  if ((fz === 'gateway' || fz === 'desktop') && tz.startsWith('builtin:')) {
    if (!BUILD_ASSEMBLY_WHITELIST.has(fromRel)) {
      return {
        ruleId: 'PG-GRAPH-004',
        message: `实际打包依赖图中宿主非装配文件直接引用内置模块：${fromRel} -> ${toRel}`,
        fix: '仅允许在 builtin/registry.ts 与 builtin-views.ts 中装配内置模块',
      };
    }
  }

  if (fz === 'shared-ui' && (tz === 'desktop' || tz === 'gateway' || tz.startsWith('builtin:') || tz === 'plugin-sdk')) {
    return {
      ruleId: 'PG-GRAPH-005',
      message: `共享 UI 在打包图中反向依赖 ${tz}：${fromRel} -> ${toRel}`,
      fix: '保持 @prismgate/ui 纯净无业务依赖',
    };
  }

  if (fz === 'plugin-sdk' && (tz === 'core-contracts' || tz === 'gateway' || tz === 'desktop' || tz.startsWith('builtin:'))) {
    return {
      ruleId: 'PG-GRAPH-006',
      message: `公开 SDK 在打包图中依赖内部实现 ${tz}：${fromRel} -> ${toRel}`,
      fix: '保持 @prismgate/plugin-sdk 与宿主/私有契约完全隔离',
    };
  }

  return null;
}

export async function verifyBuildMetafileGraphs(root = ROOT_DIR) {
  const desktopDir = path.join(root, 'desktop');
  const appVersion = JSON.parse(readFileSync(path.join(desktopDir, 'package.json'), 'utf8')).version;
  const alias = {
    '@prismgate/core-contracts': path.resolve(root, 'packages/core-contracts/src/index.ts'),
    '@prismgate/core-contracts/registry.generated.js': path.resolve(
      root,
      'packages/core-contracts/src/registry.generated.ts',
    ),
    '@prismgate/ui': path.resolve(root, 'packages/ui/src/index.ts'),
  };

  const targets = [
    { name: 'main', entry: path.join(desktopDir, 'src/main.ts'), platform: 'node', packages: 'external', format: 'cjs' },
    { name: 'preload', entry: path.join(desktopDir, 'src/preload.ts'), platform: 'node', packages: 'external', format: 'cjs' },
    { name: 'service', entry: path.join(root, 'packages/gateway/src/service.ts'), platform: 'node', packages: 'bundle', format: 'cjs' },
    { name: 'view', entry: path.join(desktopDir, 'src/index.tsx'), platform: 'browser', packages: undefined, format: 'esm' },
  ];

  const findings = [];
  const graphStats = {};

  for (const t of targets) {
    const result = await esbuild.build({
      entryPoints: [t.entry],
      bundle: true,
      write: false,
      metafile: true,
      jsx: 'automatic',
      absWorkingDir: desktopDir,
      nodePaths: [path.join(desktopDir, 'node_modules')],
      alias,
      platform: t.platform,
      ...(t.packages ? { packages: t.packages } : {}),
      format: t.format,
      define: {
        __PRISMGATE_APP_VERSION__: JSON.stringify(appVersion),
        'process.env.NODE_ENV': '"production"',
      },
      logLevel: 'silent',
    });

    const inputs = result.metafile?.inputs || {};
    let edgeCount = 0;
    for (const [inputKey, meta] of Object.entries(inputs)) {
      const fromAbs = path.resolve(desktopDir, inputKey);
      const fromRel = relPosix(fromAbs, root);
      if (fromRel.includes('node_modules/')) continue;
      for (const imp of meta.imports || []) {
        if (!imp.path || imp.external) continue;
        edgeCount++;
        const toAbs = path.resolve(desktopDir, imp.path);
        const toRel = relPosix(toAbs, root);
        if (toRel.includes('node_modules/')) continue;
        const violation = isForbiddenMetaEdge(fromRel, toRel);
        if (violation) {
          findings.push(
            makeFinding({
              ruleId: violation.ruleId,
              layer: 'L2',
              track: 'H',
              file: fromRel,
              message: `[bundle:${t.name}] ${violation.message}`,
              evidence: `${fromRel} -> ${toRel}`,
              fix: violation.fix,
            }),
          );
        }
      }
    }
    graphStats[t.name] = { files: Object.keys(inputs).length, edges: edgeCount };
  }

  return { graphStats, findings };
}

export function verifyStagedDeliveryClosure(root = ROOT_DIR) {
  const findings = [];
  const stagePath = path.join(root, 'desktop/stage.mjs');
  const stageText = readFileSync(stagePath, 'utf8');

  // 提取 stage.mjs 中复制的 SDK 文件集合
  const sdkMatch = stageText.match(/for\s*\(\s*const\s+f\s+of\s*\[([^\]]+)\]/);
  const stagedSdkFiles = new Set();
  if (sdkMatch) {
    for (const m of sdkMatch[1].matchAll(/['"]([^'"]+)['"]/g)) {
      stagedSdkFiles.add(m[1]);
    }
  }

  const stagedRelSet = new Set([
    'desktop/plugin-process.mjs',
    'desktop/plugin-thread.mjs',
    'desktop/mcp.mjs',
    'desktop/mcp-tools.json',
    ...[...stagedSdkFiles].map((f) => `packages/plugin-sdk/${f}`),
  ]);

  // 从运行期入口开始做相对导入闭包遍历，确保每个可达文件都在 stage.mjs 交付集中
  const queue = [
    'desktop/plugin-process.mjs',
    'desktop/plugin-thread.mjs',
    'desktop/mcp.mjs',
    ...[...stagedSdkFiles].map((f) => `packages/plugin-sdk/${f}`),
  ];
  const visited = new Set();

  while (queue.length > 0) {
    const rel = queue.shift();
    if (!rel || visited.has(rel)) continue;
    visited.add(rel);
    const abs = path.join(root, rel);
    if (!existsSync(abs)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-DELIVERY-001',
          layer: 'L2',
          track: 'E',
          file: 'desktop/stage.mjs',
          message: `stage.mjs 声明复制的文件不存在：${rel}`,
          evidence: rel,
          fix: `确认 ${rel} 路径有效或从 stage.mjs 移除`,
        }),
      );
      continue;
    }
    if (!rel.endsWith('.mjs') && !rel.endsWith('.js') && !rel.endsWith('.cjs')) continue;
    const text = readFileSync(abs, 'utf8');
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const specs = [];
    function walk(node) {
      if (
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        node.moduleSpecifier &&
        ts.isStringLiteral(node.moduleSpecifier)
      ) {
        specs.push(node.moduleSpecifier.text);
      }
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        specs.push(node.arguments[0].text);
      }
      ts.forEachChild(node, walk);
    }
    walk(sf);

    for (const spec of specs) {
      if (!spec.startsWith('.')) continue;
      const targetAbs = path.resolve(path.dirname(abs), spec);
      const targetRel = relPosix(targetAbs, root);
      // 仅允许 plugin-thread.mjs 测试态条件加载 fixture.mjs（生产环境绝不执行）
      if (rel === 'desktop/plugin-thread.mjs' && targetRel === 'desktop/fixture.mjs') continue;
      if (!stagedRelSet.has(targetRel)) {
        findings.push(
          makeFinding({
            ruleId: 'PG-DELIVERY-002',
            layer: 'L2',
            track: 'E',
            file: 'desktop/stage.mjs',
            message: `成品交付物缺少运行时可达依赖：${rel} -> ${targetRel}`,
            evidence: `${rel} -> ${spec} (${targetRel})`,
            fix: `将 ${targetRel} 加入 desktop/stage.mjs 复制列表，或从生产运行时入口剥离对该文件的依赖`,
          }),
        );
      } else {
        queue.push(targetRel);
      }
    }
  }

  return { checkedFiles: visited.size, findings };
}

export function extractSemanticContractSnapshot(entryAbsPath, root = ROOT_DIR) {
  const compilerOptions = {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  };
  const program = ts.createProgram([entryAbsPath], compilerOptions);
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(entryAbsPath);
  if (!sf) throw new Error(`Cannot load contract source: ${entryAbsPath}`);

  const sym = checker.getSymbolAtLocation(sf);
  const exportsList = sym ? checker.getExportsOfModule(sym) : [];
  const symbols = {};

  for (const exp of exportsList.sort((a, b) => a.name.localeCompare(b.name))) {
    const decl = exp.valueDeclaration || exp.declarations?.[0];
    if (!decl) continue;
    const isInterface = ts.isInterfaceDeclaration(decl);
    const isTypeAlias = ts.isTypeAliasDeclaration(decl);
    if (isInterface) {
      const type = checker.getDeclaredTypeOfSymbol(exp);
      const props = {};
      for (const prop of type.getProperties().sort((a, b) => a.name.localeCompare(b.name))) {
        const propDecl = prop.valueDeclaration || prop.declarations?.[0];
        const propType = propDecl ? checker.getTypeOfSymbolAtLocation(prop, propDecl) : checker.getTypeOfSymbol(prop);
        const optional = Boolean(prop.flags & ts.SymbolFlags.Optional);
        const readonly = Boolean(
          propDecl &&
            ts.canHaveModifiers(propDecl) &&
            ts.getModifiers(propDecl)?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword),
        );
        props[prop.name] = {
          type: checker.typeToString(propType),
          optional,
          readonly,
        };
      }
      const stringIndex = type.getStringIndexType();
      symbols[exp.name] = {
        kind: 'interface',
        ...(stringIndex ? { stringIndex: checker.typeToString(stringIndex) } : {}),
        members: props,
      };
    } else if (isTypeAlias) {
      const type = checker.getDeclaredTypeOfSymbol(exp);
      symbols[exp.name] = {
        kind: 'type',
        type: checker.typeToString(type),
      };
    } else {
      const type = checker.getTypeOfSymbolAtLocation(exp, decl);
      symbols[exp.name] = {
        kind: 'value',
        type: checker.typeToString(type),
      };
    }
  }

  return {
    schemaVersion: 1,
    entry: relPosix(entryAbsPath, root),
    symbols,
  };
}

export function verifyDualContractSnapshots(root = ROOT_DIR, { update = false } = {}) {
  const findings = [];
  const pairs = [
    {
      name: 'public-plugin-v1',
      track: 'E',
      entry: path.join(root, 'packages/plugin-sdk/index.d.ts'),
      snapshotPath: PUBLIC_SNAPSHOT_PATH,
    },
    {
      name: 'private-builtin',
      track: 'B',
      entry: path.join(root, 'packages/core-contracts/src/index.ts'),
      snapshotPath: PRIVATE_SNAPSHOT_PATH,
    },
  ];

  if (update) mkdirSync(SNAPSHOT_DIR, { recursive: true });

  for (const item of pairs) {
    const actual = extractSemanticContractSnapshot(item.entry, root);
    const rendered = JSON.stringify(actual, null, 2) + '\n';
    if (update || !existsSync(item.snapshotPath)) {
      if (update) {
        writeFileSync(item.snapshotPath, rendered, 'utf8');
        continue;
      }
      findings.push(
        makeFinding({
          ruleId: 'PG-CONTRACT-001',
          layer: 'L2',
          track: item.track,
          file: relPosix(item.snapshotPath, root),
          message: `缺少契约语义快照：${item.name}`,
          evidence: relPosix(item.snapshotPath, root),
          fix: '运行 `node scripts/verify-architecture.mjs --update-snapshots` 生成并审查契约快照',
        }),
      );
      continue;
    }

    const expected = JSON.parse(readFileSync(item.snapshotPath, 'utf8').replaceAll('\r\n', '\n'));
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      const actualKeys = Object.keys(actual.symbols);
      const expectedKeys = Object.keys(expected.symbols);
      const added = actualKeys.filter((k) => !expectedKeys.includes(k));
      const removed = expectedKeys.filter((k) => !actualKeys.includes(k));
      const changed = actualKeys.filter(
        (k) => expectedKeys.includes(k) && JSON.stringify(actual.symbols[k]) !== JSON.stringify(expected.symbols[k]),
      );
      findings.push(
        makeFinding({
          ruleId: 'PG-CONTRACT-002',
          layer: 'L2',
          track: item.track,
          file: relPosix(item.entry, root),
          message: `契约语义快照漂移（${item.name}）：added=[${added.join(',')}], removed=[${removed.join(',')}], changed=[${changed.join(',')}]`,
          evidence: JSON.stringify({ added, removed, changed }),
          fix: '如为经过「3 次法则」批准的协议变更，请运行 `node scripts/verify-architecture.mjs --update-snapshots` 并同步文档',
        }),
      );
    }
  }

  return { findings };
}

export function verifyRegistryCompleteness(root = ROOT_DIR) {
  const findings = [];
  const pluginsDir = path.join(root, 'plugins');
  const diskCoreDirs = readdirSync(pluginsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('core-'))
    .map((d) => d.name)
    .sort();

  const generatedPath = path.join(root, 'packages/core-contracts/src/registry.generated.ts');
  const generatedText = existsSync(generatedPath) ? readFileSync(generatedPath, 'utf8') : '';
  const dirMatch = generatedText.match(/BUILTIN_PLUGIN_DIRS[^=]*=\s*(\[[\s\S]*?\])\s*as const/);
  const registeredDirs = dirMatch ? JSON.parse(dirMatch[1]).slice().sort() : [];

  if (JSON.stringify(diskCoreDirs) !== JSON.stringify(registeredDirs)) {
    findings.push(
      makeFinding({
        ruleId: 'PG-REG-001',
        layer: 'L2',
        track: 'B',
        file: 'scripts/builtin-registry.mjs',
        message: `磁盘 plugins/core-* 目录与构建期注册表不一致：disk=[${diskCoreDirs.join(',')}] vs registry=[${registeredDirs.join(',')}]`,
        evidence: JSON.stringify({ diskCoreDirs, registeredDirs }),
        fix: '在 scripts/builtin-registry.mjs 登记新目录并重新生成 registry.generated.ts',
      }),
    );
  }

  try {
    execFileSync(process.execPath, [path.join(root, 'scripts/builtin-registry.mjs'), '--check'], {
      cwd: root,
      stdio: 'pipe',
    });
  } catch (err) {
    findings.push(
      makeFinding({
        ruleId: 'PG-REG-002',
        layer: 'L2',
        track: 'B',
        file: 'packages/core-contracts/src/registry.generated.ts',
        message: '内置模块构建期注册表与 plugins/core-*/plugin.json 不同步',
        evidence: String(err?.stderr || err?.message || '').trim(),
        fix: '运行 `node scripts/builtin-registry.mjs` 刷新注册表',
      }),
    );
  }

  return { diskCoreDirs, findings };
}

export async function runL2Verification(root = ROOT_DIR, { updateSnapshots = false } = {}) {
  const buildGraph = await verifyBuildMetafileGraphs(root);
  const delivery = verifyStagedDeliveryClosure(root);
  const contracts = verifyDualContractSnapshots(root, { update: updateSnapshots });
  const registry = verifyRegistryCompleteness(root);
  return {
    layer: 'L2',
    graphStats: buildGraph.graphStats,
    stagedCheckedFiles: delivery.checkedFiles,
    diskCoreDirs: registry.diskCoreDirs,
    findings: [
      ...buildGraph.findings,
      ...delivery.findings,
      ...contracts.findings,
      ...registry.findings,
    ],
  };
}
