# 原生播放、网关与字幕

SMB、WebDAV、NFS、FTP 和 AList 的直播、媒体库及直接播放历史从视频的文件标识定位同目录，传给每个队列项目独立的同名或语言后缀字幕候选。由播放器网关按字幕自己的来源解析地址。字幕无法解析或加载时，跳过该字幕并继续视频播放。

播放窗口沿用 BoxPlayer Electron `e937981` 的悬浮控制条、齿轮菜单和右侧设置面板。设置分为视频、音频、字幕和弹幕。画面缩放和单片循环位于视频页，主副字幕轨道、偏移和延迟位于字幕页，静音位于音量浮层。至少有两项时，播放队列从底部控制条打开上浮列表，突出当前条目，直接选择条目切换。章节、投屏和窗口控制保留各自入口。

`ElectronPlayback.vue` 将界面动作发给当前播放会话，`player/panel.rs` 将受限的设置和本机选择的外置音轨交给现有 libmpv worker。字幕自定义样式与简繁转换使用文本字幕叠层，位图字幕沿用原生渲染。控制条的「画质」显示当前分辨率。当前媒体包含多条视频轨时，可以切换实际轨道，封面图不列为画质项。未加载的网盘字幕候选仍待接入。「跳过片头片尾」和其他播放设置共用面板配色。

路径按本仓库根目录解释。修改前核对当前源码和调用者；本文不宣称已完成运行验收。

本文涉及的 Tauri 迁移源码随 `codex/dev-tauri` 分支版本管理。原生验收使用 `tauri-app/`，不能用旧 Electron 根工程代替；源码已提交不代表目标平台已验收。

## 职责与源码

- `tauri-app/src/features/player/usePlayer.ts`（`codex/dev-tauri` 迁移源码）：播放器 UI 与会话适配。
- `tauri-app/src-tauri/src/player/mod.rs`（`codex/dev-tauri` 迁移源码）：原生播放实现。
- `tauri-app/src-tauri/src/gateway.rs`（`codex/dev-tauri` 迁移源码）：媒体请求网关。
- `tauri-app/src-tauri/src/server_playback.rs`（`codex/dev-tauri` 迁移源码）：媒体服务器播放。

## 运行路径与状态

播放意图 → 原生会话 → 准备媒体/网关 → 引擎状态 → UI。浏览器预览不提供相同原生能力；只看到页面或按钮不构成播放验收。

刮削详情和海报墙通过 `player_open_catalog_queue` 提交队列，直接文件通过 `player_open_file` 或 `player_open_local` 打开。两条路径在 `commands.rs` 的 `start` 合流：默认引擎（`playerEngine = "embedded"`）复用同一个 `player.html` 窗口及播放器组件；当设置为 `playerEngine = "custom"` 且配置有效的 `customPlayerPath` 时，跳过打开内嵌播放窗口，将本地真实路径（`file://`）或直链/网关认证代理地址交给外部播放器启动（macOS `.app` 通过 `open -a` 调起）。比较不同入口的实际界面时先核对运行中的可执行文件和安装包哈希。 从媒体服务器剧集开始播放时按季传递队列，从自定义系列或播放列表详情开始播放时按集合顺序传递队列，均从选中的条目起播。

播放器页面初始和加载时使用不透明黑底。等待原生会话期间显示黑底，收到加载状态后显示加载提示。当前嵌入会话收到 mpv 播放就绪事件并报告有效视频尺寸后，背景变透明以显示原生视频层。切换媒体时清空旧尺寸和就绪状态。播放错误在窗口内显示，手动打开文件使用播放器顶部工具栏。

播放进度继续定期更新。轨道和章节列表在文件加载、libmpv 报告属性变化或事件队列溢出后重新读取。旧运行库无法订阅时沿用定期读取。

播放队列在原生层共享只读条目。进度事件携带队列版本，版本变化时随事件发送完整队列。播放器窗口缓存同一版本的条目，定期状态查询只在窗口缺少该版本时返回完整队列。事件晚到时，只允许同一队列版本补充条目，播放位置和当前集继续以最新状态为准。

播放队列浮层打开时定位当前条目，按可见区域渲染附近的行。列表支持滚动到任意条目，也可用方向键、翻页键、Home、End 定位，再按 Enter 或空格切换。滚动和键盘定位使用原队列下标，当前播放高亮随原生状态更新。 快捷键、底栏和队列条目共用切集顺序。快速切集遇到旧播放会话被拒时，窗口先读取当前状态，同一队列已进入下一会话则重送该次操作。关闭窗口或替换队列后，旧队列尚未发送的切集动作失效。

按住进度条时，定位预览和释放动作归属于开始拖动的播放项。拖动期间按进度条的键盘定位键不会接管手势。切集或切流后丢弃原拖动的定位，松手后可对新播放项使用键盘定位。

同一个播放项更换画质、服务器轨道或恢复 HLS 后会使用新的播放流版本。定位、跳章节和原生选轨在窗口和原生播放线程校验目标版本。主副字幕互换的两次指令使用同一目标，停止快捷键只在原流仍生效时归零。暂停、音量和切集等操作按播放会话处理。

选择本地字幕或外置音轨、获取并下载在线字幕时，选中的文件归属于操作开始时的播放流。切流后丢弃尚未附加的旧结果，已打开的字幕搜索可以重新选择。画质和服务器选轨在等待切流互斥锁后再次核对流版本；播放器收到协商后的地址时还会再校验。

播放中缺少数据时，界面根据 libmpv 的缓冲暂停状态显示加载提示，并保留当前画面和暂停按钮。数据恢复后撤下提示，弹幕从实际播放时间继续。

## 画质切换

播放控制条的「画质」菜单按当前条目查询档位。阿里云盘、115 网盘和 123 云盘使用各自的转码接口，仅列出有播放地址的档位，原画沿用该来源的文件播放地址。阿里云盘的分辨率采用接口返回值，例如 360p。夸克沿用原画直连。

Emby、Jellyfin 在当前媒体版本上重新协商自动、直接播放及 120 Mbps 至 420 Kbps 档位。Plex 使用当前媒体版本和分片启动 HLS 转码。选择只对当前条目生效，服务器播放设置继续作为打开媒体时的默认值。新流加载后恢复位置和播放状态，失败时尝试恢复上一条流。网关在原生层续取所选档位，界面只接收档位名称和选中状态。

Emby、Jellyfin 正在转码时，播放设置提供服务器音轨和主字幕选项。原生层按当前账号、媒体版本和 PlaybackInfo 轨道索引协商，关闭字幕发送 -1。成功切换后的轨道随当前播放保留，后续画质切换与网关续取继续使用这些选择。新流协商期间继续播放原流，播放器加载失败时尝试恢复之前的代理流。播放条目或已经提交的流发生变化后，播放器丢弃迟到的请求。

Plex 在当前版本的首个分片上提供转码音轨和主字幕。用户选轨用分片接口更新当前 Plex 账号对这段媒体的选择，关闭字幕发送 0。服务器字幕使用转码烧录，回到原画时恢复外部字幕列表。链路续取使用已提交的轨道状态，无需再次写入账号选轨。

## 失败与兼容边界

Windows、macOS 和 Linux 的「设置 → 通用」默认开启「匿名数据上报」，关闭后会取消发送并清空本机待发队列。原生播放器将取址或加载错误，以及 libmpv 报告的故障立即入队。ISO、HLS、画质回退和地址刷新等重试沿用同一诊断编号，记录恢复、失败或中断。诊断只上传结构化的播放器状态、错误码和重试结果。

原画远程视频在首次加载时遇到临时 HTTP 或网络错误，可为当前文件重新获取链接并自动重试一次。若 MPV 报格式无法识别，仅在网关收到 200 或 206 且记录响应体中断或超时时才走同一次刷新，排除 HLS、网页、JSON、文本和播放列表。播放位置和队列保持当前会话。权限拒绝或文件不存在时保留失败状态；HLS 会话更新与画质切换失败仍沿用各自的恢复流程。

HTTP 文件流传输中断时，对有强 ETag、明确字节长度和范围信息的原始媒体响应，网关从已交付的下一字节续取。每条响应最多三次，依次等待 150 毫秒、500 毫秒和 1 秒，每次断流的续取过程最多等待 3 秒。续取需返回同一地址、同一强 ETag、同一总长度和精确的剩余范围，认证和重定向仍经原有请求链。切换媒体或关闭会话会取消旧流，HLS 清单与分片继续走现有链路。

主窗口按请求 ID 回传取链结果。取链 IPC 也带上该 ID，原生网关在发出媒体请求前核对请求仍在等待且账号匹配。原生请求超时或取消时会终止已开始的媒体请求，主窗口会停止继续探测备用地址或发出下一次请求。已经发出的凭据更新仍完成原有保存流程。迟到和重复的回执直接丢弃，实际取链错误由该请求的调用方处理。

关闭视频播放器或打开另一播放队列时，旧播放线程等待的媒体地址、字幕地址和首次刷新可立即取消。旧线程退出后再启用新会话，已注册的媒体代理随旧线程释放。来源服务尚在处理的响应即使迟到，原生会话也不再接收。

队列项的原始媒体流与外挂字幕代理跟随该条目的取消信号。切集或关闭时，中止正在等待响应头或读取正文的旧请求。释放播放器时先撤销其媒体代理，再销毁 libmpv。当前条目内的定位沿用同一媒体代理。

媒体库播放队列只携带各条目的字幕搜索线索。当前条目加载后才查找它的同目录字幕。一个队列内共享已读目录的分页结果，切换队列后重新查询。文件浏览中已找到的字幕直接随队列传入，从历史记录续播网络共享时后台补查当前目录。

播放器异步解析外挂字幕地址，并通过 libmpv 异步加载。视频可以先播放，字幕加入后按当前条目与选轨状态应用。手工关闭或更换主副字幕会撤销对应的待选设置。换集、换源或关闭时取消进行中的字幕加载并撤销旧代理。字幕目录或单文件读取失败时继续播放视频。

循环设置随队列一起交给其播放线程。新队列按自己的启动参数决定循环行为，单项循环也在首次播放前生效。

播放队列在收到新选集意图时立即结束原条目的解析等待，按最新目标加载。相对上一集和下一集从尚待处理的选中项计算，手工选择优先于旧条目的自动下一集。加载状态先发布新条目身份，原会话迟到的解析完成回调不会重开已切走的条目。单集解析失败时保留队列，错误页可以继续选集。

音乐播放在原生来源校验前记录选曲顺序。音频线程收到载入请求时，只接受当前窗口的最新选曲。下一首预载继续按当前曲目和预载代次核验。

Range、重定向、凭据、取消及一次刷新需沿网关实际调用者核对。Windows/Linux 嵌入、HDR 显示输出和 macOS 编译属于不同证据，不能相互替代。

Linux Wayland 使用 Soia 原生输出并传递 surface 和 display。X11 使用包内 libmpv 的软件渲染接口，将画面绘制在播放器控件下方的 GTK 图层。X11 输出分辨率最多为 1920×1080，保留视口宽高比。Linux 打包使用同一上游运行时的 libmpv 和 libsoia_utils。macOS 使用 NSView 输出。

Windows、macOS 和 Linux 共用蓝光 ISO 播放路径。本地 ISO 优先用 libmpv 的原生蓝光读取器保留标题时长和章节。运行库只提供自定义流接口时，通过 libbluray 读取本地与远程镜像。无法打开蓝光标题或返回 `-13`（`ERROR_LOADING_FAILED`）/ `-17`（`ERROR_UNKNOWN_FORMAT`）的本地与远程 `.iso` 均取消蓝光流并沿用普通媒体读取器重试一次。

远程蓝光 ISO 通过当前会话的媒体网关按 512 KiB 对齐分页范围读取（16 页 LRU 缓存、并发去重及最多 2 页顺序预读，并配置连接/读取超时与打开阶段截止时间），沿用连接的认证。切换片源或关闭播放会话会取消镜像请求。Linux 发布检查逐个从 DEB、RPM、AppImage 加载播放器和 libbluray，通过块读取打开测试镜像、选中主标题并渲染 1280×720 画面。跨平台 QA 另行验证本地播放、带认证的远程播放和 NFS 目录与范围读取，以及 NFS 镜像标题时长和跳转。

macOS 发布运行库从固定的 mpv 源码构建，带 Frame 的 NSView 嵌入补丁和配套 MoltenVK。发布检查从安装包加载这些库，要求测试镜像在宿主 NSView 的 Metal 表面播放。

窗口模式下可拖动播放窗口顶栏空白区域和只读标题。顶栏按钮、输入框、菜单和播放信息面板保持可操作。

## 验证与维护

## 既有产品规则

## Cloud Download URL And Subtitle Contract

Treat a cloud download URL and its request headers as one value. `ApiFileDownloadUrl` must return every provider-required header in `IDownloadUrl.headers`; callers must preserve those headers through playback, downloads, previews, and subtitles.

| Provider | Download request requirements |
|---|---|
| Aliyun / Alipan | Signed CDN URL; Electron may add the Aliyun Referer/Origin for direct renderer requests. |
| 115 | `Authorization: Bearer <account token>` and `DRIVE115_DOWN_AGENT`. The User-Agent used to consume the URL must match the one used to obtain it. Direct renderer playback must register URL-to-account auth context; never rely only on the currently selected account. |
| Baidu | URL includes `access_token`; send `User-Agent: pan.baidu.com` and `Referer: https://pan.baidu.com/`. |
| 123 | The returned signed download URL is self-authorizing; API Authorization is only for obtaining the URL. |
| Quark | Account Cookie plus Quark download User-Agent, `Referer: https://pan.quark.cn/`, `Origin: https://pan.quark.cn`, and `x-urlp` when required by the OSS URL. |
| 139 | `cloud139DownloadHeaders()`: provider User-Agent, Referer, and Origin. |
| 189 | `cloud189DownloadHeaders()`: provider User-Agent and Referer. |
| PikPak | Temporary download/stream URL returned by the provider. |
| Dropbox / OneDrive | Temporary or pre-authenticated download URL returned by the provider. |
| Box | Access token is encoded into the constructed download URL. |

Subtitle rules:
- Same-directory cloud subtitles must use `ApiFileDownloadUrl`; never fetch a guessed provider URL directly.
- The web player and external players must use the subtitle-specific local proxy URL and pass `IDownloadUrl.headers` as `proxy_headers`.
- The subtitle proxy must identify the account with `user_id` and the provider with `drive_id`; do not use a global/current-account token when an account-specific token is available.
- Video streams remain direct URLs unless encryption requires the proxy. DLNA behavior is separate and must not be changed as part of subtitle or direct-play fixes.
- Any provider download-header change requires regression coverage for both the video/download URL contract and same-directory subtitle loading.

## 2026-11-13 歌词 UI 范围核对

历史检查点（M7 前）：当时 `tauri-app/src` 中尚无挂载的音乐播放器/歌词 Vue 页面；`features/music` 的元数据代码和 Electron vendor 的翻译/源码参考不等于已接入音乐 UI。本轮歌词效果调整没有向 Tauri 搬运 Electron 播放器，也没有新增迁移入口。Tauri 歌词 UI 对齐待播放器迁移落地后接入；本轮未宣称 Tauri 已支持或已验证。


2026-11-13 M7 当前实现：原版音乐库/播放器与 Three.js 舞台已挂载在主窗口右侧，WebView 解码优先、独立 mpv 音频桥回退；桌面歌词使用独立透明窗口。实际合成 WAV 播放、粒子舞台及独立原生音频引擎已检查。真实账号及其他平台运行未验收，M7 仍进行中。以上历史“未接入”说明不再代表当前源码。

2026-11-14 桌面歌词：普通/流光均为透明文字浮层，鼠标悬浮才显示调整面板；流光桌面禁用画布背景、环境光晕与游离星点，全屏播放器继续保留原视觉。浮窗字号传入 Canvas 栅格；文字/光效颜色可即时调整。owner 相同配置重发不覆盖浮窗本地调整，明确变更对应设置时才同步。当前 macOS 悬浮/移出透明已由用户实屏确认，详见 [桌面流光验收](../tauri-migration/m7-desktop-flowing-lyrics-validation.md)；不代表其他平台或真实歌词服务通过。

### Tauri 音乐窗口显示模式（M7开发中）

默认音乐库与播放器仍嵌入主窗口。用户可通过音乐页标题栏按钮切换独立Music窗口，或在独立窗口返回主窗口。切换保存当前曲目、队列、进度、播放状态、音量、播放模式与速度，等待旧播放owner停止后再加载目标；窗口创建失败回到原检查点。涉及WebAudio上下文重新加载，不承诺无缝音频。独立时媒体键和后续原生音乐打开请求路由当前Music窗口；关闭非owner隐藏窗口不能停止现owner音频。真实双向切换尚在本机验收，记录见M7 audit。

#### 2026-11-14 音乐窗口切换入口修订
切换按钮位于音乐播放器底部控制栏，通过原版控制台的 window-control 插槽注入。独立窗口仅显示播放器，不挂载音乐资料库，也不提供返回音乐库按钮；返回主窗口时恢复内嵌播放器。主窗口保留音乐库，并在播放器已独立时提供召回入口。切换使用停止旧所有者、保存队列与进度、恢复新所有者的方式，存在短暂重载间隔，不承诺无缝音频切换。

#### 2026-11-28 内嵌音乐页顶部

音乐区移除顶部「返回音乐库」「网页预览」「音乐」。从侧栏「音乐」进入曲库，当前播放会话继续由既有播放器管理。窗口系统控件、底部播放和独立窗口入口沿用现有控件。独立预览和图书页面继续使用各自的工具栏。

音乐时间轴从按下到松手绑定同一个原生播放会话。换曲（含交叉淡入）、重播、播放器关闭或失焦会撤下旧拖动并清除预览。新会话初始化完成后，可重新拖动定位。

#### 2026-11-14 音乐舞台主题边界
音乐 WebGL 舞台在应用亮/暗主题下均保留暗色电影背景、暗色 vignette 与浅色标题；亮色主题仅作用于设置/详情面板自身，不向舞台叠加浅色渐变。用户背景色仍由视觉配置控制。Tauri 开发包已在亮色应用外壳下实屏核对面板打开和关闭状态。

#### 2026-11-14 普通歌词与模式入口
普通歌词显示（包括未找到歌词状态）时，中央封面粒子、封面辉光、背面和轮廓均隐藏；关闭歌词后恢复原配置。背景浮空粒子保留。普通/流光模式选择已从视觉设置移至底部控制栏，选择模式同时打开歌词；流光画面中控制栏仍可使用。主窗口内嵌和独立 Music 窗口复用同一组件。

2026-11-14：应用户要求，Tauri音乐控制栏移除来源格式/音质按钮及其不可用的音质弹出菜单；歌词模式、歌词开关、播放与窗口切换入口保留。仅删除UI占位入口，不改原始音源选择和解码链路。

#### 2026-11-15 Mineradio 音乐视觉与存档（M7仍进行中）

音乐UI改为Vue适配的Mineradio来源界面，首页为“我的音乐”，无壁纸媒体/日期时钟；播放队列继续只接BoxPlayer本地文件、用户网盘和已配置媒体服务器身份，不引入平台歌曲音频解析/下载/自动换源。元数据不构成可播放来源。

音乐载入按账号、盘和文件 ID 匹配明确选择。待载入队列含不允许的来源、选择标记为第三方或选中项缺失时，存储层拒绝请求并保留当前队列。兼容入口仍可过滤旧载入数据中的不可播放行，但只有明确选中的自有曲目留下时才提交队列。无效选择不会启动第一首作为兜底。

窗口交接恢复进度时，等待原生时间轴的 15 秒上限覆盖尚未返回的状态读取。超时后播放器显示就地重试，迟到的状态不能触发跳转。同一首歌重试保留交接进度、音量、循环模式、速度和原播放意图。切换曲目后使用新选择的播放参数。

原cover/bloom几何着色器、五字段安魂模型/材质、歌词行排版/动效和MR2数据编解码器位于`tauri-app/src/features/music/mineradio`，来源/资产hash由`verify-mineradio.mjs --live`校验。存档继续使用原`pm.visualFxSlots`，不限四槽，读失败保留原数据；MR2字段序号固定213项，未知宿主视觉参数保留为档案数据，不执行系统、摄像头或壁纸能力。新档案导入不自动开启摄像头。尚未迁入独立Sonic视觉7/8，不能称原13预设全部完成。

音量弹层的淡入/淡出通过会话绑定包络路由实际WebAudio或mpv控制；切歌、seek、音量变更与新播放意图使旧包络失效，避免旧延迟暂停新会话。空/加载中的播放器禁用窗口交接；用户新播放请求清理旧提示，但当前交接失败回滚错误仍保留。真实网盘/媒体服务器、所有视觉/按钮、主题及目标平台验收仍见`docs/tauri-migration/mineradio-migration.md`未完成清单。


#### 2026-11-15 Mineradio歌单架与个人Sonic视觉补充

共享视觉配置新增原版20项歌单详情/唤出参数，Vue控件更新实际3D变换/时长/视差并参与MR2存档往返。卡片在参考相机下按实际视口投影限制默认位置，用户偏移和自由镜头仍保留。Preset7来自独立非商业许可，只有VITE_MINERADIO_PERSONAL_VISUALS=1的本次个人开发包开放；默认构建不包含该动态运行chunk。原LICENSE、来源和用户授权边界位于mineradio/SONIC-LICENSE、NOTICE.md和sonic-upstream.json；不是商业分发许可。Preset8尚未移植。

本机已验证暂停音乐从主窗口转独立窗口再返回，同曲目/队列/进度0:20保持暂停；这是开发包原生验证，非播放中无缝交接或所有平台验证。详细最终小修/完整回归时间边界见mineradio-migration.md第五阶段。未增加第三方音源或摄像头/壁纸运行时。


#### 2026-11-15 Mineradio歌单目录与持久化

曲库、播放器侧栏与来源页管理共享MineradioPlaylistCatalog.vue，以原版卡片/内联详情CSS和Vue事件实现；保留来源页M3U与现有歌曲/歌手/专辑入口。目录只向播放动作传递本地/自有网盘/媒体服务器身份；选择一首时真实owner接受整单及target，下一首沿该歌单执行，非追加到旧队列。长歌单用52px虚拟行窗口，不一次挂载全部DOM。

LocalPlaylistManager增加严格读取与mutatePlaylists意图更新，活跃写入入口先读取最新存储；数据不可读/写入失败不覆盖、不报告成功，错误在当前面板呈现。此为localStorage同步操作与跨窗口通知，不承诺跨进程原子事务。原版全局黑底/glass profile的!important覆盖不随基础CSS抽取，应用主题和暗舞台由Vue变量分别适配。

本机新建的“迁移验证 · 本地音乐”歌单仅含已有两个本地样本，已验证添加、重命名、重启保留及两端选择播放，继续保留供查看。完整验证时间边界、2755项回归和最终主题包实屏见mineradio-migration.md第六阶段；真实网盘/服务器和其他系统未外推成功。

#### 2026-11-15 Mineradio底栏歌词校准

MineradioLyricTiming以原版校准浮层基础CSS和Vue事件实现，底栏与视觉设置调用同一owner的逐曲校准；±0.1秒与重置不切换歌词显示。保留原pm.lyricTimeOffset键和±8秒兼容范围。读失败不覆盖，写成功后才更新UI；错误留在对应面板，storage事件同步其他窗口。31项来源校验和本轮原生逐曲保存/切歌/重置证据见mineradio-migration.md第七阶段。没有导入第三方音源或账号运行时。

#### 2026-11-15 Mineradio共享歌曲、歌手与专辑详情

MineradioDetails由归档原版紧凑弹窗/曲目行CSS和Vue事件构成；底栏封面、标题、歌手分别打开album/song/artist。舞台和曲库复用，曲库旧大封面HTML移除。详情播放/收藏/下一首在出口按musicPlaybackSource过滤，来源显示本地/自有网盘/媒体服务器，不显示账号原始ID；第三方平台请求与评论不迁入执行代码。收藏、歌单、更多操作沿既有链路，详情本身不写库或下载。

已标记专辑按disc/track排列，分页按artist/album条件动态加入；未知专辑按文件身份隔离。虚拟行限制DOM，焦点圈定/Esc/恢复触发点，主题由app/stage分别控制。MusicPlayerState补充逐曲校准值与保存错误，曲库底栏经命令送真实owner，与舞台使用同一持久化键。自动回归、构建与原生窗口连接限制见mineradio-migration.md第八阶段，不等于所有平台/所有曲库来源验收。

#### 2026-11-15 本地聆听统计与预设相机

我的音乐首页仅根据实际自有音频播放累计本地聆听数据；跳转/暂停/加载不计听时，损坏与存储失败不覆盖旧数据，不调用参考项目的上报API。下一首使用owner的队列index+key校验。预设统一通过SceneOrbit支持360°按住拖动和实际相机距离缩放；歌词/歌单区域保留滚动，拖动后的松手不执行点击。控制台提供旋转开关、缩放与重置；MR2旧索引兼容不变。测试、构建及尚未完成的原生验收边界见mineradio-migration.md第九阶段。

#### 2026-11-15 原生播放的节拍分析

节拍分析从当前owned track的resolveUrl取得URL与请求头，支持原生引擎没有HTML audio.src的情况；保持原分析缓存。HTTP失败不作解码成功，第三方元数据身份在分析入口拒绝。切歌、清空队列、卸载取消任务，owner用加载代次和歌曲身份拒绝迟到结果。原生播放当前仍没有WebAudio实时频谱，只能使用已生成的真实离线节拍图；无频谱不注入虚构音频能量到个人Sonic。源码/自动检查/本地样本原生分析证据及未验收范围见mineradio-migration.md第十阶段。

#### 2026-11-15 音乐舞台输入边界

sceneInput统一排除表单、按钮、链接、slider、可编辑内容及视觉控制台，模态详情/设置打开时不执行背景舞台键盘操作。PageMusic窗口捕获/keyboardStore、Shelf窗口捕获和FreeCamera共享该边界；不能只在Vue浮层使用keydown.stop，因为窗口捕获更早。自由相机在弹窗或失焦时同时清按键及目标移动，避免关闭后漂移。实际挂载舞台的键盘测试与渲染验收分开记录，见mineradio-migration.md第十一阶段。

#### 2026-11-15 当前播放图的实时频谱

windowBridge单deck桥接也会优先尝试WebAudio；available=false仅表示未声明双deck，不能推导所有播放都走mpv。getPlayingAudioAnalyser只观察有真实src、正在播放且context未关闭的音频图，舞台不再为隐藏audio创建图；换曲时随实际节点重建频谱buffer并reset节拍状态。原生fallback没有FFT时仍用已有离线节拍图。实际图与挂载舞台回归、最终签名包及尚未实屏的连续切歌边界见mineradio-migration.md第十二阶段。

#### 2026-11-15 持久本地音频与WebKit频谱玻璃

mediafile音频在播放/头部读取前通过media_restore_audio恢复用户明确选择过的token；只允许现有owner窗口与私有映射，不接受renderer任意文件路径。缺失/损坏授权阻止本次加载，不自动改用其他音源。入库与重启播放证据见mineradio-migration.md第十四阶段。

StageGlass同步读取刚渲染的舞台局部像素，在底栏内进行曲面及RGB位移，兼容macOS WebKit不支持SVG背景滤镜；色散沿既有glassChromaticOffset，控制文字在折射层上方。20fps、800×144上限，隐藏页停采样，失败降级CSS玻璃，不新增音源、下载或GL上下文。第十五阶段记录macOS放大157%后彩色折射与100%重置实屏；其他系统和低端机性能未验证。节奏弹窗按原版先选择MR/DJ再确认启动，继续调用owner的自有URL/headers分析及取消、代次保护。

#### 2026-11-15 节奏分析过程与取消

节奏分析弹窗在启动后保留，显示不伪造百分比的分析中状态、禁用模式/重复启动并提供取消。成功、失败、超时和取消在弹窗内呈现，不发送全局错误toast或显示原始提供商错误。取消、切歌、清队列和卸载继续中止本任务并丢弃迟到结果，超时即使分析Promise未返回也释放busy状态，可重新启动。过期任务finally不能修改新任务状态或隐藏新任务提示。

CPU节奏算法原样抽至beatAnalysisCore，由每任务独立模块Worker执行；只传复制的PCM，不传URL、账号或请求头，不分离播放器正在使用的AudioBuffer。取消通过terminate真正停止CPU任务；Worker不可用/异常进入面板失败，不同步回退主线程。读取、解码继续使用原AbortSignal，缓存命中沿旧路径，owned-source与音频来源约束不变。进展见mineradio-migration.md第十六阶段。

#### 2026-11-15 标题与歌单架的旋转边界

舞台标题由SceneTrackTitle绘制为同一场景中的真实平面，歌名与艺人同行，随频谱视角一起旋转/缩放；旧底部两行HTML只保留无GPU回退与无障碍内容。ShelfManager以独立layout camera计算布局，SceneOverlay每帧从原布局重新组合变换，抵消视觉相机的orbit与zoom；保留既有卡片/详情动画和同一世界矩阵命中检测，不累计变换。自由相机沿原行为，拖动视角不再把侧栏/舞台歌单架一起转走。投影与射线回归、原生结果见mineradio-migration.md第十七阶段。

#### 2026-11-15 自定义歌词编辑与逐曲隔离

CustomLyricModal按原舞台玻璃外观显示，不再把亮色app-overlay背景与白色文字混用。打开时读取该曲已存内容，loading/read failure期间禁用写入，失败在编辑器内提示；保存和删除由owner等待持久化成功后应用并关闭，失败保留编辑草稿，不发送全局错误通知。键盘焦点限制在弹窗，保存中不允许Esc关闭；曲目变化强制结束旧编辑会话，迟到读取/保存不修改新曲UI。

customLyrics沿原pm.customLyric.<trackKey>键与MineradioStorage。兼容localStorage旧文本但不在读取时删除它；显式保存写新记录，删除写durable tombstone防止旧文本复活。写失败不提前改变舞台，原始读取错误不解释为无歌词；metadata debug正确标custom。播放加载取消旧metadata代次，异步custom读取按歌曲身份与load generation校验。测试与原生界限见mineradio-migration.md第十八阶段。

#### 2026-11-15 音乐存储失败后的恢复

MineradioStorage首次open失败不再永久缓存rejected Promise，后续用户重读可重新open；versionchange关闭旧连接并释放缓存。写入/删除以事务commit为成功边界，error或abort均明确reject（error对象为空时给出稳定错误），不会把单个请求成功当成写入成功。数据库名、版本、kv结构和已有记录不变，不通过清库实现恢复。fake-indexeddb回归验证请求成功后事务abort仍失败且旧值保留；原生重启后既有6行歌词仍能回填，见第十九阶段。


#### 2026-11-15 歌词来源、展示菜单与控制台组件

普通歌词/流光歌词入口统一在底栏“词”按钮浮层，曲库和舞台通过同一 owner 传递 presentation，选择模式同时显示歌词；校准仍独立于展示模式。删除右下角当前队列摘要浮卡，保留真实队列和3D歌单架。

逐曲歌词来源偏好存于 pm.lyricSource.<trackKey>，原词/自定义选择实际切换数据。无偏好的旧歌曲继续优先读取已保存自定义歌词；保存文本及 custom 偏好、删除 tombstone 及 original 偏好分别用单笔 IndexedDB 事务提交，失败时旧歌词与来源都保留。同步 put 抛错时中止整笔事务；切歌与读取竞争按歌曲身份/代次丢弃。控制台按指定原图复用归档玻璃样式并以组件作用域覆盖后置黑色主题；细滑轨保留原生 range 的键盘和标签语义，Firefox 样式尚无实机证据。验收与边界见迁移报告第二十阶段。


#### 2026-11-15 注册本地文件夹的音乐身份

通过文件浏览/目录扫描得到的歌曲保留原生sourceId/fileId，旧记录可能没有local_url。PageMusic按当前fileSources.snapshot.localFolders核对来源，分类与详情标签标为本地音乐，直接沿resolveMediaURL→media_prepare获取已授权文件；不把本地root ID当云账号hydration。显式平台身份和外部local_url仍先拒绝。本地源已移除时既有精确来源检查会报不可用，不猜其他账号。此兼容不重写数据库、歌词key或音乐身份；真正媒体服务器仍沿原server解析。原生及测试证据见迁移报告第二十二阶段。


#### 2026-11-15 热键录制边界

热键只有进入指定按键的录制状态才接受修改，普通Tab用于弹窗焦点循环。录制中Esc取消，Backspace/Delete清空，单独修饰键与重复按键不提交；清空值跨重载保留。配置先写pm.hotkeys成功才更新当前绑定，失败提示留在弹窗并保留旧值。冲突绑定不执行/不向系统注册，全局IPC失败留在设置状态；本轮没有启用系统全局快捷键。保留当前pm.hotkeys旧结构和既有按键选择，不覆盖用户自定义。原版local/global独立配置面板的完整对齐尚未完成，不能把本次输入修正称全热键迁移完成。


#### 2026-11-16 原生音频暂停状态与网盘目录稳定性

music_audio原生状态不能把mpv core-idle直接当加载：正常暂停也会设置此属性。playing/loading/buffering结合pause、eof-reached、core-idle和paused-for-cache映射；用户暂停/结束不显示加载，真正非暂停重启/缓存等待仍保留。状态映射组合测试与实际捆绑libmpv独立音频加载控制测试通过，真实WMA原生证据见后续迁移阶段。

音乐常驻期间文件来源对象可重建；TauriDirectoryController导航重置监听按稳定的来源id/sourceId、搜索词/版本及收藏标识逐项比较，不能因同id对象更新重回网盘根。旧目录、请求代次与后退历史在正常元数据更新时保留；用户实际换源/搜索刷新仍重置。只修正Tauri当前调用链，不搬运到Electron或其他客户端。


#### 2026-11-16 隐藏弹窗与音乐输入

Music场景及窗口捕获的Arco门禁只隔离当前可见弹窗；保留在DOM中的关闭portal或隐藏页面不阻止播放/快进、自由镜头与舞台交互。可见性沿当前元素visibility和祖先hidden/display:none判断，不根据opacity过渡瞬间放行输入。输入控件、按钮、可编辑内容及视觉控制台仍保留原隔离，避免空格键触发背景播放。挂载owner回归覆盖隐藏容器下ArrowRight实际发seek(47)，显示后同一按键不再发seek；原生结果见迁移报告第二十五阶段。


## 2026-11-16 清爽界面统一并入视觉选项

“清爽播放界面”是现有视觉场景/预设组选项的第一张卡片，不再提供独立的粒子/清爽二选一菜单。选择清爽切换到普通封面；选择任一现有粒子场景/预设切回粒子播放器。清爽与粒子场景选中状态互斥，清爽不覆盖上次粒子场景和手调参数；性能档位继续独立。

Apple iOS/iPadOS/tvOS 复用 MusicParticleSceneControls；macOS 在控制台常用预设中提供同一入口并保存模式/撤销状态。Android Phone/Pad/TV 复用 MusicReferenceSettings.particleScenes；手机存档同时保存界面模式，TV 移除旧 showInterfaceChoices 子页。原有 GPU 场景编号不变，清爽不是新的 shader 编号。

Electron 与 Tauri 的现有视觉选项中同样新增清爽卡片；配置保存 playerInterface，旧配置缺少字段仍按粒子界面读取。清爽显示原生图片和标题，保留 DOM 歌词列表，停止创建 WebGL renderer；切回任一原有预设恢复粒子。DIY 简化/完整配置面板开关不是播放器界面切换，继续保留。


#### 2026-11-16 音乐快捷键作用域

音乐热键以pm.hotkeys.v2单笔保存local/global两套绑定；旧pm.hotkeys和全局启用标记仅兼容读取，未显式保存的旧启用用户也保留旧默认。未知动作保留，未来/损坏记录禁写并允许重读。局内/全局按各自scope录制与逐项恢复，系统注册用canonical accelerator、串行版本和当前音乐owner保护；非owner不得先注销活动owner的绑定。详情与原生边界见迁移报告第二十六阶段，真实全局系统注册/后台触发未验收。


#### 2026-11-16 音乐播放失败与恢复

PageMusic的加载/控制/状态失败统一留在MusicBottomConsole内，用本地化提示与显式同曲重试；不显示底层提供商错误或原始URL，不发全局加载错误通知。失败释放transport/loading并停止本会话，重试重新经过当前owned-source解析；旧会话/旧load generation的错误不改新曲状态。原生格式频谱及dual-deck缺口仍保留，见迁移报告第二十七阶段。


音乐native状态中的buffering/loading不等同用户暂停：pause=false且未结束时保留播放意图，活动sourceReady期间仍允许暂停，不发重复load。阶段28回归已覆盖；真实云盘曲尾等待的传输原因尚未定位，不能把可暂停修正当作自然衔接通过。


#### 2026-11-16 废弃WebKit音频请求生命周期

windowBridge在切歌、native fallback、卸载时通过releaseWebAudio清回调/pause/移除src/load，取消被替换的metadata等待。prepareWebAudio统一释放超时与abort监听，先接回调后设src，旧会话取消不发native fallback。真实云盘WMA自然循环与本次曲尾恢复、合成WMA真实Range/libmpv检查及旧间歇性等待边界见迁移报告第二十九阶段；不把该缺陷直接认定为等待根因。


#### 2026-11-16 原生音乐频谱

music_audio的同一libmpv解码流以asplit保持原ao，内部showspectrum生成2×128/20fps分析帧；通过受限screenshot-raw内存读取实际FFT，不另发网络请求、不写生产图像文件。music_audio_spectrum仅当前音乐owner可读，暂停/结束/idle返回无数据。windowBridge拒绝旧session，NativeSpectrumReader限制在途数/频率/200ms寿命；舞台与Sonic沿实际采样率使用128点，无数据不制造音频energy。官方ABI、真实合成440Hz峰位、挂载舞台回归、WMA实屏及未验收格式/性能范围见mineradio-migration.md第三十阶段。WebMusicAudioCapability仍false，因为dual-deck尚未实现。


#### 2026-11-16 本地FLAC与双音轨底层

原生FFT分析支路固定aresample=48000，传输采样率对应分析分支；不能依赖lavfi-complex下可能不可用的audio-params属性，也不能拿硬件输出采样率代替分析输入。原ao支路保持原样。第三十一阶段真实FLAC发现并修复native frame rate=0导致renderer丢弃的缺口。

music_audio独立worker现有AudioOwner支持prepare/activatePrepared/cancelTransition，维护active/prepared/outgoing，交叠仅输出有效时推进，暂停/seek/取消有明确清理，预载revision在授权解析前保留以拒绝迟到请求。前端仍未声明dual-deck能力，尚未连接交接协议和envelope；真实静音双FLAC引擎通过不等于原生UI交叠已通过。


#### 2026-11-16 前端原生双音轨协议

以上阶段30/31的capability=false为历史状态。当前WebMusicAudioCapability调用music_audio_capability，真实worker可初始化才返回available；NativeMusicDecks承接音乐load/control/status/spectrum，旧WebMpvEmbeddedLoad保留WebAudio/native兼容路径，切换时释放旧WebAudio。预载只接受原自有来源授权，准备不改变active；音效与速度成功后才ready，取消/seek/stop拒绝迟到准备。activation在途的传输控制等待提交，成功跟随新owner、失败仍控制原owner；旧会话频谱/控制拒绝。

PlaybackEnvelope.handoff保留目标音量并取消旧fade。PageMusic即使等待期间取消epoch变化，也同步native实际已提交的owner；按load generation/session防旧响应，重算队列并清理旧曲歌词/节拍/元数据。原生本地FLAC提前交接及暂停恢复证据、真实来源和更多格式缺口见迁移报告第三十二阶段；准备就绪目前依赖duration，不承诺所有格式首帧已解码。


#### 2026-11-16 本地文件名的现场合唱顺序

musicCatalogHints（曲库）和guessArtistTitle（播放器歌词查询）共享titleFirstLiveRecording，仅当左侧含括号Live/现场/演唱会且右侧有合作歌手分隔符时采用“歌名 - 歌手”；歧义名称仍沿用歌手优先。内嵌标签/手工/线上元数据保持原优先级。ensureArtistTitle只修复filename或未标来源、且与旧文件名解析完全对应的倒置，不交换用户另改字段或来源身份；曲库既有脏字段保存路径负责持久化。


#### 2026-11-16 歌词菜单与播放元数据身份

MineradioLyricTiming边界阻止默认contextmenu并显式打开自定义菜单；左击仍控制歌词显示，普通/流光选项与校准保留，Esc关闭。原生右键与两种模式直接点击已补验，其他菜单不做全局拦截。

PageMusic补取元数据时，有完整曲库标题和歌手、manual/embedded来源或媒体服务器身份则preserveHints，避免高置信度目录片段覆盖所选自有音乐。fetchMusicMetadata缓存/在途key包含preserveHints及sourceHint；保留身份时仅标题经过NFKC/大小写/标点归一后相同的匹配可补封面，否则不接受该匹配，歌词仍使用原身份和实际时长查询。不改变音频URL/来源或音频时长，不新增外部音源。更多目录匹配质量与历史聆听文本修复另验。


#### 2026-11-16 音乐来源门禁与桥接授权

musicPlaybackSource同时检查原版source及provider/type/tokenfrom/user_id/drive_id，拒绝第三方标记（含现存SDK的wy/kg），metadata_provider仅表示曲库信息来源，不排除自有文件。队列整体/插入、曲库展示、节拍分析和下载规划复用该门禁；musicTrackToDownloadFile本身也只接受可下载自有网盘文件。

音乐桥不再调用media_public_prepare把裸地址变成公开租约。prepareUrl先恢复已选本地授权，再调用music_audio_validate_source；WebAudio在创建Audio前检查，native双deck预载/普通加载也检查。validator与music_audio_load共享owned_music_path：仅main/music窗口；本地须精确mediafile://localhost或Windows http://mediafile.localhost且无账号/端口/query/fragment，再核对窗口资产token；远端须该窗口租约且gateway owns_url。仅尾段token相同的外部URL不算本地授权。legacy异步校验带revision，迟到授权不得取代新歌。通用公开媒体接口保留给原有其他功能，不作为音乐来源授权入口。

来源解析仍沿本地持久授权、media_prepare精确来源/文件、媒体服务器contentGateway和网盘proxyhelper，不改变账号或音源。原生合法本地/云来源新包实屏结果与未验证项见迁移报告阶段36，自动拒绝测试不代替真实账号验收。


#### 2026-11-16 曲库播放转换与可播放投影

PageMusicLibrary.trackToPlaylist保留原记录的source/provider/type/tokenfrom等字段，再应用library_track_id、thumbnail、password等既有转换，禁止在队列门禁前擦掉来源身份。MusicLibraryBrowser以ownedTracks投影用于曲库/专辑/歌手/搜索/添加候选/首页；旧收藏和本地歌单列表也先过滤。playableTotal仅从服务端总数扣除已加载且已识别的不合规条目，不假定未加载分页都合规。所有原记录仍保留于持久曲库与歌单，不通过删数据绕过边界。metadata_provider继续允许记录合法信息补充来源。


#### 2026-11-16 节奏分析只处理完整音频响应

BeatAnalyzer在真实源读取后、创建AudioContext前验证正文非空。HTTP206或带Content-Range的响应必须明确从0覆盖到total-1且正文长度正好total，total须为正安全整数；缺头/未知总长/局部/长度不符均报就地分析失败，不解码、不写cache。完整206和普通200继续沿现有授权头与解码路径，不自动拼接Range、不另取源。读取arrayBuffer完成后再次检查取消，取消不得开始解码。不是对更多格式/真实云206全部通过的声明；对应实屏缺口保留。


#### 2026-11-16 应用WebView读取媒体网关

gateway响应只对应用Origin返回读取CORS与Range/长度暴露头；允许tauri://localhost、Windows http(s)://tauri.localhost，debug另含实际vite 127.0.0.1:1428。预检仅GET/HEAD及range/if-range/content-type，不启用跨域凭据，不向任意Origin反射授权。它不替代URL token/窗口/账号授权，也不改变源凭据或原生mpv读取。真实WMA播放与WebView分析分别验收，见阶段39。

### 2026-11-16：本地音乐双窗口授权

用户通过原生选择器授予的单文件token可由main/music分别恢复持有。media_restore_audio先从LocalMusicFiles恢复持久授权，media_assets仅对同token/同路径合并持有者；拒绝非音乐窗口、临时资源碰撞及路径不匹配。release/close只移除自身持有者，最后持有者释放时删除内存资产，原持久选择记录不删。普通预览仍仅调用窗口持有，网络gateway租约协议不变；不据此声称多窗口音频排他已完整验收。


#### 2026-11-17 音乐窗口交接与Emby实测

PageMusic恢复非零进度前等待同session有时间轴（duration>0且非loading），等待有15秒边界且切歌/销毁即失效。native音频工作线程执行Load时再次核对当前main/music持有权，非owner的迟到加载不得替换现有会话；目标窗口创建/通知前转移owner，失败回滚。保留原grant校验、session控制及外部音源禁用策略。服务器音乐行使用标准button保留原样式和精确server/item/source身份。

本机Emby3首真实播放、跳转/暂停/恢复/切歌和最终包夜曲三次窗口往返通过；不代表Jellyfin/Plex或全格式通过。初次时间轴修正未解决全部重复交接，最终owner修正和安全日志证据详见mineradio-migration阶段50。日志仅阶段/窗口/动作/错误码，不输出地址或凭据。全局热键最终关闭、绑定保留，后台派发未验。


#### 2026-11-17 音乐来源显示与视觉撤销

来源页按当前原生localFolders、已导入本地身份、实际账号名称显示来源，不再以非空drive_id推断阿里云盘。混合曲库、收藏/最近歌单架计数为音乐总数；网盘扫描状态仍区分。只改展示，不重写身份/来源或扩大音源权限。中英文标签回归及新包本地/Emby来源实屏见阶段51。

VisualConsole的宿主slot通过commit(config,label)复用原30条完整配置历史；预设、清爽模式、应用存档和恢复默认因此可撤销至修改前快照。存档格式、预设值和pm.visualFx保持；不能据此声称异步封面取色/舞台视角全部可撤销。回归及原生证据见迁移记录阶段52。


#### 2026-11-17 原版视觉主色

MusicFxConfig.visualTintMode为auto/custom，旧记录缺字段默认auto并保留原颜色。界面选色切custom、恢复默认回auto，均进入完整配置撤销；封面取色应用切custom。普通原版粒子uniform使用custom=0.42/auto=0混色，骷髅收到同一模式和现有可变封面色板，按原factory自动/自定义规则更新。MR2原字段往返保留，不改存档格式或音源权限。材质与原生模式验证边界见音乐迁移阶段53，未宣称所有GPU视觉/原生选色验收通过。


2026-11-17 Mineradio阶段54：普通粒子材质共用原版preset pulse与bass ripple运行工厂；Float纹理随舞台释放，外部触发标记活动以免idle早退；不会调用平台或壁纸。镜头camPunch/原版基线仍未迁完，原生只验选择撤销，未把截图缺粒子标成GPU通过。详见mineradio迁移记录。
2026-11-17 Mineradio阶段55：相机基线提取原defaultOrbitStateForPreset，普通粒子世界单位2.05/Sonic1；切换重置绕转，预设5保留视角并换算单位，异步加载独立更新尺度。45度镜头与歌单架独立布局投影补偿已接线，Raycaster命中回归通过；新包尚未实屏，完整focus/cinema/punch仍缺。
2026-11-17 Mineradio阶段57：转场工厂同时持有并消费原camPunch，提取原updateCamera镜头段驱动相机FOV/横滚/衰减，输入显式为视觉设置及现有radius/roll kick；独立beatCam.punch当前为0，focus与完整原节拍调度待续。真实投影回归通过，新包未实屏；不扩大为完整镜头验收。
2026-11-17 Mineradio阶段58：备用歌名与歌词共用StageLyrics网格/材质/字体配置，替代独立64px文本；宿主按普通2.05/Sonic1单位缩放，歌名仍随场景透视且不使用相机锁定，歌单架保留独立稳定。设置变化释放旧标题网格；fixture通过，最终实屏未验收。
2026-11-17 Mineradio阶段59：舞台命中侧边/舞台/详情后，动态模式按原焦点目标和updateCamera插值推近；静态或控件遮挡不激活，关闭歌单架退出。宿主360度输入与独立歌单架投影保持分离，焦点pulse使用原镜头工厂。队列面板跟拍、原recenter/壁纸snap和完整节拍调度不在本次接线内；新包未实屏，不称完整动态镜头通过。
2026-11-17 Mineradio阶段60：PageMusic两个队列面板根hover传入共享Stage，只有visible/active且hover才启动原queue焦点；立即进入、170ms退出，独立于歌单架static/off。开关与页面退出清理hover。只提取原peek脚本的退出常量，不执行其上传/窗口DOM副作用；fixture通过，主/独立窗口实屏未验收。
2026-11-17 Mineradio阶段61：lyricSize用于歌词和备用标题外组世界缩放，不再只调整固定世界宽平面的纹理字体像素。普通2.05/Sonic1单位同步，偏移先由设置赋值再换算，避免逐帧累乘。真实相机投影fixture通过；新包实屏未验收。
2026-11-17 Mineradio阶段62：已有map使用原版MR/DJ相机事件调度、attack/hold/release、combo与cinema drift，独立punch进入焦点插值和FOV镜头。宿主只提供音频时间/状态及已有map，不读文件、不启动分析；无map实时路径保持既有RealtimeBeatEngine适配。会话/map/模式、seek/resume重对齐，pause清事件并衰减。fixture通过，原生新包未验收。


2026-11-17 Mineradio阶段65：原生showspectrum同一解码支路为48kHz、2×1024线性频率/20fps；FFI与reader有界兼容128/1024点，内部帧由长度推导FFT=2×bins，IPC仍sessionId/sampleRate/bins。RealtimeBeatEngine按真实频率格式计算原Hz频段，禁止固定索引越界污染平滑状态；Sonic同用实际FFT间距。真实440Hz解码和频峰、前端251项及新包播放/暂停通过，不代表完整原版时域检测、全部预设或其他系统通过。分析继续跳过；详见迁移阶段65。


2026-11-17 Mineradio阶段66：原生频谱TTL到期、暂停或无有效WebAudio帧时，舞台重置引擎并覆盖旧beatState，防止旧低频/瞬时事件继续交给视觉消费者。reduced-motion也执行清理；已有map叠加仍独立。RealtimeBeatEngine暂停或dt<=0清justHit，数值衰减保持。挂载过期/恢复/暂停和引擎回归通过，未进行新包实屏验收，见阶段66。


2026-11-17 Mineradio阶段68：标题/歌词透明字形蒙版改用原版mask layout与字距测量/绘制，2048×384起始画布、128栅格字号、原baseline和长文拟合；宿主4096纹理预算/字体配置/纹理所有权保留。UV上下边界与textWorldH使用真实文字高度，不以裁紧画布改变字的世界比例。仅表示本轮排版接线与原生标题有效显示，非全部字体/石印/原行层像素对齐，详见迁移阶段68。


2026-11-17 Mineradio阶段69：MusicFxConfig.lyricFont规范存原13内置键，旧四族字段保留且缺规范键时映射system/sans、serif/song、gothic/hei、mono/mono。MR2直接往返规范键；原12字体按钮统一commit/undo。DOM与舞台标题/歌词使用同一原fontStack/有效字重，原版stone-song强制900。只表示内置字体链路接线与fixture通过，新包实屏、原字体网格样式/加载/自定义上传尚待；不修改其他客户端或启用外部音源。


2026-11-17 Mineradio阶段70：字体按钮使用原版fx-font-grid expanded/data-font，原CSS提取包含四列/active/hover及Gothic/宋体预览字体，不再套用泛用flex按钮。选择仍沿统一配置撤销；source/fixture/build通过，新包实屏未验收，不改变当前播放现场。


2026-11-17 Mineradio阶段71：StageLyricConfig.fontKey显式传递规范字体；仅stone-song按原稳定文字/字号/字重/scale种子生成原噪声和缺口，以destination-out擦除已有透明字形蒙版。标题与多行继承同配置；普通字体不创建噪声scratch canvas，不增加逐帧音频或图像读取。fixture/构建已验证，原生最终石印画面尚未验收。


2026-11-17 Mineradio阶段72：音乐字体随应用本地携带五个原字体家族及原weight/Unicode分区，版本/hash与OFL许可证在font-assets.json和public/assets/@mineradio/fonts；无外部字体站点请求，不扩大CSP。LyricFontLoader按当前字体与最多4096字符请求FontFaceSet.load，去重/已可用跳过/迟到与卸载隔离；成功后fontRevision重建标题和行纹理，后续进度复用，失败仍使用原fallback。源码/fixture/最终dist资产和签名包通过，WKWebView实际加载/离线字体画面仍待验。


2026-11-17 Mineradio阶段73：canvasPresentation只在成功GPU帧后启用，创建/绘制失败或contextlost回退可读DOM、隐藏canvas并清stage-frame采样；上下文恢复且页面/模式允许时重新绘制，成功后回画布。音频状态与来源不变，故障只写固定console标签，不弹全局错误。故障注入/恢复回归与签名构建通过，新回退包未实屏；阶段72字体网格/选择撤销和FLAC暂停已实屏，背景空白实际根因未确认，不能直接称此修正解决该现象。


2026-11-17 Mineradio阶段74：受保护尺寸更新入口resizeStage/drawAfterResize供窗口/观察器/首帧/页面激活/上下文恢复共用，避免resize异常越过draw回退边界；正常绘制不重复setSize。可选临时视觉诊断仅固定阶段/错误类别/编译代码位置，默认关闭，不记录媒体地址或凭据。故障/恢复fixture通过；此前原生空白稍后出现frame-ok，根因未定，不扩大修复声明。


2026-11-17 Mineradio阶段75：自定义歌词字体为单独IndexedDB二进制资产，配置/MR2仅保留合法custom:id；只注册用户选择文件，无远程URL加载。先FontFace解码与事务保存，成功后选用；上限6款/3.6MiB，满时不静默淘汰。删除保留最近一次可恢复记录，损坏/失败不覆盖；两窗口事务更新与BroadcastChannel重新加载、加载代际隔离，舞台和DOM使用同一字体版本/栈。fixture与类型/构建结果见迁移阶段75；原生上传/重启/最终字形未验收，不改变音源与离线分析范围。


2026-11-17 Mineradio阶段76：原生音乐频谱新增可选rms与position，不改变会话所有权/采样请求授权。RMS取同一3×1024实时视频帧中的24位编码，统计来自已有解码分支2400样本/48kHz窗，音效af链保持不变；旧2列128/1024帧仍可无RMS兼容，不能伪造时域输入。UI按帧去重并使用实际采样间隔；有真实RMS时调用原版MR/DJ实时检测并将命中交原camera包络，无数据/暂停清理，WebAudio用真时域RMS。源码与真实解码验收见阶段76，尚未新包实屏/全Sonic辅助或其他系统运行，不启动离线分析。


2026-11-17 Mineradio阶段77：独立原sonicAudio数值监测器消费同一实时FFT/实际格式；实时检测器先读上一监测帧camera辅助，再更新地形详细帧，原生帧去重且过期/暂停/切歌/跳转清理。七配置按原范围与MR2保存，设置撤销保持；频谱面板只在用户打开且可见时读取当前舞台的隔离快照，无额外音频来源/文件读取/离线分析。画图代码和样式复用原版，DOM生命周期与局部错误/重试由Vue负责。参考源码逐帧/组件/真实地形工厂信号链及签名构建通过，仍未新包实屏或Windows/Linux验收；原主循环通用能量/profile适配缺口保留，详见迁移阶段77。


2026-11-17 Mineradio阶段78：真实FFT/RMS经原主循环动态峰值、频带包络与最终预设投影进入材质；原检测命中还必须经过主循环起音/置信度/preview/map覆盖接受门槛，不能raw hit直接排镜头。原Sonic监测使用筛选后的pulse，曲目profile与动态系数仅每个新采样更新一次；重复RAF不累计profile。原唱片转速积分独立于音频瞬时状态重置，暂停能量清零且角度连续。现有map脉冲仍有宿主overlay，精确时序和歌词阳光为剩余差异；无离线分析/额外来源/后端改动。参考、挂载Stage及构建结果见迁移阶段78，新包实屏仍未验收。


2026-11-17 Mineradio阶段79：原实时FFT/RMS主循环增加持续能量/人声/旋律/高频阳光包络，原歌词光照工厂分别消费持续阳光与鼓点并保留原材质渐变/偏移。舞台每帧共享一次beatGlow/highBloom/follow状态，标题与多行消费同一状态；关闭跟随鼓点不会禁用持续阳光。原字形蒙版与透明背景保持；该工厂不拥有场景、音频、歌词请求或星河更新。53份上游快照/313项音乐回归/签名构建通过，新包未实屏。map事件与脉冲精确时序、原版星河与其他宿主适配仍为剩余缺口；不增加音源或启动离线分析，见迁移阶段79。


2026-11-17 Mineradio阶段80：已有map脉冲由原camera工厂的fresh-audio sample hook调度，使用原pulseBeats/kicks而非cameraBeats代替，并在原主循环合并位置进入同帧monitor/energy/profile；按实际audio dt衰减，重复视觉帧不衰减或触发额外map脉冲。镜头与脉冲共用原动态强度/曲目profile/检测锁定，音频接受的live对象不在visual step重复入队。原MR实时锁定、music-tempo和DJ部分图边界保持；宿主识别大于50ms的向后时间跳转，同步清map与独立实时检测器，避免小跳转残留未来锁定。kicks-only图保留兼容，过期/暂停音频不生成map能量。仅消费已有图和真实FFT，不创建分析任务或来源；参考/挂载/类型验证见迁移阶段80，实屏和其他平台尚未验收。


2026-11-17 Mineradio阶段81：歌词本地星河消费当前主行测得尺寸、共享highBloom/beatGlow和同一真实音频/视觉帧；使用原420点attribute与shader/响应。当前Three.js对没有position且drawRange无限的几何会跳过绘制，提取适配显式设有限420绘制范围；未改原shader或引入色块平面。与多行歌词同变换的兄弟group由舞台管理，切离歌词/reduced-motion清透明度并隐藏，返回复用资源，卸载不释放借用的dot纹理。该星河独立于普通背景floatLayer开关，不把两者合并。canonical hex颜色使用已有原亮度提升helper；原字体/蒙版保持。源码/fixture/挂载验证通过，新包实际GPU画面待验，详见迁移阶段81；不增加音源或启动离线分析。


2026-11-17 Mineradio阶段82：有界歌词行的单mesh运动复用原初始化、故障状态机、进度追赶、分层抖动、float/scale/rotation/exit与spark drift；使用同一实时beat/camera/light与stage时钟，不创建音频来源或离线任务。motion先计算jitter和文字变换，原glow follow消费jitter/spark偏移后再逐点drift。原lyricVerticalFloat布尔键默认true，规范配置保存/撤销及MR2往返不改变原索引；关闭只取消原上下/呼吸振幅，不隐式关闭故障或进度。离场从新age零点开始，实际mask行高确定世界步长。多行窗口/透明度与根组相机/骷髅锚点仍为宿主适配，原字词时间戳尚未进入当前LyricLine；不能以数值fixture宣称真实逐字歌词或全布局完成。类型/参考/挂载回归见迁移阶段82，新包实屏和其他系统未验。


2026-11-17 Mineradio阶段83：根组布局独立于当前相机所有权。原camera basis/fit/tilt/snap/缓动、歌单避让和真实skull mouth锚点在原单位中执行，输入pose/矩阵复制，输出转回宿主worldScale；相邻帧先还原上帧单位后插值。渲染顺序为实际相机/固定歌单→根组布局→单mesh运动/星河，歌词绑定不再改相机lookAt，不与SceneOrbit形成追逐反馈。频谱标题独立未锁定布局，与歌单固定投影分离；新增glyph UV union度量含可见退役行，排除透明mask canvas padding。原壁纸专用布局代码不进入可执行工厂；普通preset5不带壁纸特例。源码与挂载验证通过，实际GPU/手势及其他系统待验；原resident多行布局/全局alpha与字词时间戳仍不完整，见迁移阶段83。


2026-11-17 Mineradio阶段84：有界anchor和字形shader消费原共享轨道phase、位置/景深/alpha/viewport数值段；主句和翻译使用原独立步长及锚点，时间跳变重置phase，预览保留显示窗口。ready是实际CPU mask/material状态，不声称GPU上传完成。隐藏祖先从bounds与hitTest排除，clear清活动材质；原logicalWidth/2048比例进入平面宽度。lyricLiveViewportFit默认true，系统“歌词实时边界”沿原索引保存/MR2往返，关闭停止逐行projection。原共享段落motion、同父readability/glow层、高清/上传预算/避光仍待owner迁移。回归/签名包见阶段84，新包未实屏，不增加音源或离线分析。


### 阶段85（2026-11-17）：共享歌词段落与同级光效层

- StageLyricRows 采用一个 lyric-paragraph，下面分置字形组与 readability/glow 组。原 motion/glitch/progress 每帧只执行一次；相邻切行保留段落时钟、种子与预览锁，单行字形不再独立浮动。频谱标题仍走独立 StageLyrics owner。
- 行 owner 仅分配字形、可读性与光晕；不再逐行创建 sun/sparks。共享粒子直接提取原 13-lyrics-mesh-build 的 132 点分布、shader、uPixel 和材质，借用共享 dot 纹理。clear/dispose 撤下重挂载的三个 mesh 并释放私有几何/材质/字形纹理，dot 在资源 owner 销毁时释放。
- 原 row 数值工厂增加 readability/glow 的位置、scale、顺序、alpha、翻译聚焦与窗口重入揭示时序；原 currentLineGlow 公式直接提取。真实字形 mesh 同时用于轨道与视口投影，不再用包裹完整 StageLyrics 的 anchor。CPU material/texture ready 仍不声称 GPU 上传预算已迁移。
- 新增完整原源码 160 帧 peer-layer 对照，涵盖主句/翻译切换、预览和光效退场；挂载回归验证共享段落不因切行重置、132 点单 owner、重挂载资源清理。原五模式轨道与标题回归保留。74 文件359项音乐测试、typecheck、62份来源记录/480字体许可证校验通过，日志 /tmp/mineradio-stage85-suite.log、types2.log、upstream.log；此前失败与修正见根 LESSONS。
- 原 GPU 上传/预热预算、高清纹理选择、亮背景适应与原始光晕/可读性栅格精确还原、真实字词时间戳输入尚待。当前工厂明确固定无亮背景适应，不以无操作 GPU 调度器冒充实现。原生操控工具未提供，未启动新包或操作用户窗口，最终 GPU/物理手势/热键/其他系统仍未验。旧 A 样本失败继续保留。
- 仅 Tauri 音乐渲染实现变化；Electron、Mineradio 参考及其他客户端未修改。自有来源门禁保持，无第三方音源或离线分析；goal active，M9 未开始，不提交/推送/发布。开发包构建结果另记。

阶段85开发包补记（2026-11-18）：/tmp/mineradio-stage85-build.log退出0，个人非商业视觉开启、诊断关闭，BoxPlayer Dev.app 336.35MiB。沙盒内签名校验返回CSSMERR_TP_NOT_TRUSTED；系统证书环境codesign --verify --deep --strict退出0，见/tmp/mineradio-stage85-signature-system.log。最终dist480份字体/许可证hash一致。未启动新包或操作当前实例，新包实屏仍待；未公证或发布。


### 阶段86（2026-11-18）：原版多行歌词光效纹理与背面材质

- 新增 vendor-mineradio-lyric-textures.mjs 与 lyric-textures-upstream，直接提取原 10-lyrics-mask-textures 的4阶段readability描边、12阶段glow模糊/径向绘制、边缘alpha、采样及光晕栅格预算；原12的背面可读ShaderMaterial与row glow几何也直接复用。字体绘制/测量沿现有原版letter-spacing helper，新增stroke/measureText端口；主句与翻译保留不同描边/光晕权重。
- 仅多行 row owner 改用这些材质/纹理。字形继续先可读，待CPU纹理构建完成才置入对应uMap；StageLyricRows按当前主行、距离优先，每个update最多推进一个原始绘制phase。原renderer的实际canvas像素宽、maxTextureSize、WebGL2和anisotropy用于预算/采样；硬件profile在未提供时采用原默认，不伪造硬件检测。
- 这是原cooperative raster阶段的宿主接线，不是原GPU上传/质量调度器：没有把CPU完成当成GPU上传；原prewarm/upload/高清纹理池仍待。频谱歌名独立StageLyrics的旧静态glow/readability纹理路径仍保留，不能将本阶段扩大为全部文字纹理完成。亮背景适应与真实字词时间戳输入仍待。
- clear/rebuild取消未完成canvas，完成后纹理由行owner释放；已完成但尚未提交的纹理在后续几何创建失败时也释放，不释放借用dot/sun。采样不重建进度字形，不增加网络、媒体来源、离线分析或音频会话。
- 六种profile×主句/翻译组合逐阶段与原源码Canvas2D指令、metadata、采样及几何对照；另测未完成map不可见、4/16阶段提交、取消及完成后未提交故障清理。75文件368项音乐回归、typecheck、65份来源记录/480字体许可证校验通过。日志 /tmp/mineradio-stage86-suite-final.log、types-final3.log、upstream-final.log；失败与修正见根LESSONS。
- 本阶段未操作当前用户窗口，原生操控工具未提供；新包实屏、物理360/缩放、口部GPU、背景热键、性能与Windows/Linux仍未验。旧A样本失败保留，M9未开始，goal active，不提交/推送/发布。开发包结果另记。

阶段86开发包补记（2026-11-18）：/tmp/mineradio-stage86-build.log退出0，普通个人视觉包336.37MiB，诊断关闭、个人非商业视觉开启。系统证书环境codesign --verify --deep --strict退出0，/tmp/mineradio-stage86-signature.log；最终dist480份字体/许可证hash一致。构建后无产品源码变化。没有启动新包或操作用户窗口，新包实屏未验收；未公证或发布。


### 阶段87（2026-11-18）：原版逐帧上传预约与 renderer 确认门禁

- 原row工厂增加源12的上传预算reset/consume数值、候选优先级、窗口重入、透明预热、初始原文/翻译全部就绪后递归揭示。主行、当前翻译、可见上下文与readability/glow共用每帧一次预约；原quality候选/提交分支暂不进入该工厂，未使用无操作质量调度器冒充实现。全局window诊断写入改为owner局部uploadStats。
- CPU glyph/readability/glow ready与render*Uploaded明确分离。StageLyrics资源owner使用实际renderer.initTexture，观察THREE.Texture.onUpdate后记录当前texture.version；已确认同版本可复用，未确认或context lost不提升标志。保留原回调及this绑定，异常也恢复回调。这里确认renderer上传调用链，不是GPU fence完成或原生像素验收。
- MusicImmersiveStage context-lost同时撤销活动及退役行的上传/可见标志，恢复时按同一预算重新放行，保留glyph map和原轨道/播放状态。每个真实尝试都先消耗一次预算，即使未得到确认也不会同帧无界重试。
- 原五显示模式数值对照保留；新增90帧原完整row函数+原预算对照、未确认持续隐藏、版本变更/回调绑定/异常、context loss活动与退役owner测试。挂载fixture明确提供模拟GPU确认，帧时间与performance.now同步，不能将其当实际GPU结果。75文件373项音乐回归、typecheck、65份来源记录/480字体校验通过：/tmp/mineradio-stage87-suite.log、types.log、upstream.log；相关order.log、gpu.log、corridor-clock.log。
- 远距预览最初失败来自测试只推进dt而墙钟未推进，不能声称真实GPU发生同样空白；另外按行重建不应重置整段初始揭示的草稿已移除。错误与修正记根LESSONS。
- 高清纹理池的预算/闲时构建/原子替换、歌词清晰度与上下句高清控件仍待接线；亮背景、频谱标题静态纹理、真实字词输入、最终实屏及物理交互/性能/Windows/Linux/旧A样本问题保留。未操作用户窗口，无额外音源或离线分析；goal active，M9未开始，不提交/推送/发布。构建结果另记。

阶段87开发包补记（2026-11-18）：/tmp/mineradio-stage87-build.log退出0，普通个人视觉包336.37MiB，诊断关闭、个人非商业视觉开启。系统证书环境codesign --verify --deep --strict退出0，/tmp/mineradio-stage87-signature.log；最终dist480份字体/许可证hash一致。构建后仅文档更新，产品源码未变；没有启动新包或操作当前用户窗口，新包GPU与实屏未验收。未公证或发布。


### 阶段88（2026-11-18）：原版高清歌词纹理池与1×–4×控件

- 新增lyric-quality-upstream工厂，直接提取原12的字节/行数选择、闲时队列、代际隔离、过渡fallback、清理和原子替换。时钟、输入/预览、idle/timeout、真实renderer上传和逐行字体绘制为显式宿主端口；诊断留在owner局部对象。commit先得到上传确认再换map，与原文/翻译/光效共用阶段87的每帧一次预算，不另开无界上传路径。
- 原10的基础行压缩、logical布局保留、1×–4×高清target/字节预算与高清重绘已提取；原石印seed/erosion由既有字体工厂共享。压缩只减少栅格，不二次缩小world geometry；高清map不覆盖基础map的布局元数据。逐行owner保留baseLineTexture，释放质量层时恢复基础map，撤销旧任务/释放pending后再销毁字形。退役行保留已提交fallback至原exit间隔，随后由owner回收。
- 规范配置新增原lyricTextureClarity与lyricContextHighQuality，兼容旧1.25→2、1.5→4；原“歌词纹理清晰度”四按钮、标清/高清/超清/极致标签、title、fx-seg CSS直接取源。原“上下句高清纹理”在系统性能分组。控件沿同一commit/undo链，JSON/MR2往返，213原索引不变，不重置已有设置。
- 100帧完整原池选择/队列/代际/tier过渡对照；普通/石印压缩与高清Canvas指令、target/预算/metadata对照；挂载验证真实逐行raster→模拟renderer确认→map提交，4×→2×旧图保留、几何/进度边界不变、上下句高清关闭只保留当前主句和译文；另测未确认不换图、预览延后、stale owner取消、共享预算的deferred commit及清理。译文基础与高清石印使用同一seed单独回归。
- 最终76文件383项音乐回归、typecheck、68份来源记录及480字体/许可证校验通过。/tmp/mineradio-stage88-suite-final.log、types-final3.log、upstream.log、pool.log、owned-hd.log、stone-seed.log；此前失败与修正见根LESSONS。build.log退出0，普通个人视觉包336.37MiB，诊断关闭、个人非商业视觉开启；系统证书环境codesign --verify --deep --strict退出0，signature.log，最终dist480字体/许可证hash一致。构建后仅追加seed测试和文档，产品源码未变。
- 尚未原生实屏/真实GPU显存与性能验收；source target bytes是原估算而非驱动实测。未提供硬件profile时沿原默认档，不把其称为自动硬件检测。亮背景适应、频谱歌名独立静态纹理、真实字词时间戳输入、最终全部页面/按钮/预设字形、360物理操作/后台热键/口部GPU、Windows/Linux及旧A样本失败仍待。未启动新包或操作用户现场；离线分析跳过，goal active，M9未开始，不提交/推送/发布。


### 阶段89（2026-11-18）：原版歌词及封面亮底避光链

- 原12的lyricBackgroundAdaptStrengthValue、lyricBackdropAdaptActive、lyricReadabilityColorForBrightBackdrop及readability颜色/alpha增强、glow压光直接进入row工厂。颜色缓存为舞台owner持有，保持原共享状态寿命；不可变配置替换重建工厂后，关闭避光仍会恢复原白色描边，而不保留旧暗色。
- 原07-fx/04-preset-grid-uniforms的uBackdropAdapt赋值块按AST提取为共享强度函数，替换宿主固定.72。普通封面、溢光、背面和轮廓粒子沿既有syncCoverMaterial消费；Skull/Sonic/背景漂浮使用各自原shader且没有该uniform，不增加虚构避光分支。
- lyricBackgroundAdapt默认.72、lyricBackdropAdapt/coverBackdropAdapt默认true，采用原“亮底避光”“全局歌词避光”“封面粒子避光”标签和范围；颜色与光效及系统性能分组按原console-workspace映射。三字段进入规范保存、JSON/MR2和既有undo，不改213原索引。歌词和封面开关独立，强度共用原配置；不是新增帧缓冲背景采样或背景色块。
- 原完整row数值/peer对照扩展160帧强度0/.35/.72/1及关闭切换，逐帧RGB/alpha/位置与源相同；不可变设置重建后白色恢复且map不变。实际挂载Stage的封面uniform随独立开关0↔.34，控件/撤销和MR2回归通过。76文件387项音乐测试、typecheck、69份来源记录及480字体/许可证校验通过：/tmp/mineradio-stage89-suite.log、types.log、upstream.log；colors.log、bindings.log及focused.log保留相关专项证据。开发包结果另记。
- 亮底适应这里只指已接入原数值和shader端口，不是原生GPU/可读性实屏验收。频谱歌名独立静态光效纹理、真实字词时间戳、最终全部页面/按钮/预设字形、360物理操作/后台热键/口部GPU、显存/性能、Windows/Linux及旧A样本问题继续待验。未操作用户窗口，离线分析跳过，goal active，M9未开始，不提交/推送/发布。

阶段89开发包补记（2026-11-18）：/tmp/mineradio-stage89-build.log退出0，普通个人视觉包336.37MiB，诊断关闭、个人非商业视觉开启；系统证书环境codesign --verify --deep --strict退出0，/tmp/mineradio-stage89-signature.log。最终dist480字体/许可证hash一致。构建后仅文档更新，产品源码未变；没有启动新包或操作用户窗口，原生GPU/实屏仍未验收，未公证或发布。


2026-11-18 阶段90：舞台回退歌名使用与歌词相同的原版row图层，单条无时间轴数据不启用track滚动；展示模式/动效保留。歌名layout继续不锁镜头并独立旋转，歌单架固定投影；隐藏时取消标题质量任务并释放纹理。标题接入renderer和context失效恢复。自动388项通过，原生GPU与实屏未验收，详见迁移阶段90。


2026-11-18 阶段91：已有歌词原文若为明确YRC逐字行，parseLrc保留原词时间/字符范围/行时长，offset同时调整行词，双语分组继续保留。舞台以原字宽测量和原进度函数高亮，native行关闭整句追赶；普通行保持原行为。数据仅来自既有元数据/用户原文链，无新歌曲API或音频来源。391项音乐回归通过；真实歌曲逐字数据与GPU实屏未验收，增强LRC尖括号格式仍只清理标签。

2026-11-18 阶段92：YRC行先整段解析，再与普通时间行合并，保留原下一行推断时长及逐字数据；同时间同句去重优先保留native行。392项音乐回归、类型/来源检查通过，原生实屏仍待。

### 2026-11-20 通用播放设置

Tauri 设置页新增播放器、视频、音频、字幕、快捷键及弹幕入口，保留原播放器会话控制与默认值。原生 `settings.rs` 的 `playbackPreferences` 使用向后兼容默认和嵌套局部 patch；`player/preferences.rs` 在文件边界应用硬解、语言和起播/片尾策略，快进快退每次读取最新配置。字体、字幕位置和音字幕延迟的已变更全局项可向活跃播放会话同步，轮询不能覆盖用户会话调整。控件隐藏/标题/紧凑模式由播放器窗口消费。

快捷键保留旧默认，严格读取保存和冲突检查；读失败不能用默认覆盖旧配置。弹幕继续使用原屏蔽词键。元数据语言独立于界面/音轨/字幕语言，目录刮削和元数据请求读取统一配置。平台/引擎专属设置不迁移。具体范围及验证见 [设置对齐记录](../tauri-migration/settings-macos-parity-2026-11-20.md)。

播放面板中已确认的音字幕延迟和主字幕位置属于当前文件，会保留到该文件结束或对应全局设置变化。同一播放会话切换文件时，旧文件迟到的控制回复不会写回新文件的面板。播放设置快捷键可以打开和关闭面板，主字幕快捷键跳过已选副字幕。

### 2026-12-08 连续快进与快退

播放线程用最近一次已接受的拖动、章节跳转或步进目标累加短时间内的步进操作，按每次操作分别限制在片头和已知片尾之间。libmpv 延后执行精确定位时，上一跳的恢复事件可先到达。线程在 350 毫秒内保留最后的目标，原生引擎仍在定位时继续保留，空闲后恢复读取引擎当前位置。换集、画质流切换和断流重载会清除旧的目标。对外进度与续播依旧沿用播放器的进度采样。

## 网盘文件直播放进度

原生网盘文件队列使用本机 SQLite 独立的文件续播记录，按账号和文件 ID 写入断点和时长。首页「继续观看」读取当前来源的记录，并通过原生来源队列重新解析取流。媒体库队列仍读取原播放进度，完成的直播放文件从续播列表移除。

### Windows 原生视频输出

Windows 播放窗口读取 Win32 HWND，按 Soia baec808 的常规窗口模式（mode 1）初始化渲染器。播放器线程持有渲染器，沿用 Linux 的尺寸更新和关闭顺序。Windows QA 的 NSIS 包从同一 FengZeng/mpv v0.41.0-r20 归档打包 libmpv、libsoia_utils 及依赖。真实 GPU、出画和宿主窗口叠层需 Windows 桌面验收。

Windows 播放窗口标题栏通过 Tauri 原生窗口切换最大化或还原，并按原生状态更新图标。最大化保留系统工作区，播放器全屏仍使用单独的控制。

## 2026-12-04 Jellyfin 片头和片尾分段

桌面播放器按当前播放会话、来源账号和协商得到的媒体源 ID 异步读取 MediaSegments。在有效的片头或片尾区间内显示跳过按钮，点击后沿用当前会话的绝对定位命令。切集、切版本或关闭窗口取消旧请求；原有固定秒数设置继续由播放内核处理。缺少分段或读取失败时播放正常继续。

Jellyfin 有效的 `Recap` 区间显示「跳过前情提要」，通过同一个播放会话定位到该段结束处。

Plex 的片头与片尾从当前来源账号读取，单版本单分片且身份匹配时提供跳过按钮。每次跳到当前段落的结束处，保留中间或之后的场景。

Emby 在当前播放版本的配对片头和前情章节内提供跳过按钮。只有一个匹配版本时才读取条目级章节。缺少终点的片尾标记不能用于跳转。

媒体深链使用 `boxplayer://media?sourceId=<本机来源ID>&itemId=<媒体ID>`，默认打开已保存来源的详情，`autoplay=1` 可播放已确认的视频，`title` 用于条目不存在时的来源内搜索。macOS 系统文件关联发送的本地 `file://` URI 会解码为文件路径，与重复送达的命令行路径合并为一次打开请求。

「打开文件」及系统文件关联支持 UTF-8 M3U/M3U8 本地影视清单。相对路径只解析到清单所在目录或其子目录，视频顺序和 `EXTINF` 标题按清单建立普通播放队列。续播与外挂字幕使用原视频路径对应的身份。带 HLS 标签的清单交由原串流入口处理。

## 2026-12-04 媒体服务器播放链接

Tauri 主窗口领取 `boxplayer://media?sourceId=<已保存来源ID>&itemId=<服务器媒体ID>` 时打开所属服务器的媒体详情。可加 `autoplay=1` 播放已经确认属于该账号的单个视频。条目明确不存在时，`title` 可用于进入该服务器的搜索结果页，由用户选择。账号鉴权和网络错误按错误处理，链接不会成为媒体地址或凭据来源。主窗口完成播放器事件监听后即可从原生队列按顺序领取文件和链接。文件恢复、目录加载和会员刷新可继续在后台进行。事件用于唤醒队列，同一请求只被领取一次。

## 2026-12-04 Jellyfin 拖动预览

桌面播放器只用所选媒体版本的 Trickplay 网格绘制当前拖动位置，结束拖动、切集或切换版本时清除旧预览。图块通过账号绑定的现有服务器图片网关获取；没有有效网格或图块时保留时间与进度控制。

## 2026-12-04 TheIntroDB 直连

播放器设置中的「查询 TheIntroDB 社区片段」默认关闭。开启后，当前 Jellyfin、Emby、Plex 版本在没有服务器分段时可用社区数据提供手动跳过按钮。Rust 命令独立读取开关和固定 HTTPS 服务，网页层只传公开媒体标识、片长和集序。

请求只发送公开 TVDB 标识、片长和剧集编号。匹配时排除无片长的提交组，所选版本与返回组片长相差超过 30 秒时忽略结果。没有结束时间或超出片长的区间不会用于跳过，片尾之间或之后的画面仍可观看。

## 2026-12-04 远程影视 M3U

主窗口侧栏的「播放网址」使用原生播放器打开直接视频或 HTTP(S) 影视清单。清单中的条目沿用原地址对应的播放进度身份。 相对地址以清单最终响应地址为基准，保留清单顺序、标题和媒体查询参数。HLS 清单仍作为一条串流播放。远程清单不带已保存媒体来源的凭据。

## 2026-12-04 挂载文件源清单与 Plex 文本字幕

SMB、NFS、FTP、WebDAV 和 AList 的文件页可打开 UTF-8 M3U/M3U8。原生端最多读取 1 MiB 并解析 500 条相对视频引用。文件页通过同一来源的目录结果逐级核对实际 ID，队列按清单顺序播放，按真实文件名匹配同目录字幕。绝对地址、上级路径和嵌套清单忽略，目录上限为 64 个。挂载 HLS 显示串流地址提示。页面切换后的清单解析不启动旧队列。

同一文件页可将当前目录的 M3U/M3U8 显式导入为设备本地列表。保存视频与字幕的真实来源身份、顺序和显示标题。对相同清单重新导入更新对应列表，移除仅作用于保存的副本。重新打开无需原清单，播放器以该来源的现有权限解析队列。切换目录会关闭操作界面，已退出的导入请求不会回写。

字幕设置提供「Plex 转码使用独立文本字幕」，默认关闭。选中已知普通文本轨道时可向 Plex 请求 HLS 分段字幕，切换转码流时让 mpv 重新选择流里的字幕。ASS、图片字幕及未知格式继续烧录。关闭当前服务器字幕会明确请求不输出字幕。协议测试使用本机模拟 Plex 响应。

## 2026-12-04 自建库社区片段

已刮削本地和网盘文件可通过「查询 TheIntroDB 社区片段」显示跳过按钮。电影使用明确的电影 NFO TVDB 标识。剧集使用系列 NFO 标识或刮削返回的 `external_ids.tvdb_id`。已经入库的剧集可通过媒体库刷新元数据补齐 TMDB 提供的映射。原生端以当前来源 ID 与文件 ID 核对目录身份，使用播放器实际片长。识别为多集的文件不发起查询。
## 2026-12-04 播放信息面板

桌面播放信息面板打开后，每秒从当前 mpv 会话读取源帧率、视频包码率、当前硬解状态、解码和渲染丢帧以及音画偏差。切换媒体时丢弃此前尚未返回的采样，关闭面板后停止采样。当前内核未提供的指标留空。视频编解码名称读当前视频轨。

## 2026-12-04 本地和网址 M3U 独立保存

已添加的本地来源在目录工具栏和来源管理页共用 M3U 管理入口。原生层把清单和媒体限定在授权目录中，存储层按本地来源 ID 保存相对路径、顺序及显示标题。重开通过目录播放队列重新核对来源、视频和同目录字幕。

「播放网址」弹窗可打开清单管理，显式导入普通 HTTP(S) M3U/M3U8。重开使用原生公共网址队列，保存的媒体查询参数随地址传递，无需重新获取原清单。HLS 清单提示使用原串流地址。NAS 列表保留原有存储键。

## 2026-12-06 播放窗口状态更新

播放窗口同时接收原生状态事件及定期读取。序列号没有递增时保持当前快照，定期读取与操作后的读取共用一个在途请求。窗口关闭后忽略迟到回调，换片或执行新操作后忽略上一操作的错误反馈。

## 2026-12-13 跳过片头/前情/片尾方案 A1 与有进度续播三档策略

- **跳过设置（方案 A1）**：播放设置新增 `introSkipMode`、`recapSkipMode`、`outroSkipMode` 三档（`off` / `button` / `auto`，默认 `button`），收拢 TheIntroDB 社区片段与默认固定片头/片尾时长兜底。固定时长兜底仅在分段加载结束且无对应精准分段时生效。
- **TheIntroDB 剧集回退与开放式片尾**：Jellyfin / Emby / Plex 与自建库剧集缺失 TVDB ID 时按优先级回退 `tmdb_id` → `imdb_id`；`credits` 中 `end_ms == null` 映射为 `isToEnd: true` 的片尾分段（按钮或自动跳过时切下一集，无下一集时定位至片尾结束），保留带明确 `end_ms` 的片尾彩蛋分段。
- **有进度续播**：新增 `resumeMode`（`auto` / `ask` / `fromBeginning`，默认 `auto`）与快照字段 `resumedFrom`。`auto` 自动续播时左下角显示 4 秒轻量胶囊「已定位至 mm:ss | 从头播放」；`ask` 存在有效历史进度（≥5s）时暂停并弹出继续/从头选择卡；`fromBeginning` 始终从 0 开始且不影响片头跳过。

## macOS 杜比直通（2026-12-15）

在 `tauri-app` 执行 `bash scripts/prepare-macos-release-runtime.sh <独立空目录>`，再把 `BOXPLAYER_MPV_RUNTIME` 指向该目录启动开发版。脚本在 mpv 0.41 的窗口嵌入补丁后应用 CoreAudio 补丁。正式发布时，两台自有 Mac 分别根据架构、编译依赖和补丁指纹恢复缓存或重建。打包前和成品验证时都检查 CoreAudio 属性，不再维护资产编号。旧库缺少 `coreaudio-dolby-formats` 属性，隐藏开关并使用 PCM。

音频设置页查询默认输出，每次打开视频重新检测。开关默认关闭。只向声明匹配压缩格式的 HDMI 或 DisplayPort 设备尝试独占输出。E-AC-3 使用 192 kHz 双声道载波，TrueHD 使用 768 kHz 双声道 MAT 载波。设备格式标识属于非公开实现，系统版本和硬件可能影响可用性。能力列表不能证明接收端正在解码 Atmos。

在 `src-tauri` 设置 `BOXPLAYER_DOLBY_SAMPLE` 为单音轨 E-AC-3 JOC 或 TrueHD 文件路径，运行 `cargo test --lib libmpv_dolby -- --ignored --nocapture --test-threads=1`。此测试检查属性、模拟输出和 PCM 恢复。实体验收需先调低接收端音量，连接兼容设备并选为默认输出，打开直通后重新播放。核对 `current-ao=coreaudio_exclusive`、`audio-out-params/format=spdif-eac3` 或 `spdif-truehd`、播放时间推进及接收端输入信号。Atmos 音轨还需接收端确认 Atmos。切回扬声器验证 PCM 和设备独占释放。

## Sentry 播放诊断（2026-12-19）

开启后，同一次尝试在本机汇集为一个事件，失败直报 Sentry playback，恢复按 UUID 首字节小于 13 采样，中断不发送。重试保持原事件编号。查询时去掉诊断 UUID 的连字符。禁止包含标题、路径、URL、请求凭据或响应正文。保留 libmpv 原始错误码、播放位置、缓冲状态、可用的音视频编码及分辨率。

## 2026-12-22 视频硬盘缓存

视频设置的硬盘缓存默认关闭，下次打开网络媒体时应用。libmpv 管理临时缓存文件，长视频可能占用较多空间，不提供跨会话复用。仅在 demuxer-cache-state 的 file-cache-bytes 为正时，将 seekable-ranges 排序合并后通过 cachedRanges 送到播放器。青色标记表示磁盘缓存模式下内核可回放的区间，灰色表示常规缓冲。macOS 捆绑运行库已验证临时文件和预读，其他平台及窗口实屏待验收。

## 2026-12-27 阿里云盘播放地址被拒绝

根媒体请求收到 401 或 403 时，原生网关在已有的一次换链流程中向前端附加 `accessDenied`。未携带该字段的请求、普通队列解析、HLS 子请求、转码档位保持原有选择。阿里云盘同时返回 CDN 和原始地址时，首次仍使用 CDN，拒绝后优先选本次响应中不含账号密码的 HTTPS 原始地址。不会把旧链接或凭据加入事件。保留文件、来源和账号一致性检查、撤销与范围请求。诊断 `last_auth_refresh` 中的 `origin_changed` 代表协议、主机或有效端口变化，`url_changed` 代表同源地址变化。

## 2026-12-27 HLS 错误定位

播放诊断的 `last_http_status`、响应类型和耗时来自最近一次根请求。失败时的 `http_status_source` 区分根请求、HLS 子清单、分片、密钥、初始化段、未确定类型的子请求与 mpv 日志。HLS 子请求角色依据清单指令识别，链接和标识留在本地。

同一网关资源上，`first_upstream_status` 和 `first_upstream_role` 保留网关完成内部重试后首次观察到的上游 4xx 或 5xx。并发成功和后续失败不会覆盖这对字段。它们只作为排查线索，原有故障分组和重试策略保持不变。切换清晰度失败或超时时，取候选流的网关记录、播放方式和本次切换耗时。

## 2026-12-28 播放响应识别与 Windows 视频运行库

根媒体流从零偏移开始时，网关在转发过程中跨数据块检查前 64 字节，识别拆开的文件签名和带前导注释的 HTML。诊断只保留固定分类，不记录正文或链接，不额外请求。格式错误时，提示区分响应头标注为网页与正文已识别为网页。

Windows 内置视频播放器优先选择同时包含 `libmpv-2.dll` 和 `libsoia_utils.dll` 的自定义目录。自定义目录缺少组件且安装包运行库完整时，整套回退到安装目录。纯音频与缩略图仍只检查 libmpv。

## 2026-12-28 桌面播放诊断 v2

Windows 和 Linux 的播放器使用当前队列项的原生会话 UUID 作为 `playback_session_id`，与 `play_quality.attempt_id` 一致。自动换链、ISO 读取方式切换、HLS 重开和清晰度回退保持同一会话。用户选择下一项或重新发起播放时创建新会话。每次故障沿用独立的 `diagnostic_id`，上传重试不重新编号。原队列缺少会话编号时保留未知。

生产指纹依次为 `playback`、`v2`、设备、结果、来源、提供方或 `none`、根故障引擎、阶段、细分步骤和原因。验证事件使用 `playback-verification` 前缀。标签包含 `playback_schema=2` 和 `failure_step`。会话编号、诊断编号、时刻和时长都不参与分组。时间线保留取源、打开、已观察到的播放重启、首次错误、各次回退和终态。mpv 的播放重启信号不证明物理屏幕已经出图。

`root_request` 仅描述最近根响应对应的请求。路由、跨域情况、UA 模式和 `access_mode` 为固定分类。凭据位置只表示观察到相应头或查询项，不验证凭据。换链前后保留 HTTP 状态、路由、`link_refresh_result` 和签名过期时间分类。仅对含签名及唯一十位秒级过期值的地址与本机时钟比较，不验证签名，不推定 403 原因。未得到重试响应时不推测重试状态。旧队列中的 `last_auth_refresh` 和 `auth` 仅读取固定枚举。原上报标签 `last_auth_refresh` 保持兼容。

解码和渲染丢帧、音画偏差、缓存时长来自错误或恢复时可读的 mpv 属性。缓存等待次数和最长已观察时长复用播放器的 `paused-for-cache` 采样，不识别其他卡顿。诊断不改变播放、网络请求或重试策略。

隐私设置只提供「匿名数据上报」开关，统一控制自动播放诊断、网络诊断和基本使用统计。播放器与设置不显示诊断编号、失败列表或手动上报入口。诊断文件只保存开关与待发队列，打开旧文件时移除展示记录和最近编号，保留用户选择及已开启时的待发事件。关闭后取消发送、清空队列，重新开启也不接收关闭前的迟到回调。

`playback_diagnostics::verification` 使用本机 HTTP 回环和模拟播放器观察值验证事件队列及序列化。设置 `BOXPLAYER_VERIFICATION_DIR` 指向现有测试目录可导出每个场景的独立 envelope，测试自身不发送。模拟设备标签不代表在目标系统完成了原生播放验收。

## 2026-12-29 播放失败口径与公开播放网址

`bp_play_quality` 使用原生会话 UUID 作为 `attempt_id`。打开播放窗口前的取源失败写入 `source_failed`，原生开流失败写入 `player_failed`。播放器收到播放重启信号且实际进度向前时可记为 `success`。仅恢复了非零续播位置不足以判定成功。原生层在发布错误快照前按真实故障写入终态，旧快照仍可通过前端兜底。最近 256 个终态编号仅保存在进程内，同一尝试的后续错误保留诊断，不重复统计。取消和播放限制不计为失败。

质量事件与播放诊断的 `failure_scope` 使用同一分类。成功或恢复为 `none`。仅缺失播放器组件、运行库加载失败或内部身份错误等直接证据计入 `client`。明确鉴权失败为 `auth`，上游拒绝或服务故障为 `upstream`，已确认资源不存在或正文是网页、JSON、空内容为 `resource`，网络故障或超时为 `network`。只有日志提示、通用输入或解码错误时记作 `unknown`。本地共享代理 502 须有底层协议证据才能细分。分类不加入指纹。统计总失败仍使用全部失败结果，客户端失败率只在带有效分类的质量终态中计算。旧版积压的质量事件保留原字段。

公开播放网址从实际字节识别 MP4 文件头，网关按本次根响应重新确认后转发完整媒体，保留后续范围请求。清单导入、账号认证流和密封的 HLS 子请求不使用该分流。远程队列仍限制 1 MiB。超过该大小且具有 HLS 标记、能由网关识别的串流保留原地址，由网关按原有清单上限和子请求重写规则处理。可选字幕在加载时独立校验身份，失败不影响主视频，主视频仍须通过原来的身份检查。

普通远程 `.m3u` 的播放和导入读取 HTTP `Content-Type`。显式声明 GBK、GB18030、GB2312 或 CP936 时，用 `encoding_rs` 的 GB18030 解码器严格解码，避免把同样符合 UTF-8 的中文字节读成其他字符。UTF-8 BOM 优先。原始或重定向后的 `.m3u8`、带 HLS 标签的内容、无上述声明的普通清单以及本地和挂载清单仍要求 UTF-8。字符集参数使用已有的 `mime` 库解析。

关闭匿名上报会使已取出的统计批次失效并取消正在等待的发送与退避。重新开启后，只处理新一代队列。已被远端接收的请求不能撤回。换链时仅保留来源 API 明确返回的 HTTP 状态，标记为 `source_api`，诊断不使用错误文案推断状态，也不把本地代理的 502 当成来源拒绝。
