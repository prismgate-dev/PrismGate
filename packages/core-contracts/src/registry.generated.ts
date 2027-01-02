// 自动生成文件 — 请勿手动修改。运行 `node scripts/builtin-registry.mjs` 重新生成。
import type { BuiltinModuleManifest } from './index.js';

export type BuiltinWorkspaceProfile = {
  id: string;
  name: string;
  description: string;
  enabledIds: readonly string[];
};

export type BuiltinViewRegistryEntry = {
  moduleId: string;
  pageKey: string;
  index: number;
  title: string;
  glyph: number;
  group: 'workspace' | 'manage';
  order: number;
  aliases?: readonly string[];
  keywords?: readonly string[];
  commandId: string;
  commandCategory: string;
};

export const BUILTIN_PLUGIN_DIRS: readonly string[] = [
  "core-overview",
  "core-playground",
  "core-routes",
  "core-tasks",
  "core-analytics",
  "core-access",
  "core-mcp",
  "core-storage",
  "core-backup"
] as const;

export const BUILTIN_MANIFESTS: readonly BuiltinModuleManifest[] = [
  {
    "id": "core.overview",
    "dir": "core-overview",
    "name": "工作台概览",
    "description": "展示运行状态、网关地址、可用账号与近期任务。",
    "category": "workspace",
    "pageKey": "overview",
    "defaultEnabled": true,
    "disableImpact": "隐藏概览入口，打开应用时自动进入插件中心",
    "configSchema": [
      {
        "key": "showRecentTasks",
        "label": "展示近期任务卡片",
        "type": "boolean",
        "default": true
      }
    ]
  },
  {
    "id": "core.playground",
    "dir": "core-playground",
    "name": "多模态演练场",
    "description": "在本机网关试用文本、图像、视频与音频模型。",
    "category": "workspace",
    "pageKey": "playground",
    "defaultEnabled": true,
    "disableImpact": "隐藏多模态演练场页面",
    "configSchema": []
  },
  {
    "id": "core.routes",
    "dir": "core-routes",
    "name": "路由策略",
    "description": "配置多模型容灾队列、优先级回退与路由预检。",
    "category": "workspace",
    "pageKey": "route",
    "defaultEnabled": true,
    "disableImpact": "隐藏路由策略页，且停用 group/* 路由组转发（仅保留直连模型）",
    "configSchema": []
  },
  {
    "id": "core.tasks",
    "dir": "core-tasks",
    "name": "任务与作品",
    "description": "查看历史生成任务、媒体预览与作品归档。",
    "category": "workspace",
    "pageKey": "tasks",
    "defaultEnabled": true,
    "disableImpact": "隐藏任务与作品页并暂停前端任务轮询（不删除历史任务与媒体）",
    "configSchema": []
  },
  {
    "id": "core.analytics",
    "dir": "core-analytics",
    "name": "用量统计",
    "description": "按时间统计模型调用次数、成功率与平均耗时。",
    "category": "manage",
    "pageKey": "stats",
    "defaultEnabled": true,
    "disableImpact": "隐藏用量统计页并停用后台统计聚合查询",
    "configSchema": []
  },
  {
    "id": "core.access",
    "dir": "core-access",
    "name": "API 接入",
    "description": "管理 OpenAI 兼容网关地址、子密钥签发与客户端接入示例。",
    "category": "manage",
    "pageKey": "access",
    "defaultEnabled": true,
    "disableImpact": "隐藏 API 接入与子密钥管理页（已签发密钥不受影响）",
    "configSchema": []
  },
  {
    "id": "core.mcp",
    "dir": "core-mcp",
    "name": "MCP & Skills",
    "description": "为外部 AI Agent 提供一键安装的 Agent Skill 与本机 MCP 工具接入配置。",
    "category": "protocol",
    "pageKey": "mcp",
    "featureKey": "mcp",
    "defaultEnabled": true,
    "disableImpact": "隐藏 MCP & Skills 接入页并标记本机 MCP / Skill 工具服务为停用",
    "configSchema": [
      {
        "key": "exposeImage",
        "label": "暴露生图工具",
        "type": "boolean",
        "default": true
      },
      {
        "key": "exposeVideo",
        "label": "暴露生视频工具",
        "type": "boolean",
        "default": true
      },
      {
        "key": "exposeAudio",
        "label": "暴露语音与音乐工具",
        "type": "boolean",
        "default": true
      }
    ]
  },
  {
    "id": "core.storage",
    "dir": "core-storage",
    "name": "存储治理",
    "description": "管理隔离浏览器缓存、孤儿目录回收、资产配额与 SQLite 空间压缩。",
    "category": "system",
    "featureKey": "storage",
    "defaultEnabled": true,
    "disableImpact": "隐藏设置内存储面板并真正暂停后台自动缓存清理定时任务",
    "configSchema": [
      {
        "key": "autoCleanEnabled",
        "label": "启用后台定时缓存维护",
        "type": "boolean",
        "default": true
      }
    ]
  },
  {
    "id": "core.backup",
    "dir": "core-backup",
    "name": "配置与快照备份",
    "description": "管理配置快照、备份与旧版数据迁移。",
    "category": "system",
    "featureKey": "backup",
    "defaultEnabled": true,
    "disableImpact": "隐藏设置内备份与旧版迁移区块（已有备份文件保留）",
    "configSchema": []
  }
] as const;

export const BUILTIN_VIEW_ENTRIES: readonly BuiltinViewRegistryEntry[] = [
  {
    "moduleId": "core.overview",
    "pageKey": "overview",
    "index": 0,
    "title": "概览",
    "glyph": 16,
    "group": "workspace",
    "order": 0,
    "keywords": [
      "工作台概览",
      "跳转概览",
      "概览",
      "首页",
      "总览",
      "overview",
      "home",
      "gl",
      "tzgl",
      "gailan"
    ],
    "commandId": "host.nav.overview",
    "commandCategory": "导航"
  },
  {
    "moduleId": "core.playground",
    "pageKey": "playground",
    "index": 7,
    "title": "演练场",
    "glyph": 20,
    "group": "workspace",
    "order": 20,
    "keywords": [
      "演练场",
      "试用",
      "测试",
      "调试",
      "playground",
      "ylc"
    ],
    "commandId": "host.nav.playground",
    "commandCategory": "导航"
  },
  {
    "moduleId": "core.routes",
    "pageKey": "route",
    "index": 2,
    "title": "路由策略",
    "glyph": 21,
    "group": "workspace",
    "order": 30,
    "aliases": [
      "routes"
    ],
    "keywords": [
      "路由",
      "路由策略",
      "容灾",
      "route",
      "routes",
      "ly"
    ],
    "commandId": "host.nav.route",
    "commandCategory": "导航"
  },
  {
    "moduleId": "core.tasks",
    "pageKey": "tasks",
    "index": 3,
    "title": "任务与作品",
    "glyph": 2,
    "group": "workspace",
    "order": 40,
    "keywords": [
      "任务",
      "作品",
      "历史",
      "tasks",
      "rw"
    ],
    "commandId": "host.nav.tasks",
    "commandCategory": "导航"
  },
  {
    "moduleId": "core.analytics",
    "pageKey": "usage",
    "index": 4,
    "title": "用量统计",
    "glyph": 14,
    "group": "manage",
    "order": 0,
    "aliases": [
      "stats"
    ],
    "keywords": [
      "用量",
      "统计",
      "消费",
      "报表",
      "usage",
      "stats",
      "yl",
      "yltj",
      "yongliang"
    ],
    "commandId": "host.nav.usage",
    "commandCategory": "管理"
  },
  {
    "moduleId": "core.access",
    "pageKey": "keys",
    "index": 5,
    "title": "API 接入",
    "glyph": 15,
    "group": "manage",
    "order": 10,
    "aliases": [
      "access"
    ],
    "keywords": [
      "子密钥",
      "管理子密钥",
      "密钥",
      "接入",
      "keys",
      "access",
      "glzmy",
      "miyao"
    ],
    "commandId": "host.keys",
    "commandCategory": "管理"
  },
  {
    "moduleId": "core.mcp",
    "pageKey": "mcp",
    "index": 8,
    "title": "MCP & Skills",
    "glyph": 22,
    "group": "manage",
    "order": 20,
    "aliases": [
      "skills"
    ],
    "keywords": [
      "mcp",
      "skill",
      "skills",
      "技能",
      "agent",
      "claude",
      "codex",
      "协议",
      "服务",
      "工具"
    ],
    "commandId": "host.nav.mcp",
    "commandCategory": "管理"
  }
] as const;

export const BUILTIN_ICON_GLYPHS: Readonly<Record<string, number>> = {
  "core.overview": 16,
  "core.playground": 20,
  "core.routes": 21,
  "core.tasks": 2,
  "core.analytics": 14,
  "core.access": 15,
  "core.mcp": 22,
  "core.storage": 3
} as const;

export const BUILTIN_ICON_PATHS: Readonly<Record<string, string>> = {
  "core.backup": "M21 8v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8M3 4h18v4H3zM10 12h4"
} as const;

export const BUILTIN_WORKSPACE_PROFILES: readonly BuiltinWorkspaceProfile[] = [
  {
    "id": "full",
    "name": "全能工作台",
    "description": "开启全部内置插件。",
    "enabledIds": [
      "core.overview",
      "core.playground",
      "core.routes",
      "core.tasks",
      "core.analytics",
      "core.access",
      "core.mcp",
      "core.storage",
      "core.backup"
    ]
  },
  {
    "id": "gateway-minimal",
    "name": "极简纯 API 网关",
    "description": "保留概览、路由策略与 API 接入。",
    "enabledIds": [
      "core.overview",
      "core.routes",
      "core.access"
    ]
  },
  {
    "id": "creator-studio",
    "name": "创作演练台",
    "description": "专注多模态演练、任务作品与存储治理。",
    "enabledIds": [
      "core.overview",
      "core.playground",
      "core.tasks",
      "core.storage"
    ]
  },
  {
    "id": "mcp-developer",
    "name": "MCP 开发者模式",
    "description": "配置 MCP 与 API 接入，管理路由并查看用量。",
    "enabledIds": [
      "core.overview",
      "core.access",
      "core.mcp",
      "core.routes",
      "core.analytics"
    ]
  }
] as const;
