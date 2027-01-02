import type React from 'react';
import type { BuiltinViewContext } from '@prismgate/core-contracts';
import { McpView } from '../../../plugins/core-mcp/ui/McpView.js';
import { PlaygroundView } from '../../../plugins/core-playground/ui/PlaygroundView.js';

export type BuiltinViewRegistration = {
  moduleId: string;
  Component: React.ComponentType<{ ctx: BuiltinViewContext }>;
};

/**
 * 编译期装配的内置扩展页面表。
 * 宿主 `desktop/src/index.tsx` 仅通过 `<BuiltinViewHost pageKey={...} />` 渲染，
 * 不再静态导入或硬编码具体内置扩展页面。
 */
export const BUILTIN_VIEW_TABLE: Readonly<Record<string, BuiltinViewRegistration>> = {
  mcp: {
    moduleId: 'core.mcp',
    Component: McpView,
  },
  playground: {
    moduleId: 'core.playground',
    Component: PlaygroundView,
  },
};

export function hasBuiltinView(pageKey: string): boolean {
  return Object.prototype.hasOwnProperty.call(BUILTIN_VIEW_TABLE, pageKey);
}
