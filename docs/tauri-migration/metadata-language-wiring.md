# Tauri 通用元数据语言接线（2026-11-20，本地源码）

本轮只对齐 Apple macOS 适用的通用元数据语言。未迁移平台/引擎专属设置，未增加专属占位项；未修改 App.vue、构建、启动或提交。Settings/contracts 归 Jason 独占，本任务未编辑。

## 字段与请求合同

- `metadataLanguage` 默认 `zh-CN`，独立于界面 `language`、音轨/字幕首选语言。41 个支持 locale 的列表在 `tauri-app/src/platform/metadataLanguages.json`，来自 Apple `Shared/Objects/SupportLanguage.swift` 的 API locale。
- `catalog_metadata` 新增可选 `language`；显式值优先，缺省从当前原生 Settings 快照读取。缺字段兼容旧默认，非法值/读取失败报错，不用界面语言替代。不持有设置锁等待 HTTP。
- 电影/剧集/季、搜索、每日推荐共用原生命令；原有标题、年份、分页、ID、季、评级附加参数和响应结构保持。
- 直接请求的 ranking helper 和 PanHubTrending 读取当前原生设置。ranking 的新增可选语言为末尾参数，不改变已有参数顺序。
- 助手 runtimeConfig 追加 `metadataLanguage`，TMDB provider 使用该字段；旧 config 缺失时沿用 `zh-CN`。运行任务使用取得的 config 快照，新任务读取新偏好。音轨 `preferredLanguage` 不参与元数据语言选择。

## UI 交接与所有权

独立组件：`tauri-app/src/features/settings/LanguagePreferences.vue`，仅元数据语言。使用既有 SettingsStore 单字段保存及跨窗状态；保存失败显示错误并恢复已保存值。供 Descartes 挂载，本轮未挂载 App.vue，也未新增音轨/字幕控件。

Jason 字段合同与 Descartes 交接副本在 `/tmp/boxplayer-metadata-language-contract.md`。当前工具未提供两者的可寻址会话；已观察原目录 settings/contracts 出现默认值、patch 和共享支持表校验，不以文件观察冒称消息确认。

## 验证边界

定向 Vitest：metadata-language、language-preferences、netdisk-agent/tmdb-search-response、settings、catalog-store，共 5 文件 68 项通过；Bun 的 native/boxplayer/tests/metadata-language.test.ts 1 项通过。包含 explicit 优先、读取失败、旧默认、跨窗更新、保存冲突、季/标题参数以及助手 proxy locale。

新增 Rust 语言解析回归位于 `src-tauri/src/catalog_metadata_language.rs`；本轮未运行 Rust 测试/编译、原生构建、应用启动或真实 TMDB 服务验收。`pnpm typecheck` 与 `pnpm typecheck:boxplayer` 均通过。
