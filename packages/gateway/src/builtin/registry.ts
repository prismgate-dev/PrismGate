import type { BuiltinBackendModule } from '@prismgate/core-contracts';
import { mcpBackendModule } from '../../../../plugins/core-mcp/backend/index.js';

/**
 * 编译期装配的可信内置后端模块列表。
 * 宿主 `service.ts` / `routes.ts` 仅依赖本装配表，不直接引用任何具体内置模块实现。
 */
export const BUILTIN_BACKEND_MODULES: readonly BuiltinBackendModule[] = [
  mcpBackendModule,
];
