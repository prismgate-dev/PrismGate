# PrismGate 当前状态（NOW）

> 本文为跨会话 30 秒接管入口（硬限制 ≤ 80 行，仅记录现行真相；阶段规划见 [ROADMAP.md](../ROADMAP.md)，历史验收档案见 [VERIFICATION.md](../VERIFICATION.md)）。

## 基线

- **当前源码版本**：`3.0.0-beta.3`（与 `package.json` 保持一致）
- **活跃主线**：`protocolVersion: 1` 零耦合协议封口 + 内置扩展（`core-mcp`）宿主解耦 + 跨 Agent Skills/MCP 加固
- **近期已落地基线**：
  - 外部插件零耦合与黑盒 SDK：`protocol-contract-lock.test.mjs`、`zero-coupling-guard.test.mjs`、`CONTRACT.md`、`prismgate test` Mock Host。
  - 跨 Agent Skills（符号链接 / 副本分发、Claude Desktop Cowork、OpenMausBot、Kimi 1.x）与 MCP 配置（JSONC、Copilot/Cline/DSH/Zed、600s 超时、托管密钥热重载）全面加固。
  - 内置模块边界治理（M0–M5 全量完成）：新增私有 `packages/core-contracts/`、`scripts/builtin-registry.mjs` 单一注册表、`packages/gateway/src/builtin/runtime.ts`、`desktop/src/workbench/BuiltinViewHost.tsx`、`revealManagedResource` 句柄与 `tests/unit/builtin-module-boundary.test.mjs` 门禁；`core-mcp` 与 `core-playground` 均已通过 `<BuiltinViewHost />` 接入，`desktop/src/index.tsx` 零静态导入 `plugins/core-*`，反向依赖归零。
  - 插件 0 耦合与自闭环完备性验证（V0–V5 全量落地）：新增四层 `scripts/verify-architecture.mjs`（L1 TS AST + L2 esbuild `metafile`/交付闭包/双 TypeChecker 契约快照 + L3 上游账本/Mock-宿主差分/停用竞态与 TTL + L4 身份替换与 8/8 守卫变异自检）与 `prismgate verify`，并修复 `stage.mjs` 漏 `check.mjs`、`core-mcp` 反向 `require` 等 5 项实测缺口。

## 明确排除项

- 外部产品插件（如 `autodl`、`colab` 等）不在本仓维护；本仓 `plugins/` 仅保留 9 个 `core-*` 内置模块。
- 开发具体产品插件期间，本仓宿主源码默认只读；确有协议缺口须由插件侧提交 `PROTOCOL_GAP.md` 并走「3 次法则」独立评估。
- 无负责人明确授权时，不发起真实云端建机/付费调用，不推送 `main` 或发布版本。

## 下一退出条件

1. 完成当前分支的 `npm run release:check`、`npm run test:sdk` 与仓外独立 SDK `.tgz` 黑盒演练。
2. 经负责人确认后，推送分支并合入 `main`。
3. 后续任何新插件开发均通过独立插件仓 + 打包版 `@prismgate/plugin-sdk` 黑盒完成，宿主仓保持 0 diff。
