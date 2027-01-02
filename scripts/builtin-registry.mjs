#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pluginsDir = path.join(rootDir, 'plugins');
const outputPath = path.join(rootDir, 'packages', 'core-contracts', 'src', 'registry.generated.ts');

const CANONICAL_CORE_DIRS = [
  'core-overview',
  'core-playground',
  'core-routes',
  'core-tasks',
  'core-analytics',
  'core-access',
  'core-mcp',
  'core-storage',
  'core-backup',
];

const SHELL_VIEW_META = {
  'core.overview': {
    pageKey: 'overview',
    index: 0,
    title: '概览',
    glyph: 16,
    group: 'workspace',
    order: 0,
    keywords: ['工作台概览', '跳转概览', '概览', '首页', '总览', 'overview', 'home', 'gl', 'tzgl', 'gailan'],
    commandId: 'host.nav.overview',
    commandCategory: '导航',
  },
  'core.playground': {
    pageKey: 'playground',
    index: 7,
    title: '演练场',
    glyph: 20,
    group: 'workspace',
    order: 20,
    keywords: ['演练场', '试用', '测试', '调试', 'playground', 'ylc'],
    commandId: 'host.nav.playground',
    commandCategory: '导航',
  },
  'core.routes': {
    pageKey: 'route',
    index: 2,
    title: '路由策略',
    glyph: 21,
    group: 'workspace',
    order: 30,
    aliases: ['routes'],
    keywords: ['路由', '路由策略', '容灾', 'route', 'routes', 'ly'],
    commandId: 'host.nav.route',
    commandCategory: '导航',
  },
  'core.tasks': {
    pageKey: 'tasks',
    index: 3,
    title: '任务与作品',
    glyph: 2,
    group: 'workspace',
    order: 40,
    keywords: ['任务', '作品', '历史', 'tasks', 'rw'],
    commandId: 'host.nav.tasks',
    commandCategory: '导航',
  },
  'core.analytics': {
    pageKey: 'usage',
    index: 4,
    title: '用量统计',
    glyph: 14,
    group: 'manage',
    order: 0,
    aliases: ['stats'],
    keywords: ['用量', '统计', '消费', '报表', 'usage', 'stats', 'yl', 'yltj', 'yongliang'],
    commandId: 'host.nav.usage',
    commandCategory: '管理',
  },
  'core.access': {
    pageKey: 'keys',
    index: 5,
    title: 'API 接入',
    glyph: 15,
    group: 'manage',
    order: 10,
    aliases: ['access'],
    keywords: ['子密钥', '管理子密钥', '密钥', '接入', 'keys', 'access', 'glzmy', 'miyao'],
    commandId: 'host.keys',
    commandCategory: '管理',
  },
  'core.mcp': {
    pageKey: 'mcp',
    index: 8,
    title: 'MCP & Skills',
    glyph: 22,
    group: 'manage',
    order: 20,
    aliases: ['skills'],
    keywords: ['mcp', 'skill', 'skills', '技能', 'agent', 'claude', 'codex', '协议', '服务', '工具'],
    commandId: 'host.nav.mcp',
    commandCategory: '管理',
  },
  'core.storage': {
    glyph: 3,
  },
  'core.backup': {
    iconPath: 'M21 8v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8M3 4h18v4H3zM10 12h4',
  },
};

const WORKSPACE_PROFILES = [
  {
    id: 'full',
    name: '全能工作台',
    description: '开启全部内置插件。',
    enabledIds: [
      'core.overview',
      'core.playground',
      'core.routes',
      'core.tasks',
      'core.analytics',
      'core.access',
      'core.mcp',
      'core.storage',
      'core.backup',
    ],
  },
  {
    id: 'gateway-minimal',
    name: '极简纯 API 网关',
    description: '保留概览、路由策略与 API 接入。',
    enabledIds: ['core.overview', 'core.routes', 'core.access'],
  },
  {
    id: 'creator-studio',
    name: '创作演练台',
    description: '专注多模态演练、任务作品与存储治理。',
    enabledIds: ['core.overview', 'core.playground', 'core.tasks', 'core.storage'],
  },
  {
    id: 'mcp-developer',
    name: 'MCP 开发者模式',
    description: '配置 MCP 与 API 接入，管理路由并查看用量。',
    enabledIds: ['core.overview', 'core.access', 'core.mcp', 'core.routes', 'core.analytics'],
  },
];

function loadCoreManifests() {
  const seenIds = new Set();
  const seenDirs = new Set();
  const seenPageKeys = new Set();
  const manifests = [];

  for (const dir of CANONICAL_CORE_DIRS) {
    const manifestPath = path.join(pluginsDir, dir, 'plugin.json');
    if (!existsSync(manifestPath)) {
      throw new Error(`Missing core manifest: ${manifestPath}`);
    }
    const raw = JSON.parse(readFileSync(manifestPath, 'utf8'));
    if (typeof raw.id !== 'string' || !raw.id.startsWith('core.')) {
      throw new Error(`Invalid core manifest id in ${manifestPath}`);
    }
    if (raw.dir !== dir) {
      throw new Error(`Manifest dir mismatch in ${manifestPath}: expected ${dir}, got ${raw.dir}`);
    }
    if (seenIds.has(raw.id)) throw new Error(`Duplicate core id: ${raw.id}`);
    if (seenDirs.has(raw.dir)) throw new Error(`Duplicate core dir: ${raw.dir}`);
    seenIds.add(raw.id);
    seenDirs.add(raw.dir);
    if (raw.pageKey) {
      if (seenPageKeys.has(raw.pageKey)) throw new Error(`Duplicate pageKey: ${raw.pageKey}`);
      seenPageKeys.add(raw.pageKey);
    }
    const meta = SHELL_VIEW_META[raw.id] || {};
    manifests.push({
      id: raw.id,
      dir: raw.dir,
      name: raw.name,
      description: raw.description,
      category: raw.category,
      ...(raw.pageKey ? { pageKey: raw.pageKey } : {}),
      ...(raw.featureKey ? { featureKey: raw.featureKey } : {}),
      defaultEnabled: raw.defaultEnabled !== false,
      ...(raw.disableImpact ? { disableImpact: raw.disableImpact } : {}),
      configSchema: Array.isArray(raw.configSchema) ? raw.configSchema : [],
      ...(typeof meta.glyph === 'number' ? { glyph: meta.glyph } : {}),
      ...(meta.iconPath ? { iconPath: meta.iconPath } : {}),
      ...(meta.pageKey
        ? {
            view: {
              pageKey: meta.pageKey,
              index: meta.index,
              title: meta.title,
              glyph: meta.glyph,
              group: meta.group,
              order: meta.order,
              ...(meta.aliases ? { aliases: meta.aliases } : {}),
              ...(meta.keywords ? { keywords: meta.keywords } : {}),
              commandId: meta.commandId,
              commandCategory: meta.commandCategory,
            },
          }
        : {}),
    });
  }

  for (const profile of WORKSPACE_PROFILES) {
    for (const id of profile.enabledIds) {
      if (!seenIds.has(id)) {
        throw new Error(`Workspace profile "${profile.id}" references unknown core id: ${id}`);
      }
    }
  }

  return manifests;
}

function renderGeneratedFile(manifests) {
  const dirs = manifests.map((m) => m.dir);
  const iconMap = {};
  const iconPathMap = {};
  for (const m of manifests) {
    if (typeof m.glyph === 'number') iconMap[m.id] = m.glyph;
    if (typeof m.iconPath === 'string') iconPathMap[m.id] = m.iconPath;
  }

  const lines = [
    '// 自动生成文件 — 请勿手动修改。运行 `node scripts/builtin-registry.mjs` 重新生成。',
    "import type { BuiltinModuleManifest } from './index.js';",
    '',
    'export type BuiltinWorkspaceProfile = {',
    '  id: string;',
    '  name: string;',
    '  description: string;',
    '  enabledIds: readonly string[];',
    '};',
    '',
    'export type BuiltinViewRegistryEntry = {',
    '  moduleId: string;',
    '  pageKey: string;',
    '  index: number;',
    '  title: string;',
    '  glyph: number;',
    "  group: 'workspace' | 'manage';",
    '  order: number;',
    '  aliases?: readonly string[];',
    '  keywords?: readonly string[];',
    '  commandId: string;',
    '  commandCategory: string;',
    '};',
    '',
    `export const BUILTIN_PLUGIN_DIRS: readonly string[] = ${JSON.stringify(dirs, null, 2)} as const;`,
    '',
    `export const BUILTIN_MANIFESTS: readonly BuiltinModuleManifest[] = ${JSON.stringify(
      manifests.map(({ glyph: _g, iconPath: _ip, view: _v, ...rest }) => rest),
      null,
      2,
    )} as const;`,
    '',
    `export const BUILTIN_VIEW_ENTRIES: readonly BuiltinViewRegistryEntry[] = ${JSON.stringify(
      manifests
        .filter((m) => m.view)
        .map((m) => ({
          moduleId: m.id,
          ...m.view,
        })),
      null,
      2,
    )} as const;`,
    '',
    `export const BUILTIN_ICON_GLYPHS: Readonly<Record<string, number>> = ${JSON.stringify(iconMap, null, 2)} as const;`,
    '',
    `export const BUILTIN_ICON_PATHS: Readonly<Record<string, string>> = ${JSON.stringify(iconPathMap, null, 2)} as const;`,
    '',
    `export const BUILTIN_WORKSPACE_PROFILES: readonly BuiltinWorkspaceProfile[] = ${JSON.stringify(WORKSPACE_PROFILES, null, 2)} as const;`,
    '',
  ];
  return lines.join('\n');
}

const manifests = loadCoreManifests();
const rendered = renderGeneratedFile(manifests);

if (process.argv.includes('--check')) {
  const existing = existsSync(outputPath) ? readFileSync(outputPath, 'utf8').replaceAll('\r\n', '\n') : '';
  if (existing !== rendered) {
    console.error('packages/core-contracts/src/registry.generated.ts is out of date. Run `node scripts/builtin-registry.mjs`.');
    process.exit(1);
  }
  console.log('builtin-registry: OK (' + manifests.length + ' core modules)');
} else {
  writeFileSync(outputPath, rendered, 'utf8');
  console.log('Generated ' + path.relative(rootDir, outputPath) + ' (' + manifests.length + ' core modules)');
}
