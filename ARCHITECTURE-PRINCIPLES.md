# 宿主与插件的边界

| 归属 | 职责 |
| --- | --- |
| 宿主 | 协议协商、进程与权限、通用界面贡献点、通用存储、任务状态、路由、错误展示 |
| 产品插件 | 登录和续登细节、模型目录、额度含义、上游适配、媒体域名、恢复所需的最小状态 |
| 可选适配器 | 可复用的厂商协议和身份解析，由插件显式选用 |
| 调用者 | 决定工作流、预算、产物用途与组合顺序 |

## 新能力接入与协议冻结（3 次法则）

1. **插件任务期间宿主默认只读**：开发具体产品插件时，先基于已发布的公开 SDK 和清单原语完成设计（静态凭据与附加属性用 `accountPrompt.extraFields` 的 6 种通用基础类型，全局设置用 `configSchema`，动态运维/初始化/多步流程用插件自带的动态面板 `panelQuery / panelAction`，账号展示用通用 `metrics[]` + `quotas[]` + `note`）。禁止为单个插件顺手给宿主加字段。
2. **协议升级遵循「3 次法则」**：确需改变宿主公开协议时，须单独立项并说明：① 至少 2–3 个不同品类插件共同暴露的协议缺口；② 用陌生虚构插件验证的正反用例；③ 兼容旧插件与回退方式；④ 同步更新 `tests/unit/protocol-contract-lock.test.mjs` 中的契约快照锁。禁止新增任何垂直领域专属字段（`AccountInfo` 与 `ModelInfo` 已彻底清空历史算力/GPU 遗留字段，统一使用 `metrics[]` / `quotas[]` / `note` / `requiredTier`）。
3. 禁止按产品名补特判。安全、授权、插件加载和存储边界由宿主把关。

## 证明独立性的方式

- **四层 Architecture Verifier（`npm run verify:architecture -- --profile local|pr|release` 与外部插件 `prismgate verify`）**：
  - **L1（静态 AST + Biome）**：Biome 覆盖 `plugins/`，TypeScript Compiler API 检查全量 `import`/`require`/`import()`/`createRequire`/别名，阻断插件反向依赖、跨模块穿透、宿主非装配文件导入内置实现、以及公开 SDK 引入私有契约。
  - **L2（三图依赖闭包 + 双契约语义快照）**：esbuild `metafile` 校验 4 个真实打包产物的实际依赖图；校验 `desktop/stage.mjs` 运行时交付闭包；TypeChecker 生成并锁定 `public-plugin-v1.snapshot.json` 与 `private-builtin.snapshot.json` 双语义快照；交叉核对 `plugins/core-*` 与构建期注册表。
  - **L3（逻辑自闭环 Conformance + 差分测试）**：统一 `check.mjs` / `testing.mjs` 与真实宿主行为（拒绝重复 `files`、拒绝 `202` 缺 `remote`、拒绝 `429 + retryable:true + remote`），验证模拟上游账本不重复提交、内置模块停用出队复检与句柄真实 TTL 过期。
  - **L4（Clean-Room 身份替换 + 守卫变异自检）**：随机替换陌生插件 ID/模型名验证行为等价；每次运行注入 8 项已知违规变异要求守卫 100% 检出。
  - 豁免数据化收口于 `scripts/architecture-allowlist.json`（精确指纹 + 过期日期；安全、资金、重复提交、交付物缺失零豁免）。
- 随机更换插件 ID、模型名和端口。安装、调用、停用和卸载期间宿主及 SDK 不变。新能力应由声明驱动。
- 用空宿主、独立仓库、插件崩溃、在途更新与回滚做互补验证。进程隔离不能代替权限隔离。
- 完整开发体验还需由未接触内部实现的开发者只读公开文档，在干净发布包上复现。

## 当前边界

系统按「微内核（宿主）+ 编译期装配的可信内置扩展 + 运行期安装的外部产品插件」三层划分：

- **外部产品插件 ↔ 宿主**：宿主与 `@prismgate/plugin-sdk` 已彻底移除 `google-web.mjs` 及全部厂商专属适配器，做到 100% 厂商无关（由 `tests/unit/zero-coupling-guard.test.mjs` 守卫）；运行态插件进程通过 Node 24 虚拟模块映射支持零 `node_modules` 直接 `import { webProvider, failoverError } from '@prismgate/plugin-sdk'`（同时兼容传统工厂参数注入）。自动路由只匹配插件显式声明的 `category`，不再按模型名正则或旧 `audio` 分类猜测。
- **内置模块 ↔ 宿主**：私有契约包 `packages/core-contracts/`（不发布 npm，严禁导出到 `@prismgate/plugin-sdk`）为可信内置扩展提供 `builtin.invoke` 动作路由、统一生命周期回调、只读回环路由贡献、受控 `reveal` 句柄与构建期单一注册表（`scripts/builtin-registry.mjs`）。高变化的 `core-mcp` 与 `core-playground` 均已通过 `<BuiltinViewHost />` 接入宿主，`desktop/src/index.tsx` 零静态导入 `plugins/core-*`，`plugins/core-*` 对 `desktop/src` 与 `packages/gateway/src` 反向依赖归零（由 `tests/unit/builtin-module-boundary.test.mjs` 守卫）。路由、任务、鉴权、存储、备份、统计、概览等 7 个微内核底座仍保留宿主内核实现，通过清单与页面开关投影到工作台。

静态扫描只能检查已列举的模式。移除兼容逻辑前应先验证现有插件，禁止把未完成的目标提前描述为已经完成。

Beta.2 将产品专属测试数据移到测试目录，只有显式列入测试场景的插件才能使用夹具。跨仓脚手架测试使用生产模式加载。检查范围包括桌面入口和构建脚本、共享 UI、宿主、SDK 和核心插件。新增协议字段须有陌生插件正例和拒绝路径，不能用现有产品名单替代能力探测。
