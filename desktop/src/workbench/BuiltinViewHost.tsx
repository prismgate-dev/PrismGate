import React, { Component, useMemo } from 'react';
import type { BuiltinViewContext, BuiltinWorkbenchSnapshot } from '@prismgate/core-contracts';
import { Notice } from '@prismgate/ui';
import { BUILTIN_VIEW_TABLE } from './builtin-views.js';

class BuiltinViewBoundary extends Component<
  { pageKey: string; children: React.ReactNode },
  { error: string | null }
> {
  state: { error: string | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }

  componentDidUpdate(prevProps: { pageKey: string }) {
    if (prevProps.pageKey !== this.props.pageKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <Notice>
          内置扩展页面渲染异常：{this.state.error}（可切换至插件中心或设置页继续操作）
        </Notice>
      );
    }
    return this.props.children;
  }
}

export type BuiltinViewHostProps = {
  pageKey: string;
  apiPort: number;
  loading: boolean;
  enabled: boolean;
  revision: number;
  workbench: BuiltinWorkbenchSnapshot;
  api: (action: string, args?: any) => Promise<any>;
  notify: (message: string) => void;
  reportError: (message: string) => void;
  copyText: (text: string, msg?: string) => void;
  openConfig: (moduleId: string) => void;
  enableModule: (moduleId: string) => Promise<void>;
  navigate: (pageKey: string) => void;
  onApiPortChange: (port: number) => void;
  runBusy: <T>(fn: () => Promise<T>, key?: string) => Promise<T | undefined>;
};

export function BuiltinViewHost({
  pageKey,
  apiPort,
  loading,
  enabled,
  revision,
  workbench,
  api,
  notify,
  reportError,
  copyText,
  openConfig,
  enableModule,
  navigate,
  onApiPortChange,
  runBusy,
}: BuiltinViewHostProps) {
  const entry = BUILTIN_VIEW_TABLE[pageKey];
  const ctx = useMemo<BuiltinViewContext | null>(() => {
    if (!entry) return null;
    const { moduleId } = entry;
    return {
      moduleId,
      pageKey,
      apiPort,
      loading,
      enabled,
      revision,
      workbench,
      invoke: (action, input) => api('builtin.invoke', { moduleId, action, input: input || {} }),
      reveal: (token) => api('revealManagedResource', { token }),
      notify,
      reportError,
      copyText,
      openConfig: () => openConfig(moduleId),
      enableSelf: () => enableModule(moduleId),
      navigate,
      openUrl: async (url) => {
        await runBusy(async () => {
          await api('openUrl', { url });
        });
      },
      fetchMediaPreview: (args) => api('fetchMediaPreview', args),
      runModelTest: (args) => api('testModel', args),
      onApiPortChange,
      runBusy,
    };
  }, [
    entry,
    pageKey,
    apiPort,
    loading,
    enabled,
    revision,
    workbench,
    api,
    notify,
    reportError,
    copyText,
    openConfig,
    enableModule,
    navigate,
    onApiPortChange,
    runBusy,
  ]);

  if (!entry || !ctx) return null;
  const ViewComponent = entry.Component;
  return (
    <BuiltinViewBoundary pageKey={pageKey}>
      <ViewComponent ctx={ctx} />
    </BuiltinViewBoundary>
  );
}
