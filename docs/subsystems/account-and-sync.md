# 原生账号、设置与持久化

路径按本仓库根目录解释。修改前核对当前源码和调用者；本文不宣称已完成运行验收。

本文涉及的 Tauri 迁移源码随 `codex/dev-tauri` 分支版本管理。原生验收使用 `tauri-app/`，不能用旧 Electron 根工程代替；源码已提交不代表目标平台已验收。

## 职责与源码

- `tauri-app/src-tauri/src/accounts.rs`（`codex/dev-tauri` 迁移源码）：Accounts、Account 和凭据关联。
- `tauri-app/src-tauri/src/vault.rs`（`codex/dev-tauri` 迁移源码）：平台凭据保险库边界。
- `tauri-app/src-tauri/src/settings.rs`（`codex/dev-tauri` 迁移源码）：SettingsStore、prepare、resolve_data_dir。
- `tauri-app/src-tauri/src/storage.rs`（`codex/dev-tauri` 迁移源码）：迁移工程的数据存储。

## 运行路径与状态

新 UI/适配层 → 原生命令 → Accounts/SettingsStore → 平台 vault 或本地存储。设置 prepare 接收 expected_revision；成功保存后推进 revision，旧 writer 收到 REVISION_CONFLICT 后应重新读取。

## 失败与兼容边界

SETTINGS_INVALID、SCHEMA_UNSUPPORTED 和读取错误必须保留原文件并报错；文件确实不存在才初始化默认值。不得把开发数据目录指向 Electron 真实数据。

Linux 登录使用桌面会话的 Secret Service 保存加密凭据的密钥。已有条目沿用各自的密钥环。若系统没有默认密钥环，首次保存时由 Secret Service 创建 BoxPlayer 专用密钥环，并由系统处理密码提示。默认密钥环锁定或授权被拒绝时仍按原有失败路径处理。

## 验证与维护

### Tauri 应用账号入口（2026-11-14）

主侧栏底部“账号管理”按钮与Pro卡片均打开BoxPlayerAccount，承载BoxPlayer登录、退出和会员权益。网盘/媒体服务器账号仅由文件来源及对应来源管理入口管理，不在该应用账号面板枚举。改变UI入口不删除账号或解绑来源；BoxPlayerAccount仍仅接受providerId=boxplayer的账号。

### Tauri 开发数据目录的凭据隔离（2026-11-14）

SystemVault 的 OS 槽位使用 canonical credential-payloads 目录的 SHA-256 命名空间；固定 AI/会员槽位与来源槽位均隔离。加密 AAD 绑定命名空间后的槽位。旧 v1 加密槽位只在本目录存在且能通过认证的 payload 上兼容读取，写入新配置不改动全局旧槽位/备份。退出写入本目录 tombstone，避免旧凭据重新出现。旧无目录绑定的明文槽位不再自动读取，需重新登录；移动目录后的新命名空间也需重新配置/登录。该机制只覆盖 native vault，不表示 WebView 存储隔离已验收。

设置窗口独立读取原生 BoxPlayer 账号和会员权益。窗口聚焦、设备登录成功与账号移除时重新同步。

## macOS 原生开发启动签名（2026-11-20）

`pnpm tauri dev` 在 Cargo runner 中对每次链接后的可执行文件签名并校验，通过后才执行。身份使用现有 `APPLE_SIGNING_IDENTITY` 或 ignored `.local/macos-signing.json`，Bundle ID 按 JSON 基础、macOS 与有效 Tauri 配置读取，默认 `com.boxplayer.migration.dev`。缺少身份、签名失败、替代 runner 或不能检查的配置会阻止启动。不要直接运行 adhoc 的 target/debug 文件来访问既有开发来源。

开发 `.app` 和开发可执行文件必须复用同一身份及 identifier 才能满足原 Keychain designated requirement；本机制不扩大 ACL、不重建凭据、不保证跨证书迁移或锁定钥匙串可静默读取。实现与本机验证见 [签名启动验证](../tauri-migration/development-signing-validation.md)。仅适用于 Tauri macOS 开发流程，其他客户端与发行签名未修改。

## 网盘助手审批与回执校验（2026-11-20，本地验收修复）

网盘助手写前核对资源 ID、名称、父目录、类型与文件长度；Undo 使用落地后的精确快照重读，外部移动/修改时停止。内容派生的文档命名 Diff 还需在本地执行及撤销前重读 SHA-256（200 MiB 上限），不支持实时摘要复核的云端来源明确拒绝此类执行。错误后刷新账本，原生结构化错误显示 message，聊天方案卡片按对应 plan/run 显示实际状态。

Google Drive 的 Agent 内容摘要使用固定官方 Drive API 文件媒体地址，在原生端按账号授权读取；取流前通过常规原生请求刷新过期 OAuth 并核对远端文件 ID，文件标识严格限定，跨来源重定向移除凭据，并沿用完整正文、大小及账号身份校验。真实网盘验证状态以 Agent 验收表为准。

main 发起的接力由 IPC 返回处理，只有 sources 跨窗接力发事件；前端仍防事件与返回竞态双提交。公开分享搜索复用既有原生流式 HTTP，Scout 读取失败不得返回空队列假成功。账本诊断只输出固定状态与运行 ID，不记录凭据、正文和路径。详见 [原生验收记录](../tauri-migration/netdisk-agent-validation-2026-11-20.md)；记录有明确未验收项，不代表全平台或全部网盘写闭环通过。本轮按用户要求暂不提交。


## 网盘助手对话中的执行证据（2026-11-20，本地源码）

`runPlanner` 在模型回合前通过 `agent_session_detail` 读取当前 session 原生账本；`runtime/plannerHistory.ts` 只将校验过的计划/run 标识、hash、动作数、动作类型和回执状态，以及应用持久化的成对工具 call/result 元信息提升为可信事实。local-tool-runner 的 recipe 直执行无需模型 tool_call 才成立；计划存在不等于已写，mkdir 成功与 move 失败须逐项陈述，failed/无回执不作为没有副作用的证明。账本读取失败标记未知，不伪造空记录。此事实快照既不是新指令也不是新授权。

历史 tool-call/tool-result/plan-preview 保留在不可信内容封装中，文件名、目录、文档、summary、params、原生错误正文不进入可信 system 块；活动上下文也只作不可信数据传入。最近 12 条对话之外的计划事实仍从账本取得，证据截断明确标记省略数量。此次只改 planner/history helper 与回归，未改 UI/执行器/网盘，不构建不提交。4 文件 31 项定向回归和 pnpm typecheck 通过；真实模型及真实网盘复验另行记录，不以 fixture 结果代替。


### 2026-11-23 光鸭登录身份回归

原生短信换令牌后使用GET account.guangyapan.com/v1/user/me验证身份，解析sub并兼容既有user_id/uid/id。保留短信会话一次性消费、超时与取消，不复用失败挑战。沿用原生vault与既有签名；真实新增账号、重启后目录访问结果见网盘Agent云盘验收表。

115 刷新接口返回非零 `code` 或 `errno` 时，Tauri 可显示该数字服务码用于定位失败；不展示提供商原始消息或令牌内容。数字码不自动判定为过期或要求重新授权，仍需依据对应服务端语义判断。

115 刷新请求只提交刷新令牌。成功响应后的候选凭据先写原生保险库独立槽位并绑定原凭据版本；验证远端账号身份一致后才原子切换正式槽位。身份查询失败或应用重启后，下次刷新先尝试核验候选而非重复使用旧令牌；普通账号保存被阻止，明确重新登录或退出会清理候选。进程在服务端返回成功与本地候选持久化之间意外终止，或保险库写入失败时，仍可能无法恢复单次使用的令牌；该窗口不能被当作已消除。

## 会员激活平台

Rust 在设备登录和读取订阅时使用 std::env::consts::OS 发送本机系统。刷新 token 后的订阅重试也会发送系统信息。 官网按购买时间保留历史权益。新购 Android 和 App Store 方案按设备筛选；官网全平台方案可在各端激活。

桌面购买弹窗提供 ¥90 永久桌面 Pro，可打开官网对应商品卡。会员状态使用服务端返回的 desktop_lifetime / desktop 标识；适用系统为 Windows、macOS 和 Linux。

## 2026-11-29：账号端到端加密云同步协议（Phase 2 核心实现）

- 新增 [account_sync.rs](../../tauri-app/src-tauri/src/account_sync.rs)（并在 [lib.rs](../../tauri-app/src-tauri/src/lib.rs) 暴露模块、`accounts.rs` 增加 `read_vault_secret`/`write_vault_secret`/`remove_vault_secret`），实现 `boxplayer-account-sync-v1` 客户端密码学核心与来源快照桥接：
  - 基于 `ring` 的 X25519、HKDF-SHA256、AES-256-GCM；
  - 256-bit RFC 4648 Base32 Recovery Key（`BPXK-...`）封装/解封 DEK；
  - 本地 DEK 存入 `Accounts` 原生保险库槽位 `boxplayer-account-sync-dek-v1`（不写入可同步明文）；
  - `BPS1` 分片封包（client 预先生成 `snapshotId` UUID 并计算精确密文 `sha256` / `cipherBytes`，再依次请求 `/api/app/sync/snapshots/prepare`、`PUT` 上传、`/api/app/sync/snapshots/commit`）；
  - Canonical 来源导出/导入（导入 Emby / Jellyfin / Plex 时按设备重新生成 `device_id`）。
- 扩展 [boxplayer_account.rs](../../tauri-app/src-tauri/src/boxplayer_account.rs) 扫码登录流程：生成临时 X25519 密钥对并在二维码 URL 附加 `&ek=<pub_b64u>`，轮询 `/api/app/device/exchange` 收到服务端经旧设备封装的 `dekTransfer`（配合返回 `userId`）时自动解封并写入本地保险库。

## 2026-11-29：阶段三已刮削媒体分片、可选口令解锁与 N-1 回滚

- 在 [account_sync.rs](../../tauri-app/src-tauri/src/account_sync.rs) 新增：
  - 基于 `ring::pbkdf2`（`PBKDF2-HMAC-SHA256`、`pbkdf2-sha256-v1`、默认 `600,000` 次迭代、最小 `100,000` 次）的可选同步口令封装/解封（`WrappedPassphraseEnvelope`）；
  - `export_scraped_media_chunks` / `split_scraped_media_into_chunks` / `merge_scraped_media_chunks` / `import_scraped_media_to_catalog`：导出并按 `<= 3.5 MB` 拆分非本地 `Catalog` 已刮削作品、集合与非本地 `DirectVideoResume` 观看进度至 `scraped_NNN.enc`（最多 15 片，总大小受 20 MiB 限制），过滤并保留本地条目；
  - `upload_full_overwrite_at`（多片加密上传与可选口令信封）、`fetch_latest_snapshot_at`、`rollback_cloud_snapshot_at`（调用 `/api/app/sync/snapshots/rollback`）、`download_and_decrypt_chunks`。
- 验证范围：使用仓库本地 Cargo 工具链（`.local/cargo`）实测通过 `account_sync`（3/3）、`open_requests`（3/3）、`settings::tests`（5/5）、`trakt::tests`（3/3），以及 `pnpm typecheck` 通过。

## 2026-11-29：6.0.0 正式发布身份与工作流切换

- 全量移除 `BoxPlayer Dev`、`boxplayer-tauri-dev`、`0.1.0` 与 `com.boxplayer.migration.dev` 开发标识，切换为正式应用名 `BoxPlayer`、版本 `6.0.0`、Bundle ID `com.xbyboxplayer.app`、Vault Service `com.xbyboxplayer.app.accounts`（首次正式版启用新 Keychain 命名空间，与 Dev 隔离）及 Deep Link `boxplayer://`；保留 `BOXPLAYER_DATA_DIR`（向下兼容读取 `BOXPLAYER_DEV_DATA_DIR`）。
- 新增 [entitlements.mac.plist](../../tauri-app/src-tauri/entitlements.mac.plist) 启用 `hardenedRuntime`；新增正式发版流水线 [tauri-release.yml](../../.github/workflows/tauri-release.yml)（Windows NSIS x64 / macOS arm64 DMG 签名与 notarization / Linux x64 `.deb`・`.rpm`・`.AppImage`，接入全部 24 个生产配置 Secrets，并强制以 GitHub Release Draft 收尾待人工发布）。
- 当前仍未执行的发布门槛：CI 上的三平台实际 Release 打包/签名公证（`tauri-release.yml`）、应用内自动更新（`tauri-plugin-updater` 尚未接入）、macOS arm64+x64 Universal/Linux arm64、真实网盘/媒体库端到端联调（M9）及官网下载与更新日志同步。

## 2026-12-03 桌面应用图标

macOS、Windows、Linux 在通用设置的外观区均可选择默认图标、四组各五色图标或琥珀影院、复古唱片、口袋放映机、街机、录像带五款 Pro 图标。新选 Pro 图标由原生端校验桌面或全平台权益。选择保存到本机设置，启动时可离线恢复，旧设置缺少字段时沿用默认图标。macOS 更新 Dock 图标，Windows 和 Linux 更新运行中的主窗口图标，安装包及系统启动器继续使用打包图标。

## 2026-12-03：恢复云端音乐

从账号快照恢复本机时，按媒体类型或文件扩展名将纯音频路由至音乐资料库。仅恢复能映射到本机已恢复来源且有文件定位符的曲目，沿用正常音乐播放的来源与文件 ID。视频与音乐库共用 SQLite 提交，恢复完成后按音乐库修订号通知界面刷新。再次恢复会替换上次同步恢复的曲目，保留独立导入曲目与阅读资料。音乐文件仍由原片源提供。

## 2026-12-03：账号备份的密钥、音乐与视频

同步密钥只按服务端验证的用户 ID 从本地 vault 读取，并核对云端密钥版本。旧版未绑定账号的设备密钥需要重新授权。扫码传回的密钥同样保存到已验证的目标账号。

备份从原生媒体库导出可映射到远端来源的曲目，恢复时保留定位、标题、艺人、专辑及轨号。下载核对分片清单。导入阶段保留旧账号，遇到不支持的来源或媒体写入错误会尝试恢复原有凭据。视频、音乐与直接播放的续播记录通过一笔 SQLite 事务写入。书籍和阅读记录仍由本机媒体库管理。

## 2026-12-03 同步状态与来源凭据隔离

同步状态页统计本地来源时仅读取账号元数据，不再提前导出所有来源凭据。单个旧网盘的凭据不可读不能阻塞查询云快照或进入恢复解锁流程；实际上传仍严格校验并读取凭据，失败不会发布不完整快照。本地来源数为非 BoxPlayer、非 local 的配置记录数，云端来源数仍以已提交快照为准。

新增 `local_sync_status_does_not_require_source_credentials` 回归用例，覆盖重新打开凭据不可读的本地账号库时，状态计数可用、真实导出仍失败。真实 macOS 界面已从凭据错误恢复为显示云快照版本及解锁入口；全量恢复及播放验收需另外记录，不由该测试推断。

## 2026-12-03 真实备份恢复与上传补正

恢复来源前保存账号元数据和不透明凭据槽引用，不要求先解密即将被云端替换的旧凭据。恢复期间延后凭据槽清理，失败时恢复本次触及账号的元数据、槽引用和待刷新记录。成功后清理旧槽；系统钥匙串清理失败仍保留待处理队列。

音乐页重新挂载时强制读取持久化数据，覆盖页面未挂载期间错过恢复通知的情况。媒体分片逐条计算序列化字节数，避免反复序列化增长中的整片；上传回执使用已提交快照的去重作品数。Android、iOS 与 Tauri 三方向往返的 1,235 个文件身份已逐项比对无缺失。真实播放为抽样验收，不表示所有文件或 Windows/Linux 均已验证。

### 2026-12-04 图标选择界面

应用图标分组使用独立可折叠标题，Pro 组置顶。移除占据整行的默认图标卡片，改为紧凑的默认／恢复默认按钮。图标选项去掉卡片边框和选中底色，仅在名称下方显示选中勾；受限 Pro 图标仍显示锁且不可选择。图标目录顺序、持久化 ID、默认回退和原生权限校验不变。

验证：设置 Vitest 46 项、vue-tsc 通过；macOS 原生开发窗口实际验证暗色蓝色图标选中勾、分组折叠／展开及恢复默认，已恢复原来的默认图标。仅更新开发前端，未重新构建原生安装包，未发布。

### 2026-12-04 设置侧栏账号摘要

订阅与账号入口统一为固定图标列、自适应文本列、固定箭头列。套餐名保持单行，周期和查看订阅操作放在第二行；账号标题和邮箱上下排列，长邮箱截断并提供完整悬停提示。取消大胶囊底色，仅悬停／键盘聚焦时显示反馈。点击仍进入原有账号面板，套餐、周期和鉴权来源不变。设置测试 46 项及 vue-tsc 通过；macOS 原生开发窗口深色侧栏已检查，无本轮 Windows/Linux 实机验收。未发布。

### 2026-12-04 移除重复账号设置页

删除“其他”分组中的账号导航及仅含“打开账号”按钮的中转页。设置顶部账号与订阅摘要继续直接打开 BoxPlayerAccount。旧 `?panel=account` 地址在通用设置上打开账号面板；已有窗口收到 `settings:panel=account` 时保持当前设置页并打开面板。账号、凭据、订阅和同步数据不变。macOS 开发窗口已验证侧栏入口移除及顶部账号面板打开／关闭；未发布安装包。


### 2026-12-04 移除默认图标按钮

Tauri 应用图标设置移除“默认／恢复默认”按钮及对应样式。Pro 与配色分组、选中标记、持久化 ID 和默认回退保持不变；不会因打开页面改写现有图标。设置测试 46 项及 vue-tsc 通过，macOS 开发窗口已核对按钮消失。 未发布。


### 2026-12-04 Pro 图标按设备有效权益解锁

图标按钮与原生保存校验均使用 `/api/me/subscription` 针对当前设备返回的 `isPro`。请求仍携带 X-BoxPlayer-Platform，保存时仍重新查询会员。productId / entitlementScope 仅用于购买来源与套餐展示，不能据此再次否决服务端已批准的 Apple Mac 或历史跨平台权益。未授权、查询失败和退出账号不解锁。 未发布。

验证：设置与会员前端 53 项测试、Rust 账号 3 项测试及原生开发构建通过。保留原签名更新本机 Tauri 开发包后，使用当前 Apple Pro 账号实际选择“琥珀影院”，原生保存返回成功且选中标记亮起；随后恢复测试前默认图标。临时诊断及恢复测试按钮均已删除。未发布。


### 2026-12-04 统一会员显示名称

设置侧栏、账号面板及内嵌文件／媒体页的会员名称统一为 BoxPlayer Pro，移除 Apple、Android、桌面、全平台来源后缀。购买方案名称与覆盖范围、周期、到期时间和设备授权保持原样。设置与会员 Vitest 53 项、vue-tsc 通过；当前 macOS Tauri 窗口已验证侧栏和账号面板显示 BoxPlayer Pro、终身会员。未发布。


### 2026-12-04 会员图标样式作用域

深色会员图标样式只匹配图标自身的 scoped 元素，避免 Vue 将局部 :global(.dark) 规则编译为页面根选择器后使整页文字变金。设置与样式回归共 51 项、vue-tsc 通过；macOS Tauri 原生窗口已确认正文、标题和导航恢复正常颜色，只有会员图标保持金色。未发布。


### 2026-12-04 订阅刷新稳定性

同一账号刷新期间保留已显示的订阅快照，后台加载不再将设置摘要切换为加载中或免费状态。同账号并发请求合并；主窗口、设置窗口和账号面板的焦点刷新限频为 30 秒，手动刷新和账号变更通知不受焦点限频限制。账号切换、退出仍立即清除旧快照，旧请求不得回写；刷新错误保留独立错误信息并在账号面板显示，不替代原生权限校验。设置账号观察器支持重复初始化与热更新清理。

验证：会员、账号面板和设置测试共 59 项及 vue-tsc 通过；当前 macOS 原生窗口确认打开会员页、手动刷新和返回设置过程中会员摘要保持稳定。未发布。

### 2026-12-12：无公开邮箱 OAuth 账号身份兜底与百度多账号切换

- `boxplayer_account.rs` 对 `/api/app/device/exchange` 与 `/api/app/auth/refresh` 返回的身份字段单独校验有效 `accessToken` 与稳定标识：除邮箱外，支持后端下发 `userId` / `user_id` / `accountId` / `sub`（以 `uid:<id>` 作为 `Account.user_id`，并以 `displayName` / `name` / `nickname` / `username` / `login` 或脱敏短标识显示名称），仅记录脱敏后的字段存在性与长度特征，细分令牌缺失、HTTP 状态与身份缺失错误提示。
- `oauth.rs` 为百度网盘 OAuth 授权地址追加 `force_login=1` 与 `qrcode=1`，支持绑定多个百度账号时在授权页切换或扫码登录，并在获取用户信息时兼容 `/baidu_name` 显示名称兜底及清理已关闭的自定义回调槽位。

### 使用分析（2026-12-19）

正式版设置的隐私开关默认关闭。开启后原生 usage.rs 在应用数据目录保存随机安装 ID、每日标记和有界重试队列。通过统一 telemetry 接口发送打开、有效播放、累计十分钟及 Pro 购买步骤。桌面购买将尝试 ID 传给官网，支付确认由后端处理。关闭后清除本机队列。首次同意的安装来源为 unknown，不能当成新增安装。

## 使用分析二期（2026-12-19）

启用后，未注册用户按随机安装 ID 统计日活。关闭后停止后续采集。登录时仅向自有 API 的 profile_snapshot 提交会话令牌两次 SHA-256 的结果，第一次摘要使用原始字节。服务端校验会话并生成加盐账号假名，入库前移除校验值。登录账号数与安装数分开统计，不能直接相加。设备当天最后一次会员快照用于分组，未知状态单列。

资源添加用随机 attempt_id 关联 source_add_start 与 source_add_success 或 source_add_failed，仅覆盖已接入的提交入口。新版桌面端明确取消的 LOGIN_CANCELLED 以 source_add_cancelled 结案（PostHog 事件 bp_source_add_cancelled），不再计入连接失败；仍只发送随机 attempt_id 和固定来源分类，不记录错误文本或凭据。按 attempt_id 去重后，连接成功率按 success / (success + failed) 计算，取消及未结案另列；旧版 failed 可能混有取消，不可把版本前后变化直接等同于连接稳定性改善。feature_used 记录固定功能类别。play_quality 记录来源、结果及起播耗时区间，没有计时则为 unknown。新版桌面端在选择原始播放条目时确定有限的来源分类（media_server、nas、cloud、local、web、unknown），即使在媒体地址协商前失败也保持来源；不以标题、路径或画质字符串猜测来源。旧版 local/unknown 可能包含还未完成协商的远程条目，跨版本比较时必须单列口径变化；播放器窗口建立前的预检失败仍不属于此指标。禁止传入账号、文件名、媒体地址和原始错误。按安装统计的 7 天购买关联仅纳入观察期完整的样本，不能据此推断因果。

## 购买分析（2026-12-19）

新版 Android 和桌面端直接向 PostHog 发送购买行为，停发 purchase_link。API 忽略旧关联请求，将旧版付费墙、点击和购买结果及 Apple 内购结果直接转给 PostHog。账号快照仍走原流程。
官网结算和验签后的支付成功由服务端直接上报 PostHog，按 attempt_id 关联客户端事件，同一阶段重试使用同一事件 UUID。Supabase 保留业务订单、退款和权益记录，不再写入新的购买分析数据。旧版分析表只作历史参考。

### 2026-12-31 · 桌面方案跳转

Windows 和 Linux 的桌面专享、全平台、月付、年付与终身方案由原生白名单映射至官网对应标签或卡片。无需启用匿名上报即可保留所选方案，跳转不会直接下单。托管 AI 缺少 Pro 权益时，用户可在主窗口和来源窗口选择查看方案或配置自己的密钥。启用匿名统计后该入口记为 hosted_ai，仅用于区分购买页来源，不采集提示词或凭据。官网成交仍以支付回调为准。

### 2026-12-31 桌面套餐入口

Pro 主弹窗的月付、年付、全平台终身卡片通过既有 open_website 目标 monthly、yearly、lifetime 定位官网对应方案。桌面专属和通用入口保持独立。只有用户点击才跳转，登录与结账在官网确认。
