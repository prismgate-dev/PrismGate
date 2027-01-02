import React, { useEffect, useState } from 'react';
import type { BuiltinViewContext } from '@prismgate/core-contracts';
import { PlaygroundPage, type usePlaygroundPageState } from '../PlaygroundPage.js';

type PlaygroundStateSnapshot = {
  modalityFilter: ReturnType<typeof usePlaygroundPageState>['modalityFilter'];
  selectedId: string;
  prompt: string;
  running: boolean;
  history: ReturnType<typeof usePlaygroundPageState>['history'];
  activeRunId: string;
};

// 模块内会话态缓存：切换工作台页面时保留演练场输入与历史记录，宿主无需感知具体状态结构
let cachedSession: PlaygroundStateSnapshot = {
  modalityFilter: 'all',
  selectedId: '',
  prompt: '',
  running: false,
  history: [],
  activeRunId: '',
};

function usePersistedPlaygroundState(): ReturnType<typeof usePlaygroundPageState> {
  const [modalityFilter, setModalityFilter] = useState(cachedSession.modalityFilter);
  const [selectedId, setSelectedId] = useState(cachedSession.selectedId);
  const [prompt, setPrompt] = useState(cachedSession.prompt);
  const [running, setRunning] = useState(cachedSession.running);
  const [history, setHistory] = useState(cachedSession.history);
  const [activeRunId, setActiveRunId] = useState(cachedSession.activeRunId);

  useEffect(() => {
    cachedSession = { modalityFilter, selectedId, prompt, running, history, activeRunId };
  }, [modalityFilter, selectedId, prompt, running, history, activeRunId]);

  return {
    modalityFilter,
    setModalityFilter,
    selectedId,
    setSelectedId,
    prompt,
    setPrompt,
    running,
    setRunning,
    history,
    setHistory,
    activeRunId,
    setActiveRunId,
  };
}

export function PlaygroundView({ ctx }: { ctx: BuiltinViewContext }) {
  const viewState = usePersistedPlaygroundState();
  return (
    <PlaygroundPage
      viewState={viewState}
      options={[...ctx.workbench.options]}
      products={[...ctx.workbench.products]}
      installed={[...ctx.workbench.installed]}
      online={ctx.workbench.online}
      loading={ctx.loading}
      onRunTest={ctx.runModelTest}
      onCopy={ctx.copyText}
      onOpenUrl={(url) => void ctx.openUrl(url)}
      onBrowsePlugins={() => ctx.navigate('plugins')}
      fetchMediaPreview={ctx.fetchMediaPreview}
    />
  );
}
