# BoxPlayer Tauri 新版网盘 Agent 功能实施计划（Feature Plan）

> **文档状态：实施计划提案（Plan Proposal · 待确认排期与第 10 节拍板项）**，编写日期：2026-11-18。
>
> 架构与接口规范基线：[netdisk-agent-design.md](netdisk-agent-design.md)（含能力分级定版、UI 双形态、SQLite Schema、IPC 与状态机契约）；产品功能取舍与既有迁移约束：[feature-inventory.md](feature-inventory.md)、[implementation-plan.md](implementation-plan.md)、[m8-current-status.md](m8-current-status.md)。
>
> 本文中“**复用现有文件**”指仓库已落地代码，“**规划新增文件**”尚未创建；任何阶段均不以合成 fixture 通过替代真实网盘账号或 Windows/Linux 目标平台验收。

---

## 1. 执行边界与工程约定

1. **独立工作目录与只读范围**：所有新开发均位于 `tauri-app/`（Rust `src-tauri/`、Vue `src/`、Sidecar `native/boxplayer/`），不修改根目录旧 Electron 代码（`electron/` 只读），不引入 React 运行时，不接入 `clouddrive-cli`。
2. **数据与凭据隔离**：继续使用开发期独立数据目录与 `SystemVault`；所有模型/网盘凭据留在 Rust 侧，不进 `agent_ledger.db`、前端 Pinia 或日志。
3. **测试与构建纪律**：按 [开发与执行约束](../agent-development.md) 执行——每阶段区分“静态检查/源码审计”“Rust / Vitest / Bun 合成回归”“macOS 原生包启动实屏”“真实网盘账号与真实模型验证”四层证据；每完成一个里程碑停止并核对验收表后再进入下一阶段。
4. **代码拆分标准**：遵循 [代码与交付标准](../code-standards.md)，前端会话编排、上下文桥接、Diff 树展示和工具执行分离成单一职责小模块，禁止复刻旧 Electron 2000 行级别的巨型 composable。

---

## 2. 里程碑总览（NA-P1 → NA-P4）

依赖主链：**`NA-P1`（控制面骨架 + 双形态入口 + MediaScout 合流）→ `NA-P2`（全网盘 `DriveOperator` + Staging Diff + 预检/核销/撤销 = MVP 完整交付线）→ `NA-P3`（V2 智能扩展：文档/体检/自愈/定时 Recipes）→ `NA-P4`（V3 本地 FTS5 索引 + 跨盘搬运 + Local MCP）**。

| 里程碑 | 对应能力编号 | 核心产出 | 完成后是否可独立交付使用 |
| --- | --- | --- | --- |
| **NA-P1** | A1、A5 | Rust `agent_ledger.db` + `FileAgentDrawer` 随行抽屉 + 全页「网盘助手」+ `MediaScoutSubagent` 委派与右栏收编 | 是（可作为“随行对话 + 搜索/文件/媒体库联动 + 搜片追更总控”首个可用版本） |
| **NA-P2** | A2、A3、A4、A6、A7 | `boxplayer-host` 全网盘 `DriveOperator` + `OrganizeDiffSubagent` + Staging Diff 树 + Pre-flight/`reconciling`/`Undo` + 批量下载入队 | **是（完整 MVP V1 里程碑）** |
| **NA-P3** | A8、A9、A10、A11、A12 | `DocInsightSubagent` + 内容重命名 + 体检 Recipe（仅 L3 回收站）+ 媒体库 `unmatched` 自愈 + 智能去重上传 + 定时 Recipes | 是（V2 增强版） |
| **NA-P4** | A13、A14、A15 | 本地 SQLite FTS5 目录快照索引 + 跨盘接力搬运 + 开关式 Local MCP Server | 是（V3 完整生态版） |

---

## 3. 分阶段详细任务拆解

### 阶段 `NA-P1`：控制面骨架 + 双形态外壳 + `MediaScout` 合流

**阶段目标**：打通 Rust 账本与权限边界，把主窗文件界面旁边的 `FileAgentDrawer` 和全页 `AgentWorkspace.vue` 立起来，并把已经迁移完成的 `mediary-scout`（原被撤下的 `#73` 侧栏功能）正式收编到统一体验中。

| 任务 | 具体工作内容 | 涉及既有文件（复用/接线） | 规划新增文件（提案） | 完成标志 |
| --- | --- | --- | --- | --- |
| **NA-P1.1** | Rust `agent_ledger.db` 初始化、启动崩溃恢复（将遗留 `executing` 标为 `reconciling`/`partial`）及基础 `agent_session_*` / `agent_run_*` IPC（仅限 `main` 窗口） | [lib.rs](../../tauri-app/src-tauri/src/lib.rs)、[commands.rs](../../tauri-app/src-tauri/src/commands.rs)、[storage.rs](../../tauri-app/src-tauri/src/storage.rs) | `src-tauri/src/agent/mod.rs`、`src-tauri/src/agent/ledger.rs`、`src-tauri/src/agent/commands.rs` | Rust 单测覆盖会话树创建/分叉、重启恢复、非 `main` 窗口拒绝调用 |
| **NA-P1.2** | `CapabilitySandbox`：`ScopedHandle` 签发/解析、`accountIdentity` 代际锁校验、`<tool-result trust="untrusted">` 封装辅助 | [accounts.rs](../../tauri-app/src-tauri/src/accounts.rs)、[boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs) | `src-tauri/src/agent/sandbox.rs` | 单测验证伪造 `file_id` 拒绝、换号后旧 Run 标 `stale` |
| **NA-P1.3** | 前端核心状态、Context Bridge 与流式运行环（复用 `intelligence_fetch` 走既有 BYOK `ai_gateway` / 内置 `ai_cloud` / `ai_vercel`，默认遵循全局当前模型，未配置时直导设置窗「模型与供应商」且不误拦 BYOK Pro 权限） | [streamFetch.ts](../../tauri-app/src/features/intelligence/streamFetch.ts)、[providerConfig.ts](../../tauri-app/src/features/intelligence/cc-switch/providerConfig.ts)、[ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs)、[TauriDirectoryController.vue](../../tauri-app/src/features/files/TauriDirectoryController.vue) | `src/features/netdisk-agent/state/useAgentStore.ts`、`useAgentContextBridge.ts`、`agentClient.ts`、`runtime/runPlanner.ts` | Vitest 验证流式取消、晚到响应丢弃、BYOK/内置模型路由切换、锁定上下文抗切目录干扰 |
| **NA-P1.4** | **文件界面随行助手 `FileAgentDrawer.vue`**（借鉴 `DrizzleTime/Foxel`）：在文件工具栏添加入口与快捷键，支持自适应停靠分栏/窄窗抽屉、实时上下文胶囊、锁定开关、情景芯片及「展开完整工作区」 | [App.vue](../../tauri-app/src/entries/main/App.vue)、[FilesHeader.vue](../../tauri-app/src/features/files/electron/FilesHeader.vue)、[FileBrowser.vue](../../tauri-app/src/features/files/FileBrowser.vue)、[UnifiedFilesPage.vue](../../tauri-app/src/features/files/electron/UnifiedFilesPage.vue)、[SourceDriveManager.vue](../../tauri-app/src/features/files/drive/SourceDriveManager.vue) | `src/features/netdisk-agent/components/FileAgentDrawer.vue`、`AgentContextPills.vue`、`AgentComposer.vue`、`AgentMessageStream.vue` | 组件测试验证选中文件/切目录同步、上下文锁定后不变更范围、展开延续同一 `sessionId` |
| **NA-P1.5** | 全页「网盘助手」`AgentWorkspace.vue` 与 `mediary-scout` 完整收编：主侧栏新增唯一入口（带角标），右栏合入 `AcquisitionWorkspace`；打通对话委派 `boxplayer_request` 创建/查询/巡检，暴露已实现的 **`replace_request` 对话换源与拒绝候选黑名单**、**`MultiDriveStorageV2` 多盘空间优先选择**、**`stagingRecovery` 异常暂存清理**、**作品记忆查看/清除**，并接通入库扫描（附：`tianyi` 天翼客户端接入评估） | [MainSidebarNav.vue](../../tauri-app/src/features/files/MainSidebarNav.vue)、[AcquisitionWorkspace.vue](../../tauri-app/src/features/acquisition/AcquisitionWorkspace.vue)、[landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts)、[boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs)、[service.ts](../../tauri-app/native/boxplayer/service.ts)、[multi-drive-storage.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/multi-drive-storage.ts) | `src/features/netdisk-agent/AgentWorkspace.vue`、`components/AcquisitionConsoleTab.vue`、`subagents/mediaScoutTool.ts` | 对话下单/换源/清暂存 → 右栏任务与黑名单实时同步 → 完成后通知与扫描桥接正常触发 |
| **NA-P1.6** | 搜索页 & 媒体详情 2 处情境唤起：在搜索结果页加“交给助手继续”按钮；媒体详情页加“搜源补全/修复”接力入口 | [GlobalSearchWorkspace.vue](../../tauri-app/src/features/intelligence/GlobalSearchWorkspace.vue)、`src/features/media/` 相关详情宿主 | `src/features/netdisk-agent/handoff.ts` | [GlobalSearchWorkspace.vue](../../tauri-app/src/features/intelligence/GlobalSearchWorkspace.vue) 保持纯搜索不混入聊天 UI，点击接力按钮可携带只读种子进入助手 |

**`NA-P1` 停机验收标准**：
- `pnpm typecheck`、`pnpm test`、`cargo test` 与 Mac debug 签名构建通过；
- 原生实屏核验：主侧栏仅有一个「网盘助手」入口（无独立获取分组）；文件页右侧打开/关闭 `FileAgentDrawer` 亮暗主题可读、选中项同步准确；全局搜索页保持纯净并可顺利交接种子；`boxplayer.db` 既有任务数据在右栏正常显示。

---

### 阶段 `NA-P2`：`DriveOperator` 全网盘闭环 + Staging Diff + 安全回退（MVP 完成）

**阶段目标**：补齐 MVP 全部 A2–A7 能力，打通“只读探测 → `OrganizeDiffSubagent` 算计划 → 左右联动 Diff 树预览审批 → Pre-flight 重读 → `reconciling` 核销 → `Undo` 撤销 → 目录无感刷新”全链路。

| 任务 | 具体工作内容 | 涉及既有文件（复用/接线） | 规划新增文件（提案） | 完成标志 |
| --- | --- | --- | --- | --- |
| **NA-P2.1** | 扩展 `boxplayer-host` 为无界面 `DriveOperator` 执行器：在 [driveClients.ts](../../tauri-app/native/boxplayer/driveClients.ts) 补齐保留网盘的无界面读/搜/空间/分享解析/新建目录/移动/重命名/回收站适配器（严格经 Rust [gateway.rs](../../tauri-app/src-tauri/src/gateway.rs) 注入请求头） | [protocol.ts](../../tauri-app/native/boxplayer/protocol.ts)、[driveClients.ts](../../tauri-app/native/boxplayer/driveClients.ts)、[boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs)、[boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs) | `native/boxplayer/driveOperatorHost.ts`、`native/boxplayer/adapters/*` | Bun sidecar 集成测试覆盖全部支持 Provider 的协议适配与错误归一化 |
| **NA-P2.2** | Rust `DriveOperator` 中间件 + 本地目录统一抽象：按 [providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts) 门控能力，接入令牌桶限流、单次 Run 调用预算、凭证脱敏及 Rust [file_manager.rs](../../tauri-app/src-tauri/src/file_manager.rs) 本地路径操作桥接 | [file_manager.rs](../../tauri-app/src-tauri/src/file_manager.rs)、[providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts) | `src-tauri/src/agent/operator.rs`、`src-tauri/src/agent/middleware.rs` | WebDAV/AList 写调用必被拒绝；超预算触发明确限额提示；本地路径穿越被拦截 |
| **NA-P2.3** | Pre-flight 重读、幂等执行器、`reconciling` 核销器与 `Undo` 反向账本（实现 A6 核心安全闭环） | [accounts.rs](../../tauri-app/src-tauri/src/accounts.rs) | `src-tauri/src/agent/executor.rs`、`src-tauri/src/agent/reconciler.rs` | 模拟远端文件先被修改必判 `stale`；模拟超时必落盘 `reconciling` 并回读定态；L2 `move`/`rename` 可 `Undo` 还原 |
| **NA-P2.4** | `OrganizeDiffSubagent` + A2–A4 工具（跨盘条件检索、多盘容量查询、分享链接批量提取/验活目录树预览） | [sourceServices.ts](../../tauri-app/src/features/files/adapters/sourceServices.ts)、[drivers.ts](../../tauri-app/src/features/sources/drivers.ts) | `src/features/netdisk-agent/subagents/organizeDiff.ts`、`tools/readTools.ts`、`tools/shareInspect.ts` | 批量剧集归档由本地规则引擎计算精确 `DiffAction[]`，不依赖 LLM 逐行手写路径 |
| **NA-P2.5** | 条件式批量下载入队（A7）：经用户勾选后调用 M6 `transfer_download_create`，在 Agent 卡片中订阅原生传输进度 | [nativeTransfers.ts](../../tauri-app/src/features/files/drive/nativeTransfers.ts)、[transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs) | `src/features/netdisk-agent/tools/transferBridge.ts` | 下载目标经 `transfer_destination_allowed` 校验；关掉抽屉后任务在原生队列继续运行 |
| **NA-P2.6** | `StagingDiffTree.vue` + `EvidenceAuditPanel.vue` + 左侧 [MediaPanRight.vue](../../tauri-app/src/features/files/electron/MediaPanRight.vue) 角标高亮与 `directory_dirty` 无感增量刷新 + 首批内置 Recipes | [MediaPanRight.vue](../../tauri-app/src/features/files/electron/MediaPanRight.vue)、[TauriDirectoryController.vue](../../tauri-app/src/features/files/TauriDirectoryController.vue) | `src/features/netdisk-agent/components/StagingDiffTree.vue`、`EvidenceAuditPanel.vue`、`AgentRecipeBar.vue` | 取消勾选个别 Diff 项后只执行剩余选中项；执行后左侧目录自动刷新且可点击 `Undo` |

**`NA-P2`（MVP 完成）停机验收标准**：
- 合成 HTTP/Sidecar/Rust/Vitest 全套回归通过；
- macOS 原生开发包实屏走通：`FileAgentDrawer` 在本机目录与测试网盘生成整理 Diff → 左侧角标联动 → 勾选部分项批准执行 → 自动刷新 → 点击 `Undo` 恢复；
- 真实网盘账号抽样验证（按实际可登录账号逐家记录，未登录网盘明确标“真实账号未验证”）。

---

### 阶段 `NA-P3`：V2 智能扩展（文档、资产体检、媒体自愈与定时 Recipes）

**阶段目标**：在 MVP 稳定的前提下，接入已有 M8 文档 AI、M4 媒体库刮削和 M6 上传底座，补齐高阶个人网盘管家体验。

| 任务 | 具体工作内容 | 涉及既有文件（复用/接线） | 规划新增文件（提案） | 完成标志 |
| --- | --- | --- | --- | --- |
| **NA-P3.1** | `DocInsightSubagent`（A8）：复用 M8 文档解析/SHA-256 索引（支持多文件问答、批量摘要、提取正文首页主题生成 L2 重命名/归类 Diff）；明确兼容 BYOK 无 Embedding 供应商（如 Anthropic/Gemini/Codex/Copilot 自动降级 SQLite FTS5） | [DocumentAIHost.vue](../../tauri-app/src/features/intelligence/DocumentAIHost.vue)、`src-tauri/src/pdf_tools.rs`、`document_reading.rs` | `src/features/netdisk-agent/subagents/docInsight.ts` | 支持从 `FileAgentDrawer` 多选 PDF/DOCX/EPUB/MD 一键摘要并生成重命名建议 Diff；严格保留 200MiB 上限、内容摘要校验及无向量降级 |
| **NA-P3.2** | 资产体检 Recipe（A9）：选定目录范围扫描 `content_hash` 重复文件、超大文件与空目录，产出 Diff（仅限 L3 回收站，支持排除不支持回收站的网盘） | [providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts) | `src/features/netdisk-agent/recipes/hygieneRecipe.ts` | 预览准确标出“保留最新/最大项”与待移入回收站项；强制二次确认；无物理删除调用 |
| **NA-P3.3** | 媒体库 `unmatched` 自愈（A10）：读取 M4 未匹配影片 + 目录周边文件 + TMDB 候选，生成网盘重命名 Diff 并在批准执行后自动触发单目录重扫 | `src/features/library/catalog.ts`、[landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts) | `src/features/netdisk-agent/recipes/mediaRepairRecipe.ts` | 执行重命名后能自动触发重扫并将条目更新为已匹配 |
| **NA-P3.4** | 智能去重增量上传编排（A11）：对比本地目录与目标网盘目录列表/哈希，过滤已存在文件后交由 M6 12 家上传协议入队 | [nativeTransfers.ts](../../tauri-app/src/features/files/drive/nativeTransfers.ts)、[transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs) | `src/features/netdisk-agent/tools/uploadPlanner.ts` | 仅对用户显式授权选中的本地路径生效；正确传递冲突策略 |
| **NA-P3.5** | 自定义 Recipes、定时自动化巡检与**多 BYOK 供应商按 Recipe 路由**（A12）：在 [ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs) 增加受控 `X-BoxPlayer-Provider-Id` 仅索引 Vault 内已保存 BYOK 配置，使 Recipe 与抽屉可按场景切换轻量/强力 BYOK 模型；同时扩展 Rust Scheduler 按北京时间槽位巡检 | [engine.ts](../../tauri-app/native/boxplayer/engine.ts)、[ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs)、`src-tauri/src/acquisition_effects.rs` | `src-tauri/src/agent/scheduler.rs`、`src/features/netdisk-agent/components/RecipeManagerModal.vue` | 定时自动整理默认只生成「待审批 Diff 通知」；按 Recipe 指定 BYOK ID 不向前端或 Sidecar 暴露明文 Key |

---

### 阶段 `NA-P4`：V3 目录索引、跨盘搬运与开放生态（Local MCP）

**阶段目标**：解决超大网盘检索速度、跨平台数据流动与外部 Agent 工具互操作需求。

| 任务 | 具体工作内容 | 涉及既有文件（复用/接线） | 规划新增文件（提案） | 完成标志 |
| --- | --- | --- | --- | --- |
| **NA-P4.1** | 本地 SQLite FTS5 目录快照索引器（A13）：对用户授权收藏目录做增量后台索引与毫秒级本地语义检索，写前仍强制走 Pre-flight 实时核对 | `src-tauri/src/agent/ledger.rs` | `src-tauri/src/agent/indexer.rs` | 真实网盘收藏目录可后台增量索引并检索；不阻塞前台浏览与限流桶；可随时清除单源索引 |
| **NA-P4.2** | 跨盘/跨账号接力搬运编排（A14）：编排“源盘流式下载到受控临时缓存 → 校验大小/哈希 → 目标盘秒传/分片上传 → 清理缓存”任务流 | [transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs) | `src-tauri/src/agent/relay.rs` | 断网重启可按断点继续；不支持上传的目标盘明确禁止接入 |
| **NA-P4.3** | 可选开关式 Local MCP Server（A15）：在设置页提供开关与一次性配对令牌；外部客户端（Claude Code / Cursor / Goose）调用写工具时，必须唤醒 BoxPlayer 桌面确认流并记入 `agent_ledger.db` | [settings.rs](../../tauri-app/src-tauri/src/settings.rs)、[netdisk-agent-design.md](netdisk-agent-design.md) | `src-tauri/src/agent/mcp_server.rs` | 关闭开关时不监听任何本地端口；开启后 L0 可读、L2/L3 必走桌面审批，Tokens 绝不导出给外部客户端 |

---

## 4. 全链路测试与验收矩阵

| 验收层 | 必测覆盖范围 | 工具 / 命门 |
| --- | --- | --- |
| **1. Rust 单元测试** | `agent_ledger.db` 事务/外键/分叉树/FTS5；`ScopedHandle` 伪造拒绝；`accountIdentity` 切换拦截；Pre-flight 变更判 `stale`；超时进 `reconciling` 定态；`Undo` 逆操作；本地路径穿越拦截；非 `main` 窗口权限拒绝 | `cargo test --manifest-path src-tauri/Cargo.toml` |
| **2. Bun Sidecar 测试** | `driveOp` RPC 白名单校验；错误脱敏；各平台适配器的输入规范化与系统级错误码识别；与现有 `mediary-scout` 共存无回归 | `pnpm test:boxplayer`、`pnpm test:scout-workflow` |
| **3. Vue 前端与状态测试** | `FileAgentDrawer` 上下文同步与锁定开关；`StagingDiffTree` 部分勾选与 `plan_hash` 绑定；流式取消与晚到结果丢弃；`directory_dirty` 自动刷新；`GlobalSearchWorkspace` 保持纯搜索 | `pnpm typecheck`、`pnpm test`、`pnpm build` |
| **4. 原生应用与真实账号验收** | macOS 实际原生窗口（亮/暗主题、窄窗退化抽屉、840px 共享窗边界、重启后未完成 Run 恢复）；各已登录真实网盘抽样验证；Windows / Linux 在 M9 或专项回归节点验证 | `pnpm tauri dev` / 签名开发包，真实账号逐项单独记录 |

---

## 5. 依赖风险与前置停机条件

1. **前置依赖**：`NA-P1` 建议在当前 M8 现有改动整理确认或 M1–M9 主线节点稳定后启动，避免与并行修改 `App.vue` / `MainSidebarNav.vue` 产生合并冲突。
2. **写前停机保护**：在 `NA-P2.3`（Pre-flight、`reconciling`、账号代际锁）未通过全部 Rust 故障注入单测前，**严禁在前端开放任何 L2/L3 写工具按钮**。
3. **跨仓库边界**：若同时需为 Android / Apple 端规划同类能力，须单独按对应仓库规则设计，本文计划仅约束 `boxplayer-tauri` 桌面客户端。
