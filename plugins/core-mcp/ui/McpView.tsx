import React, { useEffect, useState } from 'react';
import type { BuiltinViewContext } from '@prismgate/core-contracts';
import { type ClientTabKey, McpPage } from '../McpPage.js';

export function McpView({ ctx }: { ctx: BuiltinViewContext }) {
  const [clientTab, setClientTab] = useState<ClientTabKey>('claude');
  const [mcpInfo, setMcpInfo] = useState<any>(null);

  useEffect(() => {
    let live = true;
    ctx
      .invoke('inspect')
      .then((data) => {
        if (!live) return;
        setMcpInfo(data);
        if (typeof data?.apiPort === 'number' && data.apiPort > 0) {
          ctx.onApiPortChange(data.apiPort);
        }
      })
      .catch((e: any) => {
        if (live) ctx.reportError(e?.message || '加载 MCP & Skills 配置失败');
      });
    return () => {
      live = false;
    };
  }, [ctx.revision]);

  const effectivePort =
    typeof mcpInfo?.apiPort === 'number' && mcpInfo.apiPort > 0 ? mcpInfo.apiPort : ctx.apiPort;

  return (
    <McpPage
      clientTab={clientTab}
      setClientTab={setClientTab}
      apiPort={effectivePort}
      mcpInfo={mcpInfo}
      loading={ctx.loading}
      onRefresh={() =>
        void ctx.runBusy(async () => {
          const fresh = await ctx.invoke('inspect');
          setMcpInfo(fresh);
          if (typeof fresh?.apiPort === 'number' && fresh.apiPort > 0) {
            ctx.onApiPortChange(fresh.apiPort);
          }
          ctx.notify('MCP & Skills 配置已刷新');
        }, 'refresh-mcp')
      }
      onCopy={ctx.copyText}
      onOpenConfig={ctx.openConfig}
      onEnableMcp={() =>
        void ctx.runBusy(async () => {
          await ctx.enableSelf();
          const fresh = await ctx.invoke('inspect');
          setMcpInfo(fresh);
          ctx.notify('已启用 MCP & Skills 服务');
        }, 'enable-mcp')
      }
      onLinkSkill={(targetId) =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('linkSkill', { targetId });
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          const extra = res?.backupDir ? '（原目录已备份）' : '';
          const action = res?.deliveryMode === 'copy' ? '写入 Skill 副本到' : '将 Skill 符号链接到';
          ctx.notify(`已${action} ${res?.label || targetId}${extra}`);
        }, `link-skill-${targetId}`)
      }
      onUnlinkSkill={(targetId) =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('unlinkSkill', { targetId });
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          ctx.notify(
            res?.removed === false
              ? `${res?.label || targetId} 未发现受管理的 PrismGate Skill`
              : `已移除 ${res?.label || targetId} 的 PrismGate Skill`,
          );
        }, `unlink-skill-${targetId}`)
      }
      onLinkAllDetectedSkills={() =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('linkAllSkills');
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          const count = Array.isArray(res?.linked) ? res.linked.length : 0;
          const failed = Array.isArray(res?.failed) ? res.failed.length : 0;
          const extra = failed > 0 ? `（${failed} 个失败）` : '';
          ctx.notify(`已为 ${count} 个已检测 Agent 接入 PrismGate Skill${extra}`);
        }, 'link-all-skills')
      }
      onSyncAllDetectedMcp={() =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('syncAllMcp');
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          const count = Array.isArray(res?.synced) ? res.synced.length : 0;
          const conflicts = Array.isArray(res?.conflicts) ? res.conflicts.length : 0;
          const extra = conflicts > 0 ? `（跳过 ${conflicts} 个手动配置）` : '';
          ctx.notify(`已为 ${count} 个已检测 Agent 同步 PrismGate MCP${extra}`);
        }, 'sync-all-mcp')
      }
      onSyncMcp={(targetId) =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('syncMcp', { targetId });
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          ctx.notify(`已将 PrismGate MCP 同步到 ${res?.label || targetId}`);
        }, `sync-mcp-${targetId}`)
      }
      onRemoveMcp={(targetId) =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('removeMcp', { targetId });
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          ctx.notify(
            res?.removed === false
              ? `${res?.label || targetId} 中未找到 PrismGate MCP 配置`
              : `已从 ${res?.label || targetId} 移除 PrismGate MCP`,
          );
        }, `remove-mcp-${targetId}`)
      }
      onRotateAgentKey={() =>
        void ctx.runBusy(async () => {
          const res = await ctx.invoke('rotateKey');
          if (res?.skill) {
            setMcpInfo((prev: any) => (prev ? { ...prev, skill: res.skill } : prev));
          }
          ctx.notify('已重新生成本机专用子密钥并更新托管库');
        }, 'rotate-agent-key')
      }
      onOpenSkillFolder={(token) =>
        void ctx.runBusy(async () => {
          await ctx.reveal(token);
        }, 'reveal-managed-resource')
      }
    />
  );
}
