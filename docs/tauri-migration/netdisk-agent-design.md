# BoxPlayer Tauri 新版网盘 Agent 设计与能力定版方案

> **文档状态：设计提案（Design Proposal · 待确认定稿）**，编写日期：2026-11-18。
>
> 本文兑现 [feature-inventory.md](feature-inventory.md) 第 9 节第 8 项的待出设计文档约定，并承接 [implementation-plan.md](implementation-plan.md) 中 `#68`（新版网盘 Agent）、`#69`（AI 工作台重设计）、`#73`（媒体获取入口与网盘 Agent 合一）及 `#75`（执行器与账本重设计）的统一架构规划。
>
> 文中对“**当前既有实现**”与“**本提案规划**”分别标注；所有代码迁移与实现均以用户后续授权为准，本文本身不代表已开发或已验收。

---

## 1. 背景与重构原则

### 1.1 为什么不迁移旧 Electron 网盘 Agent

在旧 Electron 架构（`boxplayer/` 仓库）与早期迁移讨论中，Agent 相关能力分散在三条互不统一的路径上：

1. **入口与职责三分裂**：
   - `#68`（`AISearchAgent.vue` + `useAISearchChat.ts`）混杂在全局搜索下，单文件承载 2000+ 行意图正则、19 种卡片、会话记忆与 D3 已舍弃工具（空间分析/查重/空目录）；
   - `#69`（`WorkspaceAgent.vue`）虽然有“可审查计划”，但交互上是死板的 6 选 1 固定表单，大模型仅负责总结两句文案；
   - `#73`（媒体获取）在 M8 期间曾作为独立 3 项侧栏入口挂载，已按 2026-11-14 用户要求撤下，等待与新版网盘 Agent 合并设计入口。
2. **三套网盘协议代码漂移**：
   - 渲染层 TS SDK（2.7 万行）、`clouddrive-cli`（独立 3900 行 `.mjs`，`#90` 已定不迁移）、以及 `mediary-scout` 宿主执行器各自维护一套网盘接口与鉴权适配。
3. **双 SQLite 账本镜像复杂且脆弱**：
   - Electron 主进程同时维护 `workspace-agent.db` 与 `agent-v1.db`，靠桥接器做影子同步，且大部分对话与轮询生命周期仍绑定在界面窗口内。

### 1.2 开源社区最佳实践收敛与本方案四大原则

综合 GitHub 开源社区高 Star 项目的成熟架构（如 `spacedriveapp/spacedrive`、`aaif-goose/goose`、`farion1231/cc-switch`、`apache/opendal`、`rustfs/rustfs`、`zeroclaw-labs/zeroclaw`、`OpenListTeam/OpenList-Desktop`、`iyaja/llama-fs`、`DrizzleTime/Foxel` 与官方云盘 MCP 实践），新版网盘 Agent 确立以下四条设计原则：

1. **随行抽屉 + 全页工作区双形态、保持搜索纯粹**：借鉴 `DrizzleTime/Foxel`（`AiAgentDrawer`）的设计，把高频文件操作直接做在**文件界面旁边的随行 AI 抽屉**，不打断当前目录浏览与多选；同时在主导航保留一个独立全页「网盘助手」工作区，将媒体获取（`mediary-scout`）和跨盘长任务收编其中。[GlobalSearchWorkspace.vue](../../tauri-app/src/features/intelligence/GlobalSearchWorkspace.vue) 保持纯粹的秒级关键词跨源/PanHub/TMDB 搜索，仅提供轻量的“交给助手继续处理”接力按钮。
2. **Rust 单一控制面 + Vue 3 轻前端**：放弃多数据库镜像与 `clouddrive-cli` 独立二进制依赖，由 Rust 独占会话账本、权限沙箱、审批门控、定时唤醒与安全凭证；Vue 3.5 + shadcn-vue 只负责渲染随行抽屉、全页工作区、Staging Diff 预览树与后台队列。
3. **主控 Planner + 隔离 Subagent 分治**：不把几十个工具和长上下文塞进同一个大 Prompt，而是拆成轻量「主控 Planner」与三个上下文隔离的专业 Subagent（`MediaScout`、`OrganizeDiff`、`DocInsight`）。
4. **先 Diff 预览、再预检执行、可核销可撤销**：所有写操作以不可伪造的资源句柄和 `plan_hash` 绑定，执行前逐条重读快照、遇到未知结果进入 `reconciling` 核销态而非盲目重试，且永久禁止物理删除。

---

## 2. 现有 Tauri 资产继承与旧债退役清单

本方案严格基于 `boxplayer-tauri` 截至 M8 已落地的原生基础设施设计，**零重复造轮子**：

| 既有模块 / 路径 | 当前状态（已落地） | 在新版 Agent 中的角色 |
| --- | --- | --- |
| [cc_gateway/mod.rs](../../tauri-app/src-tauri/src/cc_gateway/mod.rs)、[ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs)、[ai_cloud.rs](../../tauri-app/src-tauri/src/ai_cloud.rs)、[ai_vercel.rs](../../tauri-app/src-tauri/src/ai_vercel.rs)、[providerConfig.ts](../../tauri-app/src/features/intelligence/cc-switch/providerConfig.ts) | 已迁移 CC Switch 104 家目录（Vue 重写）、5 种协议转换（`openai_chat`/`openai_responses`/`anthropic`/`gemini_native`/`vercel_gateway`）、虚拟网关 `https://boxplayer-ai.local` 与独立 `SystemVault` | **直接复用**：同时承接前台流式对话（`intelligence_fetch`）与后台 Sidecar（`modelHttp`），BYOK 无需 Pro 会员；内置 `boxplayer-cloud` 沿用既有 Pro 订阅核验 |
| [boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs)、[boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs)、[engine.ts](../../tauri-app/native/boxplayer/engine.ts)、[service.ts](../../tauri-app/native/boxplayer/service.ts)、[orchestrator.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/orchestrator.ts) | 已接入 104 文件 `mediary-scout` 引擎（Bun Sidecar + `boxplayer.db` + 15 个白名单 RPC + 每日巡检 + 多盘/换源/记忆/恢复/字幕落盘逻辑；真实网盘转存待验） | **核心继承并升级**：直接作为 `MediaScoutSubagent` 暴露其完整能力（含多盘协同、对话换源、Staging 恢复、作品记忆与追更巡检），并将 [driveClients.ts](../../tauri-app/native/boxplayer/driveClients.ts) 扩展为全盘 `DriveOperator` |
| [transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs)、[nativeTransfers.ts](../../tauri-app/src/features/files/drive/nativeTransfers.ts) | 已落地原生下载队列、Range 分片、限速与 12 家上传桥接 | **直接复用**：Agent 发起的所有下载/上传全部入原生传输队列 |
| [gateway.rs](../../tauri-app/src-tauri/src/gateway.rs)、[accounts.rs](../../tauri-app/src-tauri/src/accounts.rs) | 已落地统一域名请求头、Cookie Jar、重定向隔离与 `accountIdentity` | **直接复用**：确保无界面调用不跨号、不泄露凭据 |
| [landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts) | 已连接获取完成后的 M4 媒体库目录增量扫描桥接 | **直接复用**：Agent 落地/整理后触发媒体库增量扫描 |
| [DocumentAIHost.vue](../../tauri-app/src/features/intelligence/DocumentAIHost.vue)、`reedy_db.rs`、`pdf_tools.rs` | 已落地文档 AI 解析/引用/深读、Reedy 书籍检索与受限 OpenDataLoader | **直接复用**：承接网盘内多文档问答与内容提取 Subagent |
| [providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts)、[sourceServices.ts](../../tauri-app/src/features/files/adapters/sourceServices.ts) | 已落地各来源能力清单与文件服务适配 | **直接复用**：作为 `DriveOperator` 能力门控与前端菜单裁剪依据 |
| 旧 Electron `AISearchAgent`、`WorkspaceAgent`、`clouddrive-cli`、`AgentLedgerDb` 双库桥接 | 已明确不迁移 | **彻底退役**：不再迁移到 `tauri-app/` |

---

## 3. 总体产品交互与架构设计

### 3.1 入口定位与双形态交互设计（Vue 3.5 + shadcn-vue）

遵循 [feature-inventory.md](feature-inventory.md) 第 3 节的 XbyVideoHub macOS 窗口框架与森林绿主题变量，采用**“同一套 Agent 内核、两种视图形态共存”**：

#### 形态 A（高频主战场）：文件界面旁边的随行 AI 助手 `FileAgentDrawer`（借鉴 `DrizzleTime/Foxel` `AiAgentDrawer`）

用户在浏览网盘/本地目录时，绝大多数“整理当前目录、重命名这几集、总结选中的 PDF、筛选下载”意图发生在**眼皮底下的文件列表旁**，不应跳转离开当前目录：

1. **触发位置与自适应分栏**
   - 在主窗口文件浏览栏右上角工具栏（[FilesHeader.vue](../../tauri-app/src/features/files/electron/FilesHeader.vue) `#file-toolbar-actions`）常驻轻量的「**AI 助手**」开关按钮（支持快捷键 `Cmd/Ctrl + I`）。
   - 挂载在主窗口 [App.vue](../../tauri-app/src/entries/main/App.vue) / [FileBrowser.vue](../../tauri-app/src/features/files/FileBrowser.vue) 的文件区域右侧：宽屏模式下作为**可调宽度停靠分栏（默认 360–420px）**与左侧 [TauriDirectoryController.vue](../../tauri-app/src/features/files/TauriDirectoryController.vue) 并排显示；窄窗下自动切换为右滑覆盖抽屉。
   - 在固定 840px 宽的共享管理窗口（[SourceDriveManager.vue](../../tauri-app/src/features/files/drive/SourceDriveManager.vue)）中，为避免挤压原 550–600px 文件列表，提供“右滑覆盖抽屉”与“带上下文转入主窗助手”两种轻量模式。
2. **实时上下文感知与锁定（Live Scope & Selection Sync）**
   - 抽屉顶部常驻**实时上下文胶囊（Context Pills）**：自动读取左侧当前所在 `(sourceId, accountId, driveId, currentFolderPath)` 与当前选中的文件项（如 `已选中 12 个文件`）；当停留在文件首页根目录（[UnifiedFilesPage.vue](../../tauri-app/src/features/files/electron/UnifiedFilesPage.vue)）时，上下文自动切换为“跨已连接来源只读寻源/检索”。
   - 提供一键「**锁定上下文**」开关：锁定后，即使用户在左侧切到别的目录找参考文件名，当前对话与计划的授权范围仍稳固绑定在原目录，不会发生写偏。
3. **情景动态快捷芯片（Context-Aware Quick Chips）**
   - 未选中文件（目录态）→「按剧集 SxxExx 规范整理本目录」「按类型/日期分类归纳」「在当前目录转存分享或搜片」「扫描本目录到媒体库」；
   - 选中视频文件 →「批量规范重命名」「匹配下载字幕」「修正媒体库刮削匹配」；
   - 选中 PDF / DOCX / EPUB / TXT →「批量总结并回答问题」「按正文主题建议重命名」；
   - 多选任意文件 →「条件筛选并加入下载」「导出信息或查重预览」。
4. **所见即所得双向联动 + 无感刷新**
   - 当抽屉内产出 **Staging Diff** 计划时，左侧文件列表可在对应行显示轻量角标（如“将改名 / 将移入目标目录 / 将入回收站”），点击抽屉内 Diff 条目可联动定位到左侧对应文件行；
   - 批准执行完成后，自动向左侧当前目录发出精确增量刷新事件（并保留操作结果与 `Undo` 按钮），无需用户手动刷新；
   - 抽屉右上角提供「**在完整工作区展开**」按钮：遇到跨多网盘复杂任务、需要看完整 Diff 树或管理后台追更巡检时，携带同一个 `sessionId` 无缝切到形态 B 继续操作。

#### 形态 B（总控与后台中心）：独立全页「网盘助手」工作区 `AgentWorkspace.vue`

1. **主导航唯一入口**
   - 在 [MainSidebarNav.vue](../../tauri-app/src/features/files/MainSidebarNav.vue) 提供单一入口「**网盘助手**」（带统一角标：待审批计划数 + 活跃获取任务数 + 未读巡检通知数）。
   - 删除原规划中占位的独立“获取任务 / 追剧巡检 / 获取通知”三项侧栏入口，全部收编至此工作区。
2. **另外两处情境唤起（Context Handoff）**
   - **全局搜索 → Agent**：在 [GlobalSearchWorkspace.vue](../../tauri-app/src/features/intelligence/GlobalSearchWorkspace.vue) 结果页右上角提供「让助手继续处理」，将当前关键词与命中结果快照带入工作区（去重对比、验活转存、批量加入下载）。
   - **媒体库详情 / 缺集 → Agent**：在剧集详情页或未匹配列表提供「让助手搜源补全 / 修复命名」。
3. **双栏协同全页布局（借鉴 Eigent + LlamaFS）**
   - **左栏（对话、配方与审批流）**：顶部为 **Recipes 快捷配方栏**（如「追剧与缺集自动补齐」「目录规范归档」「分享链接批量验活转存」「跨盘查找与下载」「文档批处理摘要归档」）；中部为流式对话、可折叠工具轨迹与确认卡；底部为 Composer（支持 `@网盘/目录`、`#配方`、多分享链接粘贴与模型切换）。
   - **右栏（动态 Artifact 与后台控制台，可折叠）**，包含 4 个 Tab：
     - **Tab A：变更预览树（Staging Diff Tree）**：大批量移动、重命名、整理、转存前展示“原路径/原名 → 目标路径/新名 / 回收站”，支持单行取消勾选、冲突标注与一键批准/撤销。
     - **Tab B：证据与审计账本（Evidence & Audit）**：展示本轮工具快照、Pre-flight 实时校验证明、以及遇到异常的 `reconciling` 核销状态与 `Undo` 历史。
     - **Tab C：获取与巡检队列（原 [AcquisitionWorkspace.vue](../../tauri-app/src/features/acquisition/AcquisitionWorkspace.vue) 收编）**：集中管理 `mediary-scout` 的正在运行任务、追剧巡检规则（Tracking）和落地通知。
     - **Tab D：关联内容预览**：只读展示 Agent 引用的文档页码片段或 TMDB 海报/季集匹配结果。

### 3.2 技术架构图

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Vue 3.5 + shadcn-vue (tauri-app/src/features/netdisk-agent/)            │
│  ├─ FileAgentDrawer.vue  (文件页旁随行分栏/抽屉: 实时Scope+选中项联动)  │
│  ├─ AgentWorkspace.vue   (全页双栏: Recipes/DiffTree/账本/获取队列)     │
│  └─ Context Handoff      (来自 FileBrowser / GlobalSearch / MediaDetail)│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ Tauri IPC (Typed Commands & Stream Events)
┌───────────────────────────────▼─────────────────────────────────────────┐
│ Rust 控制面 (tauri-app/src-tauri/src/agent/) — 单一权威                 │
│  ├─ agent_ledger.db (SQLite: 会话树/Runs/Plans/Receipts/Recipes/巡检)   │
│  │    └─ [V2/V3 扩展] drive_index_fts (目录快照 FTS5 缓存)              │
│  ├─ CapabilitySandbox & PolicyGate                                      │
│  │    ├─ Scoped Handle 签发与校验 (禁止裸 file_id 伪造写操作)          │
│  │    ├─ accountIdentity 代际锁 (换号即标 stale 并阻断执行)             │
│  │    └─ 分级审批门控 (Read / Enqueue / Mutate / Trash / Forbidden)     │
│  ├─ DriveOperator + Middleware (借鉴 OpenDAL)                           │
│  │    ├─ 能力矩阵裁剪 (providerCapabilities + 实时支持表)               │
│  │    ├─ 限流桶 / API 调用预算 / 退避重试 / 敏感头脱敏                  │
│  │    └─ Pre-flight 重读校验 & reconciling 未知态核销 & Undo 反向账本   │
│  ├─ 调度与宿主路由                                                      │
│  │    ├─ AI Gateway ──► cc_gateway / ai_gateway (已有)                  │
│  │    ├─ 传输入队 ────► transfer/runtime.rs (已有 M6 引擎)              │
│  │    ├─ 媒体获取 ────► boxplayer.rs (已有 Bun Sidecar)                 │
│  │    └─ 定时唤醒 ────► 托盘常驻 Scheduler (关窗不断任务)               │
└───────────────┬──────────────────────────────────┬──────────────────────┘
                │                                  │
┌───────────────▼──────────────────┐ ┌─────────────▼──────────────────────┐
│ Agent Orchestrator & Subagents   │ │ boxplayer-host (扩展 Bun Sidecar)   │
│  ├─ Main Planner (pi-agent-core) │ │  ├─ mediary-scout (现有 104 文件)   │
│  ├─ MediaScoutSubagent (现有)    │ │  ├─ Headless Drive Adapter (12家+)  │
│  ├─ OrganizeDiffSubagent (规划)  │ │  └─ 反向 RPC 走 Rust gateway.rs     │
│  └─ DocInsightSubagent (M8复用)  │ └────────────────────────────────────┘
└──────────────────────────────────┘
```

### 3.3 核心机制设计要点

1. **废除 `clouddrive-cli` 执行路径，以 `boxplayer-host` + Rust `DriveOperator` 统一读写**
   - 借助 [boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs) 已建立的私有 stdio RPC 与反向 `storageHttp` / `checkTarget`（[boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs)），将 [driveClients.ts](../../tauri-app/native/boxplayer/driveClients.ts) 从当前的 4 家媒体获取平台逐步补齐为覆盖全部保留网盘的无界面驱动适配器（外加只读 WebDAV/AList 与 Rust 本地文件 `file_manager.rs`）。
   - 所有鉴权头、Cookie Jar、Origin/Referer 仍在 Rust [gateway.rs](../../tauri-app/src-tauri/src/gateway.rs) 注入，Bun sidecar 与前端 WebView 均不长期持有凭证。
   - **未来渐进替代**：遵循 [feature-inventory.md](feature-inventory.md) 8.7 节，后续逐个将高频网盘协议迁入 Rust 时，只需替换 `DriveOperator` 对应分支，Agent 工具协议、审批账本与 UI 零改动。

2. **不可伪造的 Scoped Handle 与防注入边界**
   - 继承 [orchestrator.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/orchestrator.ts) 与旧 `AgentCliPreflight` 最严谨的安全思想：
     - `Read` 工具返回文件时，Rust 在当次 Run 会话内为其签发短时 `handleId`（映射到真实 `sourceId + accountIdentity + driveId + fileId + parentId + name + size + etag/mtime`）；
     - 写工具只接受 `handleId` 与经用户授权的 `targetScopeHandle`，拒绝模型自行拼接或猜测的 `file_id`；
     - 所有来自外部的文件名、分享标题、目录路径与文档正文统一封装在 `<tool-result trust="untrusted">` 内（延续旧 Electron 仓库 `boxplayer/src/services/agent/session.ts` 的隔离实践），防止恶意分享文件命名诱导越权删除。

3. **5 级权限策略与 Reconcile / Undo 闭环**

| 权限级别 | 覆盖操作 | 默认交互策略 |
| --- | --- | --- |
| **L0 Read** | 列目录、搜索、空间统计、分享根目录预览、查 TMDB/PanHub、读文档索引 | **自动执行**（受 API 预算与速率桶约束，流式展示轨迹） |
| **L1 Enqueue** | 提交下载任务到 M6 队列、提交 `mediary-scout` 获取/追更任务、触发 M4 媒体库扫描 | **轻量确认 / Recipe 内可一键自动放行** |
| **L2 Mutate** | 创建目录、移动、批量重命名、分享链接转存到网盘 | **强制弹出/内嵌 Staging Diff 审批**；写前重读快照，完成后写入 `inverse_op` 支持 **Undo** |
| **L3 Trash** | 移入网盘回收站（例如清理确认后的重复文件/空目录） | **强制二次高亮审批**；仅对支持回收站的 Provider 开放 |
| **L4 Forbidden** | **永久物理删除、清空回收站、修改网盘登录/代理/支付设置、读取未授权本地路径** | **架构层彻底不注册工具，永不开放** |

   - **Unknown Outcome 处理**：若批量移动/重命名/转存期间遇到网络超时或服务端返回模糊错误，绝不自动重试写请求，而是将该动作标为 `reconciling`，由 Rust 回读文件当前 `parent_file_id` / `name` 定态后再决定是继续下一项还是暂停交由用户核对。

4. **主控 Planner + 3 个专业 Subagent 的分工**
   - **Main Planner**：负责意图识别、澄清、多轮上下文维护、读取偏好记忆、展示 Diff Plan。
   - **Subagent 1：`MediaScoutSubagent`（直接收编 `mediary-scout` 全部已实现能力）**：详见 3.4 节，承担多盘搜源、黑盒检验、对话换源、Staging 恢复、字幕落盘与每日追更巡检。
   - **Subagent 2：`OrganizeDiffSubagent`**：专注批量文件树分析、TMDB 剧集/电影命名匹配、规则生成（日期/类型/剧季结构）以及重复项比对，直接吐出确定性的 `DiffAction[]` 数组（由脚本计算全部重命名结果，避免 LLM 逐条输出导致截断或错漏）。
   - **Subagent 3：`DocInsightSubagent`**：对接 M8 已实现的 DocumentAI 解析与 Reedy 检索能力，支持对选定网盘文档做批处理摘要、问题检索、生成命名/归类建议后交回 Main Planner。

### 3.4 深度集成已实现的 `mediary-scout`（`native/boxplayer/`）能力清单

通过核对 [service.ts](../../tauri-app/native/boxplayer/service.ts)、[hostBrands.ts](../../tauri-app/native/boxplayer/hostBrands.ts)、[storagePolicy.ts](../../tauri-app/native/boxplayer/storagePolicy.ts)、[orchestrator.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/orchestrator.ts) 与 [multi-drive-storage.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/multi-drive-storage.ts)，`mediary-scout` 引擎当前**已经在后台原生具备**以下能力，新版网盘 Agent 将直接通过对话工具和右栏控制台激活它们，绝不重复造轮子：

| `mediary-scout` 已实现能力 | 当前代码依据与约束 | 在新版网盘 Agent 中的接入方式 |
| --- | --- | --- |
| **多品牌与分层写范围沙箱** | [storage-brands.ts](../../tauri-app/native/boxplayer/upstream/storage-brands.ts) + [hostBrands.ts](../../tauri-app/native/boxplayer/hostBrands.ts) 涵盖 `pan115`、`quark`、`uc`、`guangya`、`tianyi`、`pan123`、`aliyun`、`pikpak`、`cloud123`；当前 [storagePolicy.ts](../../tauri-app/native/boxplayer/storagePolicy.ts) 已向 BoxPlayer 开放 **`115`、`quark`、`guangya`、`cloud123`、`aliyun`、`pikpak`** 6 平台（`tianyi` 已具备上游客户端与 `cloud189.rs` 账号，可低成本补齐接线） | Main Planner 识别目标盘并按 [storagePolicy.ts](../../tauri-app/native/boxplayer/storagePolicy.ts) 动态路由；仅展示当前登录且受支持的网盘，不伪造未接入平台 |
| **多盘协同获取（`MultiDriveStorageV2`）** | [multi-drive-storage.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/multi-drive-storage.ts) 已实现按剩余空间硬门控（满盘自动跳过）、懒建目标目录与 `<storageId>::<rawId>` 隔离；当前 `createBoxPlayerRun` 仅传单目标 | **P1/P2 升级暴露**：扩展 `createRun` 参数支持传多盘优先级列表 `drives[]`，允许用户在对话说“优先存 115，满了自动切到阿里云盘/夸克” |
| **对话式换源与纠错黑名单（`replace_request`）** | [orchestrator.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/orchestrator.ts) 已支持 `replace_request` 与 `rejectedLookup`（永久过滤用户拒绝过的候选，后续巡检不再复现） | 直接映射为抽屉/工作区的「换一个版本 / 排除这个资源」对话工具，彻底解决追剧自动下错版本后反复再下的痛点 |
| **作品级长期记忆与反思（`AgentMemoryStore`）** | `orchestrator.ts` 已实现按 `tmdbId + drive` 隔离的记忆注入与运行后反思写入（它盘只读、本盘可写） | 对话中可查看并清空单部剧集的搜索偏好记忆（例如“某剧固定字幕组/别名”） |
| **Staging 残留自愈恢复（`stagingRecovery`）** | 已实现套娃展平（`flattenDirectory`）、只删暂存残余不动已入库 Season 目录的安全恢复逻辑 | 在右栏「获取与巡检队列」暴露「一键清理异常暂存」并支持由 Agent 对话触发 |
| **死链黑名单、Jev 预筛、Web 别名研究、Assrt 批量字幕与日巡检** | 已通过 [boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs) 15 个白名单 RPC、`engine.ts` 北京时间槽位巡检与 [landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts) 落地入库全链路接线 | 收编到 `AcquisitionConsoleTab.vue`，在 `MediaScout` 工具回合中直接复用，**注：真实网盘账号转存、字幕落盘与睡眠唤醒仍按既定审计保持“待真实环境验收”标注** |

---

## 4. 能力分级定版矩阵（MVP / V2 / V3）

> 注：每一项能力均受 **Provider 能力矩阵（[providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts)）** 严格裁剪——例如 WebDAV/AList 仅开放 L0/L1，不支持任何写操作；夸克/天翼不开放磁力离线任务；不支持回收站的来源禁止 L3。

| 编号 | 能力域 | 具体 Agent 能力 | 定版阶段 | 权限级别 | 主要复用底座 / 新建模块 |
| --- | --- | --- | --- | --- | --- |
| A1 | 统一入口与随行抽屉 | 文件界面旁随行 `FileAgentDrawer`（实时目录/多选同步 + 双向高亮刷新）+ 全页「网盘助手」单入口（收编获取/追更/通知）+ 展开续聊 | **MVP (V1)** | - | 复用 [AcquisitionWorkspace.vue](../../tauri-app/src/features/acquisition/AcquisitionWorkspace.vue)、[FilesHeader.vue](../../tauri-app/src/features/files/electron/FilesHeader.vue)，新建 `FileAgentDrawer.vue` 与 `AgentWorkspace.vue` |
| A2 | 感知检索 | 跨多网盘自然语言检索与筛选（文件名/大小/时间/盘别） | **MVP (V1)** | L0 | 复用 `globalSearch` + Rust `gateway.rs` |
| A3 | 感知检索 | 多盘容量与账号状态查询（含阿里资源盘/备份盘区分） | **MVP (V1)** | L0 | 复用各盘空间接口 + `accounts.rs` |
| A4 | 资源获取 | 分享链接批量解析与验活预览（提取码识别 + 展示目录树与大小再决定是否转存） | **MVP (V1)** | L0 → L2 | 复用网盘分享解析 + Staging Diff |
| A5 | 资源获取 | 公开资源搜索（PanHub/TMDB）+ 委派 `MediaScoutSubagent` 搜片、转存、追更、巡检与自动入库 | **MVP (V1)** | L0 → L1 | 直接复用 `boxplayer.rs` + `mediary-scout` + [landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts) |
| A6 | 目录治理 | 选定目录下的 **Staging Diff 整理与归档**（影视 `Season/SxxExx` 规范化、新建目录、批量移动、批量重命名），支持单条勾选与 **Undo** | **MVP (V1)** | L2 | 新建 `OrganizeDiffSubagent` + `agent_ledger.db` + Pre-flight/Reconcile |
| A7 | 传输协同 | 条件式批量下载（筛选指定类型/集数直接入原生下载队列，不重造下载器） | **MVP (V1)** | L1 | 直接复用 M6 [transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs) |
| A8 | 内容智能 | 网盘文档多文件问答、批量摘要与按内容建议重命名/归档（PDF/DOCX/EPUB/TXT/MD） | **V2** | L0 → L2 | 复用 M8 [DocumentAIHost.vue](../../tauri-app/src/features/intelligence/DocumentAIHost.vue) + `pdf_tools.rs` |
| A9 | 资产体检 | 选定范围重复文件（`content_hash`/同剧多版本）、超大文件与空目录体检 → 生成 Diff 移入回收站 | **V2** | L0 → L3 | `OrganizeDiffSubagent` 扩展 Recipe（**仅 L3 回收站，禁物理删除**） |
| A10 | 媒体自愈 | 媒体库 `unmatched` 未匹配条目诊断 + 对比 TMDB 建议网盘重命名并触发重扫 | **V2** | L0 → L2 | 复用 M4 媒体库目录 + TMDB + `OrganizeDiffSubagent` |
| A11 | 传输协同 | 智能上传编排与去重增量备份（从本地选中目录对比远端哈希/文件后入 M6 上传队列） | **V2** | L1 | 复用 M6 12 家上传桥接与 `file_manager.rs` |
| A12 | 自动化 | **Recipes 配方市场与定时自动化**（例如每周收件箱分拣、大文件巡检提醒、自定义定时规则） | **V2** | L0–L2 | 扩展 Rust Scheduler + `agent_ledger.db` |
| A13 | 索引加速 | 本地 **SQLite FTS5 目录快照索引**（支持离线/秒级跨百万级文件语义筛选，写前仍实时校验） | **V3** | L0 | 借鉴 Spacedrive Indexer，集成进 `agent_ledger.db` |
| A14 | 跨盘迁移 | 跨账号/跨网盘目录接力搬运（A 盘流式拉取 → 校验哈希 → 秒传/分片上传至 B 盘） | **V3** | L1–L2 | 串联 M6 下载内核 + 上传编排 |
| A15 | 生态开放 | **可选开关式 Local MCP Server**（让外部 Claude Code / Cursor / Goose 通过本地审批网关安全操作 BoxPlayer 网盘） | **V3** | 受控 L0–L3 | 复用 Rust `DriveOperator` + `CapabilitySandbox`，无需单独维护 `clouddrive-cli` |
| X1 | 明确禁止 | **永久物理删除、清空回收站、修改系统代理/支付/账号密码、静默读取未授权本地路径** | **永久禁止** | L4 | 架构层不暴露工具 |

---

## 5. 与现有系统边界的协同关系

1. **与 [GlobalSearchWorkspace.vue](../../tauri-app/src/features/intelligence/GlobalSearchWorkspace.vue)（`#100`/`#74`）的关系**
   - 普通全局搜索页保持纯检索体验，不嵌入对话流；当用户需要“帮我从这堆搜索结果里挑 4K 杜比版本转存”或“帮我找哪几个链接还活着”时，点击接力按钮跳转到「网盘助手」并携带只读快照上下文。
2. **与 M6 传输引擎（[transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs)）的关系**
   - Agent 自身**不直接实现分片下载或文件上传 IO**；任何下载/上传意图只产出规划条目，用户确认后调用原生传输创建接口入队，在 Agent 卡片中订阅任务状态进度，完整队列管理留在共享/传输窗口。
3. **与 `#99` 文件源浏览器及主窗文件界面的关系**
   - 常规手动浏览与操作（双击打开、拖拽、单次新建/重命名）继续走原有 [TauriDirectoryController.vue](../../tauri-app/src/features/files/TauriDirectoryController.vue) 与 [SourceDriveManager.vue](../../tauri-app/src/features/files/drive/SourceDriveManager.vue)；
   - 在主窗口文件栏点击右上角「AI 助手」按钮或按快捷键即可在右侧就地展开 `FileAgentDrawer`（不切页、直接读取当前目录与勾选列表作为上下文），批量归档、智能重命名、文档摘要或分享验活完成后直接触发当前目录增量刷新，且支持一键带着当前会话切换到全页「网盘助手」。
4. **与 M8 AI 底座（`cc_gateway/` & `SystemVault`）的关系**
   - Agent 不自建模型配置页，复用「模型与供应商」配置与内置 BoxPlayer Cloud 权限校验；但支持在 Recipe 级指定“轻模型（意图澄清/摘要）vs 强模型（复杂整理/MediaScout 决策）”档位路由（若用户已配置多模型）。
5. **与 `mediary-scout`（`#73`）的关系**
   - 原 `boxplayer.db` 与后台轮询器保持独立稳定运行；新版「网盘助手」是它在前端的**唯一用户入口**，把原计划放在侧栏的任务列表、追更巡检、通知流统一收纳到助手右栏，同时在主对话里支持自然语言创建/查询/立即巡检。

---

## 6. 详细 UI 组件与实时上下文契约（Vue 3.5 + shadcn-vue）

> 本节均为**设计提案（尚未实现）**；目标目录规划为 `tauri-app/src/features/netdisk-agent/`，样式基于既有 `reka-ui` + Tailwind 4 + `lucide-vue-next` + `vue-sonner`。

### 6.1 组件树拆分（控制单文件职责，避免重复逻辑）

```text
tauri-app/src/features/netdisk-agent/
├─ state/
│  ├─ useAgentStore.ts            # 会话列表、当前 sessionId、drawerOpen、contextLocked、活跃任务计数
│  ├─ useAgentContextBridge.ts    # 从 FileBrowser/GlobalSearch/MediaDetail/Sources 同步只读上下文快照
│  └─ agentClient.ts              # 封装 agent_* Tauri invoke 与 agent:run-event 订阅
├─ components/
│  ├─ FileAgentDrawer.vue         # 形态A：文件界面右侧停靠分栏 / 窄窗覆盖抽屉（借鉴 Foxel AiAgentDrawer）
│  ├─ AgentContextPills.vue       # 顶部实时上下文胶囊（当前盘/路径/选中数 + 一键锁定 + 情景芯片）
│  ├─ AgentComposer.vue           # 输入框、@范围选择器、#配方选择、链接粘贴识别、模型档位切换、停止按钮
│  ├─ AgentMessageStream.vue      # 消息树展示、流式文本、折叠推理/工具轨迹、内嵌确认卡
│  ├─ StagingDiffTree.vue         # 原路径→目标路径/改名/回收站树形 Diff，支持勾选与定位左侧文件
│  ├─ EvidenceAuditPanel.vue      # Pre-flight 校验状态、reconciling 核销引导、Undo 按钮与操作回执
│  ├─ AcquisitionConsoleTab.vue   # 收编原 AcquisitionWorkspace（获取任务 / 追剧巡检 / 获取通知）
│  └─ AgentRecipeBar.vue          # 声明式 Recipes 快捷入口与参数弹窗
└─ AgentWorkspace.vue             # 形态B：独立全页双栏工作区（主导航「网盘助手」）
```

### 6.2 `AgentContextSnapshot` 实时上下文同步契约

`FileBrowser.vue` / `TauriDirectoryController.vue` / `UnifiedFilesPage.vue` 通过 `useAgentContextBridge.ts` 单向发布当前只读视口快照；`FileAgentDrawer.vue` 仅在 `contextLocked === false` 时跟随更新：

```typescript
export interface AgentSelectedItemSnapshot {
  fileId: string          // 对应 SourceEntry.id 或 LocalEntry.relativePath
  name: string
  isDir: boolean
  size: number
  modified?: number
  parentFileId: string
  category?: string       // 'video' | 'audio' | 'document' | ...
}

export interface AgentContextSnapshot {
  origin: 'files_dir' | 'files_root' | 'global_search' | 'media_detail' | 'source_manager'
  sourceId?: string       // 对应 Account.id 或 LocalSource.id
  accountId?: string
  providerId?: string     // 'aliyun' | '115' | 'quark' | 'local' | 'webdav' | ...
  driveId?: string        // 区分阿里资源盘/备份盘、天翼家庭/个人空间
  currentFolderId?: string
  currentFolderName?: string
  isLocal: boolean
  canWrite: boolean       // 由 providerCapabilities + 原生支持交集实时得出
  selectedItems: AgentSelectedItemSnapshot[]
  searchSeed?: {
    query: string
    hitsSummary: Array<{ sourceId: string; providerId: string; fileId: string; name: string; size: number }>
  }
  mediaSeed?: {
    tmdbId: number
    mediaType: 'movie' | 'tv'
    title: string
    missingEpisodes?: number[]
  }
}
```

### 6.3 随行抽屉与左侧文件列表的双向联动规则

1. **工具栏注入**：在 [App.vue](../../tauri-app/src/entries/main/App.vue) 的 `#file-toolbar-actions` 或 [FilesHeader.vue](../../tauri-app/src/features/files/electron/FilesHeader.vue) 右侧增加「AI 助手」图标开关按钮（快捷键 `Cmd/Ctrl + I`），与 [FilesFolderToolbar.vue](../../tauri-app/src/features/files/electron/FilesFolderToolbar.vue) 并排；在 `UnifiedFilesPage.vue` 根目录同样可打开（自动切为跨源只读模式）。
2. **文件列表角标联动**：[MediaPanRight.vue](../../tauri-app/src/features/files/electron/MediaPanRight.vue) 接收可选 `agentPendingBadges?: Map<string, 'move' | 'rename' | 'trash'>`，当右侧正在预览 Diff 时，左侧对应文件行显示轻量状态标签，点击抽屉 Diff 条目可触发左侧滚动定位。
3. **无感刷新**：当 Rust 发出 `agent:directory-dirty` 事件（携带 `{ sourceId, driveId, affectedParentIds }`），若当前 `TauriDirectoryController` 正在浏览其中任一父目录，自动静默重拉目录列表而不丢失滚动位置或清空报错状态。
4. **840px 共享管理弹窗适配**：[SourceDriveManager.vue](../../tauri-app/src/features/files/drive/SourceDriveManager.vue) 默认只以右滑覆盖层打开精简抽屉（或提供「在主窗助手打开」按钮把当前目录上下文发往 `main` 窗口），避免挤压既有的 550–600px 右侧内容区。

---

## 7. Rust 控制面持久化：`agent_ledger.db` 数据模型

为了与 [storage.rs](../../tauri-app/src-tauri/src/storage.rs)（`library.sqlite3`）及 `boxplayer/boxplayer.db` 解耦，在 `<app_data_dir>/agent_ledger.db` 建立单一权威 SQLite 库（沿用 `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;` 与 5 秒 `busy_timeout`）。**所有账号 Token、Cookie 和 AI 密钥严禁写入此库**，继续独占保存在 `SystemVault` 与 `accounts.rs`。

```sql
-- 1. 会话与上下文绑定
CREATE TABLE IF NOT EXISTS agent_sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  preferred_mode TEXT NOT NULL DEFAULT 'drawer', -- 'drawer' | 'workspace'
  bound_context_json TEXT,                        -- AgentContextSnapshot JSON
  context_locked INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  archived_at INTEGER
);

-- 2. 树状消息历史（支持任意节点重试/分叉，借鉴 pi-mono）
CREATE TABLE IF NOT EXISTS agent_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  parent_id TEXT,
  role TEXT NOT NULL,                             -- 'user' | 'assistant' | 'system_note'
  parts_json TEXT NOT NULL,                       -- 文本、工具轨迹引用、审批摘要卡
  model_id TEXT,
  token_usage_json TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_messages_session ON agent_messages(session_id, created_at);

-- 3. 单次 Agent 运行态（单一状态机事实源）
CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
  recipe_id TEXT,
  subagent_kind TEXT NOT NULL DEFAULT 'planner',  -- 'planner' | 'media_scout' | 'organize_diff' | 'doc_insight'
  status TEXT NOT NULL,                           -- 'planning'|'awaiting_approval'|'executing'|'reconciling'|'completed'|'partial'|'failed'|'cancelled'|'stale'
  account_identities_json TEXT NOT NULL,          -- 运行开始时锁定的 sourceId -> accountIdentity 映射
  error_code TEXT,
  error_message TEXT,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_agent_runs_session ON agent_runs(session_id, started_at DESC);

-- 4. 只读工具签发的不可伪造资源句柄（防模型编造 file_id）
CREATE TABLE IF NOT EXISTS agent_resource_handles (
  handle_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  account_identity TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  name TEXT NOT NULL,
  is_dir INTEGER NOT NULL,
  size INTEGER NOT NULL,
  modified INTEGER,
  content_hash TEXT,
  issued_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_handles_run ON agent_resource_handles(run_id);

-- 5. 可审查计划头（不可变 plan_hash 绑定批准瞬间）
CREATE TABLE IF NOT EXISTS agent_plans (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  plan_hash TEXT NOT NULL,                        -- SHA-256(canonical actions + handles + scope)
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  risk_summary TEXT NOT NULL,
  status TEXT NOT NULL,                           -- 'draft'|'approved'|'rejected'|'superseded'|'expired'
  created_at INTEGER NOT NULL,
  approved_at INTEGER
);

-- 6. 计划动作明细（支持单条勾选、Undo 反向操作记录）
CREATE TABLE IF NOT EXISTS agent_plan_actions (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,                             -- 'mkdir'|'move'|'rename'|'trash'|'import_share'|'download'|'scan_library'|'acquire_media'
  permission_level TEXT NOT NULL,                 -- 'L1'|'L2'|'L3'
  selected_by_user INTEGER NOT NULL DEFAULT 1,
  source_handle_id TEXT REFERENCES agent_resource_handles(handle_id),
  target_scope_json TEXT,                         -- 目标父目录句柄或本地目标路径
  params_json TEXT NOT NULL,                      -- 如 newName / shareUrl / downloadDestination
  inverse_op_json TEXT,                           -- 用于 Undo 的精确反向信息（原 parentId / 原 name）
  idempotency_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_agent_actions_plan ON agent_plan_actions(plan_id, seq);

-- 7. 动作执行与核销回执（取代旧版双库镜像）
CREATE TABLE IF NOT EXISTS agent_action_receipts (
  id TEXT PRIMARY KEY,
  action_id TEXT NOT NULL REFERENCES agent_plan_actions(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,                           -- 'pending'|'succeeded'|'failed'|'reconciling'|'undone'
  preflight_snapshot_json TEXT,
  verification_json TEXT,                         -- 回读定态证据
  error_message TEXT,
  executed_at INTEGER NOT NULL,
  settled_at INTEGER
);

-- 8. [V2] 声明式 Recipes 与定时调度
CREATE TABLE IF NOT EXISTS agent_recipes (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  schema_json TEXT NOT NULL,
  default_model_tier TEXT NOT NULL DEFAULT 'balanced', -- 'fast'|'balanced'|'strong'
  allowed_tools_json TEXT NOT NULL,
  is_builtin INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agent_schedules (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES agent_recipes(id) ON DELETE CASCADE,
  scope_json TEXT NOT NULL,
  cron_slots_json TEXT NOT NULL,                  -- 沿用北京时间时点槽位语义
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_at INTEGER,
  next_run_at INTEGER
);

-- 9. [V3] 本地目录元数据快照 + FTS5 索引（仅非敏感公开元数据）
CREATE TABLE IF NOT EXISTS drive_index_entries (
  entry_key TEXT PRIMARY KEY,                     -- hash(sourceId + driveId + fileId)
  source_id TEXT NOT NULL,
  drive_id TEXT NOT NULL,
  file_id TEXT NOT NULL,
  parent_id TEXT NOT NULL,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  is_dir INTEGER NOT NULL,
  size INTEGER NOT NULL,
  modified INTEGER,
  content_hash TEXT,
  indexed_at INTEGER NOT NULL
);
CREATE VIRTUAL TABLE IF NOT EXISTS drive_index_fts USING fts5(
  name, ext, content='drive_index_entries', content_rowid='rowid', tokenize='unicode61'
);
```

---

## 8. Tauri IPC、流式事件与 `DriveOperator` 协议契约

### 8.1 窗口权限边界

- 所有 `agent_*` 写/审批/调度命令**仅允许 `main` 窗口调用**（沿用 [boxplayer.rs](../../tauri-app/src-tauri/src/boxplayer.rs) 的 `window.label() != "main"` 守卫）。
- 共享管理窗口（`sources`）只允许调用只读的 `agent_handoff_to_main` 命令将目录上下文发往 `main` 窗口并聚焦显示，或读取无凭据的上下文预览；`player`、`music`、`reader`、远程网页窗口零暴露。

### 8.2 Typed Tauri Commands 草案（`src-tauri/src/agent/commands.rs`）

| Command 名称 | 职责 | 关键校验与边界 |
| --- | --- | --- |
| `agent_session_list` / `create` / `archive` / `update_context` | 会话 CRUD 与上下文锁定状态切换 | 校验 `bound_context_json` 大小上限与有效 `sourceId` |
| `agent_session_detail` | 返回消息树、最近 Run、当前 Plan/Actions/Receipts | 不返回任意凭据或内部系统提示词 |
| `agent_run_begin` / `agent_run_cancel` | 创建 Run 并锁定当时所有活跃账号的 `accountIdentity` | 同一 `sessionId` 禁止并发两个活跃写 Run；取消传播 `CancellationToken` |
| `agent_run_append_message` / `agent_issue_handles` | 持久化消息、为只读工具结果签发不可伪造 `handleId` | 校验 `run_id` 归属与 `account_identity` 未变更 |
| `agent_plan_create` / `agent_plan_toggle_actions` | 将 Diff 动作写入 `agent_plans` + `agent_plan_actions`，计算 `plan_hash` | 强制检查动作 `kind` 不在 L4 禁止清单；校验所有 `source_handle_id` 属于同一 `run_id` |
| `agent_plan_approve` / `agent_plan_reject` | 校验 `expected_plan_hash`，触发 Rust 权威执行器逐条 Pre-flight 与落地 | 账号 `accountIdentity` 与 Run 起始不一致时直接拒绝并标为 `stale` |
| `agent_action_reconcile` / `agent_action_undo` | 对 `reconciling` 动作回读目标目录定态；对支持的 L2 `move`/`rename` 按 `inverse_op_json` 生成逆向预检执行 | `Undo` 同样走 Pre-flight 快照核对，防止文件已被外部再次移动后误撤销 |
| `agent_handoff` | 接收来自 `GlobalSearch` / `Sources` / `MediaDetail` 的情境种子，打开或新建会话并聚焦抽屉/工作区 | 只传元数据种子，不传 URL/Token/Cookie |

### 8.3 BYOK AI Gateway 与内置模型集成契约（零重复建设）

通过核对 [ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs)、[ai_cloud.rs](../../tauri-app/src-tauri/src/ai_cloud.rs)、[ai_vercel.rs](../../tauri-app/src-tauri/src/ai_vercel.rs)、[providerConfig.ts](../../tauri-app/src/features/intelligence/cc-switch/providerConfig.ts) 与 [ProviderManager.vue](../../tauri-app/src/features/intelligence/cc-switch/ProviderManager.vue)，新版网盘 Agent 的 LLM 调用严格建立在现有 BYOK AI Gateway 之上：

1. **全协议兼容与密钥零泄漏**
   - 前台交互对话（`FileAgentDrawer` / `AgentWorkspace` / `OrganizeDiffSubagent`）统一复用 [streamFetch.ts](../../tauri-app/src/features/intelligence/streamFetch.ts) 请求 `https://boxplayer-ai.local/...`（`intelligence_fetch` → `ai_gateway::fetch_request`）；
   - 后台自动化与巡检（`boxplayer-host` 中的 `MediaScoutSubagent`）通过 [boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs) 的 `runtimeConfig` + `modelHttp` 调 `ai_gateway::native_response`；
   - **5 种上游格式无需在 Agent 中重复适配**：`openai_chat`、`openai_responses`（含 xAI / Codex / Copilot 原生兼容）、`anthropic`、`gemini_native`、`vercel_gateway` 以及本地无密钥 `ollama` 均由 Rust Gateway 统一转换并从 `SystemVault`（`intelligence.ai-config.v1`）按每次请求注入真实 Key。
2. **BYOK 与 BoxPlayer 内置模型权限边界**
   - **BYOK 用户（104 家 CC Switch 预设或自定义配置）**：Rust `ai_gateway.rs` / `ai_vercel.rs` **不要求 BoxPlayer Pro 订阅**，配置好即可直接在网盘助手（含随行抽屉整理、搜索、`MediaScout` 获取）中使用；
   - **内置 `boxplayer-cloud`（DeepSeek V4 Pro）**：由 `ai_cloud.rs` 绑定具体 `apiAICloudAccountId` 并在请求及流式转发前后校验 `subscription.allows_cloud_ai()`（Pro 权限），账号移除或切换即终止转发。
3. **当前网关真实约束与渐进扩展规划（关键架构对齐）**
   - **约束 1 — 全局单活动默认模型（当前源码事实）**：当前 `ai_gateway::selected(config)` 与 `runtime_model(config)`（[ai_gateway.rs](../../tauri-app/src-tauri/src/ai_gateway.rs)）只读取全局唯一激活的 `settings.apiAIModelProvider` + `settings.apiAIModelId`。因此 **MVP（`NA-P1`/`NA-P2`）直接跟随「模型与供应商」全局当前选择**（未配置模型时，在抽屉/工作区显示一键直达「设置 → 模型与供应商」引导）；
   - **扩展规划（`NA-P3` 多模型/档位路由）**：若要在 Recipe 或抽屉内实现“轻量归纳用 Fast BYOK、复杂搜片/整理用 Strong BYOK”，不得在前端传原始 URL/Key，而需在 `ai_gateway.rs` 增加受控请求头 `X-BoxPlayer-Provider-Id`（**仅允许命中 `SystemVault` 中已保存的 `cc-switch:providers` id**，并在 `agent_sessions` 保存模型选择偏好），同时保持 `native_response` 的 `900_000` 字节限制或按需流式化；
   - **约束 2 — Embedding 能力降级**：`ai_gateway.rs` 明确限制仅部分兼容格式支持 `/v1/embeddings`（如 `Codex`、`Copilot`、`anthropic`、`gemini_native` 当前拒绝 Embedding，或用户未填写 `embeddingModelId`）。因此 V2/V3 文档问答与本地索引检索**禁止强依赖向量模型**，无可用 Embedding 时必须无缝降级为 SQLite FTS5 + 关键词 BM25（延续 M8 Reedy 契约）。
4. **Agent 实时事件（`agent:run-event` & `agent:directory-dirty`）**
   - `run_status_changed` (`runId`, `status`)
   - `subagent_progress` (`runId`, `subagent`, `externalTaskId`, `summary`)
   - `plan_ready` (`runId`, `planId`, `planHash`, `diffCount`)
   - `action_settled` (`runId`, `actionId`, `receiptStatus`, `reconcilingHint?`)
   - `directory_dirty` (`sourceId`, `driveId`, `affectedParentIds`)

### 8.4 `DriveOperator` 与 `boxplayer-host` 协议扩展

不重写 12 家 TS 网盘 SDK，也不引入独立 `clouddrive-cli`，而是将已有的 [protocol.ts](../../tauri-app/native/boxplayer/protocol.ts) + [driveClients.ts](../../tauri-app/native/boxplayer/driveClients.ts) + [boxplayer_runtime.rs](../../tauri-app/src-tauri/src/boxplayer_runtime.rs) 扩展为统一的 **Headless `DriveOperator`**：

1. **Rust 外层中间件管道（借鉴 Apache OpenDAL）**：
   - `CapabilityGate`：对照 [providerCapabilities.ts](../../tauri-app/src/features/files/adapters/providerCapabilities.ts) 与原生实现矩阵，拦截不支持的动作（如 WebDAV/AList 禁止写、Open Ali 禁止跨盘 Move）；
   - `IdentityLock`：每次执行前后调用 `boxplayer_runtime` 校验 `accountIdentity`；
   - `RateLimit & Budget`：按提供商（如 115/夸克/阿里）维护令牌桶与单次 Run 最大 API 调用预算，防止触发风控；
   - `CredentialRedactor`：剥离错误文本与日志中的 Token、Cookie 和带签名直链。
2. **双路执行路由**：
   - **本地文件来源**（`isLocal === true`）：直接调用 Rust [file_manager.rs](../../tauri-app/src-tauri/src/file_manager.rs) 原子文件操作（仅限已授权 `sources` 根目录内，禁止路径穿越与符号链接逃逸）；
   - **网盘只读/元操作**（`list` / `stat` / `search` / `space` / `inspectShare` / `mkdir` / `move` / `rename` / `trash` / `importShare`）：通过 Rust `boxplayer.rs` 白名单 RPC 调扩展后的 `boxplayer-host` `driveOp` 处理器，经 `storageHttp` 反向 RPC 走 Rust [gateway.rs](../../tauri-app/src-tauri/src/gateway.rs) 注入凭证与请求头；
   - **下载/上传入队**：不走 Bun IO，直接生成规范化条目交给 M6 [transfer/runtime.rs](../../tauri-app/src-tauri/src/transfer/runtime.rs)（下载校验 `transfer_destination_allowed`）；
   - **媒体追更与获取**：直接通过现有 `boxplayer_request` 驱动 `mediary-scout`（[orchestrator.ts](../../tauri-app/native/boxplayer/upstream/acquisition-v2/orchestrator.ts)），并通过 [landingScan.ts](../../tauri-app/src/features/acquisition/landingScan.ts) 衔接 M4 入库扫描。

---

## 9. 状态机、错误恢复与安全失败边界

### 9.1 单次 Run 状态机

```text
                [用户发送指令 / 触发 Recipe]
                             │
                             ▼
                       ┌───────────┐
                       │ planning  │◄────(工具只读探测 / Subagent 取证)
                       └─────┬─────┘
                             │
          ┌──────────────────┼──────────────────┐
          │ (纯问答/无写动作) │ (生成含 L2/L3 的 Diff Plan) │ (取消 / 模型失败)
          ▼                  ▼                  ▼
    ┌───────────┐   ┌───────────────────┐  ┌──────────────────┐
    │ completed │   │ awaiting_approval │  │ cancelled/failed │
    └───────────┘   └────────┬──────────┘  └──────────────────┘
                             │
            ┌────────────────┼────────────────┐
            │ (用户点击批准)   │ (驳回 / 超时 / 账号切换)
            ▼                ▼
      ┌───────────┐    ┌──────────────────┐
      │ executing │    │ rejected / stale │
      └─────┬─────┘    └──────────────────┘
            │
    ┌───────┼───────────────┬──────────────────┐
    │(全成功)│(部分后某项明确失败)│(超时/网络断开/未知结果)
    ▼       ▼               ▼
┌─────────┐ ┌─────────┐ ┌─────────────┐
│completed│ │ partial │ │ reconciling │──(回读目录定态)──► completed / partial
└────┬────┘ └─────────┘ └─────────────┘
     │
     ▼ (仅 L2 move/rename)
┌─────────┐
│ undone  │
└─────────┘
```

### 9.2 关键异常与失败边界处理表

| 异常场景 | 处理策略（严禁静默降级或假成功） |
| --- | --- |
| **执行前目标被外部改名/移动/删除** | Pre-flight 重读 `name` / `parent_id` 不匹配 → 立即停止该批次执行，Run 标为 `stale`，提示用户重新生成 Plan，绝不按旧 `file_id` 硬写。 |
| **执行期间用户切换/移除网盘账号** | `accountIdentity` 校验不匹配 → 立即阻断后续动作并标为 `stale`，不落入同名同平台其他账号。 |
| **写请求发出后超时或连接断开** | 该动作回执落盘为 `reconciling` 并暂停后续依赖动作；**绝不盲目重试**，由回读器检查目标父目录与新文件名是否已生效后再定态。 |
| **应用在 `executing` 阶段异常退出/重启** | 启动恢复扫描未终态的 `executing` Run，将未结算动作标为 `reconciling` 或将 Run 标为 `partial`，保留已完成回执供人工核对，绝不重启静默续写。 |
| **网盘返回系统级阻塞（配额满/需 VIP/Cookie 失效）** | 立即触发 Systemic Block 熔断，停止同批或同候选循环试错，向前端返回可操作提示（“空间不足 / 登录已失效”），不归咎于“找不到资源”。 |
| **恶意文件命名或分享描述注入指令** | 所有远端名称、路径和文档摘录包裹 `<tool-result trust="untrusted">`；且任何写操作均受 `CapabilitySandbox` + 人类勾选 Diff 双重物理拦截。 |

---

## 10. 实施计划入口与待拍板细节

- **详细分阶段功能实施计划**：见配套文档 [netdisk-agent-plan.md](netdisk-agent-plan.md)（含 `NA-P1` ~ `NA-P4` 任务拆解、新增/修改文件映射、测试矩阵与停机验收门禁）。
- **进入 `NA-P1` 编码前建议确认的 4 个小决策点**：
  1. **随行抽屉与全页入口细节**：`FileAgentDrawer` 默认宽度（建议 380px，可拖拽 320–520px）与快捷键（建议 `Cmd/Ctrl + I`）；840px 共享管理弹窗 [SourceDriveManager.vue](../../tauri-app/src/features/files/drive/SourceDriveManager.vue) 内采用右滑覆盖抽屉还是只提供“转入主窗 AI 助手”跳转；主侧栏「网盘助手」放在「主屏幕」之前还是与「文件」同级。
  2. **V2 体检能力（查重 / 大文件 / 空目录）取舍**：[feature-inventory.md](feature-inventory.md) 中旧工具箱 `#33` 曾随独立工具箱页被 D3 舍弃；是否同意将其作为 Agent 的按需 Recipe 在 V2 回归（仅限“先预览 Diff，再移入回收站”），或者继续永久不提供？
  3. **跨盘搬运（A14）与本地 FTS5 目录缓存（A13）优先级**：是否同意保持在 V3（`NA-P4`），先把 MVP（随行抽屉 + 搜片追更合流 + 目录整理 Diff + 验活转存 + 批量下载）做稳做透？
  4. **Local MCP Server（A15）**：是否同意在 `NA-P4` 由桌面端内置一个可开关的本地 MCP Endpoint 取代过去独立的 `clouddrive-cli`（`#90`）？
