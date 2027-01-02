import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ROOT_DIR,
  makeFinding,
  relPosix,
  toPosix,
  ts,
  walkSourceFiles,
} from './common.mjs';

const ASSEMBLY_WHITELIST = new Set([
  'packages/gateway/src/builtin/registry.ts',
  'desktop/src/workbench/builtin-views.ts',
]);

function classifyZone(relPath) {
  const p = toPosix(relPath);
  if (p.startsWith('plugins/core-')) {
    const parts = p.split('/');
    return { zone: 'builtin', moduleDir: parts[1], track: 'B' };
  }
  if (p.startsWith('packages/core-contracts/')) return { zone: 'core-contracts', track: 'B' };
  if (p.startsWith('packages/ui/')) return { zone: 'shared-ui', track: 'H' };
  if (p.startsWith('packages/plugin-sdk/')) return { zone: 'plugin-sdk', track: 'E' };
  if (p.startsWith('packages/gateway/')) return { zone: 'gateway', track: 'H' };
  if (p.startsWith('desktop/')) return { zone: 'desktop', track: 'H' };
  return { zone: 'other', track: 'H' };
}

function resolveTargetZone(fromRel, specifier, root = ROOT_DIR) {
  const spec = String(specifier || '').trim();
  if (!spec) return null;
  if (spec.startsWith('node:')) return { zone: 'node-builtin', resolvedRel: spec };
  if (spec === '@prismgate/ui' || spec.startsWith('@prismgate/ui/')) {
    return { zone: 'shared-ui', resolvedRel: spec };
  }
  if (spec === '@prismgate/core-contracts' || spec.startsWith('@prismgate/core-contracts/')) {
    return { zone: 'core-contracts', resolvedRel: spec };
  }
  if (spec === '@prismgate/plugin-sdk' || spec.startsWith('@prismgate/plugin-sdk/')) {
    return { zone: 'plugin-sdk', resolvedRel: spec };
  }
  if (spec.startsWith('@prismgate/gateway/')) {
    return { zone: 'gateway', resolvedRel: spec };
  }
  if (spec.startsWith('.') || spec.startsWith('/')) {
    const fromAbs = path.resolve(root, fromRel);
    const resolvedAbs = path.resolve(path.dirname(fromAbs), spec);
    const resolvedRel = relPosix(resolvedAbs, root);
    return { ...classifyZone(resolvedRel), resolvedRel };
  }
  // 第三方 npm 包（react、fastify 等）
  return { zone: 'external-pkg', resolvedRel: spec };
}

function extractStaticString(node) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = extractStaticString(node.left);
    const right = extractStaticString(node.right);
    if (left !== null && right !== null) return left + right;
  }
  return null;
}

function checkEdge(fromRel, fromInfo, specifier, line, findings, root = ROOT_DIR) {
  const target = resolveTargetZone(fromRel, specifier, root);
  if (!target) return;

  // 1. 内置模块（plugins/core-*）
  if (fromInfo.zone === 'builtin') {
    if (target.zone === 'desktop' || target.zone === 'gateway') {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-001',
          layer: 'L1',
          track: 'B',
          file: fromRel,
          line,
          message: `内置模块 ${fromInfo.moduleDir} 禁止依赖宿主实现（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '改为通过 @prismgate/core-contracts 能力接口或 @prismgate/ui 共享组件接入，或将资源归属迁入模块目录',
        }),
      );
      return;
    }
    if (target.zone === 'plugin-sdk') {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-004',
          layer: 'L1',
          track: 'B',
          file: fromRel,
          line,
          message: `内置模块 ${fromInfo.moduleDir} 不得反向依赖外部插件公开 SDK（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '内置模块请使用私有 @prismgate/core-contracts',
        }),
      );
      return;
    }
    if (target.zone === 'builtin' && target.moduleDir && target.moduleDir !== fromInfo.moduleDir) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-003',
          layer: 'L1',
          track: 'B',
          file: fromRel,
          line,
          message: `禁止内置模块跨模块直接导入（${fromInfo.moduleDir} -> ${target.moduleDir}）`,
          evidence: specifier,
          fix: '公共契约提取到 @prismgate/core-contracts，公共组件提取到 @prismgate/ui',
        }),
      );
      return;
    }
    if (target.zone === 'shared-ui' && specifier.startsWith('.')) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-001',
          layer: 'L1',
          track: 'B',
          file: fromRel,
          line,
          message: `内置模块应通过包名 @prismgate/ui 导入共享组件，禁止相对路径穿透（${specifier}）`,
          evidence: specifier,
          fix: "改用 `import { ... } from '@prismgate/ui'`",
        }),
      );
    }
    return;
  }

  // 2. 宿主业务层（gateway / desktop）禁止直接导入 plugins/core-*（仅允许 2 个编译期装配白名单）
  if ((fromInfo.zone === 'gateway' || fromInfo.zone === 'desktop') && target.zone === 'builtin') {
    if (!ASSEMBLY_WHITELIST.has(fromRel)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-002',
          layer: 'L1',
          track: 'H',
          file: fromRel,
          line,
          message: `宿主业务文件禁止直接导入内置模块实现（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '通过 packages/gateway/src/builtin/registry.ts 或 desktop/src/workbench/builtin-views.ts 统一装配',
        }),
      );
    }
    return;
  }

  // 3. 共享 UI（packages/ui）禁止反向依赖 desktop / gateway / plugins / core-contracts
  if (fromInfo.zone === 'shared-ui') {
    if (['desktop', 'gateway', 'builtin', 'plugin-sdk'].includes(target.zone)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-010',
          layer: 'L1',
          track: 'H',
          file: fromRel,
          line,
          message: `共享 UI 包禁止反向依赖 ${target.zone}（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '保持 @prismgate/ui 为纯无业务展示组件库，通过 props 注入回调',
        }),
      );
    }
    return;
  }

  // 4. 私有核心契约（packages/core-contracts）禁止依赖任何实现层
  if (fromInfo.zone === 'core-contracts') {
    if (['desktop', 'gateway', 'builtin', 'plugin-sdk', 'shared-ui'].includes(target.zone)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-004',
          layer: 'L1',
          track: 'B',
          file: fromRel,
          line,
          message: `私有契约包 @prismgate/core-contracts 禁止依赖实现层 ${target.zone}（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '仅在 core-contracts 中保留纯类型定义与无副作用清单数据',
        }),
      );
    }
    return;
  }

  // 5. 公开 SDK（packages/plugin-sdk）禁止依赖 core-contracts / gateway / desktop / plugins
  if (fromInfo.zone === 'plugin-sdk') {
    if (['core-contracts', 'gateway', 'desktop', 'builtin', 'shared-ui'].includes(target.zone)) {
      findings.push(
        makeFinding({
          ruleId: 'PG-ARCH-004',
          layer: 'L1',
          track: 'E',
          file: fromRel,
          line,
          message: `公开 SDK 禁止依赖私有实现或内置契约 ${target.zone}（${target.resolvedRel}）`,
          evidence: specifier,
          fix: '保持 @prismgate/plugin-sdk 100% 独立自足，与宿主及内置契约完全隔离',
        }),
      );
    }
  }
}

export function analyzeSourceAst(filePath, content, root = ROOT_DIR) {
  const fromRel = relPosix(filePath, root);
  const fromInfo = classifyZone(fromRel);
  const findings = [];
  const scriptKind = filePath.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : filePath.endsWith('.ts') || filePath.endsWith('.mts') || filePath.endsWith('.cts')
      ? ts.ScriptKind.TS
      : ts.ScriptKind.JS;
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, scriptKind);

  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  function visit(node) {
    // import ... from 'x' / export ... from 'x'
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      checkEdge(fromRel, fromInfo, node.moduleSpecifier.text, lineOf(node), findings, root);
    }

    // import x = require('y')
    if (
      ts.isExternalModuleReference(node) &&
      node.expression &&
      ts.isStringLiteral(node.expression)
    ) {
      checkEdge(fromRel, fromInfo, node.expression.text, lineOf(node), findings, root);
    }

    // import('x') type node
    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      checkEdge(fromRel, fromInfo, node.argument.literal.text, lineOf(node), findings, root);
    }

    // require(...) / import(...) / createRequire(...)
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isDynamicImport = expr.kind === ts.SyntaxKind.ImportKeyword;
      const isRequire = ts.isIdentifier(expr) && expr.text === 'require';
      const isCreateRequire =
        (ts.isIdentifier(expr) && expr.text === 'createRequire') ||
        (ts.isPropertyAccessExpression(expr) && expr.name.text === 'createRequire');

      if (isCreateRequire && fromInfo.zone === 'builtin') {
        findings.push(
          makeFinding({
            ruleId: 'PG-ARCH-005',
            layer: 'L1',
            track: 'B',
            file: fromRel,
            line: lineOf(node),
            message: `内置模块 ${fromInfo.moduleDir} 禁止使用 createRequire 绕过静态依赖检查`,
            evidence: node.getText(sf).slice(0, 120),
            fix: '改为标准静态 import，并通过 @prismgate/core-contracts 获取宿主能力',
          }),
        );
      }

      if (isDynamicImport || isRequire) {
        const arg0 = node.arguments[0];
        const lit = extractStaticString(arg0);
        if (lit !== null) {
          checkEdge(fromRel, fromInfo, lit, lineOf(node), findings, root);
        } else if (fromInfo.zone === 'builtin') {
          findings.push(
            makeFinding({
              ruleId: 'PG-ARCH-005',
              layer: 'L1',
              track: 'B',
              file: fromRel,
              line: lineOf(node),
              message: `内置模块 ${fromInfo.moduleDir} 禁止不可静态解析的动态加载（UNRESOLVED）`,
              evidence: node.getText(sf).slice(0, 120),
              fix: '使用静态字面量 import，确保 L1/L2 依赖图可完整验证',
            }),
          );
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return findings;
}

export function runL1AstVerification(root = ROOT_DIR) {
  const scanDirs = [
    'packages/gateway/src',
    'packages/core-contracts/src',
    'packages/ui/src',
    'packages/plugin-sdk',
    'desktop/src',
    'plugins',
  ];
  const findings = [];
  let scannedFiles = 0;

  for (const relDir of scanDirs) {
    const absDir = path.join(root, relDir);
    if (!existsSync(absDir)) continue;
    for (const file of walkSourceFiles(absDir)) {
      const rel = relPosix(file, root);
      // 跳过测试辅助脚本
      if (rel.endsWith('-test.mjs') || rel.endsWith('.test.mjs')) continue;
      scannedFiles++;
      const text = readFileSync(file, 'utf8');
      findings.push(...analyzeSourceAst(file, text, root));
    }
  }

  return {
    layer: 'L1',
    scannedFiles,
    findings,
  };
}
