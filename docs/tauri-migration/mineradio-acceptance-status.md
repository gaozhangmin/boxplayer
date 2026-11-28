# Mineradio 迁移验收状态（更新至2026-11-18）

2026-11-18 用户实体测试反馈：后台按键未能继续播放。测试时全局热键开关和播放/暂停绑定的实际注册状态尚未确认，本次记录为未通过。入口为音乐播放器 → 视觉控制台 → 系统 → 其他设置 → 热键设置 → 全局热键。

此前 goal 因 macOS 原生窗口无法操控而阻塞，现已恢复。最新真实样本复测在重新取址版观察到《一路向北》从独立窗口的 4:11 返回主窗口后保持 4:11。紧接着再次移到独立窗口，时间轴等待失败并出现「重试播放」。点击重试后窗口不可读，结果未确认。后台热键实体派发仍未确认，测试开关最后所知为临时开启。

2026-11-18 恢复后的第一次核对确认 BoxPlayer Dev 进程存在，macOS System Events 读取窗口时返回 osascript 无辅助访问权限（-1728），本轮没有操作播放窗口。当前工作树的热键、驻留播放器加载、原生双音轨桥接与播放交接数据测试共 37 项通过。这些检查未覆盖系统后台键盘派发或真实阿里云盘 WMA 双向交接。

2026-11-18 恢复后的第二次核对仍未读到可操作的 BoxPlayer Dev 窗口。源码路径显示恢复会重新取址，等待目标会话时间轴可用，再跳到检查点并恢复暂停或播放意图。现有证据无法区分实际等待来自哪一层；已请求同曲连续往返和后台实体按键结果。本轮未改动播放实现或设置。

2026-11-18 恢复后的第三次核对，macOS 一度返回窗口 ID 并能截图，观察到《一路向北》已选中但时间轴为 0:00 / 0:00。后续两次捕获窗口均失败，重新显示窗口亦未恢复可连续观测的状态，无法建立移窗前后的有效检查点或验证后台按键。连续三轮均无法完成所需的持续原生操作，目标转为阻塞，等待实际操作结果或可用的原生操控。未修改播放实现或热键设置。

新版 macOS 实屏补测通过三类来源的播放与暂停。本地 Check-A WAV 从“歌曲”页播放并暂停于 0:26 / 1:30，先前的界面加载卡住本次未复现，间歇性问题根因仍待确认。本机 Emby《青花瓷》从“音乐来源 → 服务器音乐”播放并暂停于 0:25 / 3:59。阿里云盘《一路向北》从资源盘打开 WMA 并暂停于 0:26 / 4:57。三个样本均观察到进度推进及暂停后时间保持。此次未重新构建或改动产品源码。

macOS 后台热键补测显示 7 项已注册，0 项失败。通过 Mineradio 窗口发送 Ctrl+Alt+Space 后，BoxPlayer 仍暂停于 0:26。源码随后将音乐热键事件定向到当前主窗口或独立音乐窗口，并以相同的目标订阅。14 项前端专项测试、类型检查、1 项 Rust 热键测试、开发包构建及严格签名校验通过。重启新版后，《一路向北》正常推进并暂停于 0:25。再次注册 7 项成功，通过 Mineradio 发送同一组合键后时间仍保持 0:25。全局开关已恢复关闭，操作系统后台派发仍待确认。

以原截图的关键词 gg 在新版 macOS 调试包复测“搜索我的”。部分来源未完成搜索，阿里云盘 OpenAPI 返回的 26 条结果仍保留。页面显示内联短提示、“查看来源状态”和“重试”，来源详情默认折叠，展开仅显示简明状态。没有出现顶部错误弹条或 HTTP 状态码。这次结果不能用于诊断原截图中阿里云盘 400 的具体原因。

队列选择边界已修正。存储层拒绝第三方标记的选择和队列中缺失的选择，播放器兼容入口拒绝后保留原曲目及队列。77 个测试文件共 395 项音乐回归通过，类型检查和 71 份源码、480 个本地字体及许可证资产的校验通过。新版调试包构建和严格签名校验通过。macOS 重启后从“歌曲”列表选择非首项 Check-B WAV，实际打开该曲目并暂停在 0:13 / 1:30。拒绝旧请求的证据来自挂载播放器的自动化回归。

最新 macOS 队列修正版实测窗口交接。本机 Emby 从“服务器音乐”选择列表第 3 首《夜曲》，主窗口暂停于 0:13，独立窗口恢复到同一位置，播放后暂停于 0:33，返回主窗口仍为 0:33。阿里云盘《一路向北》WMA 两次均能从主窗口移交到独立窗口并保留暂停位置（0:35、0:29），第一次也能在独立窗口恢复播放至 0:51。两次从独立窗口返回主窗口后均持续显示“加载中”，观察期间未出现时间轴或重试入口。随后两次从资源盘直接打开同一文件，都可重新正常播放。最后暂停在 0:24。该结果将故障收敛到 WMA 返回主窗口的恢复路径，具体阻塞阶段及原因仍待定位。此次只补充运行证据。

时间轴恢复的 15 秒上限现覆盖未返回的状态读取，迟到响应不能执行跳转。同曲目就地重试保留窗口交接进度和原播放意图。挂载回归模拟状态不返回、超时、同曲重试和晚到响应，确认保留 27 秒暂停点。77 个测试文件共 397 项通过，类型、71 份源码与 480 个字体许可资产校验、本地开发包构建及严格签名也通过。新包实测《一路向北》从独立窗口 1:03 返回主窗口 1:04，暂停保持。紧接着第二次往返，独立窗口保留 1:04，返回主窗口后仍持续加载，观察期间没有出现重试。资源盘直接重开同一文件后恢复，最后暂停在 0:28。真实 WMA 卡住的阶段仍需进一步定位，已有的超时回归不代表实际故障解决。

收尾记录：诊断包观察到 WMA 返回主窗口进入 timeline 后恢复记录消失。已加守卫避免状态轮询干扰恢复，暂停会话的结束状态也不会触发自动续播。含此改动的 397 项音乐回归通过，带显式恢复诊断开关的本地开发包构建及签名完成，仍待同一真实 WMA 往返复测。发布前验收项另有后台热键、完整视觉及目标平台运行。

最终两项复验进行中。自动续播保护保留后，WMA 先从 0:32 正常移到独立窗口，返回主窗口报告 ready 却落到 4:57。改用 mpv absolute+exact 后以 0:14 复测，仍落到 4:57。追加同账号同文件重新取得网关地址，33 项专项测试与本地诊断包构建通过。新版打开同一文件后原生操控返回 cgWindowNotFound，往返待复测。后台热键临时启用并注册 7 项，等待用户实体键盘测试，结束时需恢复原关闭设置。两个验收项均未通过。

这是当前证据清单，不改变原goal。实现、自动验证、macOS实屏和其他系统分别判断；迁移报告各阶段保留详细过程。

最新源码检查点为阶段94：阶段92的77文件392项音乐回归、类型、71份来源记录/480字体校验仍有效；阶段94补上舞台诊断只在显式 Vite 开发态可见的边界，专项回归与类型检查通过。新调试包于本机实屏重启：默认“我的音乐”首页没有壁纸、时钟、第三方搜索或播放入口，显示“本地、我的网盘与媒体服务器”；本地《夜曲》从 0:00 实际推进并暂停在 1:05，歌词无中间背景色块，右键“词”菜单提供普通/流光歌词。阶段93的A样本真实静音解码/暂停/seek及8项授权owner检查仍有效；A界面加载失败仍未复现或修复。原生逐页面/按钮/预设/物理输入、后台热键、GPU性能及Windows/Linux仍未全部验收。历史阶段是当时状态，不能用旧待办否定后续源码，也不能把自动验证当作实屏通过。

| 原要求 | 当前可核对证据 | 未完成或不足 |
| --- | --- | --- |
| 在Tauri尽量复用原音乐库和播放器界面/功能 | tauri-app/src/features/music/mineradio及SceneOverlay；71份上游来源校验记录及生成文件/资产hash（阶段92）；阶段1–92 | 原版逐页面逐按钮全部覆盖未完成；不能因快照数齐全宣称全功能完成 |
| 首页我的音乐，无壁纸/时钟 | MineradioMusicHome.vue，native首页，home.test.ts，verify-mineradio首页排除项 | 窄窗与Windows/Linux实屏未验收 |
| 只播放本地、自有网盘和媒体服务器 | playbackSource.ts分类、PageMusic.resolveUrl精确身份解析、musicplayerstore原子队列门禁；playback-source/queue-policy/beat-source测试 | 本地A/B/Long及注册目录旧sample原生已通过；sample已核对为本地根并纠正旧误标，不能充作网盘证据；阶段24真实阿里云盘WMA播放/暂停/恢复通过；阶段25远端UI左右键跳转通过；阶段29同一WMA从头自然循环通过，已缓存曲尾恢复和新包早期4:44恢复到循环通过；阶段27曾持续加载，根因未确定；阶段39最终来源门禁包本地FLAC及阿里云盘WMA均实际播放/暂停通过，阶段40同一WMA与夜曲FLAC双向结束前交接并立即暂停通过；阶段50本机Emby三首实际播放/暂停/跳转/切歌通过，最终包三次窗口往返并独立恢复/暂停返回通过；其他媒体服务器和其他网盘音频仍缺 |
| 移除第三方平台播放/下载/解析/自动换源 | 上述门禁及musicDownload出口，第三方身份和裸外链拒绝测试；迁移不执行source-audit脚本 | 阶段36补source及wy/kg标记、队列/下载转换门禁；音乐桥移除裸URL公开注册，两种传输先原生grant校验；180项前端、11项Rust通过。阶段39新包已实际重启，本地FLAC及阿里云盘WMA播放/暂停通过；阶段37实际曲库转换保留全部来源标记，旧元数据不再显示为歌曲/专辑可播放入口；182项前端通过，完整运行审查仍未完成 |
| 未接API的平台不显示可用搜索入口 | 我的音乐仅曲库搜索，首页无外部平台按钮；home.test.ts | 全部弹窗和来源页最终入口检查未穷尽 |
| 保留音乐库/历史/设置/账号/其他任务工作 | 原5首曲库跨多个原生重启仍存在；阶段31按用户目录新增3首FLAC，阶段32新包重启确认仍8首；A歌词仍在；阶段14/18–21 | 未覆盖所有迁移兼容数据组合；不清库验收 |
| 本地无标签现场合唱文件名 | 阶段33只读三首FLAC标签，修正曲库/歌词查询两条倒置解析；6项保护回归纳入160项；新签名包实屏8首及正确歌名，原本地FLAC播放0:51并暂停 | 有界文件名启发，歧义名称不猜；未重写全部旧聆听历史，更多命名待覆盖 |
| 360度按住拖动、缩放 | SceneOrbit、投影回归、阶段9/17 native | 阶段35拉近/拉远按钮实屏100→125→100及重置可见；坐标点击卡片报noWindowsAvailable，真实3D卡片/歌词旋转命中仍缺；所有预设未覆盖 |
| 歌名随频谱、歌单架固定 | SceneTrackTitle、布局相机抵消、阶段17 native与投影测试 | 卡片旋转后物理点击未原生证明 |
| 放大后底栏彩色折射 | StageGlass真实画布采样，阶段15 native与失效清帧测试 | 低端机性能、其他系统未验证 |
| 右下角当前队列浮卡删除 | MusicImmersiveStage删除markup/state/CSS，阶段20 native | 真实队列及3D架保留；不是删除所有队列功能 |
| 普通/流光切换在词按钮菜单 | MineradioLyricTiming与owner/曲库命令，阶段20 native键盘两种真实切换 | 阶段34新包原生右键仅自定义菜单，普通/流光radio直接点击均通过，Esc关闭；本次无歌词歌曲不证明多行同步 |
| 控制台组件样式对指定截图 | design-qa.md及/tmp/mineradio-controls-reference-final.jpg | 所选控件范围passed；不是所有页面视觉验收 |
| YRC字词输入与舞台高亮 | karaoke-upstream纯函数、parseLrc、双语分组、StageLyricRows实际字宽与native motion；阶段91–92原源码对照/挂载/时长与去重回归 | 未在用户真实逐字歌曲上原生验收；增强LRC尖括号格式仍只清理标签，不宣称全格式支持 |
| 自定义/原词、逐曲持久化 | 原子IndexedDB事务与竞态回归；阶段21 native原词跨重启/自定义回填/切歌隔离 | 原生故障注入未执行，不把fake-indexeddb当磁盘故障验收 |
| 本地节奏分析MR/DJ | 可终止PCM Worker；阶段16 native两模式119BPM | 阶段35真实FLAC DJ启动后Esc显示已取消，重试完成147 BPM，MR完成149 BPM；已有20分钟样本119 BPM为缓存；阶段38完整206才解码/cache、局部与读取正文中取消拒绝，190项前端通过；阶段39运行中真实点击取消按钮出现已取消；网关应用Origin CORS/Range修正26项Rust通过，真实WMA后续分析仍95秒超时。用户明确跳过此项，不再推进分析；OS资源释放及真实云分析成功未验证 |
| 热键录制和原版设置面板 | 阶段23原生Tab/取消/F9/清空/恢复Space/Esc关闭，保存失败自动回归 | 阶段26两套配置/每项默认/分类/注册状态源码和自动回归已补；新签名包双tab/分类/状态/取消关闭已实屏核对，旧绑定保留；阶段51实际7项注册、0失败；工具在前后台发送Ctrl+Alt+Space均未观察到切换，普通Space可控制。已恢复关闭/保留绑定；后台派发及原版稳定对照仍未通过 |
| 原生格式暂停状态 | WMA发现core-idle误报loading，Rust3测试含捆绑引擎通过 | 阶段24最终包真实阿里云盘WMA暂停/恢复通过；阶段25修正隐藏portal键盘门禁并通过owner回归，解锁后新包同一WMA实测2:14→2:19→2:14→2:19，UI跳转通过 |
| 废弃音频请求释放 | 阶段29prepare/release WebAudio，38文件143项；原生合成WMA Range网关1项通过，新包真实WMA曲尾恢复通过 | 合成测试不代替真实提供商，旧间歇性等待根因仍未确定 |
| 原生格式音频反应与过渡 | 阶段30 FFT128点/440Hz检查；阶段31真实FLAC发现native采样率0导致整帧丢弃，分析支路固定48k后真实双FLAC频谱检查通过；原签名包已构建 | 阶段32前端已连接真实capability/预载/交接，新包已重启；本地FLAC提前交接及新曲立即暂停/恢复已实屏通过，154项前端及10项Rust通过；阶段40真实阿里云盘WMA↔本地夜曲FLAC两方向结束前交接、立即暂停通过，已恢复交叉淡入淡出关闭与原单首队列；未测精确3秒或主观听感。服务器、更多格式/全部预设/性能、物理交叠取消/seek/音量变化仍待验收 |
| 播放补取元数据保留自有音乐身份 | 阶段34真实本地3:58被目录片段标题覆盖，修正owner提示保护与缓存隔离；错误版本不补封面，歌词请求维持原身份/实际时长；164项回归 | 最终包同一本地FLAC播放1:19、暂停1:53及首页标题正确；未捕获真实API响应，不称线上再次返回同一错误版本；后台曲库enrichment及历史匹配质量仍缺 |
| 播放失败就地反馈与重试 | 阶段27加载/control/status短文案、底栏retry，137项回归；阶段28缓冲暂停回归纳入138项 | 真实服务故障未注入，内联错误外观未实屏；曲尾等待仍缺后续定位 |
| 保留个人Sonic使用边界 | personalVisuals编译开关、THIRD_PARTY_NOTICES；本次个人非商业运行 | 不扩大成商业授权；preset8未开放 |
| 不提交/推送/发布、不推进M9 | 当前仅本地dirty工作与开发包；goal保持active | 最终交付前仍须重核工作区/授权边界 |

阶段21补足歌词来源偏好；阶段22修正旧本地根曲目误标网盘，新增精确本地解析与原生播放证据。阶段24已用用户明确指定的阿里云盘WMA取得真实播放/暂停/恢复证据，阶段25补足左右键跳转，不能扩大成其他网盘或其他歌曲自然交接通过。阶段29补足单曲WMA自然循环及曲尾恢复的本次成功证据，旧间歇性等待仍保留。当时尚无媒体服务器实测；阶段50已用本机Emby补充真实音频验收，其他服务器不能由账号存在推断。更广验收缺口继续存在，禁止据此标goal complete。

阶段41：首页四入口移除遮挡SVG的唱片伪元素、统一尺寸线宽；8项首页回归及原生截图确认清晰显示，曲库8首保留。阶段42：歌单视图与旧歌曲表互斥，回归修正前1失败4通过、修正后相关3文件18项通过。签名包实际重启后现有歌单两首各一份，重命名取消与添加歌曲搜索青花瓷通过，未改歌单内容，已返回首页并收起侧栏。原生证据/tmp/mineradio-playlist-duplicate-fixed.jpg及对应ax.txt；全部原版页面/按钮验收仍未完成。

阶段43：首页音乐库/收藏跳转、最近播放WMA、静音0↔原音量0.8通过。发现并修正队列div伪按钮与嵌套操作：改为独立标准播放按钮，歌名优先title，搜索匹配元数据及文件名。3文件27项通过、typecheck与签名开发包通过；实际点击队列夜曲切换本地FLAC播放0:11/3:46，搜索青花瓷唯一匹配后点击切换3:59并暂停0:15，标准按钮与原始sourceIndex保留。未删历史、未改账号/来源/其他平台。分析继续跳过；整体goal仍active。

阶段44–45：独立窗口往返同曲同位置及播放/暂停已实操，不扩大为多窗口物理音频排他测量。增强LRC内联时间戳清理12项通过，主/独立窗口AX无原始时钟，主窗口有效画面为可读歌词。用户指出光晕矩形后修正StageLyrics整图source-over填色，材质/行布局/解析10项通过、签名开发包重启，青花瓷2:02播放及2:20暂停有效截图确认字外透明、文字高亮/光晕保留。所有预设及其他系统仍未验收。

阶段46：修正持久本地音频token在main/music恢复时互相覆盖owner的竞争，现持有者集合按窗口独立撤销；普通预览权限保持隔离。资产Rust2通过、音乐引擎7通过4忽略，typecheck与签名开发包通过。原生青花瓷暂停0:19移交、独立恢复至0:40暂停返回同位置；再独立窗口队列搜索/点选夜曲、本地播放0:24后0:48暂停返回同曲同位置，两次无加载失败。旧失败没有底层错误码，保留间歇性问题继续观察；媒体服务器/其他云/物理声音排他仍未覆盖。

阶段47：预设列表13项可见（个人7启用、8排除），尚未逐画面验收。清爽模式原DOM封面/标题和歌词被WebGL辅助裁剪，现按canvasPresentation区分模式，10项相关回归及最终typecheck/签名开发包通过。新包实屏WMA无封面占位和标题可见、本地夜曲普通歌词可见且滚动；恢复原月蚀/歌词on，夜曲0:54暂停。原版字号、窄窗、其他12项预设画面仍缺，goal active。

阶段48：最终前端汇总回归50文件206项通过（/tmp/mineradio-stage48-suite.log），verify-mineradio --live校验34份原版快照/声明资产/生成文件通过。音乐元数据仅类型引用旧SDK，真实播放仍经自有文件身份与native授权门禁。原生观察期间用户正调整独立窗口预设/缩放，本轮不改其最新设置，所见音域场景不扩大为全部预设通过。无业务修改/无重建，整体验收缺口不变。

2026-11-16用户要求先跳过播放器、记录进度：本轮停止继续播放器验收，未完成项暂缓，未标整体验收通过。下一主线M9尚未开始。热键仅源码审查与入口观察，未改配置、未做系统派发。


阶段50（2026-11-17）：用户恢复音乐迁移并提供本机Emby，真实3首歌曲播放及青花瓷跳转/暂停/恢复、夜曲独立窗口三次往返通过。修正服务器行键盘/AX入口、远端恢复进度前等待时间轴、非当前音乐窗口迟到Load覆盖原生会话。单次成功后的第二次失败及最终owner修正证据均保留在迁移报告，不隐去中间失败。51文件210项前端、4项音乐原生边界、1项窗口路由及签名包通过。全局热键原启用已恢复off且绑定保留，后台派发仍未验。分析继续跳过；媒体服务器后置项只对本次Emby样本解除，Jellyfin/Plex和更多格式未外推。最终主窗口夜曲2:21/3:46暂停，账号/8首曲库/歌单/当前视觉设置保留，M9未启动，goal仍active。


阶段51：逐页核对歌手/专辑详情、歌曲选项Esc退出及本地专辑播放；修正来源页本地目录误标Aliyun、未知drive兜底和混合曲库/歌单架“网盘音乐”计数。中英文混合来源回归及51文件211项、类型/34来源/签名包通过，新包解锁后实际显示8首音乐、本地目录正确及Emby3首保留。后台全局热键仅确认注册，工具派发无切换，恢复off；不外推通过。发现预设选择绕过撤销后恢复原音域回响，阶段52接统一commit历史，相关26项通过；全部预设视觉与系统派发仍待验收。


阶段52最终：预设/清爽模式、存档应用/恢复默认统一commit历史；51文件212项、类型/34来源/326.12MiB签名包通过。原生月蚀→撤销恢复音域、清爽→撤销恢复通过，快照保留全部自定义值的实际组件回归通过。最终夜曲1:47暂停，控制台关闭，原偏好恢复。AX交互不证明所有预设画面；档案覆盖/全量reset未原生执行，后台全局热键仍未通过，分析跳过，goal active。


阶段53：修正视觉主色控件只保存而普通粒子uTintStrength固定0、骷髅固定auto的遗漏。auto/custom/默认/撤销/封面取色/原MR2往返与原版材质已接线，20项相关及52文件216项汇总、类型/34来源/签名包通过；原生模式切换并撤销恢复原auto/#9db8cf通过。原生选色面板未打开，真实颜色效果仍未充分验；普通预设相机基线及切换脉冲存在后续对齐项，不以shader快照通过代替完整视觉迁移。最终夜曲1:50暂停，原偏好恢复，分析跳过，goal active。


阶段54：普通预设转场/真实涟漪纹理接入，36来源live/53文件218测试/类型/签名包通过。原生月蚀选择和撤销恢复音域回响通过，夜曲0:58暂停；截图未捕获粒子，转场GPU视觉未验收。原版相机基线/镜头、全预设、物理交互、后台热键、性能仍缺；分析跳过，goal active，M9未开始。
阶段55：原版各预设相机基线/45°镜头、异步运行时世界单位换算、歌单架跨镜头投影与命中补偿已接入。20项专项、54文件232项音乐回归、37来源、类型/签名包通过。用户已移至独立窗口，本轮保留实例，新包相机尚未实屏。动态镜头/全预设/标题细节/后台热键/性能仍未完成；分析跳过，goal active，M9未开始。
阶段56：阶段55包已重启，夜曲2:13暂停，月蚀切换后GPU截图仍不完整，未标视觉通过。新增真实场景对象的Sonic加载/普通预设切换25帧回归，GPU提交为mock，不能替代实屏。55文件233项音乐回归通过。已恢复音域回响并关闭控制台；cgWindowNotFound阻止恢复原独立窗口/29%缩放，最后确认主窗口100%。分析跳过，goal active，M9未启动。
阶段57：原版updateCamera镜头段已提取接线，预设camPunch、MR/DJ FOV系数、非对称恢复及横滚通过真实投影回归；55文件234项、38来源、类型/326.12MiB签名包通过。完整focus和独立beatCam.punch调度仍缺，不能标完整镜头通过。新包未实屏，cgWindowNotFound但进程仍运行，未因观察失败重启；已请求恢复可见窗口。分析跳过，goal active，M9未开始。
阶段58：标题独立64px画法已移除，复用原版备用歌词网格及字体/颜色设置；Sonic1/普通2.05单位接线，字外透明沿用已修正纹理路径。相关5项/56文件235项/38来源/类型/326.12MiB签名包通过。新包未实屏，窗口仍不可读；不称最终标题对齐。原独立窗口29%未恢复，focus/节拍调度/全预设/物理交互/热键/性能继续，分析跳过，goal active，M9未开始。
阶段59：歌单架侧边/舞台/详情的原版动态焦点与速度接线，静态不触发，控件遮挡不触发；原lookAt/radius/延迟/portrait/单位及动态转静态回归通过。相关3项、57文件237项、38来源、类型和326.12MiB签名包通过。新包未实屏，窗口仍不可读；队列面板焦点/完整节拍调度/全预设/物理交互/热键/性能未完成，分析跳过，goal active，M9未开始。
阶段60：队列面板hover焦点已接，立即进入/170ms退出，static歌单架与关闭歌单架不屏蔽队列焦点；主队列和弹出队列传递可见/active/悬停状态，关闭清旧状态。相关4项、57文件238项、39来源、类型和签名包通过。未实屏，原生仍不可读；完整节拍调度/预设画面/物理交互/后台热键/性能待验，分析跳过，goal active，M9未开始。
阶段61：大小滑块改为原版歌词/标题组缩放，修正仅改变纹理像素而可见大小不变的映射；普通2.05/Sonic1单位和偏移同步。真实相机投影回归证明标题增大/歌词缩小，相关6项、57文件238项/39来源/类型/签名包通过。新包未实屏，窗口仍不可读；其他验收缺口不变，分析跳过，goal active，M9未开始。
阶段62：已有节拍表接原MR/DJ相机调度/包络/punch与姿态，pause/seek/resume/切歌游标清理及五类combo回归通过；真实Stage相机FOV受节拍驱动。58文件245项、42来源、类型/326.14MiB签名包通过。未启动音频分析，完整实时检测仍是宿主适配；新包未实屏，窗口仍不可读，全画面/物理交互/热键/性能未完成，goal active，M9未开始。
阶段63：用户打开窗口后，已正常退出旧实例并启动阶段62签名包；夜曲播放/暂停1:09通过。原生Window菜单激活后实屏可见完整月蚀环形频谱、标题、歌单架与底栏彩色折射光晕，只确认该画面显示。坐标点击/拖动仍noWindowsAvailable；物理交互和hover跟拍未通过。用户随后调整全沉浸/窗口/缩放，保留其最新状态：主窗口、月蚀、夜曲1:09暂停、全沉浸on，缩放未读。新包不再整体标“未运行”，其余预设/风格/热键/性能仍缺；分析跳过，goal active，M9未开始。
阶段64：原生Escape退出全沉浸后可开控制台；拉近/拉远AX比例59→74→59，未取得明确几何变化画面，不能称视觉缩放通过。普通窗口下drag也noWindowsAvailable，物理交互/hover仍缺。已恢复系统全屏、全沉浸on、月蚀、59%、夜曲1:09暂停；未改业务或重建，沿用245项基线，goal active，M9未开始。


阶段65：修正128点输入被固定FFT频段越界污染内部平滑状态的问题，实际sampleRate/fftSize驱动频段；原生同解码分支升1024点，兼容旧128点。真实440Hz捆绑libmpv测试1项、59文件251音乐回归、42来源、类型及326.14MiB原证书签名包通过。新包已明确重启，8首曲库/月蚀保留，夜曲播放后暂停1:25，Raise后实屏可见频谱/标题/歌单架/底栏RGB光晕。drag仍noWindowsAvailable；临时缩放重启100%，此前59%未恢复，系统全屏未重新核对。全沉浸on、控制台关闭、歌词off。完整原版实时检测需真实时域数据，尚未完成；其余画面/物理输入/热键/性能保留，分析跳过，goal active，M9未开始。


阶段66：修正过期/暂停后舞台持有旧beatState及引擎justHit跨暂停重复的问题。挂载舞台验证200ms过期清空→真实新帧恢复→暂停无请求，已有map独立叠加保留。修正前两项失败，59文件252项、类型、42来源及326.14MiB原证书签名包通过。新包未重启，当前原生实例仍阶段65，不称实屏验收；分析跳过，goal active，M9未开始，全部其他未验项保留。

阶段67：阶段66新包已明确重启，8首库保留；夜曲实屏播放0:21、暂停0:41并稳定。雨幕/折光/深海/安魂/星河取得可识别有效帧，音域/唱片截图滞后仍未标通过；非严格原版同状态比对。7次选择后历史最早快照恢复原完整月蚀配置，撤销禁用；最后主窗口100%、歌词off、全沉浸on、控制台关闭、夜曲0:41暂停。无源码变更/无重建，沿用252项/42来源/类型/签名基线；物理交互未重试，其他缺口保留，分析跳过，goal active，M9未开始。

阶段68：直接提取原版mask布局和字距measure/draw，修正按字宽裁纹理导致短标题比例不符；2048×384起始画布/128栅格字号/原基线/长文拟合/UV文字边界同步，用户样式与lyricSize保留。60文件257项、类型、44来源及326.14MiB原证书签名包通过。最终包明确重启，8首保留；夜曲有效实屏全标题可读、比例收敛，歌单架/底栏RGB保留，非原版像素对齐声明。工具多次提示用户操作，暂停未确证；最后2:53播放、音量0/面板展开、全沉浸off/歌词off，保留现场。其他缺口沿用，分析跳过，goal active，M9未开始。

阶段69：原版12内置字体按钮/13存档键、字体栈/有效字重接线；规范lyricFont与旧四族兼容，MR2不再有损降级，按钮接完整撤销。修正前17失败；35专项、61文件277音乐回归、类型、45来源及326.14MiB原证书签名包通过。新包未重启，现用户实例仍阶段68；原字体网格样式/加载/自定义上传/石印仍待续，其他缺口保留。分析跳过，goal active，M9未开始。

阶段70：原fx-font-grid expanded/data-font及原CSS四列/active/hover/字体预览接线，去泛用flex按钮样式。9专项、类型/45来源/326.14MiB原证书签名通过；277项全量沿阶段69基线。本轮只读用户当前长样本1:02/20:00、音量0/面板展开，不重启覆盖现场；字体新包仍未实屏。加载/上传/石印及其他缺口保留，分析跳过，goal active，M9未开始。

阶段71：原石印宋destination-out字形纹理/稳定种子直接提取，scratch canvas注入，标题与行组沿fontKey应用；普通字体不生成噪声。回归先复现缺失，相关11项、全音乐61文件278项、类型/45来源/326.14MiB原证书签名通过。未重启用户现场，原生仍阶段68；石印/字体网格画面、实际字体/上传及其他缺口保留，分析跳过，goal active，M9未开始。

阶段72：原五Google Fonts家族/相应weight改本地WOFF2，480字体/许可证文件及hash清单保留；共享依赖不变，音乐舞台无需外部字体请求。FontFaceSet.load按所选字体/文字范围加载，迟到/卸载隔离，fontRevision触发标题与行纹理重建。62文件281项、类型/45来源+480字体/336.32MiB原证书签名通过，最终dist480文件hash逐一核对。原生仍阶段68，字体离线实际加载未实屏；上传和其他缺口保留，分析跳过，goal active，M9未开始。

阶段73：阶段72包已明确重启，8首保留，真实夜曲FLAC播放后暂停1:29；原四列12字体网格/blackletter按钮预览有效，石印选择→撤销恢复黑体通过。舞台仍仅背景，未标GPU/石印通过；A样本旧实例真实行内播放失败保留。补独立可复现的帧内异常/contextlost DOM回退与采样清理/contextrestored恢复，首帧成功才隐藏文字；62文件281项、类型/45来源+480字体/336.32MiB原证书签名通过。回退包未再重启，当前运行阶段72、歌词on/黑体/音量0/月蚀/全沉浸off。空白根因及其他缺口保留，分析跳过，goal active，M9未开始。

阶段74：临时原生诊断先scene-ready、后frame-ok并取得星点/歌单架/底栏有效帧，未抓到实际GPU错误；夜曲3:20暂停，歌词请求无结果，已恢复歌词on/黑体/音量0/月蚀。补齐resize/首帧/恢复回调异常保护，中断前失败回归已修正，62文件281项、类型/45来源+480字体通过。普通包关闭诊断，最终构建结果另记；原生工具目前不可用，其他缺口保留，分析跳过，goal active，M9未开始。

阶段74最终包：VITE_MINERADIO_VISUAL_AUDIT=0、个人视觉开关保留，336.32MiB普通开发包构建与原证书codesign deep strict通过；/tmp/mineradio-stage74-build.log。新包未原生运行，不把旧诊断包实屏当作此修正实屏通过。


2026-11-17 阶段75：自定义字体上传/IndexedDB恢复/移除与最近一次删除恢复已接入歌词字体区；6款/3.6MiB限制，先解码保存再选用，不静默淘汰，MR2仅保留惰性引用。舞台与DOM同栈，加载版本更新纹理，多窗口事务合并+通知，迟到上传不覆盖新选择。64文件288项、类型、45来源+480字体通过；开发包结果另附。原生工具不可用，未操作当前实例、未实屏验收上传与字形。完整实时检测/物理交互/后台热键/性能/其他系统与A样本失败仍待，分析跳过，goal active，M9未开始。

阶段75构建补记：普通包 VITE_MINERADIO_VISUAL_AUDIT=0 / PERSONAL_VISUALS=1 已构建完成，336.32MiB。沙盒首次签名无法读取identity，使用已有系统证书后重试退出0；codesign --verify --deep --strict 在系统证书访问环境退出0。最终dist中480字体/许可证逐项hash一致，源字体CSS由verify-mineradio校验。日志 /tmp/mineradio-stage75-build-signed.log（成功），build.log（首次沙盒失败）。没有重启用户正在运行的阶段74诊断实例，新普通包未实屏，不称整体迁移完成。


2026-11-17 阶段76：原版实时检测process/reset/band/状态默认值直接提取，MR/DJ各200帧参考源码对照；真实RMS替代唯一波形RMS循环，不伪造PCM。原生同解码分支3×1024帧携带1024谱点+24位RMS，20fps/2400样本，取代会提前读取的af-metadata试验；WebAudio真时域RMS、旧桥接兼容、采样去重/失效清理和原live镜头包络接线。65文件292项/类型/45来源+480字体、Rust8单元+1帧边界+5真实音频回归通过。新包结果另记，未实屏/未动用户实例；Sonic详细kick辅助、全预设/字形、物理输入/热键/性能/其他系统/A样本仍待。离线分析跳过，goal active，M9未开始。

阶段76构建补记：普通开发包（视觉诊断关闭、个人非商业视觉开启）构建退出0，336.34MiB；原证书 codesign --verify --deep --strict 退出0，最终dist中480字体/许可证hash一致。/tmp/mineradio-stage76-build.log。未重启用户实例，新包实屏待验；上述原生真实解码5项不代表所有界面、物理交互或全部迁移验收完成。


2026-11-17 阶段77：原Hz频带/Kick自动手动/阈值包络/六窗口与camera辅助直接提取；原七配置字段接撤销/持久化/MR2，原频谱画图+CSS接Vue面板。真实监测帧进入原Sonic地形，替代近似频带/代用Kick；采样去重、会话/跳转/暂停/禁用及200ms过期隔离，面板手动打开才48ms读取复制快照，隐藏/折叠停止，错误局部重试/可关闭。自动手动参考源码各160帧对照、67文件301项整组+追加地形信号链专项、类型/48来源+480字体/336.34MiB原证书签名包通过。无原生控制工具，新包未实屏，当前用户实例版本未知；通用主循环能量/profile、最终画面/物理交互/热键/性能/其他系统与A样本仍待，离线分析跳过，goal active，M9未开始。


2026-11-17 阶段78：原主循环峰值/频带归一化/快慢包络、live镜头二次接受和map就绪抑制直接提取；原曲目profile/name hint与动态系数按新音频样本更新，通用材质改接原普通/环形/唱片/粒子/DJ投影及连续唱片转速。修正raw hit直排镜头、暂停角度归零的适配错误。MR/DJ各240帧参考对照、Stage材质实接、68文件307项/类型/51来源+480字体通过；最终包另记。原生工具不可用，未实屏/未动用户窗口；歌词阳光、既有map pulse精确时序、最终画面/物理输入/热键/性能/其他系统/A样本仍待，分析跳过，goal active，M9未开始。

阶段78最终包补记：build-final.log退出0，普通开发包336.34MiB，个人视觉开启、视觉诊断关闭；codesign --verify --deep --strict退出0，最终dist480字体/许可证逐项hash一致。没有启动新包或操作当前用户窗口，新包实屏仍未验收。初包build.log不是最终交付验证对象。


2026-11-17 阶段79：原主循环持续能量阳光包络与原歌词beat/sun/breath/skull/camera-follow及材质渐变直接提取。持续高音溢光独立于“跟随鼓点”，同一舞台每帧只推进一次共享光照状态，标题和各歌词行复用；字形外透明蒙版保持，不新增背景色块。69文件313项音乐回归、类型检查、53份上游源码与480字体/许可证校验通过；普通个人非商业视觉开发包336.34MiB构建退出0，codesign --verify --deep --strict退出0，最终dist480文件hash逐一一致。证据 /tmp/mineradio-stage79-suite.log、types-final.log、upstream.log、build.log（后3项同mineradio-stage79前缀）。原生控制工具不可用，未重启或操作用户当前实例，新包实屏未验收。既有map pulse仍按宿主画面帧衰减、事件选择与合并时序有差异；最终页面/字形/预设、360物理交互、后台热键、性能、Windows/Linux及旧A样本失败仍保留。离线/整文件分析继续跳过；goal active，M9未开始，不提交/推送/发布。


2026-11-17 阶段80：删除宿主readOfflineBeatPulse近似叠加与逐画面帧0.86衰减；直接提取原MR/DJ map tick、triggerScheduledBeat、游标同步与原时间衰减。cameraBeats与pulseBeats/kicks分别消费；原弱事件/曲目强度/实时锁定/music-tempo/DJ partialUntil门槛保持，音频采样回调在主循环monitor/profile/envelope之前合并脉冲。共享真实camera dynamics/profile与rtBeat锁定，live对象只入队一次；视觉重复帧不额外推进脉冲。暂停/恢复/换图/换曲/跳转隔离，小于550ms但超过50ms的向后跳转也同时清检测器锁定与map游标；kicks-only图可进入舞台。MR/DJ各160帧固定状态及各240帧动态profile原源码VM对照、20Hz/60Hz等时衰减、实际挂载材质到点收脉冲/暂停归零通过。70文件324项音乐回归与类型检查通过，最终补充kicks舞台专项1项通过；53份源码与480字体资产校验通过。证据：/tmp/mineradio-stage80-suite-final.log、/tmp/mineradio-stage80-types-final2.log、/tmp/mineradio-stage80-stage-kicks.log、/tmp/mineradio-stage80-upstream-final.log；短回退缺陷先复现short-seek-before.log，修正后short-seek-after.log（均mineradio-stage80前缀）。最终开发包构建和签名另记；build.log是短回退修正前的临时包，不能作为最终验收对象。原生控制工具仍不可用，未操作当前用户实例或实屏核对；原版星河/部分宿主布局与运动适配、最终页面/字形/预设、360物理操作、后台热键、性能、Windows/Linux与旧A样本失败仍待。只消费已有map与实时FFT，不启动离线/整文件分析。goal active，M9未开始，不提交/推送/发布。


阶段80最终包补记：/tmp/mineradio-stage80-build-final.log构建退出0，普通开发包336.34MiB，视觉诊断关闭/个人非商业视觉开启；codesign --verify --deep --strict退出0，最终dist480份字体/许可证hash一致。build.log为修正前临时包，最终采用build-final.log。没有启动新包或操作用户当前实例，新包实屏仍未验收。


2026-11-17 阶段81：原03-lyrics-star-river的420点seed/lane/depth属性、完整双shader、文字尺寸跟随、颜色/阳光/鼓点透明度及移动/释放直接提取。为当前Three.js的无position属性几何显式设drawRange(0,420)，不改shader。歌词主行暴露只读尺寸，舞台以同变换的兄弟group承载共享星河；只跟当前主行，不为全曲或每行新增星河。复用已有dot texture与实时帧/shared light，骷髅隐藏沿原版，退出歌词或reduced-motion立即隐藏并清透明度，回歌词复用原几何；粒子关闭按原公式渐隐。卸载只释放自有geometry/material，保留共享dot纹理至宿主释放。可选RNG默认Math.random，只用于隔离测试中的Three UUID随机消耗。180帧原源码VM逐项核对属性/shader/尺寸/颜色/运动/光照、固定预算/资源所有权及挂载舞台同变换/模式隐藏通过；71文件327项音乐回归、类型、54份来源记录和480字体校验通过。日志 /tmp/mineradio-stage81-suite.log、/tmp/mineradio-stage81-types-final.log、/tmp/mineradio-stage81-upstream.log、/tmp/mineradio-stage81-stage-final.log。开发包结果另记。原生工具不可用，未重启/操作当前用户实例，新包GPU/全预设实屏未验收。原版部分多行布局/运动/镜头联动、全部页面与按钮最终对照、360物理交互、后台热键、性能、Windows/Linux及旧A样本失败仍待。离线分析继续跳过，goal active，M9未开始，不提交/推送/发布。


阶段81最终包补记：/tmp/mineradio-stage81-build.log构建退出0，普通开发包336.35MiB；视觉诊断关闭、个人非商业视觉开启。codesign --verify --deep --strict退出0，最终dist480份字体/许可证hash一致。没有启动新包或操作用户当前窗口，新包实屏仍未验收。


2026-11-17 阶段82：原buildLyricMesh初始化及updateStageLyrics3D的单mesh glitch burst/hold/decay、进度追赶、分层jitter、上下浮动/入场缩放/旋转/退出和spark drift直接提取，替换宿主固定正弦故障和简化scale。每mesh原独立floatSeed/glitchSeed、切行方向与实际mask行步长接入；离场age归零，退役行调用原退出transform，宿主仍管理有界行窗口/透明度/释放。glow follow恢复原jitter输入及spark偏移，再执行粒子drift，避免顺序/重复变换。原lyricVerticalFloat默认true进入配置、原标签“歌词上下浮动”、撤销路径及MR2映射，false可JSON/MR2往返且213索引不变。六风格各180帧含初始化/冻结恢复/故障/退出/粒子参考VM、单行退出、零驱动故障抑制、关闭浮动及旧行离场回归通过；72文件340项音乐回归、类型、56份来源记录+480字体校验通过。证据 /tmp/mineradio-stage82-suite-final.log、/tmp/mineradio-stage82-types-corrected.log、/tmp/mineradio-stage82-upstream-final.log、/tmp/mineradio-stage82-entry-final.log。原逐字进度数值分支已参考验证，但当前LyricLine仅time/text/translation，真实字词时间戳输入未接，不能称逐字歌词已验收。最终开发包结果另记。插件目录查询computer-use/Mineradio未返回相关可用工具，原生控制工具仍不可用；没有重启或操作当前实例，新包实屏未验。原根组相机锁定/骷髅口部锚点、完整原resident多行布局/透明度、最终逐页逐按钮/全预设字形、360物理操作、后台热键、性能、Windows/Linux及旧A样本失败仍待。离线分析继续跳过，goal active，M9未开始，不提交/推送/发布。


阶段82最终包补记：/tmp/mineradio-stage82-build.log构建退出0，普通开发包336.35MiB；视觉诊断关闭、个人非商业视觉开启。codesign --verify --deep --strict退出0，最终dist480份字体/许可证hash一致。没有启动新包或操作用户当前窗口，新包实屏仍未验收。


2026-11-17 阶段83：原根组view basis/tilt、camera lock fit/缓动/8帧snap、歌单避让及骷髅口部锚点直接提取。普通/Sonic世界坐标在适配层按实际worldScale换算，相机及cover/skull pose复制后计算，不反向控制用户相机。每帧先推进实际相机和固定歌单布局，再做根组布局/行运动，避免用上一帧相机；移除“看向歌词”等价锁定的近似和逐帧root pose重置。频谱歌名有独立未锁定owner，不继承隐藏歌词锁定状态；歌单稳定布局相机保持。实际有界行当前/退役glyph的UV边界计算union，排除透明canvas余量后交原fit，正常/骷髅fit门槛保持；原口部local坐标经真实skull世界矩阵进入根与单mesh mouth分支。壁纸专用lock/shelf分支明确排除，preset5按普通布局。240帧原源码对照、1↔2.05单位往返/无累积漂移、只读输入、glyph union、挂载开关/相机转动/频谱标题独立通过；73文件344项音乐回归、类型、60份来源记录及480字体校验通过。证据 /tmp/mineradio-stage83-focused.log、/tmp/mineradio-stage83-stage.log、/tmp/mineradio-stage83-suite.log、/tmp/mineradio-stage83-types-final.log、/tmp/mineradio-stage83-upstream.log。开发包结果另记。原生工具仍不可用，未重启或操作用户实例，新包锁定/口部锚点GPU与物理操作未实屏验收。原resident多行布局/全局透明度、真实字词时间戳输入、最终全部页面/按钮/预设字形、360物理拖拽、后台热键、性能、Windows/Linux及旧A样本失败仍待。离线分析继续跳过，goal active，M9未开始，不提交/推送/发布。


阶段83最终包补记：/tmp/mineradio-stage83-build.log构建退出0，普通开发包336.35MiB；视觉诊断关闭、个人非商业视觉开启。codesign --verify --deep --strict退出0，最终dist480份字体/许可证hash一致。没有启动新包或操作当前用户窗口，新包实屏仍未验收。


2026-11-17 阶段84：提取原行轨道共享相位、两级缓动、每帧步长上限、主句/翻译步长与锚点、景深/scale、窗口/alpha/activeMix及实时viewport fit数值段，替换固定.34步长与独立追赶。原global opacity/shelf dim/contextIntro已接。CPU字形ready来自实际mask/material，不代表GPU上传预热完成；预览保留目标与显示相位窗口，owner有界/退役上限24，明确时间跳变清phase。隐藏祖先过滤进入bounds与hitTest，clear不保留活动材质。逻辑canvas宽度按原logicalWidth/2048转换平面宽度，翻译栅格scale显式补偿。原lyricLiveViewportFit默认true，以原“歌词实时边界”置于系统/性能；配置/MR2 false往返保持213索引，关闭停止逐行projection。

五display mode各180帧完整源码数值对照、global alpha、CPU未ready隐藏、相邻切行、远距预览可见通道/有界数量及隐藏命中隔离通过。74文件357项音乐回归、类型、62份来源记录/480字体校验通过；/tmp/mineradio-stage84-suite-final.log、types-final2.log、upstream.log、corridor.log、opacity.log（后4个同mineradio-stage84前缀）。build.log构建退出0，普通个人视觉包336.35MiB，诊断关闭，原证书codesign --verify --deep --strict退出0，dist480字体/许可证hash一致。构建后仅追加dual/关闭投影测试，产品源码未变，整组与类型重跑通过。

范围：现有StageLyrics仍拥有逐行局部motion及glow/readability，原共享段落motion和同父peer-effect层尚待统一；高清quality/上传预热预算/避光未完整迁入。真实字词时间戳、最终页面/按钮/全预设字形、物理360/口部GPU、后台热键、性能、Windows/Linux与旧A样本失败仍保留。未操作用户实例，新包未实屏；分析继续跳过，goal active，M9未开始，不提交/推送/发布。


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


### 阶段90（2026-11-18）：频谱回退歌名使用原版单条row流程

- 核对原09 normalizeStageLyricPayload、12 beginLyricRowLayerGroupBuild及13 buildLyricMesh：字符串歌名保留配置display mode，但没有trackEntries/trackIndex，因此是单条row且usesTrack=false；原rowLayersActive抑制独立静态sun/glow。此前待办“独立静态歌名纹理”应以此实际调用路径收敛，不能据旧宿主分支另造效果。
- SceneTrackTitle改为StageLyricRows，显式关闭时间轴，复用原4/12阶段描边/辉光、132 sparks、高清池、避光与逐帧上传预约；同文字保留行身份，文字/字体改变按现有mask签名重建。保留原展示模式及动效配置，进度固定0；未新增歌词时间戳或第三方播放来源。StageLyrics旧独立fallback代码仍在，但舞台标题已不走该分支。
- 标题接入实际renderer及context失效；隐藏时清理其GPU/CPU纹理和质量队列，重新显示按原行流程构建。标题继续使用独立且lock=false的layout，口部布局使用自己的结果；歌单架stabilizeSceneOverlay保持固定投影，未随标题合并旋转。
- 76文件388项音乐回归、typecheck、69份来源记录及480字体/许可证校验通过。新增真实Canvas流程配模拟renderer确认的标题用例覆盖non-timeline、132点、高清提交、context失效及隐藏清理；挂载舞台全预设/尺寸回归改为按track-title-root语义定位，避免依赖祖先层数。证据：/tmp/mineradio-stage90-focused.log、title.log、suite.log、types.log、upstream.log。不是原生GPU或截图验收。
- 仅本次Tauri迁移范围；Electron/参考项目只读，Apple/Android未改动或构建。真实字词时间戳输入、最终页面/按钮/预设字体实屏、物理360操作/缩放/后台热键、GPU/性能、Windows/Linux及旧A样本失败仍待。离线分析继续跳过，goal active、M9未开始。本轮未提交/推送/发布；开发包结果另记。

阶段90开发包补记（2026-11-18）：/tmp/mineradio-stage90-build.log退出0，个人非商业视觉开启、诊断关闭，开发包336.37MiB；系统codesign --verify --deep --strict退出0，signature.log；最终dist480字体/许可证hash一致。未启动新包或操作当前窗口，未完成原生GPU/实屏验收，未公证或发布。


### 阶段91（2026-11-18）：真实YRC字词时间戳输入与舞台高亮

- 新增karaoke-upstream纯函数工厂，AST直接提取原06的parseYrcText/finalizeLyricLineDurations和原14的native判定、字体字宽区间与getLyricLineProgress。Canvas、字体身份/字重/字距/测量及可选时长为owner显式端口；没有引入歌词平台API调用、歌曲地址解析或第三方音频播放。来源快照/生成hash纳入verify-mineradio，当前71份来源记录。
- LyricLine与PresentationLine保留words、charCount、duration。现有parseLrc仅对明确YRC行头采用原词时间解析，并对行/词同步应用已有offset；混合KRC/QRC仍走既有清理，不丢正文。PageMusic现有metadata/custom原文→parseLrc→双语分组→lyricClockSec→舞台链无需另建播放入口。
- StageLyricRows以owner内时间行副本保存原字宽cache，测量复用实际字形排版工厂。当前行有native数据时，按原词时间/实际前缀字宽推进，高亮不再经整句追赶平滑；原生标记接入共享paragraph motion，普通行仍用既有时间比例，未给无词时间的普通LRC虚构逐字信息。字体family/revision加入身份，字重/字距沿原key变化；clear释放测量Canvas。
- 逐点与原源码对照绝对/相对词时间、零时长、边界、词间停顿和倒退；偏移及双语分组保留word字段；实际StageLyricRows模拟renderer挂载覆盖不等宽W/iii/汉字、停顿、seek、字体revision及切普通行清native标志。77文件391项音乐回归、typecheck、71来源及480字体/许可证校验通过：/tmp/mineradio-stage91-karaoke-final.log、suite.log、types-final.log、upstream.log。初稿错误与修正见根LESSONS。
- 这是原YRC输入/舞台链源码与自动验证，不代表当前用户真实歌曲含逐字数据，也不代表原生GPU/实屏逐字验收。增强LRC尖括号时间目前仍仅作正文清理，未在本阶段宣称全格式逐字支持；普通歌词/独立桌面歌词仍需最终实屏核对。离线分析继续跳过，旧A样本、原生全部页面按钮/360缩放/后台热键/GPU性能及Windows/Linux仍待。goal active、M9未开始，不提交/推送/发布；开发包结果另记。

阶段91开发包补记（2026-11-18）：初次构建因测试fixture类型不完整退出1，修正后types-final.log退出0、fixture-final.log三项通过；build-final.log退出0，个人非商业视觉开启、诊断关闭，开发包336.38MiB。系统codesign --verify --deep --strict退出0，signature.log；最终dist480字体/许可证hash一致。本轮未启动新包或操作当前用户窗口，未公证/发布，原生GPU/实屏仍待。


### 阶段92（2026-11-18）：YRC整段时长推断与验收索引校正

- 核对当前接线发现阶段91对原parseYrcText逐行调用，缺失/零行时长无法沿原finalizeLyricLineDurations取下一行时间。改为先收集明确YRC行并整段交原函数；再合并普通LRC/KRC行。native行先入时间排序与去重，同句同时间的普通行不会使已有words丢失；原混合格式分支保持。
- 新回归覆盖乱序YRC零行时长、下一行推断与原parseYrcText全量结果一致，以及LRC重复句位于YRC前/后两种顺序均保留words/duration。77文件392项完整音乐回归、typecheck、71来源记录及480字体/许可证校验均已确认终态通过：/tmp/mineradio-stage92-karaoke.log、suite.log、types.log、upstream.log。构建结果另记。
- 当前验收清单顶部原停留阶段89，已更新到92，并将阶段90标题原row渲染、阶段91YRC真实字词输入从旧源码缺口中收敛；不覆盖历史阶段记录或抹除原生缺口。没有把增强LRC全格式支持作为原版迁移完成证据。
- 本轮仍仅Tauri源码/自动验证。原生全页面/按钮/全预设字形、物理360/缩放/旋转后命中、后台热键、GPU性能、Windows/Linux和旧A样本播放失败未验收。离线分析按用户要求跳过；不操作当前用户窗口，goal active、M9未开始，不提交/推送/发布。

阶段92开发包补记（2026-11-18）：/tmp/mineradio-stage92-build.log已确认退出0，诊断关闭、个人非商业视觉开启，336.38MiB；系统codesign --verify --deep --strict退出0，signature.log，最终dist480字体/许可证hash一致。未启动新包/操作用户窗口，未公证/发布。只读核对原/tmp/boxplayer-mineradio-native-check/BoxPlayer-Check-A.wav仍存在，WAV单声道22050Hz/1984500帧即90秒；不能把旧来源播放失败归因为文件丢失，也未据此宣称UI播放恢复。


### 阶段93（2026-11-18）：旧A样本真实解码与持久授权证据收敛

- 只读核对开发目录local-music-files.json及library.sqlite3不可变只读快照，未访问账号库/修改用户数据。快照仍8首，A有file_id、本地身份与mediafile locator，locator对应持久文件授权且实际WAV仍存在；未见第三方播放来源标记。不可变读可能不含未checkpoint WAL，不据此称当前运行窗口状态已验收。未在产物或文档写token/私密行数据。
- 新增显式ignored的selected_local_sample_decodes_pauses_and_seeks_with_live_spectrum，路径由BOXPLAYER_MUSIC_LOCAL_FIXTURE提供。独立测试进程用同捆绑libmpv、volume=0和现有Spectrum graph加载原A：推进≥0.4秒，pause维持至少250ms不漂移，暂停中精确跳至10秒、恢复推进≥10.4秒，并读取同解码1024点谱及非零有限RMS。最终1项实际运行通过：/tmp/mineradio-stage93-local-decoder-pause-final.log。没有启动新应用窗口、复用用户播放会话或执行离线节奏分析。
- 既有持久授权3项、双音乐窗口恢复授权1项、音乐来源/窗口owner/暂停/控制4项均真实执行通过，合计8项：local-grants.log、window-grants.log、source-owner.log（均/tmp/mineradio-stage93-前缀）。这些是独立进程测试，不代替用户当前窗口里的播放操作。
- 日志只统计错误码，未输出私密URL/会话。近期记录仅有SESSION_STALE，不能与A失败关联，不认定根因为会话交接。已有证据将旧A缺口收敛为实际界面加载/会话复现；文件存在、持久授权快照和当前捆绑解码可用，UI修复仍未证明。
- 重新发现工具并按插件目录检索computer-use/Mineradio，未得到相关可用连接；当前工具集中仍无原生操控接口。未用shell GUI/CDP绕过。原生逐页/按钮/预设、物理360/缩放/命中、后台热键、GPU性能及Windows/Linux仍待。新增仅测试及文档，生产开发包仍为阶段92已签名336.38MiB包，本轮未重建或启动；前端392项为阶段92已验结果，不声称本轮重跑。goal active、M9未开始，不提交/推送/发布。


### 2026-11-18 收尾审计：goal blocked，未完成

阶段91、92、93以及本次工具列表核对均确认当前会话缺少原生电脑操控接口；阶段93插件目录检索也未找到相关可用连接。源码/测试推进后的剩余关键验收依赖真实窗口：原版逐页逐按钮与字形/预设对照、360拖拽缩放与旋转后命中、后台热键派发、旧A界面加载失败复现、GPU性能及其他系统运行。不能用新增mock/重复构建代替这些证据。当前没有足以支持下一次故障修复的实屏证据，goal已按持续阻断规则设为blocked，完整objective保留、未标complete。恢复本会话的Mineradio/BoxPlayer原生电脑操控连接后继续；仅解锁Mac不能恢复缺失接口。现有已签名开发包仍为阶段92；阶段93真实解码及8项授权owner测试证据保留。未重启当前应用、未修改用户数据、未提交/推送/发布，M9未开始。


2026-11-18 恢复后的阻断审计第3轮：连续三轮均未出现可用原生电脑操控接口，第1轮Mineradio插件精确检索为空，第2轮排除语音专用读取与Figma文件操作，第3轮直接操控工具列表仍为空。连接恢复请求尚无回复；剩余实屏对齐、物理输入、后台热键与旧A界面失败复现无法推进，需恢复本会话原生操控连接。目标重新标记blocked，完整objective与阶段92开发包/阶段93验证成果保留，未标complete，M9未开始。未新增产品改动或重复构建，未修改账号/曲库/现场状态，未提交/推送/发布。
