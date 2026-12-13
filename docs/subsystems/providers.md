# provider 与旧工程边界

路径按本仓库根目录解释。修改前核对当前源码和调用者；本文不宣称已完成运行验收。

本文涉及的 Tauri 迁移源码随 `codex/dev-tauri` 分支版本管理。原生验收使用 `tauri-app/`，不能用旧 Electron 根工程代替；源码已提交不代表目标平台已验收。

## 职责与源码

Agent 收藏目录索引（2026-11-26，源码与定向测试）：主窗口读取已授权收藏，后台逐目录串行读取并按完整分页原子更新本地快照，不签发操作句柄；账号或收藏变化时取消旧范围，分页之间限速。失败保留旧快照；清除来源前暂停并等待该来源的后台读取，主窗口内清除屏障使较早开始的主动读取不能在清除后写回，已经开始的索引提交先完成再清除。本次应用运行期间暂停该来源后台更新。快照不代表实时云端状态，写入前仍须实时校验。签名包和真实网盘回归状态以 Agent 验收表为准。

- `tauri-app/src/features/files/adapters/sourceServices.ts`（`codex/dev-tauri` 迁移源码）：文件来源服务适配。
- `tauri-app/src-tauri/src/accounts.rs`（`codex/dev-tauri` 迁移源码）：原生账号与请求身份。
- `tauri-app/src-tauri/src/file_manager.rs`（`codex/dev-tauri` 迁移源码）：本机文件管理。
- `tauri-app/src-tauri/src/network_share.rs`（`codex/dev-tauri` 迁移源码）：网络共享。

## 运行路径与状态

新 files 入口 → sourceServices/移植层 → 原生 provider 请求或文件管理。仅在确认运行路径后修改；不能因根目录有同名旧文件就当它仍被使用。

来源管理切页时立即更新当前页，并在后台取消上一页的登录或文件夹选择。迟到的结果只能更新其所属操作。原生保存已完成时允许刷新账号列表，同时保持用户正在看的页面。并发刷新以最新一次读取为准，较早的调用等待当前读取后再校验账号身份。文件目录切到空搜索页时会同时废弃旧请求、分页游标和目录错误。

提供方 HTTP 请求从原生入口登记请求 ID，凭据准备、初次请求、响应处理和重试共用同一取消状态。取消可结束等待凭据锁或读写 HTTP 的旧请求。已开始的令牌交换、会话更新和已接收 Cookie 的保存先结束，随后拒绝旧查询继续发送或交付结果。账号撤销沿用同一取消登记，请求结束后释放 ID，传输超时仍单独返回。

## 失败与兼容边界

Tauri 沿用 iOS 的 Emby 兼容 User-Agent 匹配规则：`drivemby.com` 与其子域，或主机名包含 `younoyes`、`onatoshi`。这些地址的 Emby 登录/API/封面，以及匹配的媒体播放、字幕和文件下载使用 `SenPlayer`。网关按每次跳转的目标主机重新判定，跨源凭据限制照常生效。

下方从旧入口迁移的 15 步 checklist 属于 Electron 接入参考。Tauri 应映射到自己的真实实现，不照抄 Electron IPC 命令或把旧测试作为原生通过。

OAuth 遇到构建时注入的 `synthetic-*` 注册占位值时按缺少注册配置处理。真实登录验收使用相应应用的有效注册，并以目标平台的授权回调与保存结果为准。

## 验证与维护

## 既有产品规则

阿里云盘双授权账号优先沿用网页目录和网页文件地址解析。网页会话认证被拒绝（`ALIYUN_WEB`）时，首屏列目录、只读媒体地址解析、搜索（经 `openapi.alipan.com/adrive/v1.0/openFile/search` 并按物理盘分页）以及回收站移入/彻底删除（`/recyclebin/trash`、`/file/delete`）均可回退使用同一账号的 OpenAPI 授权；媒体解析与变更校验保留原账号、盘和文件标识，缺少开放授权时保留原认证错误。后台上传区分只读查询 `POST` 与预请求本地/认证错误，不再将未送达远端的认证/代理失败持久化为 `pending` 日志；除 `123` 网盘完成确认异常外，启动恢复与显式重新开始会清理残留 `pending` 日志并允许重试 `UPLOAD_UNKNOWN` 任务。

## Provider Integration Checklist

When adding a new cloud-drive provider, implement the following in order unless the user explicitly excludes a step. Do not stop after only wiring file listing. Sync/change-listening is not required by default.

### 1. Account And Auth

- Read the official OAuth/API documentation and prefer stable API versions.
- Add `src/<provider>/auth.ts` with auth URL, authorization-code token exchange, and refresh token support.
- Define `CLIENT_ID` / `CLIENT_SECRET` placeholder constants, defaulting to empty strings.
- Add app key / secret fields to `.env.example`, `src/secrets.example.ts`, and `scripts/generate-secrets.mjs`.
- Add the provider to `tokenfrom` in `src/user/userstore.ts`.
- Wire login, token refresh, and drive loading in `src/user/userdal.ts`.
- Add login entry points in `src/user/UserLogin.vue` and `src/user/UserInfo.vue`.

### 2. Provider Detection And Drive Model

- Add `is<Provider>User` in `src/aliapi/utils.ts`.
- Update `GetDriveID` and `GetDriveType`, modeling third-party drives as a single-root drive.
- Filter unsupported virtual directories in `src/pan/PanLeft.vue` and `src/pan/pantreestore.ts`.

### 3. File List And Detail

- Add `src/<provider>/dirfilelist.ts`.
- Implement root listing, child directory pagination, and file detail.
- Map official file models to `IAliGetFileModel`; at minimum fill `drive_id`, `file_id`, `parent_file_id`, `name`, `isDir`, `category`, `icon`, `size`, `time`, `thumbnail`, and `content_hash`.
- Store provider-specific path, parent id, download URL, or similar metadata in `description`.
- Wire root loading, directory listing, and search-listing branches in `src/pan/pandal.ts`.
- Wire provider file detail in `src/aliapi/file.ts` `ApiFileInfo`.

### 4. Download And Playback

- Wire provider direct download URLs in `src/aliapi/file.ts` `ApiFileDownloadUrl`.
- Third-party drives usually do not have Aliyun transcode APIs; `ApiVideoPreviewUrl` / `ApiAudioPreviewUrl` should return `暂无转码信息` or `undefined`, letting playback use the raw download URL.
- Wire same-directory playlist loading in `src/layout/PageVideo.vue`, `src/utils/openfile.ts`, and `src/utils/playerhelper.ts`.
- Confirm clicking provider videos does not call Aliyun APIs.

### 5. Search

- Add `src/<provider>/search.ts`.
- Support keyword search.
- If the existing UI uses special `file_id` values for search conditions, implement parse/build/filter helpers.
- Wire search-directory branches in `src/pan/pandal.ts`.

### 6. Thumbnails And Preview

- Prefer thumbnails returned by list/detail APIs.
- If the provider needs a separate thumbnail API, add `src/<provider>/thumbnail.ts`.
- Fill `thumbnail` during file mapping so media library and file lists can use it directly.

### 7. File Operations

- Add `src/<provider>/filecmd.ts`.
- Implement create folder, move to recycle bin, permanent delete, rename, move, and copy. Clearly report unsupported official capabilities.
- Wire `ApiCreatNewForder`, `ApiTrashBatch`, `ApiDeleteBatch`, `ApiRenameBatch`, `ApiMoveBatch`, and `ApiCopyBatch` in `src/aliapi/filecmd.ts`.
- Unsupported capabilities must not fall through to the Aliyun default branch.

### 8. Sharing

- Add `src/<provider>/share.ts` with share-link creation.
- If the provider does not support password, expiration, or multi-file sharing, block it clearly in `src/aliapi/share.ts`.
- Update context-menu and top-menu share visibility.

### 9. Upload And New Files

- Add or extend `src/<provider>/upload.ts`.
- Implement in-memory upload for new text files.
- Implement local-file upload worker support for ordinary file/folder uploads.
- Implement large files using the provider-recommended session/chunk API.
- Wire `src/aliapi/uploadmem.ts` and `src/workerpage/uploader.ts`.
- Third-party drives do not support app custom encrypted/private uploads by default; hide those menu items.

### 10. Media Library Scanning

- Wire provider folder traversal in `src/utils/mediaScanner.ts`.
- Wire provider subfolder entry in `src/components/MediaLibrary.vue`.
- Show the provider name in media-library source labels.
- Confirm scanning does not call Aliyun list APIs.

### 11. Folder Picker Modal

- Treat the provider as a single-root drive in `src/pan/topbtns/SelectPanDirModal.vue`.
- Wire lazy child directory loading.
- Move, copy, and save-location picker modals must browse provider directories.

### 12. Menu Capability Boundaries

- Update `src/pan/menus/FileRightMenu.vue`, `src/pan/menus/FileTopbtn.vue`, `src/pan/menus/DirLeftMenu.vue`, and `src/pan/menus/PanTopbtn.vue`.
- Show common capabilities: download, share, rename, move to, copy to, delete, properties, scan media library, normal upload, and normal new file/folder.
- Hide Aliyun-only capabilities: lucky bottle, fast transfer, favorite, transcode-related actions, mark encrypted, clear history, color labels, copy directory tree, encrypted/private new file, encrypted/private upload, and import share.

### 13. Properties, Versions, And Recycle Bin

- Wire provider file detail in `src/pan/topbtns/ShuXingModal.vue`.
- If folder size has no official API, return 0 or hide it; do not call Aliyun folder-size APIs.
- If the provider supports file versions, add `src/<provider>/revisions.ts` and expose version listing/restoration in properties.
- If the provider supports recycle bin list/restore, add `src/<provider>/recyclebin.ts` and wire recycle-bin directory, restore, and permanent delete.
- If the official API supports only some account types or needs higher permissions, record the limitation and keep it disabled by default.

### 14. Tests

- Add provider helper tests under `src/<provider>/__tests__/`.
- Cover at least OAuth URL/token body, file-list path/body, model mapping, search path/body, share body/result mapping, file-operation body, upload session/chunk path, and version/recycle-bin path where applicable.
- Update `vitest.config.ts` to include provider tests.

### 15. Verification

- Run provider unit tests.
- Run `pnpm run build`.
- If playback/media library is involved, verify provider videos use provider download URLs, same-directory playlists use provider list APIs, media-library scans use provider list APIs, and context menus do not expose unsupported capabilities.

### Recommended File Structure

```text
src/<provider>/
  auth.ts
  dirfilelist.ts
  filecmd.ts
  search.ts
  share.ts
  upload.ts
  revisions.ts       # optional
  recyclebin.ts      # optional
  thumbnail.ts       # optional
  __tests__/
```

### Completion Criteria

- Login and token refresh work.
- The left tree shows root and folders.
- File list opens root, subdirectories, and search results.
- File detail, download, and video playback do not call the wrong provider API.
- Context menus and top menus expose only supported capabilities.
- Create folder, rename, move, copy, and delete call provider APIs.
- Share, upload, and media-library scanning are wired or explicitly reported unsupported.
- Provider unit tests pass.
- `pnpm run build` passes.

### Current Experience Notes

- Dropbox and OneDrive should both be treated as single-root third-party drives.
- Third-party drive video playback should prefer raw download URLs and must not reuse Aliyun transcode APIs.
- Media-library scanning and same-directory playlists are the easiest provider branches to miss.
- Auth pages should usually open in the system browser unless the provider explicitly requires an embedded flow.
- App key / secret placeholder constants must be included in the generated-secrets flow, not committed as real values.

## clouddrive-cli

Standalone CLI + MCP server for agent-driven cloud-drive operations. Docs: `clouddrive-cli/README.md`. The CLI supports 8 providers and has its own npm package (`clouddrive-cli`). Separate test command: `pnpm run test:clouddrive-cli`.

## CLI 操作规则

使用 clouddrive-cli 时，先运行 `clouddrive-cli list --format json` 发现命令，再用 `clouddrive-cli providers capabilities --format json` 检查能力。破坏性操作先 dry-run；文件 ID 必须来自实际 list/walk/search/tree 结果，不能猜测；大结果用 `--output <file.json>`。

## M6 传输契约（2026-11-13）

`drive/nativeTransfers.ts` 将原四任务页/文件与服务器入口连接到 Rust 单例 `transfer/runtime.rs`。下载在 SQLite WAL/FULL 中保存源身份、分片、进度和校验，临时直链经原生网关解析/刷新；renderer 不提供任意 URL 任务。上传运行原生 `boxplayer-host --transfer` 中保留的 12 家 TS 协议，Rust 提供授权文件 IO/hash/proof/HTTP/限速/受保护状态。原函数映射由 `check-transfer-upstream.mjs` 复验。

文件保存选择器取消时，`source_download` 返回 `false`，无需创建下载任务。影视详情和音乐下载只在原生命令确认入队后提示成功。批量下载中途取消时停止打开后续选择窗口，保留已入队任务。

公开上传任务编号持久递增；来源账号更换、源文件变化、过期窗口回调不能修改新任务。会话/签名链接/回执存入 vault，不进 SQLite 或 WebView；未知请求结果阻止自动重发，只有已确认过期可在用户重试时重建会话。账号移除先暂停该来源任务；关窗不停止队列，退出等待检查点。设置按 revision 更新；全局及单任务限速即时生效。

真实账号与目标平台验收继续后置。具体能力、协议合成与原生 UI 覆盖，以及系统通知/休眠/关机未验证范围见 [M6 当前状态](../tauri-migration/m6-current-status.md) 和 [M6 验收记录](../tauri-migration/m6-validation.md)。不得把 fixture 或单次构建解释为真实云服务通过。

### 原生共享窗口与内嵌传输页（2026-11-13）

“添加共享”整体使用原生sources单例窗口（sources.html），与主窗口复用窗口控制策略，具备关闭、最小化、最大化按钮。传输不是另一个独立窗口：点击共享窗口左侧“传输文件”，在同一窗口显示四项任务导航和右侧原任务页；右侧返回按钮切回共享界面，来源选择、目录和表单状态仍在。主窗口保持原浏览页面。

原来源组件作为embedded窗口内容复用，不再在主窗口叠加WebView遮罩；底部传输入口也打开同一个sources窗口的传输视图，重复打开恢复/聚焦该窗口。共享视图在传输时隐藏而不销毁，任务视图关闭不暂停原生队列。来源收藏偏好通过storage事件同步，不将收到的偏好再次写回。

sources是经过明确列举的本地文件浏览宿主：任务读取/控制、原来源文件选择/授权及上传下载创建、阿里/光鸭文本创建允许main/sources；配置仍限main/settings。远程登录页面不属于desktop-shell能力窗口，不增加远程IPC授权。原任务引擎和网盘协议保持现有实现。

共享视图与传输视图共用侧栏折叠状态，底部按钮可在完整导航与64px图标栏之间切换；返回不重置折叠状态。收起文字后保留导航按钮的可访问名称。此状态只在当前共享窗口会话内保留，不改主窗口的侧栏偏好。

#### 本地文件夹仅从 App 移除（2026-11-13）

共享窗口的Mac/PC本地目录根列表支持右键“从 App 移除”。确认说明明确保留磁盘文件；根来源使用既有local_remove_source事务移除应用来源及关联媒体记录，成功后清理该来源收藏和展示偏好并刷新列表。移除失败不先清空偏好。子收藏仅撤销对应收藏，不移除整个来源。星标仍保留原来的收藏/取消收藏语义。

验证：15项针对性测试及类型检查通过，来源清单校验通过；签名开发包重启后已核验右键菜单、确认说明和取消返回。未在用户真实来源上确认执行移除；实际清理路径由合成来源回归覆盖。本轮仅修改Tauri，Electron main保持原状。

### 2026-11-14 阿里目录大小兼容与浏览错误展示
Tauri aliDirectoryEntry 接受目录未知大小（缺失/null/-1）及十进制整数大小字符串，传入原Electron文件模型前统一规范为安全非负整数。目录占位0不代表已计算累计大小，累计大小仍走既有目录统计。普通文件的 null、负数、非法字符串及超过安全整数的值继续拒绝。
TauriDirectoryController 不再在列表左上角插入原始错误段落；使用现有 toast 反馈失败，保留现有列表，且没有列表数据的失败不伪装为空文件夹。真实macOS开发包现有账号的资源盘和下一层子目录已打开；Open通道由合成回归覆盖，未声明其真实账号验收。Electron/Apple/Android的对应映射未见本次Tauri新增严格校验，未修改或运行这些平台。

2026-11-14：Tauri网盘FileBrowserCard缩略图/目录占位卡片使用宿主secondary背景和border边框；hover与键盘焦点按foreground混色，亮色加深、暗色提亮，避免亮度滤镜导致白底融合。选中状态使用primary底色与描边，列表/网格复用。未更改目录协议或账户状态。

### 2026-11-14 M8 AI供应商与网关迁移（进行中）

用户指定以本地CC Switch供应商目录和Rust网关为来源，界面使用Vue重写。当前纯Vue页面位于`tauri-app/src/features/intelligence/cc-switch/`，来源预设/纯分类搜索函数/图标位于`src/vendor/cc-switch`，许可证及来源哈希已保留。新增服务商配置仍在独立AI vault，默认选择同步现有apiAI设置；WebView使用无真实凭据的`https://boxplayer-ai.local/v1`虚拟地址，`intelligence_http`拦截后由Rust从vault取出所选服务商并直接请求上游，不创建公开网络监听。统一入口保持Chat/Responses，协议转换编译CC Switch原文件。

后台媒体获取的Bun宿主通过私有stdio反向RPC读取原生AI配置、访问目标网盘与调用网关；不读取Electron数据或CLI token文件。网盘授权/刷新继续由Rust Backend管理，任务保存目标原生账号身份，重用同ID但换远端账号时必须拒绝旧任务。主窗口隐藏不停止原生轮询；应用退出终止宿主并在下一次启动恢复原工作流记录。

账号登录型供应商的OAuth绑定和完整媒体获取/通知尚未完成，不能把可见目录或协议单测当作登录及真实转存验收；当前状态详见`docs/tauri-migration/m8-current-status.md`。本轮只改Tauri；其他平台无此迁移入口，不改写其既有AI配置。

2026-11-14导航修正：设置左侧“AI供应商”管理与“添加供应商”分别作为独立路由，右侧整页挂载Vue目录/配置表单；原AI与媒体获取页只保留偏好。模型列表及连接测试在Rust `intelligence_probe`执行，草稿不必保存；检查请求复用窗口归属、取消和并发限制。旧AI配置保留并按需投影，新供应商增删与默认设置使用冲突后重放的整体vault事务，避免陈旧数组覆盖其他窗口新增记录。此处没有声明OAuth授权已完成。

2026-11-14 xAI授权接线（合成验证）：Vue ProviderAuth通过intelligence_auth调用原生会话，WebView只接收用户码/官方授权页/账号元数据，device_code与刷新令牌保留Rust内。复用CC Switch原xAI设备码、刷新、账号管理算法；存储端口替换为独立SystemVault，磁盘marker只含随机slot，损坏或未来版本数据拒绝覆盖。会话按窗口归属取消，移除账号取消现有网关请求，OAuth token仅允许官方https://api.x.ai源。Gateway复用原xAI Responses兼容、namespace工具名还原及完整工具参数整数规范化；普通API供应商与Embedding不套用此层。真实账号授权/刷新/推理尚未验收，其他登录型供应商仍明确显示迁移中。

2026-11-14 Copilot接线（合成验证）：GitHub官方设备码授权接入同一Vue面板，原生copilot_auth宿主复用CC Switch授权/令牌/模型路由模块。授权会话按窗口归属、提交锁取消；保存失败回滚账号内存状态，移除账号先取消未完成授权并停止其在途Gateway请求。原生按实际请求模型解析账号模型列表，采用匹配模型的Chat/Responses端点及原请求身份头；动态端点限制HTTPS官方githubcopilot.com域。模型探测直接读取原账号模型列表，不使用无身份的通用models调用。令牌与device_code不返回WebView。当前入口只开放github.com设备码，GHES自定义域名入口尚未迁入；Copilot Embedding明确拒绝，真实GitHub登录/订阅模型推理未验收。Codex/Claude官方账号授权仍在迁移，M8未完成。

2026-11-14 Codex接线（合成验证）：Vue面板新增ChatGPT设备码与浏览器登录，原生宿主复用CC Switch原Codex OAuth/PKCE回调/刷新/账号代际管理，取消与提交采用原before_commit门。账号删除取消登录及在途Gateway，凭据仅在独立vault。CC Switch对外部Codex CLI live-auth文件的读写端口明确脱离，BoxPlayer不读取/覆盖/删除本机Codex账号、模型目录或config；纯身份解析与JSON构造保留原代码。Gateway使用官方chatgpt.com/backend-api/codex/responses、workspace身份头及原版本常量，复用原Codex必需请求字段处理；非流式客户端从上游SSE终态汇总，截断流报错。模型列表复用原Codex专用端点/客户端版本参数/身份头/解析，响应限制2MiB，错误不返回上游正文。Codex Embedding拒绝。真实账号登录/刷新/推理未验收，M8仍进行中。

2026-11-14用户产品调整覆盖上述登录入口展示：添加供应商目录不再展示login分类及卡片，已有登录型供应商记录不删除。管理入口改为“模型与供应商”：统一展示当前使用模型、内置模型与已添加供应商/模型；保存模型列表并提供“使用此模型”切换。内置模型沿用原DeepSeek V4 Pro/Pro门槛；切换使用revision冲突重放的原子vault事务，切回内置不删除BYOK记录。目录104家、模型管理空状态与权限已实屏核验，真实配置切换未在本机空配置上测试；测试覆盖见M8当前状态。

2026-11-14媒体获取管理页：主侧栏获取任务/追剧巡检/获取通知挂载Electron原模板，client映射原生boxplayer_request白名单，boxplayer:changed桥接页面刷新事件。原生每3秒驱动sidecar与通知读取，独立SQLite投递记录至多一次显示新系统通知，首次只建立历史基线；投递失败反馈主窗口但不重放弹窗，完整通知仍留原sidecar供页面查询。空状态实屏及6项针对性回归通过；真实获取、通知送达、落地扫描与定时运行仍待继续验收，不能把原页可见当作后台完整业务已通过。

2026-11-14后台模型兼容：boxplayer_runtime返回不带真实模型Key的虚拟原生网关配置，旧OpenAI兼容/Ollama按既有默认地址解析。内置AI请求由Rust复用BoxPlayer账号刷新/会员校验，再向固定AI服务注入凭据；保存apiAICloudAccountId后前后台共用绑定，删除不换号，旧多账号未绑定配置要求重新确认。刷新/流式回复前后检查原账号身份，非成功上游正文不返回客户端。模型页显示当前可选账号及已绑定模型账号。真实账号链路未验收；旧Vercel AI Gateway SDK后台协议仍需独立适配，不能声称全部供应商已完成。

### M8 Vercel AI Gateway SDK 兼容（2026-11-14）

Tauri 的旧 `ai-gateway` 与托管 `vercel_gateway` 配置保留 Vercel V3 SDK 协议，通过虚拟 `boxplayer-ai.local/gateway/v3/ai` 转到 Rust 固定官方地址。模型、流式、embedding 请求不转换为 Chat Completions；Rust 注入 vault Key，前后台只使用占位 Key。模型发现使用 `/config` 元数据，草稿连接测试使用 V3 prompt/content，均不保存草稿。非官方 SDK base URL 拒绝；OpenAI兼容自定义服务使用对应其他格式。真实上游认证/推理尚未验收，当前验证为本地HTTP与原SDK回归。

### M8 Reedy原生存储与索引提交（2026-11-14）

Reedy DTO经intelligence_reedy交给Rust SQLite后台线程；复用原schema、FTS5/BM25、cosine与RRF以及memory/skill/metric契约。所有IPC写入含FTS重建在事务内完成。旧JSON数据首次事务迁入并保留备份，损坏则报错并回滚。索引新增snapshot/version及replace-index：私有组装后整体替换，旧索引在取消/提交失败时保留；版本冲突要求重试，不能用晚到结果覆盖其他窗口的重建、清空或全局擦除。普通embedding失败允许一致的FTS-only回退，主动取消不能转为成功。

当前原生8项/前端5项回归与来源校验覆盖数据库和构建流程；阅读器实际阅读位置映射、真实CFI跳转和Agent完整防剧透调用链尚未验收。

### M8 阅读器引用与检索边界（2026-11-14）

阅读索引用原ReaderKit章节Document及其CFI算法，引用保存章节索引+start CFI并通过原goToPosition跳转。旧纯文本偏移索引保留，新的`:cfi-v2`命名空间要求重建。防剧透从可信章节/CFI或可定位段落推导完整已读块上限；每条检索和embedding失败回退都传该上限，无已读位置不允许内容Agent无界查书。当前位置未完成的块不进入检索，不承诺逐字可见区同步。

Reader请求和显式索引有独立取消控制器；清理阅读器/切换会话或模式取消请求并拒绝晚到结果。引用随聊天消息保存，生成停止会传递到SDK/cloud fetch。原生阅读器启动已检查，真实模型运行和引用跳转仍待验收；数据库、CFI起点解析、边界和取消由隔离回归覆盖。

### M8 Reedy技能/记忆/指标（2026-11-14）

原SkillChips现用于实际阅读聊天页；选择的原生enabled技能由Agent重新读取验证，应用原指令和工具白名单。引用工具仅接受本回合真实检索CFI。记忆在每6条可用会话检查一次，沿原JSON规则和最多3条限制整合；本机book/user scope均绑定原book scopeKey，未扩展跨书全局记忆。摘要用当前选择模型，信号取消后不写晚到结果。

记忆记录已读边界，防剧透回合排除未知或较晚记忆，并过滤较晚/无边界助手历史；记忆作为不信任数据而非系统指令注入。实际回合记录无正文的本机计数/用量/耗时指标，错误不宣称保存成功。54项M8前端回归及类型/构建/原生启动通过；真实模型运行和Pi独立Vercel通道仍未验收。

### Tauri Pi Agent 的 Vercel 协议（2026-11-14）

实际搜索/阅读 Pi Agent 的 streamFn 按供应商协议分流：OpenAI compatible 保留原通道；旧 ai-gateway 与 vercel_gateway 通过原 SDK V3 单次流式生成。Pi 保留工具执行、写操作批准、次数限制和终结工具白名单；桥接映射历史工具调用/结果、文本/思考、usage、结束与取消。SDK 不拥有执行工具的回调，防止绕开 Pi 批准链。HTTP 失败、未知结束状态或未结束文本块都不能报告成功。合成 V3 响应已覆盖真实 Pi 工具回合，真实供应商凭据测试仍后置。

### Tauri 文档 AI 与深读（2026-11-14，M8 实现）

全局搜索和文件原菜单直接打开 DocumentAIModal；不导航到已排除的 AI 工作台。来源窗口以仅文件元数据事件交给主窗口，不传远程 URL/headers/token。文件由现有 media_prepare 权限能力下载，读取上限200MiB；PDF逐页/PDF.js worker、DOCX、EPUB spine、TXT/Markdown 本地解析，文本上限800万字符并支持取消。索引ID绑定实际字节 SHA-256，引用原文打开前复核内容摘要；多来源/后来添加的来源也保留来源身份。原文面板显示解析出的真实页/章节文本，此处不宣称完整PDF视觉阅读器。

索引在私有内存组装，embedding批次校验；失败一致降级本地关键词，取消/错误保留原索引，最终在native revision事务内替换。查询无证据不输出内容答案，检索文本/属性转义并作为不可信数据；调用信号传递给embedding/Agent并丢弃迟到结果。原Pro边界保留。深读保留原20页单元/任务DTO和SQL，Rust事务持久化；重启暂停运行中任务，已完成单元保留，越页引用/取消后结果拒绝。文档审计以native metric事件记录来源/位置/状态，不保存提示正文或模型回答。原MarkdownIt禁用原始HTML，也用于书籍聊天，代码块和危险链接不执行。OpenDataLoader受限外部工具尚待实现，不能以PDF.js解析代验该功能。

### 139 云盘官方登录

Tauri 支持在独立登录窗口使用 139 官网提供的认证方式。网页登录完成后，从成功的官方文件列表请求接收云盘凭据，再通过原生路由校验和账号存储保存来源。密码和短信验证码由官网处理。

## 已添加来源编辑与连接测试（2026-11-19）

Tauri 添加来源的已保存共享列表与旧来源管理入口均提供独立铅笔入口。编辑页复用原 accountId 更新名称/连接，不创建重复账号；密码留空沿用安全存储中的凭据，不回显密码。右上角“移除此共享”经过确认后仅移除本机账号，底部保存/网速测试/端点按钮等宽对齐；媒体服务器网速测试与端点管理复用既有实现。

添加共享时先显示连接测试反馈；SMB/NFS/FTP 和媒体服务器沿用原生连接/鉴权成功后保存的链路，WebDAV 改为使用尚未保存的草稿凭据执行根路径 PROPFIND（Depth 0），成功且返回有效 multistatus 后才 account_save。AList 令牌方式验证根目录列表后才保存。失败不生成账号，保留表单并用确认弹窗提示；取消中断原生 auth job 或前端 HTTP 测试，测试被取消后不继续 account_save。独立原生来源窗口使用 NativeServerRegistry/useNativeLogin 的同一反馈路径。

### Scout host 执行模式（2026-11-20 源码契约）

Tauri 的 `createRun.mode` 为可选 `download | track | reserve`。控制台单次/追更与 Agent 创建传递真实选项；旧调用未传 mode 和既有无策略记录继续原有语义。`reserve` 仅适用于电影；所有模式的未上映电影均保留上游日期门控。

宿主在成功预留首次工作流的同一 SQLite 事务中保存执行策略，按账号、目标存储、媒体类型、作品和季隔离；已存在/正在执行的重复请求不覆盖策略，保存失败回滚任务。全剧获取覆盖所选各季。原生重启保留策略并继续原队列的崩溃恢复。

`download` 完成首次队列获取后不参与未来的常规追更巡检（无源/失败也不会变成自动续更；显式重试仍可用）；`track` 保留上游巡检行为。电影预定保留至上映后首次执行，首次执行的消费记录原子保存，重启不会重新开启自动获取。这里只过滤普通巡检发现，不删除跟踪/历史/集状态，不阻断去重、显式换源或暂存恢复，也不修改指定上游源码。测试为临时数据库与本地 ports fixture；真实夸克验收由主任务单独执行。

Scout 创建目标使用原生来源 `account.id` 作为 `targetUserId`（主盘与备选盘一致），不能用远端 `account.userId`；Rust 以 native ID + provider 精确绑定并在 prepare_create 写入当前账号 identity。service 将该 identity 随目标落盘，重启后 targetIdentity/checkTarget/storageHttp 继续携带原 expected identity；不通过重登、远端 ID 回退或关闭 identity 校验修复接线。

### Agent 分享只读检查结果（2026-11-20 源码契约）

`tools/shareInspect.ts` 的 `ShareInspectReport.alive` 为三态：`true` 表示成功读取分享目录（合法空列表仍为成功），`false` 仅表示明确的分享取消或过期，`null` 表示未能确认有效性。`share_inspect_tree` 将三态分别展示并包装给模型，不得把 `null` 当死链。

当前可确认为失效的是阿里适配层明确返回的 `ShareLink.Cancelled` / `ShareLink.Expired`（包括既有 helper 对应的精确中文返回值）。提取码错误、登录/权限/网络/超时、HTTP 404、来源未登录、不支持的来源和不完整目录响应均为未知。夸克/光鸭 sidecar 若只给出不透明错误，现有证据不足以将其判为失效；不通过模糊错误文案或空 items 猜测。阿里分页 helper 在失败时保留 `next_marker`，此时不将空列表或部分列表当完整成功。

所有异常经项目 `asAppError` 规范化，只使用 message，不序列化完整错误对象、body或凭据。该工具为只读目录检查，与 A4 分享选择、审批及转存链路相互独立；本轮未改分享导入权限或执行逻辑。定向测试使用合成 native/Ali 响应，未证明真实分享可用性或真实网络验收。

## A4 Quark 分享转存（源码已接线，真实验收待完成）

`share_import_open` 打开主窗私密选择卡，原生 [share_import.rs](../../tauri-app/src-tauri/src/agent/share_import.rs) 重读并冻结所选文件与目标，生成 L2 Diff；批准后通过私有 [agentShareImportHost.ts](../../tauri-app/native/boxplayer/agentShareImportHost.ts)、共享 Quark writer core 和原生 gateway 执行。token/提取码不进入模型、plan 或 ledger。普通 boxplayer_request 与裸 MCP 分享写提案不得旁路审批。

只支持 Quark 已存在非根目标与最多100个明确所选文件，目录须展开，不自动覆盖/合并/Undo。逐文件持久claim与提交CAS同事务，unknown与已完成记录不自动释放；重叠集合整批拒绝。任务关联仅来自原生所见provider响应的明确目标fid集合，响应PID也须独立核对；缺失、部分关联或同名歧义保持待核验，不重复提交。

当前本地解析支持 `data.save_as.save_as_top_fids` / `data.task_resp.save_as.save_as_top_fids` 的完整唯一32hex目标集合，**尚未由本轮真实Quark响应确认**。来源审计见 [agent-share-import-audit.json](../../tauri-app/native/boxplayer/agent-share-import-audit.json)，构建前校验该审计；定向测试不代表真实网盘通过。后续实际响应不符时需据脱敏证据修正受控解析，不能以status完成、同名大小或mock补成功凭证。

### Agent 目录句柄与后台宿主通道（2026-11-22 源码修复）

`source_list_directory` 进入已返回的子目录时接受 `folderHandleId`；句柄必须属于当前run/source且为目录，由原生解析验证身份后转成提供商位置。兼容误放在folderId内的hdl_，但不将它直接发给提供商，过期/跨来源/文件句柄明确失败，不能冒充空目录。Ali位置保留driveId/fileId组合。

后台Scout的native请求与changed事件由宿主存活期间的持续reader接收，不依赖前台RPC触发；最多16个并发native请求、原子写帧，前台状态回包不等待慢后台网络请求。协议错误或超时仍重启宿主连接，销毁reader时取消未完成请求。任务页合并轮询，卸载后丢弃晚到更新。此处是源码/合成验证合同，真实新包结果另记云盘验收文档。

### Agent真实验收补充（2026-11-22）

Quark分享虚拟根以0访问，响应条目可能保留分享者物理父ID。私有session固定该映射并逐次重读验证，公共manifest仍用虚拟父0；混合/变化父ID拒绝，目标目录不使用此映射放宽校验。分享诊断仅输出固定阶段及数值提供商代码。

Quark原生上传ignore在原始协议执行前完整读取目标父目录：精确同名目录复用ID供子任务递归；同名同大小文件跳过并保留既有ID。类型/大小不符、重复名称、父目录不匹配、失败或不完整分页均停止，不尝试自动覆盖。此包装不改原始上传协议体，实时验收结果另见cloud-validation报告。

Scout资源检索在host适配层复用可见Agent的PanHub聚合流解析器与固定/api/search/stream，转换为既有ResourceSnapshot候选结构；提取码只留原生host。缺失done或HTTP失败必须报失败，不降成零命中。指定原始workflow文件不变。该接线的回归/打包通过不代表真实获取成功。

## 2026-11-22 下载续传探测与串行断点

无验证器的Range探测不发送If-Range；真正续传仍携带已保存的强ETag。只有串行前缀而无分片清单的暂停任务保持串行续传，避免多线程配置把已保存前缀重新分片覆盖；长度/版本/206范围核对及不支持Range时安全重下规则保留。40项传输合成回归通过，真实云盘结果单列验收报告。

### 2026-11-23 Scout字幕执行诊断

私有nativeRuntime在transferSubtitleUrl返回或抛错后发送受限诊断，Rust校验UUID、固定枚举和数值范围后写shell.log。只记录任务ID/状态/原因/数量/HTTP与提供商数值码，不记录字幕地址、名称、身份或原始错误。诊断失败不改变执行结果；no_target_change仍表示未核实落盘，任务succeeded不代表字幕成功。明确仅补字幕/保留原片的正文不得进入会更换视频的换源工作流，入队前拒绝；这不是新增仅补字幕执行能力。

光鸭列表协议修正（2026-11-23真实复验）：沿用GuangYaClient已有msg为空字符串或success（不区分大小写）成功契约，code可以省略；明确失败/异常列表不转为空。Sources原失败目录及Agent独立读取已实际成功。后续字幕诊断增加匹配离线任务的有限数值状态/轮询次数/fileSeen布尔，仍不保存taskID/地址/原始响应，观察代码尚未新包验证。

### 2026-11-23 内置ASSRT候选可落盘预检

Tauri宿主对内置ASSRT搜索前12个候选以最多2并发只读预检详情，仅向上游保留至少含一个受支持字幕扩展名、且非AppleDouble元数据文件的候选。空详情与只有ZIP的包不再进入必然失败的单文件字幕流程；所有详情请求失败或前12项都无可用文件但仍有未检查候选时返回“尚未核验完成”，不伪装成成功空搜索。实际转存前仍重新请求详情，不缓存可能过期的下载地址。自带Token路径保持原调用，私有Token不发送内置服务。指定上游源码未改。

预检只证明候选可下载文件清单，不证明光鸭离线任务或外挂字幕实际落盘；须保留独立后置验收。

后续源码补充（待实机新包复验）：针对服务端 `/api/subtitles/assrt` 限流（10 次/60s）与 `transferSubtitle` 仅在进入网盘执行器后记录 `scout_subtitle` 的盲区，`verifiedManagedAssrtSearch` 在找到 5 个可用候选后提前停止预检并发（仅当不足时仍最多检查 12 项），`nativeRuntime` 对 `detail` 遇到 HTTP 429 时受控重试一次并发送脱敏的 `subtitleAssrtDiagnostic`（写入 `scout_subtitle_assrt`，仅含阶段/状态/HTTP 状态与非敏感计数），`resourceHttp` 补充 `Accept` 与 `User-Agent` 默认头。

### 2026-11-23 Agent容量接线

Agent空间概览复用来源原生HTTP网关查询Google Drive、Dropbox、OneDrive、Box、阿里网页/OpenAPI、百度、123、115及天翼个人空间；夸克/光鸭保留原宿主查询。只输出总量/已用/剩余，不将凭据带入模型，查询结束前核对来源身份未变。缺少上限、格式错误、鉴权或网络失败明确报告未知/查询失败，不以0填充；已用超过配额允许保留，剩余显示0。天翼使用现有会话签名对应的api.cloud.189.cn/portal/getUserSizeInfo.action（并在 `cloud189::sign_request` 为未指定头补默认 `Accept: application/json;charset=UTF-8`、`Referer` 与 `User-Agent`），未改成Cookie渠道。Emby等媒体服务器不适用容量写入调度。139尚缺新用户域容量身份适配（经核对 `user/disk/quota/detail` 依赖 `userDomainId` / Cookie `ud_id`，Basic 令牌本身不返回该字段），继续明确未完成，不猜值发请求，也不宣称提供商无接口。真实结果以验收表最新记录为准。

端点依据现有Electron/CloudServiceKit适配及OpenList189pc会话版源码：https://github.com/OpenListTeam/OpenList/blob/main/drivers/189pc/utils.go 。139用户域契约参考：https://github.com/OpenListTeam/OpenList/blob/main/drivers/139/util.go 。

Agent上下文以connectedSources只读白名单返回已连接来源的sourceId/name/providerId；锁定目录不会限制其他来源查询。Scout平台能力仅表示获取工作流支持范围，deferred不代表未登录或容量API不可用。容量错误必须以实际容量工具回执为准。

2026-11-24 天翼原生会话响应先判HTTP状态再解析JSON；401仍为AUTH_EXPIRED，其余非200只显示数字状态，不透出提供商正文。避免HTML错误页掩盖429/503，也避免通用服务错误被模型当作鉴权已成功的证据。此改动待签名包实机验证。

### 桌面网盘浏览器授权

浏览器标签页关闭后，应用仍等待当前 OAuth 回调。「重新打开浏览器」复用当前请求的授权链接与 state。取消、离开登录页或关闭发起窗口会取消对应请求。授权链接仅保存在原生进程。

## 2026-12-04 普通共享备用地址

新增或编辑 SMB、NFS、FTP 与 WebDAV 连接时，在「高级」内设置最多四个备用主机或主机加端口。输入以逗号分隔，随共享一同保存，沿用原连接协议、凭据及共享根目录。主来源仍是账号和文件身份的依据。已有来源在没有该字段时沿用单地址行为。

目录读取和播放准备依序尝试主地址与备用地址。WebDAV 的备用 origin 保存后加入精确授权范围，移除备用地址时撤回对应授权。目录结果使用主 URL 标识文件，实际取流使用已选地址。原生共享的播放授权绑定选中的线路，后续 Range 请求验证线路仍在配置中。有界文件读取沿用同一回退流程。备用配置保存在 Tauri 来源数据，现有 Tauri 快照扩展可携带这部分配置。
