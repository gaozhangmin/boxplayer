# Mineradio 音乐迁移

### 阶段64（2026-11-17）：控件缩放与普通窗口输入复核

- 本轮先读取用户最新状态：月蚀、59%缩放、全沉浸on、系统全屏、夜曲1:09暂停。未切其它预设或重置视角，保留当前相机基线。Window菜单激活后，Escape通过原生键盘事件退出全沉浸，随后视觉控制台能打开；全沉浸隐藏控件时AX节点仍在，直接click并未打开，不能把这种无变化写成点击通过。
- 原生点击拉近，AX比例59→74%；点击拉远恢复59%。截图未及时表现明确的几何大小差，因此只确认按钮状态往返，不称最终缩放视觉已通过，也不代替滚轮/捏合/拖动。
- 临时通过View→Toggle Full Screen退出系统全屏，AX出现close/full screen/minimize窗口控件，确认普通窗口；坐标drag仍noWindowsAvailable，故不是只在系统全屏发生。没有使用替代GUI注入或重启绕过。
- 已再次Toggle Full Screen恢复系统全屏、点击全沉浸恢复on，控制台关闭，月蚀/59%/夜曲1:09暂停保留。全部预设画面和物理拖动/hover跟拍仍未验收完成。
- 本轮只原生复核与记录，无业务改动、无重复构建/回归；沿用阶段62的245项/42来源/类型/签名基线。分析跳过，goal active，M9未开始，无提交推送发布。

### 阶段63（2026-11-17）：用户打开窗口后的新包实屏

- 用户回复“已打开”后恢复AX读取。旧实例经正常Quit、inventory确认isRunning=false后，从明确bundle启动阶段62的326.14MiB签名开发包。我的音乐仍8首，最近夜曲实际播放后暂停到1:09/3:46，原账号/来源/歌单保留。
- 初始Sonic画面能见标题/歌单架/底部点阵，切月蚀后截图仍似旧帧；经原生Window菜单→BoxPlayer Dev（makeKeyAndOrderFront）激活窗口，实际截图更新为完整月蚀环形频谱、世界标题、右侧歌单架及底栏RGB折射光晕。此前部分背景截图不能用于判断渲染失败或预设外观通过；本轮仅对这个激活后的月蚀画面确认显示，不扩大到全部预设。
- 坐标click和drag均返回noWindowsAvailable，即使AX/截图有效；按bundle ID重绑又发现多份M3旧候选共用ID，回到明确路径继续，没有启动候选包。物理拖动/滚轮/hover跟拍本轮未通过，不能用按钮/fixture代替。
- 工具随后报告用户改变窗口，刷新确认全沉浸on；截图可见用户调整后较小环形频谱和标题、固定侧边歌单架及光晕。保留用户最新全沉浸/窗口/缩放操作，没有恢复旧29%或强制切回Sonic。最后确认主窗口、夜曲1:09暂停、月蚀、全沉浸on；最新缩放未读，不猜值。
- 本轮恢复实屏证据，无新增业务修改或重复构建；前阶段最终58文件245项/42来源/类型/签名证据仍有效。待完成：全部预设与最终标题风格对照、物理交互/hover跟拍、完整实时原版检测、后台热键及性能。分析继续跳过，goal active，M9未开始，无提交推送发布。

### 阶段62（2026-11-17）：已有节拍表的原版镜头调度

- 新增原03-beat-dj-state、02-beat-camera-runtime、04-beat-map-runtime快照，抽取原scheduleBeatCamera/merge/updateBeatCamera/updateCinema及MR/DJ相机游标调度。只接音频时间、播放状态和已有节拍表，不抽取音频读取、分析任务、提供商、原pulse播放副作用。42来源live校验通过。
- 已有map时，Stage不再使用简化CinemaCamera偏移替代：原事件attack/hold/release、combo、MR/DJ限幅、姿态drift/kick与punch分别传给焦点插值和FOV镜头。适配旧peakTimes/pulseBeats、排除camera:false；会话/map/模式变化、seek和resume重新对齐游标，pause按原衰减并清事件。用户已跳过的分析没有执行。
- 实时检测仍是宿主RealtimeBeatEngine；无map沿用原有实时适配。本轮不声称完整实时原版检测、音轨动态profile或分析验收完成。focus使用实际映射punch调速，普通/Sonic坐标及用户360度绕转仍保留。
- 新7项覆盖MR/DJ原事件、暂停非零punch衰减、seek/切歌清理、禁用/弱非主拍、五类combo有限值；完整Stage传入节拍表后真实相机FOV低于45度，证明已接线。初版DJ因遗漏beatEventTime失败，补齐后通过。最终58文件245项音乐回归、类型、326.14MiB签名包/deep strict通过。证据：/tmp/mineradio-stage62-beat.log、mineradio-stage62-beat-final.log、mineradio-stage62-beat-cases.log、mineradio-stage62-frame.log、mineradio-stage62-suite-final.log、mineradio-stage62-types-final.log、mineradio-stage62-build.log、mineradio-stage62-upstream.log。
- 原生仍cgWindowNotFound，未因观察失败重启；阶段62包未实屏，不能外推GPU画面或真实音乐听感通过。最后原生确认仍阶段55主窗口100%、夜曲2:13暂停，独立窗口29%未恢复。全预设/最终视觉与物理交互/后台热键/性能继续待验；分析跳过，goal active，M9未开始，无提交推送发布。

### 阶段61（2026-11-17）：大小参数作用于三维组

- 原版layoutScale使用lyricScale缩放stageLyrics.group。迁移版原先仅把lyricSize乘到纹理字体像素，固定6.1宽的世界平面抵消了可见字号变化。现纹理字体保持42，歌词及备用标题外组按lyricSize缩放，普通2.05/Sonic1世界单位同步，偏移按同一单位换算，不更改用户保存数值。
- 完整舞台帧测试使用真实世界矩阵和相机投影，验证大小1→1.5时标题增大、1.5→0.75时歌词缩小；不再只检查参数。第一次测试错误假设透视宽度严格线性，实际组缩放也改变内部Z锚点，已修正断言并记录。相关6项及最终57文件238项通过，类型检查/326.12MiB现有开发签名包/deep strict校验通过，39来源校验通过。
- 证据：/tmp/mineradio-stage61-scale.log、mineradio-stage61-scale-final.log、mineradio-stage61-frame-final.log、mineradio-stage61-suite.log、mineradio-stage61-build.log、mineradio-stage61-upstream.log。未更改参考项目或其他平台。
- 原生仍cgWindowNotFound，未重启旧实例；新包未实屏。最后确认态仍为阶段55主窗口100%、夜曲2:13暂停，原独立窗口29%未恢复。完整节拍调度/全部预设/最终标题及物理交互对照/后台热键/性能仍待完成；分析跳过，goal active，M9未启动，无提交推送发布。

### 阶段60（2026-11-17）：队列面板焦点与退出延迟

- 原版isPlaylistPanelFocusActive及setFocusZone表明队列焦点由悬停触发、立即进入；队列不受歌单架static限制，离开PEEK_HIDE_DELAY=170ms后退出。新快照只抽取这一常量，不执行peek/upload脚本；39来源live校验通过。
- PageMusic的主队列面板和底栏弹出队列传入根元素pointerenter/leave；只有可见且active的面板悬停才设置queueFocus，面板开关或页面active变化清除旧悬停。共用Stage接入queue优先级，即使歌单架关闭或static也可使用原queue角度0.40/phi0.05/radius5.8/lookAt(-1.2,0,0)。减少动态时不触发。
- 跟拍工厂使用立即进入/170ms退出，保留原静态歌单架与队列的区别。工厂回归验证原距离、目标、static兼容和120ms仍停留/171ms退出；完整舞台帧实际传queueFocus后验证相机移动。相关4项及57文件238项音乐回归通过；最终构建含typecheck，326.12MiB既有签名包及deep strict验证通过。证据：/tmp/mineradio-stage60-focus.log、mineradio-stage60-suite.log、mineradio-stage60-upstream.log、mineradio-stage60-build.log。
- 主/独立窗口均复用此PageMusic路径，只做源码及fixture核对，不外推原生两窗口操作通过。原生仍cgWindowNotFound，未重启旧实例，新包未实屏；最后确认仍阶段55主窗口100%、夜曲2:13暂停，原独立窗口29%未恢复。
- 独立beatCam.punch与完整节拍事件调度、全部预设画面、最终标题/物理交互对照、后台热键及性能仍待完成。分析跳过，goal active，M9未开始，无提交推送发布。

### 阶段59（2026-11-17）：歌单架动态焦点接线

- 核对发现旧cameraMode只让卡片朝向相机，未接原版setFocusZone/activateFocusZone对应的相机推近。现提取activateFocusZone和updateCamera的焦点目标/角度半径插值段，静态不激活，动态悬停260ms后进入、离开120ms后退出；进入/离开速度沿用原0.24默认及控制台参数。
- 舞台卡片/边缘预览/详情面板命中传入shelf-side/stage/detail，portrait使用原高宽1.08阈值，原侧边/舞台/详情焦点角度、距离、lookAt及preset5安全构图保留；世界单位适配普通2.05/Sonic1。焦点pulse交给已接原镜头消费，用户360度绕转在焦点基线上应用，歌单架仍经独立布局投影稳定。
- 静态切换立即停用focus，关闭歌单架退出，控制台/表单等遮挡区不触发背后跟拍。宿主帧时间替代原定时器；原recenter由360度宿主交互替代，不执行壁纸歌词snap回调。队列HTML面板焦点、完整beatCam.punch及其他原动态镜头仍待接，不能称全部focus完成。
- 新2项回归验证260ms进入、原lookAt/radius、平滑返回、动态转静态、portrait/preset5和2.05单位；完整舞台帧继续通过，相关3项、57文件237项音乐回归、38来源校验通过。最终构建含typecheck，326.12MiB签名包及codesign深层严格验证通过。证据：/tmp/mineradio-stage59-focus.log、mineradio-stage59-suite-final.log、mineradio-stage59-build-final.log、mineradio-stage59-upstream.log。
- 原生getApp仍cgWindowNotFound，未因观察失败退出旧实例；新包未实屏。最后确认态仍是阶段55主窗口100%、夜曲2:13暂停，原独立窗口29%未恢复。分析继续跳过，goal active，M9未开始，无提交推送发布。

### 阶段58（2026-11-17）：标题复用原版备用歌词网格

- 追踪原lyricFallbackTextForSong/withLyricFallbackForSong及tickLyricsParticles→showStageLine→buildLyricMesh，确认原版备用歌名使用歌词网格；原SceneTrackTitle另绘64px/最大12宽/y=1.7不符，已删除这套独立画法。
- 标题改用已有StageLyrics网格：原6.1世界宽、0.2/1.46内部位置、字距/字体/字重/颜色/光晕配置，宿主偏移和旋转与歌词设置一致，cameraLock关闭以遵守歌名随舞台转动。普通世界单位2.05、Sonic单位1，避免新相机下标题尺寸再次偏离。歌单架仍独立稳定，不跟随旋转。
- 新回归与真实StageLyrics网格对照尺寸/颜色/设置更新和旧资源释放；完整舞台帧验证Sonic和普通预设的标题单位。专项5项、最终56文件235项音乐回归通过；首次构建因新测试通用Mesh类型报错，修正后类型检查及最终326.12MiB签名包/codesign深层严格校验通过。38来源校验通过，未修改参考项目。证据：/tmp/mineradio-stage58-focused.log、mineradio-stage58-focused-final.log、mineradio-stage58-suite-final.log、mineradio-stage58-typecheck-final.log、mineradio-stage58-build-title-scale.log、mineradio-stage58-upstream.log。
- 原生窗口仍cgWindowNotFound，未重启旧实例；阶段58包未实屏，不能据网格fixture宣称最终标题完全对齐。独立窗口/29%仍未恢复；最后原生确认仍是阶段55主窗口100%、夜曲2:13暂停。
- 完整焦点跟拍/独立beatCam.punch调度、全部预设GPU画面、物理交互、后台热键、性能及最终视觉对照仍待完成。分析跳过，goal active，M9未启动，无提交推送发布。

### 阶段57（2026-11-17）：原版预设镜头脉冲与FOV恢复

- cover-upstream新增03-focus-cinema-camera.js来源，只提取updateCamera中cameraShake至camPunch衰减的原版镜头语句；38份指定来源live校验通过。转场工厂内原有camPunch现在由真实相机消费，不再丢弃。
- 舞台用原版45度FOV、MR/DJ脉冲系数、近推0.24/恢复0.12速度、横滚与0.86衰减，替代固定FOV恢复及旧代理roll。cinema关闭或减少动态时震幅为0。宿主传入现有radius/roll kick；原版独立beatCam.punch调度尚未迁入，当前显式为0，不声称完整beat/focus镜头已迁完。自由相机镜头不在本次接线范围。
- 新回归对真实PerspectiveCamera验证预设脉冲FOV、投影矩阵、衰减、零震幅与横滚；相关4项及55文件234项音乐回归通过。最终构建包含typecheck，326.12MiB现有开发签名包与codesign deep strict通过。证据：/tmp/mineradio-stage57-focused.log、mineradio-stage57-suite.log、mineradio-stage57-upstream.log、mineradio-stage57-build.log。
- 原生getApp仍返回cgWindowNotFound，inventory确认旧实例仍运行；未因观察失败重启。阶段57新包尚未运行验收；最后确认运行态仍为阶段55主窗口100%、夜曲2:13暂停。完整GPU画面、物理交互、focus/beat调度、标题细节、后台热键和性能继续待验，分析跳过，goal active，M9未开始，无提交推送发布。

### 阶段56（2026-11-17）：新包原生复核与完整帧回归

- 正常退出旧实例、inventory确认停止后启动阶段55签名包；首页8首音乐仍在，最近夜曲播放及暂停到2:13/3:46。音域回响可见标题/歌单架和底部蓝色点阵，无法据此确认参考环形频谱；切月蚀后截图只见背景和底栏，仍未取得完整GPU画面，不能标视觉通过。
- 已撤销恢复音域回响、关闭控制台并保持暂停。原先独立窗口缩放29%，本轮reset到100%；尝试恢复独立窗口和29%前，原生工具重新出现cgWindowNotFound，重连同一实例仍失败，未再退出或重启。当前最后确认主窗口、100%、夜曲2:13暂停；不声称恢复了29%或独立窗口。
- 新增stage-frame.test.ts：真实场景对象/预设工厂/相机/帧调度，覆盖Sonic动态导入后的实际root和切回普通预设的25帧。WebGLRenderer只替换GPU提交，不能验证驱动着色器编译或屏幕输出。未复现JavaScript帧中断，保留GPU/捕获问题待查，不擅自归因。
- 本轮只新增回归与记录，未改业务代码，未重复构建。最终测试结果见/tmp/mineradio-stage56-suite-final.log，单项见mineradio-stage56-frame-final.log。原版动态镜头/全部预设/标题细节/物理交互/后台热键/性能仍待补；分析跳过，goal active，M9未开始，无提交推送发布。

### 阶段55（2026-11-17）：原版相机基线与歌单架镜头补偿

- 新增原01-orbit-free-camera.js来源，直接提取defaultOrbitStateForPreset，37来源live校验通过。PresetCamera沿用原theta/phi/radius，普通粒子按宿主2.05倍世界单位换算，Sonic使用原单位；镜头改为原45°。不同预设不再共用正面17.2视角。
- 切换预设重置绕转/缩放，预设5保留视角并换算单位。同编号的Sonic异步加载也单独更新尺度。歌单架保留独立布局镜头，增加投影比例补偿，使45/58/72度镜头下屏幕位置与Raycaster命中一致；歌名保持场景透视。
- 初版两项坐标尺度回归失败并修正；专项20项、全音乐54文件232项、37来源校验通过。最终构建包含typecheck，326.12MiB开发包和codesign深层严格验证通过。证据：/tmp/mineradio-stage55-camera-scale-before.log、mineradio-stage55-camera-tests.log、mineradio-stage55-suite-final.log、mineradio-stage55-build-final.log、mineradio-stage55-upstream.log。
- 原生仍是阶段54实例，可见标题与歌单架，未取得可核验频谱。工具随后提示用户改变窗口，刷新确认已移至独立窗口；保留当前操作，未退出或重启。阶段55包已构建但尚未实屏，旧实例画面不能证明新相机通过。
- 完整focus/cinema/punch、所有预设有效画面、标题细节、物理交互构图、后台热键和性能继续待验。分析跳过，音乐goal active，M9未开始，无提交推送发布。

2026-11-15 用户授权启动goal。目标是Tauri音乐库及播放器，不属于M9，不更改Electron/Android/Apple/参考项目，不提交/推送/发布。保留账号、曲库、历史、收藏、歌单及其他会话改动。

## 产品与数据边界

- 首页“我的音乐”，保留原版音乐快捷卡片与曲库/队列入口，移除壁纸、视频壁纸、日期时钟、平台聚合和登录平台提示。
- 只播放本地、用户网盘和已配置媒体服务器文件。QQ/网易云/酷狗/酷我/汽水/Spotify等第三方平台不得提供音频解析、试听、播放、下载、自动换源或音频预加载。
- 元数据/封面/歌词的提供商与音频来源分开：用户曲库文件的metadata_provider=qq不影响其播放；单独的平台搜索结果不是文件身份，不能排入队列。未接搜索API的平台不显示可用入口。
- 现有BoxPlayer文件/账号/媒体服务器解析、请求头、原生mpv/WebAudio链路继续作为宿主能力。跨账号解析必须核对真实账号；来源策略检查不是绕过原生授权的新入口。
- 不搬Mineradio整文件元数据扫描、平台账号/解密、Windows桌面壁纸宿主或Node服务。既有文件读取预算/取消边界不因UI迁移放宽。

## 当前实现

### 第一阶段：首页原版来源迁入与播放边界

- `scripts/vendor-mineradio.mjs` 从指定目录读取5份呈现来源：原index.html、首页JS、CSS、LICENSE与NOTICE。完整源快照以.txt保存于source-audit，不作为可执行模块；记录SHA256，生成原home卡片CSS的有作用域副本。
- `MineradioMusicHome.vue` 按原卡片markup移为Vue绑定，布局去掉左侧hero/时钟/壁纸，改为整宽我的音乐卡片，数据和操作接已有曲库、随机挑选、最近播放、收藏、本地导入、网盘/服务器。保留已有置顶、专辑、歌单、搜索和曲库管理功能。
- 入口追踪确认实际显示的是PageMusicLibrary中的MusicLibraryBrowser，而不是showSources后的旧home。本次在实际browser的home分支挂载；来源管理直接打开folders，不让旧聚合home重新变成默认首页。
- `playbackSource.ts` 拒绝平台来源标识、缺文件身份的元数据和冒充local_url的普通远程HTTP地址；允许用户文件和媒体服务器身份，真实文件权限仍由宿主解析。
- musicplayerstore在load/play-next时原子拒绝非法队列；PageMusic恢复队列与解析音频前复核；musicDownload拒绝第三方平台计划。历史记录未删除，展示层排除不可播放来源。
- 未导入Mineradio server.js、平台API、自动换源、平台登录、歌曲地址解析或平台音频代理。

验证：第一轮15项通过；扩展到首页、队列策略、来源、存储、下载状态与独立窗口交接后6文件24项通过（`/tmp/mineradio-phase1-regression.log`）；类型检查通过（`/tmp/mineradio-phase1-types.log`）。原窗口交接fixture补真实本地mediafile定位符，维持原交接断言，不放宽来源限制。开发包构建/原生结果待追加。普通source guard不意味着所有账号/真实文件都已验收。

原生追加：首个325.27MiB签名包的浅色实屏发现原CSS高优先级白字与featured宽度覆盖适配，文字竖排；第二版修正后发现额外播放图标被挤到曲目卡片下一行。均在新首页作用域修正，最终包日志`/tmp/mineradio-phase1-layout-build.log`，包含类型检查/Vite/原生打包；未重建未变化的获取宿主。观察旧实例菜单退出且isRunning=false后从明确bundle启动，浅色卡片与曲目行实屏核验正常，无原壁纸、时钟或平台筛选。

从新首页推荐区实际点击本地sample，进入现有播放器，进度由0前进到15秒以上；自然切到本地mpv-sample，随后点击暂停，截图确认播放按钮为三角。此次证明新首页→现有播放器的真实本地调用链和原有续播，不是完整Mineradio播放器迁入验收。播放器的当前舞台/底栏仍作为宿主基线，后续继续迁移。返回首页前工具收到noWindowsAvailable，故不声称已验证该次返回或暂停保持；未人为删除历史/收藏或修改账号。

最终源码全量前端316文件通过/2文件跳过，2706项通过/7跳过（`/tmp/mineradio-phase1-full-tests.log`）；7跳过仍是既有真实图书/播客环境测试。指定源5份快照和原CSS生成校验通过，可用`node scripts/verify-mineradio.mjs --live`重核指定目录。未运行Windows/Linux/Apple/Android，真实网盘/媒体服务器播放尚未验收；深色及其他窗口宽度的首页实屏也待补。原全媒体Electron模板保真清单尚不代表本次Mineradio新home方向，不能把其历史exact声明当新home已逐项对齐证明。

## 后续阶段（尚未完成）

1. 原生第一阶段：首页亮暗/窗口宽度/导入与浏览/实际播放入口验证，发现问题后修复；检查新首页与原有曲库功能不冲突。
2. 原播放器视觉迁入：逐项对照指定目录的stage、原底栏、歌词、视觉设置和音乐架源码；尽量复用原shader/模块及结构。现有播放器只能视为宿主基线，不能宣称已完整迁入当前Mineradio。
3. 数据与能力适配：原队列、收藏、歌词/自定义封面、实时音频、音效、快捷键和独立窗口逐项验收；按用户文件来源保留功能，删除平台音频fallback/预加载链路；如有新增数据结构采用保留式迁移。
4. 最终验收：来源清单/许可证、原生包、针对性和完整自动回归，明确真实网盘/媒体服务器、Windows/Linux未验收项。未完成前goal保持active。

## 2026-11-15 用户追加：以运行中的 Mineradio 为准重构整个音乐界面

用户要求直接操作 /Applications/Mineradio.app，逐个页面/按钮对照，推翻既有音乐界面。先前首页适配和宿主播放器基线不作为最终 UI。继续遵守无壁纸/时钟、只播放本地/用户网盘/媒体服务器、无平台音频解析/下载/换源的约束。

### 原生参考首轮观察

- 已经直接打开指定 bundle 的运行应用，观察原首页、底栏和空队列面板；使用实际可访问性操作切换常用、界面、歌词、动效、系统分类，展开配色/基础画面/粒子参数。参考初始选中歌单架，可见该类分组。并未逐个验证所有控件或账号相关动作。
- 原首页左侧壁纸和日期时钟不迁；右侧卡片与搜索/玻璃入口为目标。底栏按封面/歌曲信息/喜欢/收藏 → 顺序/前后/播放/队列 → 歌词/音量/隐藏/沉浸/全屏/时间组织；原平台音质选项不迁，文件格式只按真实文件显示。
- 原控制台六类：常用、界面、歌词、动效、歌单架、系统。歌词分类已观察显示/翻译、颜色光效、字体排版、歌词动画、桌面歌词；动效含基础画面、粒子光影以及后续尚待移植的音域地形/频谱/音域方块。不能只因存在分类就声称后续项已迁入。
- 原应用多次原生坐标点击 noWindowsAvailable，可访问性分类操作部分成功；后续 getApp 连续超时并重置。首页音乐库入口未成功展开，故未宣称库内页面已原生核对。已异步请用户保持参考窗口可见，独立源码/测试工作继续。

### 重构源码（原生验收待补）

- 新 MineradioVisualConsole.vue 替换 PageMusic 内原长表单；以六类+折叠分组组织已有可执行功能，搜索设置、单项恢复、最多30步本组件设置历史与撤销。现有预设、用户档案、颜色、歌词校准、桌面歌词、字体、歌单架和帮助动作继续接原宿主状态。未搬摄像头权限申请逻辑到纯UI模块；手势继续原宿主授权链路。
- vendor-mineradio-console.mjs 从已记录的原 CSS 快照生成隔离的原控制台样式，另有 console-upstream.json 校验；不靠重写历史manifest把新方向冒充旧模板exact。
- vendor-mineradio-lyrics.mjs 静态AST提取原GLSL字符串和原1024x512 sun-bloom绘制体，保留许可证和来源hash。lyricMaterial.ts 显式适配纹理边界、进度、颜色、时钟、节拍亮度，替换原简化纵向/除零shader。纹理缓存和释放由StageLyrics实例持有。并未声称原三千行stage动画已整体迁入。
- MusicBottomConsole按原按钮区域重新排布，加入收藏/详情、隐藏/沉浸/全屏真实宿主动作，视觉入口移到原版式浮动按钮。MusicLibraryBrowser与播放器共用底栏，去掉原库页独立胶囊播放器；唯一trackKey把当前曲目定位到曲库文件，不能按同名歌曲误收藏。
- 库页顶栏改为居中搜索、圆形入口和用户曲库分类，首页重新组织玻璃卡片。保留原数据/歌单/菜单/下载用户文件等动作；未伪装平台API可用。深浅主题和窗口宽度源码适配仍需新包实屏检查。
- 新增visual/lyrics/immersive/auto-hide命令，主窗口无曲目时也能打开真实播放器控制台，替换无参数错误弹条。舞台按active状态延迟创建GPU场景、停止隐藏时RAF，避免仅打开空音乐库就在后台绘制。
- 去掉自定义背景选择、视频背景渲染与壁纸模式入口；历史IndexedDB背景blob和旧配置保留，不执行破坏式清除。舞台仅使用当前曲目封面及视觉效果。

验证记录：重构第一轮全量319文件通过/2文件跳过，2712项通过/7跳过（/tmp/mineradio-phase2-full-tests.log）；新增控件分类/撤销、原shader边界/纹理释放和底栏动作测试已通过。随后补充隐藏舞台GPU门控，需最终针对性回归和构建。原生包/所有页面按钮/深浅主题/真实网盘服务器尚待验收，goal仍active。

后续自查补充：无曲目常驻后补齐收藏同窗口事件与跨窗口storage同步，单曲写入前重读canonical；迁移旧收藏键先完成再通知，新增library-state-sync.test.ts。底栏“当前队列”打开原版式mini queue，完整歌单/队列由舞台左侧入口打开。空播放时长显示0:00；隐藏舞台的全局歌单键盘处理也按active门控。最新针对性41文件通过/2文件跳过，130项通过/7跳过（/tmp/mineradio-phase2-final-focused.log）；本段之后的最终全量和包结果待补。第一个签名新包已构建（/tmp/mineradio-phase2-native-build.log），之后的上述补充需重新打包，不把旧包当最新源码验收。

最终源码检查追加：320文件通过/2文件跳过，2713项通过/7项既有真实图书/播客环境跳过（/tmp/mineradio-phase2-final-full-tests.log）。最终包包含类型检查、Vite和签名原生打包，325.27MiB（/tmp/mineradio-phase2-final-native-build.log）；指定源快照及home/console/lyrics生成物校验通过。尚未把该最终包重新启动实屏验收；原生工具等待用户恢复可见窗口后继续，不能将第一阶段旧首页与样本播放结论用于本次新重构UI。原版其余库内页面、完整歌词/舞台模块、用户档案短码、所有原版高级参数仍须逐项迁入/对齐，不作为本轮已完成范围。goal保持active，未提交/推送/发布。

最终开发包额外签名校验：在可读取系统信任链的执行环境中，codesign --verify --deep --strict 对明确bundle返回0。受限环境首次校验报CSSMERR_TP_NOT_TRUSTED，未据此更换或重建签名身份。

## 2026-11-15 第三阶段：歌词显示、音量弹层与原版歌单侧栏

本段为当前源码，不代表全部Mineradio功能或实屏验收完成。

- `vendor-mineradio-lyric-display.mjs` 用静态AST提取原版歌词显示窗口、双语排版、动效参数和默认值，保留源快照/hash。`lyricPresentation.ts` 和 `StageLyricRows.ts` 接入实际单/双/三/影院/自定义行数、翻译、六类动效、字体、滚轮浏览与点击文字定位；同行双语在显示层归并，不改元数据缓存。行对象共享时钟与纹理，快速跳转限制退场行数量并释放资源。正常WebGL舞台不再叠加整份DOM歌词，保留可访问文本及GPU不可用时的完整回退。
- 原生参考再次成功读取并截图，确认音量按钮点击展开三行玻璃弹层，含音量、淡入与淡出；默认淡入460ms、淡出420ms。`MusicBottomConsole`改为实际range输入，点击展开不会静音，百分比按钮显式静音，Esc/移出焦点关闭。曲库和播放器共用控件/命令/偏好。
- `PlaybackEnvelope` 对实际WebAudio或mpv控制桥做串行音量渐变，不搬平台音频图；会话变更、seek、音量操作和连续播放/暂停使旧包络失效，旧延迟不会暂停新曲目。用户目标音量在暂停后恢复供下次淡入。偏好沿用独立Tauri pm存储，新字段补默认，不删除现有设置。
- 左栏改为原版“当前队列／我的歌单／我的播客”。收藏/最近播放保留为歌单集合，现有自建歌单可浏览、新建空歌单、刷新，播客仅使用当前自有音频候选，不增加平台登录/电台音频。持久化添加同窗口事件，两个界面订阅，单曲收藏到歌单前重读当前列表；未清空用户歌单。队列过滤保留原始sourceIndex，旧平台记录不变成播放入口。

验证：`node scripts/verify-mineradio.mjs --live` 校验12项源快照及生成物通过。完整前端测试324文件通过/2文件跳过，2731项通过/7项既有真实图书和播客环境跳过（`/tmp/mineradio-phase3-full-tests.log`）；涵盖双语/行窗口/纹理生命周期、音量弹层、淡出取消/会话交接、旧平台条目过滤、歌单浏览和创建。独立类型检查已通过（`/tmp/mineradio-phase3-final-types.log`），最终开发包正在构建，结果另附。

原生验证边界：本阶段已再次成功看到安装的Mineradio音量弹层；随后读取Mineradio和BoxPlayer Dev均返回cgWindowNotFound。未重复要求用户解锁，未把原版截图当迁移后的BoxPlayer已对齐。尚需新包实屏歌词/音量/侧栏、浅暗主题与窄窗口、本地实际播放及真实网盘/媒体服务器验收。原版高级视觉、预设卡片与MR2档案互操作仍未全部迁入，goal保持active。Electron、Mineradio源码只读；未提交、推送或发布。

### 第三阶段最终回归与实屏发现修正

最终完整前端325文件通过/2文件跳过，2732项通过/7项既有真实环境跳过（`/tmp/mineradio-phase3-final-full-tests.log`）。实际挂载PageMusic新增resident-player-load回归：不mock整个播放器，验证空状态挂载后连续两次自有文件请求均到达音频加载桥；原只监听sidePanel的条件已删除。该测试仍mock音频引擎/元数据，不冒充真实声卡播放。

实屏发现并修正两类样式问题：上游home保留列号和important玻璃背景导致首页错位/卡片透明；亮色主题只改弹层父级而子行仍浅色。最终包已重新构建（含类型检查，`/tmp/mineradio-phase3-final-native-build.log`，325.28MiB），正常菜单退出旧进程并确认isRunning=false后用明确bundle重新打开。实屏确认“我的音乐”卡片在当前宽度2×2排列、背景/边界可见，亮色三行音量弹层标签及数值可读，舞台暗色弹层保持暗底。

从最终包新首页实际点击sample.wav，AX/截图确认加载正确标题、WAV格式及进度0:11/0:20，播放按钮显示暂停图标。点击暂停时工具再次cgWindowNotFound，随后读状态也失败；故此段只确认本地实际点歌/播放，不声称暂停、最终停播或下一曲结果已验收。原版歌词动效/新左栏及所有页面按钮仍需更多实屏对照；未新增真实网盘/媒体服务器成功结论。goal继续active。

## 2026-11-15 第四阶段：原版 MR2 存档、预设卡片和实际着色器

当前实现，goal仍active；不将本段解释为整套音乐播放器已完整复刻。

`vendor-mineradio-archives.mjs` 静态AST提取原MR2编解码器、213个固定字段序号、规范化默认值与原预设名称/描述/图标。函数重名时取源码最后一份声明，符合浏览器真实语义。原默认值里的系统/摄像头字段只作为档案数据，不导入内存提权、平台音频、摄像头权限或壁纸运行逻辑。`visualArchives.ts` 显式映射旧宿主字段，原版未接入字段保留在档案快照中。新导入不会开启摄像头或壁纸。

`MineradioArchives.vue` 替代旧四槽实现，提供不限四个存档、新建、应用、保存、命名、复制真实MR2码、JSON文件导入/导出及拖放；删除可撤销。继续使用原pm.visualFxSlots数据，保留全部既有槽，不截断为四个。写前读当前canonical列表，同窗口和跨窗口同步；读取失败保留原字符串并禁用覆盖写入；错误在面板内说明，不用全局长错误条。尚未对实际系统剪贴板、文件导入导出或跨窗口都宣称原生验收。

原生参考已实际点击Mineradio“复制码”，将剪贴板粘到其原输入框取得 `MR2:1.JWzEsWyJkIixbMTg3LHRydWUsMTk5LHRydWVdXV0.0OJ0GX8`，读取后清空恢复原来空白草稿，未修改其存档。该真实应用生成的非敏感视觉码成为自动兼容回归；另有固定字段/校验码、损坏输入、旧JSON、七个槽保留和Vue按钮操作测试。

`vendor-mineradio-cover.mjs` 从原版提取完整cover/bloom GLSL、UV网格和圆点纹理，替换之前通用简化着色器。`visualPreset`在共享配置中存储原序号，原版卡片切换实际几何，不再使用自创的“电影/低负载/色彩”等替代预设列表。已接原几何模式0–6、9–12共11张；7/8两种独立Sonic渲染器仍未迁入，不暴露会执行错误形态的占位按钮。星河只保留粒子效果，无壁纸媒体、视频或时钟。原辉光材质替代旧宿主额外Bloom后处理。

安魂活跃路径使用原五浮点模型、kind/seed属性、原普通透明混合/明暗着色器和下颚/呼吸动作；原资产与当前public文件SHA256一致并加入来源校验，52416点。旧上游宿主SkullPreset.ts仅作为历史vendored源码存在，不再由活跃舞台调用其三浮点解析或模拟几何。只在真实资产读到并验证后创建，失败不会每帧请求。舞台暂用宿主相机/2.05展示比例适配；没有声称原相机、歌单避让构图和全部原动效已对齐。

本阶段第一个签名包325.36MiB已正常退出旧进程、确认isRunning=false后启动，实际点击原版式卡片切换圣环（可见同心倾斜环）与安魂（可见立体细点骷髅）；证明原GLSL在本机WebView实际渲染，不能外推其他11项、完整音频驱动或跨平台。实屏还发现旧CSS隐藏折叠标题，随后已修正分组头/正文可访问状态和四列滑块，最终包与回归结果待追加。

尚未完成：7/8独立Sonic视觉、原全部高级视觉参数和镜头、原歌单架完整细节、逐页面/逐按钮/主题宽度对照、真实网盘和媒体服务器运行、最终本地播放/暂停/独立窗口完整闭环。Electron及指定Mineradio源码保持只读；未提交/推送/发布。

### 第四阶段最终检查与实际按钮验证

类型/Vite/签名开发包成功（`/tmp/mineradio-phase4-final-native-build.log`，325.36MiB），codesign --verify --deep --strict返回0。原22项源快照/生成物及真实骷髅资产校验通过。完整前端先出现一次Arco消息定时器在测试环境销毁后访问window的未处理错误，不能算整轮通过；对干净的source-drive-trash测试补Message.clear并等退出完成后，清洁完整回归327文件通过/2文件跳过，2743项通过/7项既有真实环境跳过（`/tmp/mineradio-phase4-clean-full-tests.log`），无未处理错误。未改文件管理生产行为。

最终折叠包已正常重启，实际看到分组标题，折叠预设后卡片从AX树消失；用户存档仅展开后可访问。将原应用实际生成的MR2码输入BoxPlayer，实际点击“导入短码”，出现新“短代码存档”；点击复制反馈“已复制MR2短码”；命名为“迁移验证（临时）”成功。只移除本轮新建的临时条目（UI仍可撤销），清空临时草稿，原有存档/账号/歌单不动；预设恢复此前的封面0。文件导入/导出、应用/保存、跨窗口同步仍只经过自动测试/源码检查，不宣称都完成系统原生验收。

从本轮最终折叠包首页真实播放sample.wav，到0:16/0:20，再自然进入本地mpv-sample.m4a；点击暂停截图为三角播放图标，0:14/0:29，之后关闭音量弹层再次截图进度仍相同。证明本地点歌、自然下一首、实际暂停和保持，未把fixture或UI按钮调用当真实网盘/服务器成功。

实播时另见用户在空播放器触发的窗口切换提示残留顶部；最后追加按钮空态/加载态禁用和按新播放序号清理旧提示，自动窗口失败回滚错误保留。该补充通过15文件/56项相关回归，新增具体错误生命周期断言再测与最新构建结果另附。上述2743完整结果发生在这项窗口补充之前，不能冒充该最终小改已完整回归。

窗口补充最终7项回归通过（`/tmp/mineradio-phase4-window-final.log`），最新开发包含类型/Vite/原生构建与既有身份签名（`/tmp/mineradio-phase4-window-native-build.log`，325.36MiB），严格签名校验返回0。随后两次原生读取/重连均cgWindowNotFound，尚未将这个最后的窗口按钮小修重新启动实屏确认；此前折叠、MR2导入复制命名、圣环/安魂GPU与本地播放暂停的证据均来自本阶段相应已重启包，不能替代最后小修的实屏。未重复要求用户解锁。

继续入口：剩余7号视觉在指定参考`public/sonic-topography-preset.js`，8号在`public/sonic-workshop-preset.js`及`public/vendor/sonic-workshop`（须先核对许可证和纯视觉边界，不能随音频/平台运行时搬入）。当前`MineradioPresets.vue`暂时排除7/8；下一阶段接入真正渲染器后恢复其原顺序，不能只取消过滤而渲染错误几何。歌单架及相机仍是宿主适配，需继续原版源码/原生逐项对照。goal未完成，保持active。

## 2026-11-15 第五阶段：原生歌单架控件与个人非商业 Sonic 7

用户已回复本次仅用于个人非商业运行。Preset 7原文件声明源于yin-yizhen/sonic-topography 1.1.1 commit3ff303e，其对应LICENSE为Non-Commercial Learning License，不能用Mineradio主GPL覆盖。保留独立SONIC-LICENSE、NOTICE和来源快照；默认构建不显示/载入该效果，个人开发包用VITE_MINERADIO_PERSONAL_VISUALS=1显式开启。未获得或声称商业分发许可，不提交/推送/发布。第8号Workshop来自另一作者CmzYa的Steam Workshop 3747222633，指定参考只有编译后React包和桥页；未查到明确可移植许可，仍未导入/开放，不用iframe或整包React替代Vue重写。

已通过原生Mineradio逐组打开并读取“详情页位置”7项、“详情页动画”5项、“唤出动画”8项实际控件和默认值。vendor-mineradio-shelf.mjs抽取原纯设置/边界/时长插值，新增20字段到MusicFxConfig、Vue控制台、MR2双向转换和3D详情/歌单渲染。详情位置/缩放/角度/行距改动无需重建或关闭已打开的详情；展开/关闭/入场时长、位移、视差和召唤错层作用于渲染。仍保留宿主卡片几何、详情版面和相机适配，镜头进入/离开参数目前控制宿主动态卡片对齐，不冒充原版整套orbit.focus跟拍。

vendor-mineradio-sonic.mjs将原Sonic7纯视觉IIFE改成显式THREE/palette输入的工厂，保留原地形GLSL、实例化网格、浮块/流星/尾迹/涟漪。无React、iframe、平台API、下载、音频获取或壁纸逻辑。通过Vue舞台按需加载，退出/卸载释放GPU几何/材质，迟到导入被生命周期token丢弃。新增原SonicGround设置和21个数值滑块/颜色/开关；MR2保留这些字段。WebAudio提供真实八频段，原生音频引擎若无分析器只接受实际离线beatMap，未用模拟律动冒充音频分析。点击涟漪按原鼠标释放位置/按下时长映射，拖动不触发点击涟漪。

第一包原生已重启：从“我的音乐”实际点击本地sample.wav，加载中禁用独立窗口，载入后启用且旧窗口提示消失；观察0:08/0:20、0:19/0:20后自然切mpv-sample.m4a到0:11/0:29，点击暂停后0:20/0:29。实际切选Sonic7成功，新增三组歌单架设置显示；滑块从0改到-4.8、恢复按钮回0，预设也恢复0，未改用户其他参数。首包地形取景仍受宿主相机压在底部，故未认定视觉验收通过；已追加原Sonic相机基线/45°FOV与旧星点隐藏，最终构建实屏另记。

自动回归17文件60项通过（/tmp/mineradio-phase5-camera-tests.log），包括真实Three实例化地形/涟漪/释放、详情变换/持续关闭、MR2往返、控件恢复与既有窗口状态；类型检查和首个325.38MiB个人开发包已成功（/tmp/mineradio-phase5-native-build.log）。最后相机补充完整回归及最终开发包验证正在进行。goal保持active，尚未完成所有页面/按钮、真实网盘/媒体服务器、独立窗口双向交接和全部取景/主题验收。

第五阶段补充验证：第一次默认并发完整回归出现source-drive-trash单个5000ms超时（328文件/2747项通过、1失败），未当成功；该文件独立8项通过（/tmp/mineradio-phase5-trash-isolated.log），不改无关网盘实现或延长测试时限。降低至4个worker后全套329文件通过/2文件跳过，2748项通过/7项既有环境跳过，无失败（/tmp/mineradio-phase5-bounded-full.log）。标准前端构建通过（/tmp/mineradio-phase5-standard-build.log），输出没有sonic-upstream chunk及sonic-topography-root/uSubBass/sonicTime运行符号；个人包有独立sonic-upstream chunk。相机补充最终个人包构建结果另记。

实际独立窗口双向交接已在第五阶段首包确认：mpv-sample.m4a暂停于0:20/0:29，点击“独立窗口”，独立窗口加载后同曲目/双曲队列/进度0:20/0:29且为播放三角图标；点击“返回主窗口”后恢复0:20/0:29，开关音量弹层后进度仍相同、保持暂停，未见旧“请等待载入”残留。此项取代此前“真实双向交接未验证”的历史状态，但不扩大到播放中无缝交接、Windows/Linux或真实网盘/服务器。

### 第五阶段最终视口包与原生结论

最终包为/tmp/mineradio-phase5-viewport-build.log，包含类型检查、Vite、Rust/macOS开发包和既有身份签名，325.38MiB，退出0；codesign --verify --deep --strict返回0。原29项来源快照/生成运行文件校验通过。本轮完整329文件/2748项成功发生在最后共享旋转更新和卡片投影边界两个小修之前；这两个最终小修后17文件61项专项回归通过（/tmp/mineradio-phase5-viewport-tests.log），没有把前面的完整结果当最终小修全套重跑。

已正常退出旧进程、确认isRunning=false，再以明确bundle路径重开最终包。Sonic7使用原phi=.18、radius=8.4与45°FOV，旧星点不再叠加；实屏可见低位蓝色地形网格。原版sideX=3.18在内嵌视口仍会裁掉歌单右缘，最终用实际相机投影与卡片宽度约束默认锚点，保留用户offset及自由镜头行为。aspect=1/1.3/2自动回归通过；最终实屏右侧当前队列卡片四边完整显示，切回封面0后恢复原相机/封面粒子，测试结束mpv-sample.m4a暂停于0:13/0:29，截图为三角播放图标，控制台收起。

不能扩大这次结论：没有获得与原版同viewport的Sonic实屏对照（原版可见卡片点击仍noWindowsAvailable），也未验证mpv实时PCM八频段或所有音乐视觉音频响应；无分析器/离线beatMap时Sonic不伪造音频输入，当前实屏主要证明真实GPU地形可见与布局边界。Sonic完整视听一致性、其余页面/控件、文件存档导入导出、主题/窄窗口、真实网盘/媒体服务器仍待继续。第8号明确许可和Vue视觉移植仍未落实；goal保持active。

## 2026-11-15 第六阶段：音乐库与播放器共用原版歌单目录

原版源码入口已核对：openHomeDashboardLibrary在未登录时转导入，登录后openHomeLibrary→openPlaylistPanelTab('playlists')；其音乐库主体是pl-card列表和pl-inline-detail内联详情。Tauri原先保留Apple Music式大封面歌单详情、播放器又有另一份简化集合UI，不等同于按原版逐页重构。当前新增MineradioPlaylistCatalog.vue，用Vue重写原卡片/详情结构与事件，playlist-upstream.css仅静态抽取原CSS，生成器和manifest可复核。不搬入任何原provider、第三方播放/下载、账号或壁纸运行时。

曲库我的歌单、播放器我的歌单和来源页歌单管理共用该组件：卡片展开/收起、整单/单曲播放、创建、重命名、删除确认、移除曲目；来源页M3U导入/导出和添加当前曲目/加入队列功能保留。曲库现有歌曲/歌手/专辑数据入口保留，歌手导航仍接本地库，不打开平台API。详情固定52px虚拟行，5000首只渲染可见窗口；按原始账号/drive/file身份操作，平台元数据不会出现在可播放列表，存储记录不被清理。

新增严格readPlaylists/readPlaylistState与mutatePlaylists意图写入，所有活跃歌单写入入口改为最新存储上的修改，读取失败禁止空列表覆盖；Quota/缺失目标等错误在当前面板提示、编辑内容保留，不报告保存成功。旧loadPlaylists兼容导出保留，活跃UI不再用其空fallback作为写入基准。整专辑收藏操作也在写前重读最新收藏，避免旧副本覆盖。当前同步不是跨进程数据库事务，不宣称任意同时写入已具备原子性。

播放器新play-collection事件将完整自有歌单交给真实owner，从选中行开始、下一首按该歌单队列执行，不只把点击行追加旧队列。来源页旧play事件增加可选target，保留原歌单顺序。DOM详情ID含组件实例前缀，常驻owner/曲库并存时不重复。

自动验证：18文件67项专项通过（/tmp/mineradio-phase6-focused2.log），含实际挂载PageMusic owner的选中b→下一首a、5000首虚拟滚动选中身份、Vue目录重命名时合并外部新增歌单/歌曲、损坏存储与Quota失败不覆盖/不发成功通知。类型检查通过（/tmp/mineradio-phase6-types3.log）；完整330文件通过/2文件跳过，2755项通过/7项既有环境跳过（/tmp/mineradio-phase6-full-tests.log）。30项来源快照/生成物校验通过。个人开发包构建及原生页面核对正在继续，未先声称实屏全部成功。goal保持active，未提交/推送/发布。

### 第六阶段最终主题包与原生页面验证

首包实屏发现基础选择器抽取混入后续全局外观profile的!important规则（强制黑底），亮色卡片不可读；已修正生成器排除这类运行时外观覆盖，保留原基础尺寸/排版，主题交给Vue变量。最终/tmp/mineradio-phase6-theme-build.log包含类型/Vite/Rust/既有签名成功，325.38MiB；codesign严格校验返回0，30项来源快照/生成物校验通过。2755项完整回归发生在这处纯CSS抽取修正之前；未冒充又跑过全套，最终CSS经过重建与以下实际新进程截图核对。

实际使用首包UI新建“迁移验证歌单”，通过添加歌曲对话框勾选已有本地mpv-sample和sample两首、保存后数量2，内联重命名为“迁移验证 · 本地音乐”，歌曲仍为2。未修改用户原有歌单/收藏或删除曲目。该新建验证歌单继续保留在独立开发数据中供查看，没有通过直接改数据库塞入测试数据。

正常退出旧进程并确认isRunning=false后，用最终主题包明确路径重开。曲库“我的歌单”仍显示上述名称与2首，证明跨重启保留；收起卡片为浅灰底深色字，展开详情/播放/添加/重命名/删除按钮和歌曲行可读，已无强制黑底。点击歌单第二首sample进入真实播放器，随后自然到mpv-sample；播放器侧栏我的歌单同时显示同一自建歌单及2首，展开/滚动后暗底标题、歌手和行控件可读。再从侧栏点sample行切到sample.wav；最终点击暂停，截图三角图标、0:19/0:20，收起侧栏后进度保持。

当前原生已验证创建、添加两首、重命名、重启保留、展开/收起、侧栏滚动、选中行实际播放和暂停；删除/失败写保护/并发旧副本合并为自动回归，未在用户原有数据上执行删除测试。M3U真实系统导入导出、应用整体暗色主题、窄窗口、大库实机滚动、其余页面逐按钮及真实网盘/媒体服务器仍未全部验证，goal保持active。Electron/参考项目只读，未提交/推送/发布。

### 第七阶段：原版底栏歌词校准（2026-11-15）

直接操作已安装Mineradio，原版“词”按钮悬浮层展示歌词校准、歌曲名、-0.1/0/+0.1三枚按钮。Vue新增MineradioLyricTiming，底栏接入真实PageMusic owner，共用原视觉设置的校准值。基础CSS从已归档原版快照抽取，timing-upstream.json记录来源与生成摘要；31项来源快照/生成物实时校验通过。未接入原平台账号、音质切源或音源接口。

保存沿用pm.lyricTimeOffset与musicTrackKey逐曲身份，保留既有±8秒范围（原版为±5秒），旧设置不迁走或覆盖。调整先读取最新持久化值，成功写入后才更新显示；损坏/不可读数据不覆盖，失败在校准面板及视觉设置内提示，无全屏或全局错误条。跨窗口storage事件刷新当前曲目，未宣称跨进程原子事务。

专项最终3文件8项通过：校准入口/独立歌词开关/Esc、鼠标或键盘焦点保留、逐曲与最新值合并、旧范围、损坏/Quota保护、实际常驻owner事件保存与重置（/tmp/mineradio-phase7-focused3.log）。完整331文件通过/2跳过、2758测试通过/7跳过（/tmp/mineradio-phase7-full.log），发生在最后一处鼠标/焦点保持补充之前；该补充之后专项已重跑，未冒充再跑全套。

首个个人开发包类型/Vite/Rust/既有签名成功，codesign严格校验通过；实际正常退出并启动新包后，选本地sample播放并自然下一首mpv-sample。键盘Tab进入“词”按钮，浮层暗底与蓝色歌词舞台下文本清楚；实际按+0.1得到mpv-sample的+0.1s，切sample为0.0s，切回mpv-sample仍+0.1s。按重置后显示0.0s、Esc关闭；歌词开关已恢复关闭，mpv-sample暂停，0:00/0:29三角图标。未把样本本身没有时间戳歌词当作真实歌词偏移听感验收。最终焦点修正包正在构建，后续记录最终结果。

歌曲/歌手/专辑详情尚未完成原版重写；原版空队列点歌曲详情只提示先选歌曲，未导入数据改变参考音乐库。应用整体暗色/窄屏与真实网盘服务器等前述缺口仍保留，goal继续active；无提交、推送或发布。

第七阶段最终包：/tmp/mineradio-phase7-final-build.log中类型检查、Vite、Rust与既有签名完成，325.38MiB；codesign --verify --deep --strict返回0。正常退出确认isRunning=false后明确路径重启最终包，从我的音乐点mpv-sample实际播放，进度到0:23/0:29后暂停。再次展开浮层，键盘执行-0.1显示-0.1s，重置显示0.0s，暗舞台截图可读，Esc关闭。最终保持mpv-sample暂停0:23/0:29、歌词关闭、校准0.0s。最终焦点变化后的完整回归未重复运行，专项8项及最终包实屏补足该变化；尚未用带真实时间戳歌词的样本做听感偏移验收。

### 第八阶段：歌曲、歌手与专辑详情（2026-11-15）

原版public/index.html和06-track-detail-lyrics-actions.js明确封面→album、标题→song、歌手→artist，三者都用紧凑详情弹窗。当前重写MineradioDetails.vue并抽取原.modal/track-detail-modal/detail-hero/grid/chips/artist-song-item等基础CSS，保留72px封面、18px标题、键值信息、来源标签、曲目行及收藏/下一首按钮；JS原文仅以source-audit的txt归档供审计，未执行或导入其平台请求、评论、音源、下载或自动换源逻辑。新detail-upstream.json记录CSS与JS来源摘要，实时核对参考HEAD仍为649c787d22fd283b5431899eca3ee6a509319247且相关文件无修改；33项快照/生成物校验通过。

PageMusic舞台、MusicLibraryBrowser曲库共用详情Vue；曲库旧大封面HTML已替换，原歌曲信息入口使用同一结构，专辑更多菜单和逐曲菜单保留。三类入口有各自目的地，未选择歌曲时禁用而非空操作。专辑按disc/track顺序整单播放，歌手/专辑只使用BoxPlayer自有曲库；详情自身再次过滤第三方元数据身份，收藏和下一首只传实际自有track。没有可用平台接口的评论、热门歌曲和切源控件不显示。舞台详情以暗色样式、曲库以应用主题变量适配；整体暗色和窄窗口仍待新包实屏验证。

曲目使用71px虚拟窗口，5000项只挂载最多14行，滚动后保留选中身份。对话框有aria-modal、焦点圈定、Esc/遮罩/关闭、关闭恢复原触发焦点。曲库详情按album/artist语义响应后续分页而非冻结初次ids；没有专辑标签时按文件身份隔离，不将所有未知专辑误拼整单。舞台打开集合会请求载入本地曲库余页，失败提示留在详情，不把部分数据写成完整成功。

补齐上一阶段遗漏的曲库底栏校准：MusicPlayerState发布lyricOffset/lyricTimingError，lyric-offset/reset-lyric-offset命令到真实owner保存；舞台和曲库共用同一逐曲校准。已有标题/歌手/专辑标签在owner元数据尚未完成时作为显示fallback，避免详情退化成纯文件名。

专项5文件15项通过（/tmp/mineradio-phase8-focused4.log），包括原版结构、三入口区分、5000行虚拟滚动身份、HTML转义、焦点恢复、来源过滤、专辑排序、未扫描当前曲、未知标签隔离、后续分页加入、曲库命令转发以及实际owner状态发布。首个全量333文件通过/2跳过，2765项通过/7跳过（/tmp/mineradio-phase8-full.log）；发生在后续分页修正前，最终完整回归和最终包正在运行，后续单独记录结果。首包typecheck/Vite/Rust/既有签名和codesign严格验证通过，325.39MiB（/tmp/mineradio-phase8-build.log）。

原生工具直接操作Mineradio封面按钮验证空队列提示先选择歌曲，未向参考库注入样本。尝试连接BoxPlayer Dev明确路径时连续cgWindowNotFound；应用inventory显示进程运行不代表窗口可访问，也不代表新包已重启。bundle ID同时存在多个历史候选，不能按ID猜选。新详情、亮暗主题与控件实屏均尚未验收，不将单元测试/签名构建替代原生验收。前述真实网盘/媒体服务器、其他系统、剩余视觉和页面缺口继续保留；goal保持active，无提交、推送或发布。

第八阶段复查补充：最后全量/tmp/mineradio-phase8-final-full.log为333文件通过/2跳过、2766测试通过/7跳过，包含后续分页和缺标签修正。之后补充仅集合显示加载状态、亮主题占位封面/曲序、:slotted操作按钮颜色和阻止弹窗空格冒泡触发背景播放；/tmp/mineradio-phase8-review-focused.log中5文件15项通过。最终复查后的类型/Vite/Rust/签名构建日志为/tmp/mineradio-phase8-reviewed-build.log，最终全量日志为/tmp/mineradio-phase8-reviewed-full.log，结果在完成后补记。原生按名称及明确路径连接均cgWindowNotFound，未重启成功或声称看到新详情；现有数据未重置。

第八阶段最终键盘边界：/tmp/mineradio-phase8-reviewed-full.log实际333文件通过/2跳过、2766测试通过/7跳过。随后复查发现PageMusic监听位于window捕获阶段，仅详情根stop冒泡不够；现对源自详情的捕获事件提前返回，并在keyboardStore订阅中隔离已打开的详情。实际挂载owner置active=true后，从详情按钮派发空格没有新增mpv控制调用；最终专项5文件15项通过（/tmp/mineradio-phase8-capture-focused.log）。全量2766项发生在这一处捕获隔离补充前，未冒充又跑过全套；最终包日志/tmp/mineradio-phase8-capture-build.log包含该修正。

第八阶段最终交付证据：/tmp/mineradio-phase8-capture-build.log中typecheck/Vite/Rust/既有开发签名成功，构建命令退出0，325.39MiB；随后codesign --verify --deep --strict退出0，33项来源与生成物实时校验通过。此后没有继续修改业务源码。最终签名包已就绪但原生窗口连接仍未恢复，本阶段新详情/主题/交互实屏未验收；不依据运行进程inventory声称已加载该包。goal继续active，无提交、推送或发布。

### 第九阶段：我的音乐首页与预设视角交互（2026-11-15）

首页复用原四个快捷卡、聆听统计、下一首、推荐条和下方入口，删除壁纸/时钟。推荐仅来自自有曲库、歌单与收藏，无平台API。listening.ts使用独立本地键，实际音频时间与墙钟时间共同过滤暂停、加载、卡顿及跳转；按会话/日期更新，午夜拆分，保留损坏数据，失败在首页内提示。未引入原统计上报接口。下一首由真实owner发布index+key，执行前双重核对，过期预览不播放另一曲。统计更新不是跨进程原子事务。

第一版phase9完整回归334文件通过/2跳过、2780项通过/7跳过，开发签名包325.39MiB；原生连接曾恢复，重启该包后看到首页，发现大封面、过早两列与嵌套滚动偏差。随后基础CSS选择器改为:where低优先级、封面64/52px、四列断点760px、底栏空间放在容器后代。该布局修正的实屏结果待验证。

用户反馈预设拖动及缩放不完善后，SceneOrbit改为统一四元数相机轨道，水平/垂直无角度限幅，无松手回弹；普通、骷髅与个人Sonic预设共同使用相机旋转，不重复旋转几何。6px拖动阈值、pointer capture/cancel/blur清理；歌词和歌单操作移至松手后，拖动不触发点击。滚轮/触控板缩放距离0.25至3.5倍；实际歌词与歌单区域保留滚动，Ctrl/Meta滚轮优先缩放。控制台提供360°拖动开关、拉近/拉远/重置与比例。自由相机快捷键避开文本、对话框和隐藏舞台。原MR2索引保持不变，旧配置新开关默认开启。

专项scene-orbit/home/visual-console共17项通过，新增开关测试后visual-console 5项通过；类型检查通过，34项参考快照与生成物校验通过。最终全量回归与签名包结果另记。当前原生工具再次返回cgWindowNotFound，尚未实际操作最终旋转/缩放包，不能声称所有预设手感、极点、歌单拖动、歌词点击和最终首页布局已实屏验收。preset8仍未迁入，个人Sonic运行时仅在个人非商业opt-in构建中启用。goal继续active，真实网盘/媒体服务器与Windows/Linux未验收，无提交/推送/发布。

第九阶段最终验证补充：/tmp/mineradio-orbit-full.log为335文件通过/2跳过、2786项通过/7跳过；/tmp/mineradio-orbit-build.log中typecheck/Vite/Rust/既有签名完成，325.39MiB，退出0。沙箱内codesign返回CSSMERR_TP_NOT_TRUSTED，使用系统信任库只读核验后退出0，未更换签名。原生连接恢复后正常退出确认isRunning=false，再明确路径重启最终包。实际从首页播放mpv-sample，月蚀圣环按住拖动后倾斜保持、进度未跳；拉近125%、拉远100%、背景滚轮322%、重置100%均有实屏比例；骷髅预设拖动改变视角。关闭360开关后拖动不旋转，再恢复开启。切到个人Sonic后本体未正常显示，重置与播放仍未确认可见，属于未解决的特殊预设渲染问题，不宣称已验收。所有预设逐一拖动/真实歌词seek和歌单交互仍待补齐。

实屏首页已修正为四张横排卡和小封面，聆听歌曲更新为2首，无壁纸/时钟。测试期间mpv-sample自然结束后队列自动进入既有另一来源曲目，未视为该来源播放验收；随后返回本地sample并暂停0:11/0:20。最终保留月蚀圣环、旋转开启、100%视角、视觉控制台关闭，停留我的音乐。未清除账号/歌单/历史；goal继续active。

### 第十阶段：原生音频节拍分析与视角收尾（2026-11-15）

纠正第九阶段实屏判断：音域回响并非本体未创建或shader无法渲染。原生引擎下没有WebAudio实时分析器，未分析曲目时Sonic只接收零音频；本轮暂停sample.wav并向下拖动，实屏明确看到整片原地形。完整频谱律动与原版听感仍未验收，不能把本轮地形可见当成实时频谱已接通。

发现实际迁移遗漏：PageMusic.analyzeCurrentBeat仍以HTML audio.src作为前置条件，但新版只把URL交给原生引擎，不给HTML audio设置src，导致点击分析静默返回。改用analyzeAudioSourceBeat和当前resolveUrl的自有音频URL+headers，保留缓存，HTTP失败先报错不解码，禁止第三方元数据身份。原生与HTML兼容包装共享分析器，不引入平台地址解析、下载或自动换源。

owner记录曲目身份/加载代次，切歌、清空队列、卸载取消分析，迟到结果不覆盖新曲目。实际挂载owner测试通过无audio.src的本地地址传递、切歌AbortSignal和旧结果丢弃。FreeCamera完整reset清掉内部位置/角度，窗口失焦清按键；新增视角按钮使用已有外观类并缩小提示字号。

专项4文件13项通过（/tmp/mineradio-native-beat-final-focused.log），完整337文件通过/2跳过、2791项通过/7跳过（/tmp/mineradio-native-beat-full.log）。类型检查、Vite、Rust和开发签名包325.39MiB通过（/tmp/mineradio-native-beat-build.log），codesign --verify --deep --strict使用系统信任库退出0，34项来源与生成物核对通过。无提交/推送/发布。

原生最终包正常退出确认isRunning=false后明确路径重启；从我的音乐加载已有本地sample.wav，暂停0:12/0:20，视觉控制台→系统→其他设置→节拍分析→BP Beat显示“节奏分析完成”。该样本未检测到明确BPM，不伪造数值；保持暂停，随后向下拖动实屏可见地形网格。继续逐预设核对时连接再次cgWindowNotFound；其余全部预设、自由相机reset最终包、真实歌词/歌单误触、真实网盘服务器与Windows/Linux仍待验证。当前停在暂停sample与个人Sonic视角测试状态，后续连接恢复需还原月蚀圣环/100%与常用页。goal继续active。

### 第十一阶段：舞台捕获阶段快捷键与弹窗隔离（2026-11-15）

继续逐预设实屏时原生连接cgWindowNotFound，未把失败当成预设已验收。源码复查发现handleShelfKeydown在window捕获阶段只忽略输入框，因此视觉控制台按钮/详情正文按PageUp/PageDown或方括号仍会翻动背景歌单，Esc也可能关闭背景歌单。新增sceneInput共享判断：设置面板、原生表单与按钮/链接/slider/contenteditable均不触发舞台快捷键；有详情/role=dialog/节拍/热键/收藏/视觉指南浮层时屏蔽背景输入。PageMusic捕获和keyboardStore订阅、Shelf窗口捕获、FreeCamera共同使用；各自弹窗原有关闭及按钮键盘行为保留。

自由相机在弹窗或窗口失焦时清除按键和目标位置残余，避免关闭后延迟漂移；第一帧鼠标重新建立基线。新增实际挂载MusicImmersiveStage的捕获阶段测试，证明无弹窗时PageDown翻页、设置按钮/slider/详情及焦点在body但有弹窗时不翻页，关闭后恢复，inactive后停止。测试明确模拟GPU不可用，不冒充WebGL渲染验收。FreeCamera测试覆盖没有keyup的弹窗打断与关闭后不漂移。

专项3文件7项通过（/tmp/mineradio-stage-input-final-focused.log），全部Mineradio 25文件98项通过（/tmp/mineradio-stage-input-suite.log），typecheck通过（/tmp/mineradio-stage-input-final-types.log），34项参考快照/生成物校验通过。最终开发包构建结果另记；上一阶段全仓2791项结果不作为本次新变更的全仓结果。仍需连接恢复后逐个原生预设、真实歌词seek/歌单指针交互及平台/真实来源验收；goal继续active。

第十一阶段最终包：/tmp/mineradio-stage-input-build.log中类型检查/Vite/Rust/既有开发签名完成，325.39MiB，命令退出0；codesign --verify --deep --strict使用系统信任库退出0。之后再次明确路径连接仍cgWindowNotFound，未实际重启/加载该最终包，不称原生键盘隔离验收成功。新源码与最终包已就绪，其余实屏状态沿第十阶段待恢复；无提交/推送/发布。

### 第十二阶段：实时分析器跟随真实播放音频（2026-11-15）

进一步核对桥接后纠正“原生应用完全没有WebAudio实时频谱”的概括：windowBridge虽然不声明双deck能力，但WebMpvEmbeddedLoad仍优先尝试WebAudio解码及真实效果链，失败才用mpv。旧Stage.ensureAnalyser只缓存第一次分析器，切歌bindAudio关闭旧context并建新图后，舞台可能继续读取旧分析器；而旧getAudioAnalyser还会为隐藏空audio主动创建图。这些是实际迁移遗漏，不能仅用“无频谱”解释。

新增getPlayingAudioAnalyser，仅观察已绑定、正在播放、有src且context未关闭的图，不初始化隐藏audio。bindAudio清旧analyser；舞台每帧核对真实分析器身份，变化时重新建立相应长度的frequency buffer并reset beat engine，暂停/原生fallback时停止读取旧图。保留mpv缺实时FFT时的真实离线节拍fallback，不伪造频谱。

新实际挂载舞台测试覆盖128→256 bin切换、旧节点不再读取、无图/暂停停止读取。真实windowBridge+音效图测试覆盖未播放不创建、换曲后返回新节点、closed/原生fallback返回null。专项3文件4项通过（/tmp/mineradio-analyser-focused.log）；最终29文件107项通过（/tmp/mineradio-analyser-suite.log），typecheck通过。34项来源快照/生成物核对通过；/tmp/mineradio-analyser-build.log中typecheck/Vite/Rust/既有签名完成，325.39MiB，退出0；codesign --verify --deep --strict使用系统信任库退出0。

原生明确路径连接仍cgWindowNotFound，未重启/加载本阶段最终包，实时律动修正与连续切歌的实屏效果未验收。下表是当前完成审计，不以历史通过覆盖新变更：

| 要求 | 当前证据与缺口 |
| --- | --- |
| 我的音乐、去时钟/壁纸 | 原版卡片Vue+来源快照，phase9最终包实屏四卡布局；亮暗/窄窗全覆盖仍待补 |
| 自有文件播放、无平台音频/下载/换源 | 播放/队列/下载出口source guard与测试；本地样本实播；真实网盘/媒体服务器未验收 |
| 原曲库、歌单、详情与底栏 | 共享Vue、原样式/虚拟行/入口测试；歌单本地操作已有实屏；三类详情及所有按钮尚未逐个实屏 |
| 原视觉与歌词 | 原shader/几何/歌词呈现及98项专项基础；普通/骷髅/Sonic部分实屏；全部预设/真实歌词交互未完成 |
| 360拖动/缩放/重置 | SceneOrbit回归，phase9部分实屏；最终相机/键盘收尾包尚未加载 |
| 实时音频律动 | 本阶段真实图/舞台绑定测试，尚无最终包实屏连续切歌证明 |
| 保留数据与独立开发目录 | 沿既有namespace/账号/歌单，持久化回归；未清库、未触碰Electron/参考源码；跨窗口完整原生验收未完成 |
| 来源/许可/交付 | 34来源摘要、个人Sonic opt-in、签名开发包；不发布；preset8/壁纸宿主仍未导入；Windows/Linux与真实来源明确未验收 |

完成审计结论：整体goal尚未实现并验证，不可标complete。当前后续关键动作需要原生窗口可访问；不能继续只添加容易通过的源码小修代替用户要求的逐页面逐按钮对齐。连续多轮同一原生连接故障已确认，待连接恢复后使用本阶段包正常重启、还原月蚀圣环/100%/常用页，再继续逐项验收。

### 第十三阶段：恢复后的原生预设与详情验收（2026-11-15）

用户恢复goal后原生窗口重新可访问。已先正常Cmd+Q、inventory确认isRunning=false，再从明确bundle路径启动第十二阶段最终包；因此本阶段是最新频谱绑定/键盘收尾包的原生操作，不再沿用此前旧进程结果。未改业务源码、未重跑已通过自动测试或重复构建。

在无歌曲播放状态下逐一选择并重置、按住拖动后截图观察：emily专辑封面、月蚀圣环、雨幕霓虹、折光蝶群、深海绽放、安魂、个人Sonic-Topography、星河、唱片、星球、滚筒、虚空，共12个当前显示预设。对应形态可切换，前11种主几何/地形随视角变化，虚空无主几何但歌单架跟随视角。不能把静态拖动验收写成所有音频响应已验证。月蚀圣环连续多次水平拖动跨正反面并回到正面附近，未见小角度限幅或松手回弹；没有从屏幕像素推断精确角度。按钮拉近实显125%、拉远100%，后续reset回100%。

从既有“迁移验证 · 本地音乐”歌单选择mpv-sample，进度达到0:23/0:29；下一首操作后看到sample，随后在工具往返期间又回到mpv-sample，最终暂停0:24/0:29。当前只确认播放/切换/暂停和舞台持续渲染；没有数值化实时FFT证据，不宣称完整频谱听感或严格切换时延验收。

分别点击底栏标题→歌曲详情、封面→专辑详情、歌手→歌手详情，均打开相应紧凑暗色弹窗，专辑/歌手列出曲库当前曲目和播放/收藏/下一首入口。歌手详情根焦点按空格和PageDown，树与后台状态未变化；Esc关闭后焦点恢复歌手按钮，背景仍暂停0:24/0:29。这补足三入口与详情键盘隔离的实际运行证据；未实际执行收藏/下一首以避免不必要修改既有队列，不把控件可见当执行已验收。

来源纠正：本阶段歌曲详情实际标签为“我的网盘”。不能依据歌单名或“本地歌单”副标题认定歌曲为本地文件；它表示本地保存的歌单，并非每首音频来源。源码musicSourceLabel使用musicPlaybackSource，resolveUrl本地/服务器/云账号分支独立；本轮检查browser的spread与PageMusic来源出口未见可证明的local_url丢失。以前仅凭歌单名给样本写“本地”的证据应撤回，保留实际播放观察，但不作为纯本地或真实公网网盘来源验收。

为明确来源生成两段90秒WAV，位于/tmp/boxplayer-mineradio-native-check/BoxPlayer-Check-A.wav与B.wav，分别100/140节拍、不同音高，仅本地生成，不含第三方音频。准备从“添加本地音乐”导入时getApp再次cgWindowNotFound，重置CUA会话后仍同错；尚未打开导入器、尚未导入这两段文件，原曲库与歌单保留。

最终可观察应用状态：月蚀圣环、100%视角、旋转开启、常用页，控制台与详情关闭，mpv-sample暂停0:24/0:29；后续连接故障后未声称改变状态。goal为active，恢复后先导入明确本地A/B，验证来源标签/连续切歌/律动，再补亮暗窄窗、真实歌词与来源、其余按钮。未提交/推送/发布。

第十三阶段后续续接检查（用户恢复goal后的第二轮）：明确路径getApp分别连接BoxPlayer Dev与/Applications/Mineradio.app均返回cgWindowNotFound，本轮未发生新的原生UI操作或本地A/B导入。只读核对PageMusic的解析/播放/恢复出口和musicDownload均沿musicPlaybackSource；对当前dist/assets JS搜索music.163.com/weapi/song/enhance、/song/url/v1、/song/url?、u.y.qq.com/cgi-bin/musicu、/api/music/url和/api/qq/url均未命中。这只是列出的接口特征未发现，不当作所有外部接口/动态请求已完整验证。没有修改业务源码、没有重复构建或伪造实屏结果。当前最关键下一步仍是原生A/B本地导入、来源标签、连续切歌与真实频谱，完整目标继续active。

### 第十四阶段：持久化本地音乐导入（2026-11-15）

原生选择两首自生成 WAV 后，旧流程只提示“仅用于本次播放”，曲库仍只有旧的两首歌曲。参考项目支持桌面持久化导入，原迁移遗漏了此链路。现在原生选择器为明确选择的规范路径保存稳定、不透明的32位token，私有local-music-files.json只在独立开发目录内保存授权映射；renderer不能提交任意路径。重选同一文件复用token；损坏/未来版本数据保留并报错，文件丢失提示重新选择。播放和头部标签读取先恢复指定token，不扩展为目录授权。

PageMusicLibrary选择→persistLocalMusic→既有musicStore.appendTracks→重载曲库→播放，保存失败不显示成功或启动新播放。拒绝第三方元数据身份，不覆盖已有音乐/书籍。WebReadMusicLocal仍沿既有头部读取限制。

验证：/tmp/mineradio-local-library-full.log为340文件通过/2跳过、2797项通过/7跳过；Rust local_music_files三项通过；typecheck、34项来源核对及325.39MiB签名开发包通过。原生新包导入A/B后曲库显示4首；正常退出，inventory确认停止，再明确bundle路径启动，A/B仍在。无需重新选择文件，A从曲库播放到0:16/1:30，详情明确显示本地音乐和WAV；底栏详情/收藏可用。保留两个旧条目，不把它们当成新的本地来源证据。后来新折射包再次重启，4首仍保留，A播放到0:25/1:30。真实云盘/媒体服务器及Windows/Linux未验收。

### 第十五阶段：频谱玻璃色散与节奏分析弹窗（2026-11-15）

用户参考图要求放大频谱后，实际场景透过底栏出现RGB彩色光晕。发现原迁移仅有blur，PageMusic中的SVG feImage未提供位移图，且WebKit不支持原版SVG backdrop-filter。删除失效SVG，在MusicImmersiveStage完成render后同步传出画布，MusicBottomConsole仅裁取自身屏幕矩形，通过StageGlass做曲面折射及独立RGB位移。使用真实渲染像素，不绘制固定彩虹或伪造音频能量；原玻璃色散设置控制强度。20fps、800×144像素上限，隐藏页停采样，不新增GL上下文；读取失败保留CSS玻璃降级。跨窗口/显示缩放按实际canvas与控件矩形换算。当前没有低端机性能验收，不称零成本。

玻璃包专项3文件5项与Mineradio28文件103项通过，typecheck/Vite/Rust/签名开发包325.52MiB通过，codesign严格校验退出0。实际正常退出旧进程后启动新包，选择自有A样本，月蚀100%拉近两次至157%；截图明确显示底栏中的红绿蓝频谱折射，重置100%后随场景缩回，播放可暂停。此为macOS原生视觉验收，不等同Windows/Linux已验收。期间有短暂画布未显示图案，后续切歌截图恢复；尚未定位原因，不将临时空白推断为已修复的相机问题。

补充参考图还包括右侧/底部歌单架与本地节奏分析弹窗。新增MineradioBeatDialog，复用原版紧凑布局与玻璃外观，Vue重写MR/DJ选择；点击模式只选择，点击“开始分析”才调用原owner分析链。支持暂不分析、Esc、焦点循环及退出还原焦点，背景快捷键沿sceneInput隔离。弹窗交互与最终包验收另补。整体迁移goal继续active；原版逐按钮全覆盖、歌词/歌单更多交互、主题/窄窗、真实来源及其他系统仍有缺口，无提交/推送/发布。

第十五阶段最终补充：Mineradio 29文件104项通过（/tmp/mineradio-glass-clear-suite.log），typecheck/Vite/Rust/既有开发签名完成，325.52MiB，构建退出0（/tmp/mineradio-glass-clear-build.log），codesign严格校验退出0，34项来源核对通过。分析弹窗包已正常退出确认停止后重启；原生看到本地节奏分析、MR/DJ按钮与暂不分析/开始分析，选择DJ时弹窗保留并更新文案，改回MR并确认后自有B样本返回141 BPM（生成目标140 BPM，不视作精确算法基准）。侧栏→舞台歌单架可切换，并截图确认底部立体卡片；随后恢复侧栏、常用页、100%、旋转开启，B暂停0:20/1:30。最后增加舞台inactive/卸载发null清除底栏旧帧，挂载测试覆盖inactive；这一步清理后的最终包已构建签名，尚未再次重启实屏，不冒用前一包结果。无提交/推送/发布；整体goal仍active。

收尾原生复核：上述清理补丁最终包已再次正常退出旧进程（inventory确认false）并明确路径启动。B样本从持久曲库播放，拉近两次仍能看到真实频谱彩色折射；暂停、重置100%后返回歌曲页，截图确认亮色底栏没有遗留舞台的彩色采样。保留4首曲目，B暂停0:18/1:30。至此旧帧清理最终包也已实屏复核；歌单架仍侧栏、常用页与旋转开启。其他未覆盖范围不变。

### 第十六阶段：节奏分析过程与可终止计算（2026-11-15）

上一轮已实际完成玻璃和弹窗外观，属于有效进展。本轮按原版03-local-beat-cache-modal.js核对完整操作，发现迁移启动后关闭弹窗，遗漏busy/取消/面板结果；原CPU analyzeChannel仍在主线程，长音频会阻止取消按钮响应。已让弹窗在启动后保留，模式与启动busy期间禁用，显示不伪造百分比的状态及取消；成功、失败、取消、超时均在面板，不使用全局错误toast，不展示原始提供商错误。取消和切歌保留AbortSignal与代次保护；超时立即释放busy，不依赖未返回的Promise；过期finally不改变后启动任务。

算法原样抽取beatAnalysisCore到独立模块Worker；仅复制PCM并transfer副本，保留播放AudioBuffer，URL/headers不进入Worker。每任务独立Worker，取消terminate，失败走内联重试；不以同步主线程fallback掩盖不可用。网络与解码仍沿已有owned-source路径与可取消解码，缓存语义不变。

Mineradio30文件108项通过（/tmp/mineradio-beat-worker-suite.log）、typecheck通过（/tmp/mineradio-beat-worker-types.log），34项来源核对通过。测试覆盖挂载弹窗busy/取消、真实owner取消与迟到结果丢弃、原始错误不进入UI/无全局toast、未返回分析75秒后恢复操作、Worker终止/不分离原PCM，以及原MR/DJ算法对120BPM生成脉冲的118–122BPM边界。完整回归、最终包与原生长音频取消结果随后补充；不把Worker mock或数学样本测试当作原生已验收。goal保持原完整范围、active，无提交/推送/发布。

第十六阶段最终验证：全仓343文件通过/2跳过、2804项通过/7跳过，退出0（/tmp/mineradio-beat-worker-full.log）；最终typecheck/Vite/Rust/既有签名开发包325.52MiB完成，退出0（/tmp/mineradio-beat-worker-build.log），codesign --verify --deep --strict退出0。原生正常Cmd+Q并确认isRunning=false后明确路径启动最终包。通过原生picker添加自生成20分钟、8kHz单声道WAV（19,200,044字节），MR/DJ均在弹窗中显示完成119 BPM，目标脉冲120BPM；证明打包Worker在macOS实际可运行，不是mock。导入保存到独立开发曲库，原4首保留，新增Long-Check用于后续验证；未清理其他账号/设置/数据。

原生取消边界：20分钟样本分析在自动UI调用返回前已完成，随后Esc的尝试未取得运行中取消证据，不称原生取消已验收。取消按钮、信号、迟到结果与Worker terminate由自动回归证明；真实长任务中点击取消仍需后续有足够操作窗口时核对，不扩大文件制造内存压力。面板内成功结果和暂不分析返回已实屏确认。结束停在我的音乐首页，Long-Check暂停0:17/20:00、常用页、旋转开启，保留现有月蚀100%。goal active，无提交/推送/发布，真实远端音频与Windows/Linux等整体缺口仍在。

### 第十七阶段：歌名跟随频谱，歌单架固定（2026-11-15）

用户明确纠正标题仍未对齐、歌单架应固定而歌名随频谱旋转。此前SceneOrbit把整个视图一起旋转，ShelfManager的世界坐标卡片也随之移动，而标题仍是底部两行HTML，语义与原版相反。已新增SceneTrackTitle，将歌名/艺人同行绘成CanvasTexture平面并加入实际舞台，保留透视旋转和缩放，不用始终朝屏幕的sprite。原HTML只留无GPU回退与无障碍。独立shelfLayoutCamera保留卡片布局，SceneOverlay在每帧原局部pose基础上用visualCamera.matrixWorld × layoutCamera.matrixWorldInverse抵消视觉相机变化，继续使用实际world matrix作点击命中；无累计漂移，不移除歌单架自身的入场/详情/卡片动画。自由相机原行为保留。

专项投影测试覆盖水平+垂直旋转及拉近后歌单架屏幕坐标不变、射线仍命中同一卡片、重复帧不累计，以及世界标题投影改变。首次测试把Vector3传给Vector2参数导致typecheck错误，改为显式Vector2。Mineradio31文件109项通过（/tmp/mineradio-title-shelf-suite.log），构建与实屏结果后补。上一轮歌词继续项调查发现CustomLyricModal亮色背景白字、未回填原歌词、写入前更新显示和跨曲异步读取风险；用户旋转纠正优先，尚未修改歌词业务，不称其已修复，留在原完整goal内。

第十七阶段收尾：最终包typecheck/Vite/Rust/既有开发签名成功，325.52MiB、退出0（/tmp/mineradio-title-shelf-final-build.log）；严格codesign校验退出0，34来源核对通过。最终字号/高度调整后专项2文件2项通过，之前完整Mineradio31文件109项通过；没有把第十六阶段全仓结果冒称本轮全仓结果。

原生先确认旧进程停止，再明确路径启动。初版实屏正面标题已进入环内上方，侧栏歌单架在拖动前后仍在右侧同一位置，标题随环倾斜/变窄。最终包再次正常重启，增大标题字号并调整到环内中心上方；切到底部舞台歌单架，拖动后频谱与标题共同倾斜，底部卡片维持原屏幕位置，截图确认，不从拖动像素推导精确角度。原生对卡片坐标的一次点击未打开详情，不能称旋转后点击已实屏验收；射线命中由投影回归覆盖。结束恢复侧栏、常用页、100%正面，A暂停0:00/1:30，5首库/账号/其他设置保留。整体goal active，歌词编辑调查项及其他验收缺口保留，无提交/推送/发布。

### 第十八阶段：自定义歌词回填、存储失败与逐曲隔离（2026-11-15）

继续第十七阶段已列出的歌词调查项，原生旧包确认白底白字、重开清空输入。原版06-track-detail-lyrics-actions.js会回填当前曲保存内容。现改为舞台暗玻璃主题，打开时读取并回填，读取失败禁用覆盖并提示重读；编辑文字在保存失败后保留，保存/删除由owner等待存储成功才应用/关闭。输入/按钮带dialog与busy状态、焦点循环、Esc隔离。不会为了打开编辑器就改变歌词来源模式。

新增customLyrics读写helper，沿原逐曲key兼容legacy localStorage，不在异步读取时移除旧文本。保存失败不丢旧数据；删除使用已提交tombstone，使旧localStorage文本不会复活。applyCustomLyric先持久化再更新meta，播放load generation与track key校验防止迟到结果应用到其他曲。metadata debug由错误的boxplayer-api改为custom，相应类型允许该真实来源；首次typecheck发现旧类型仅允许boxplayer-api，已同步修正。loadIdx清除上曲meta并使旧metadata请求失效；读取失败在歌词诊断/编辑器显示错误，不当成确认没有自定义歌词。

自动验证：专项2文件8项通过；Mineradio32文件112项通过（/tmp/mineradio-custom-lyrics-final-suite.log），typecheck通过。全仓345文件通过/2跳过、2808项通过/7跳过，退出0（/tmp/mineradio-custom-lyrics-full.log）。typecheck/Vite/Rust/既有签名开发包325.52MiB完成，退出0（/tmp/mineradio-custom-lyrics-build.log），严格codesign退出0；34来源快照核对通过。回归覆盖旧文本兼容、失败不移除旧数据、删除tombstone、编辑回填/失败保留草稿/busy禁止关闭、真实owner等待写成功/失败仍开、迟到上曲读取丢弃。未注入真实磁盘故障，不把mock失败路径当成实机存储故障验收。

原生最终包已先正常退出并inventory确认false后明确路径启动。对自生成A样本添加6行0/15/30/45/60/75秒的自写测试LRC；保存后流光实际显示第一行，重开编辑器完整回填，Esc正常关闭。切普通歌词后，通过Tab焦点定位三十秒行并Return，实际进度0:30/1:30；先前AX点击隐藏歌词行未改变进度，未称物理3D点选成功。A校准+0.1秒，下一首实际是Long-Check（以真实标题/20:00确认，不能猜为B）；Long-Check无A歌词且校准0.0秒。切回A，歌词和0.1秒恢复，再将校准重置0，重开编辑器仍有完整6行。

重启保留的最后一步未完成：Cmd+Q后inventory确认false，明确路径启动连续两次cgWindowNotFound，inventory确认开发进程isRunning=true。未重复重启，未触碰其他app；不能将“切回A回填”当作跨重启证据。当前最终包/源码和全部自动检查已就绪，进程运行但窗口不可访问，整体goal继续active。物理3D歌词点选、跨重启文本回读、真实远端/其他系统以及未完成原版按钮覆盖仍保留；无提交/推送/发布。

### 第十九阶段：存储失败可重试，歌词跨重启回读（2026-11-15）

本轮起始原生仍cgWindowNotFound，未把前轮跨重启缺口标完成。继续独立核对发现MineradioStorage缓存首次open的rejected Promise，导致编辑器“重新读取”永远复用失败；事务仅监听error/complete，单个写/删请求成功后事务abort可能使Promise不结束。现open失败清缓存，versionchange关闭旧连接；写/删/read监听abort，error为空时也明确reject。沿原boxplayer-mineradio/版本1/kv结构，不清理或覆盖数据。

storage-recovery.test.ts使用实际fake-indexeddb事务：先种入已提交歌词，首次open故障后下一次读仍取得旧值；put/delete请求成功后主动abort整笔事务，确认owner拿到失败，原提交值仍保留。初始故障注入在请求成功前中止，会触发error且tx.error为null，进一步补全错误fallback，并把关键回归改为请求成功后的事务abort，以覆盖真正commit边界。专项2文件4项通过，typecheck通过，Mineradio33文件114项通过（/tmp/mineradio-storage-recovery-suite.log）。typecheck/Vite/Rust/既有开发签名包325.52MiB完成，退出0（/tmp/mineradio-storage-recovery-build.log），严格codesign退出0。未再次跑全仓，不借第十八阶段2808项冒称新全仓；未在实机制造磁盘/IndexedDB故障。

随后原生窗口恢复。先在上轮已退出确认false后启动的进程中打开A，舞台与编辑器均读取到6行LRC，补上第十八阶段跨重启缺口。再正常退出确认isRunning=false，明确bundle路径启动本轮最终存储包，再打开A编辑器，6行文本仍完整。没有重新粘贴或保存歌词，也没有清库。保留5首、账号、歌单及其他设置；恢复流光模式、歌词关闭、常用页、A暂停0:00/1:30。原生回读证明数据兼容，不冒充真实存储故障恢复验收。整体goal active，无提交/推送/发布，其余逐按钮覆盖/3D物理点选/运行中取消及真实远端和其他平台缺口继续保留。


### 第二十阶段：控制台组件对图、歌词菜单与来源偏好（2026-11-15）

按用户指定截图重新对齐控制台：取消大标题，搜索/撤销/历史/六标签吸顶；补原版玻璃变量与分组hook，紧凑暖色玻璃参数行、两列圆点开关、圆形重置及白色细滑轨。实屏发现初次仍为系统粗轨和归档末尾黑色主题覆盖，继续修正WebKit轨道/填充/thumb与组件作用域最终主题覆盖，重新构建与原生对照后才验收。Firefox对应样式未实机验收。对照报告见根design-qa.md，原始实屏JPEG `/tmp/mineradio-controls-reference-final.jpg`，所选组件范围passed，不称全迁移完成。

已完全移除右下角music-shelf-detail当前队列摘要组件及关联状态、定时器与CSS；真实队列、3D歌单架和卡片自身详情继续保留。普通歌词/流光歌词改放词按钮菜单，去掉底栏及设置中的重复展示模式下拉框；曲库与舞台共享实际owner命令。原生Tab/Return选流光后出现单行场景，重新定位菜单选普通后恢复6行测试歌词，两种radio选中值都实际变化；一次AX直接点击无效果，不作为已验收证据。

同时补齐上一轮原词/自定义来源按钮的实际切换及逐曲pm.lyricSource偏好。无偏好保留旧自定义优先语义；来源选择写成功再切显示；保存歌词和custom偏好、删除tombstone和original偏好分别同一IndexedDB事务写入，任何同步put异常abort全部，失败不改变旧数据。按key/generation/source serial丢弃过期读取和metadata结果。自动回归覆盖批次写第二项失败仍不提交第一项、owner来源切换/展示状态和偏好写入，未在原生重启额外验收来源偏好，不能借既有歌词文本跨重启证据冒充。

本轮Mineradio33文件114项通过（`/tmp/mineradio-menu-panel-verified-suite.log`）；最终仅CSS修正后再次typecheck/Vite/Rust成功，325.52MiB原开发证书签名包退出0（`/tmp/mineradio-glass-controls-reference-build.log`）。最初沙箱内看不到签名identity，沙箱外确认原证书有效，再用原证书构建；未更换证书或修改签名配置。最终codesign严格校验在可读信任链的沙箱外退出0。没有再次执行全仓测试，不把第十八阶段全仓结果冒称本轮结果。

最终原生正常退出旧进程并确认false后明确路径启动，独立music窗口实际打开，最终暖玻璃与细滑轨已截图。保留5首曲目/旧歌词/账号与设置；截图暂关歌词，结束恢复普通歌词开启、动效粒子面板展开，A暂停0:28/1:30；未改现有滑块/开关值。整体goal保持完整范围active，真实远端音频、其他系统、原版逐按钮全覆盖、3D物理点击和运行中取消等缺口继续保留。无提交/推送/发布。


### 第二十一阶段：歌词来源原生跨重启与隔离复核（2026-11-15）

上一轮是真实进展：控制台最终包实屏通过，本轮不重建或缩小整体goal。继续使用同一最终签名开发包补第二十阶段来源偏好的原生缺口：A原有6行自定义歌词可见，点原词后变为暂无歌词（该自生成WAV无原词），正常Cmd+Q并inventory确认false，明确bundle路径重启，曲库重开A加载完成至0:31仍显示暂无歌词，没有自动应用已存自定义。点自定义打开编辑器，原6行完整回填；未粘贴/保存/删除文本，Esc关闭后舞台6行恢复。下一首真实标题为Long-Check，无A歌词；上一首回A后6行恢复。证明原词偏好跨重启、已有自定义恢复及切歌隔离，未把UI按钮仅存在当作通过。

另从既有曲库选择sample.wav，界面成功取得0:20时长，详情显示“我的网盘”；随后观察到自动续至Long-Check。未捕获sample播放中间进度/完成事件，未核对实际账号提供商与传输日志，因此只记录这些观察，不据此宣称真实网盘完整播放验收通过，也不把my-cloud标签当真实远端证据。未修改账号或私密存储。原生连接短暂cgWindowNotFound后getApp恢复，暂停Long并恢复A，最终A暂停0:16/1:30，普通歌词开启，6行仍在；截图 `/tmp/mineradio-lyric-source-return.jpg`。

本轮没有业务源码修改，不重复运行同一自动套件或构建。实际重跑node scripts/verify-mineradio.mjs --live，34快照/资产/生成样式hash及首页排除项核对通过（`/tmp/mineradio-source-continuation-audit.log`）。已阅读该脚本：它主要证明指定参考文件/资产未漂移与首页禁用模式，不证明全量执行代码无第三方请求或真实来源端到端通过。播放出口当前仍由features/music/playbackSource.ts、PageMusic.resolveUrl、musicplayerstore的队列原子校验共同约束；native账号/媒体服务器验收不能用该hash脚本替代。完整goal继续active，无提交/推送/发布。


### 第二十二阶段：旧本地文件夹曲目来源纠正（2026-11-15）

本轮沿第二十一阶段sample的来源标签核对到底层。独立开发目录library.sqlite3的sources表确认m7注册根计数为1；accounts.sqlite仅有已有四个真实云provider，没有媒体服务器账号。文件侧栏m7包含sample.wav。发现旧目录扫描/文件浏览曲目保留原生sourceId/fileId而无local_url，musicPlaybackSource默认cloud，导致详情误标“我的网盘”。第十四阶段及后续关于旧sample属于cloud的结论不成立；mpv-sample也不能继续仅凭此前标签当远端证据。保留历史记录，在此纠正，不把本地网关/标签等同真实网盘。

musicPlaybackSource新增可选的注册本地根ID上下文，仍先拒绝平台身份、缺失身份及外部local_url；只有user_id/drive_id同时匹配当前根时标local。PageMusic来源详情、集合chips及resolveUrl使用当前fileSources.snapshot.localFolders；无local_url的注册根直接走resolveMediaURL→native media_prepare精确授权，不调用云账号hydration。旧身份、歌词key、曲库记录不重写，不迁账号，不清数据；真实服务器分支保持。

新增测试：已注册根识别、混合来源标签去重、平台/外链不能借本地上下文放行，以及挂载真实owner加载注册目录曲目时调用media_prepare适配而不调用UserDAL.GetUserTokenFromDB。Mineradio33文件117项通过（/tmp/mineradio-folder-source-suite.log），类型检查通过（/tmp/mineradio-folder-source-types.log）。最终typecheck/Vite/Rust/原证书签名开发包325.52MiB构建退出0（/tmp/mineradio-folder-source-build.log），codesign严格校验沙箱外退出0。没有扩大成全仓回归或其他平台运行声明。

原生正常退出inventory确认false后明确bundle路径启动新包。曲库仍5首，无重导入，选择旧sample.wav，详情明确“本地音乐”，截图/tmp/mineradio-folder-source-detail.jpg；Esc关闭详情，实际播放进度0:16/0:20，随后原生观察到Long-Check0:12/20:00并暂停。证明注册本地根的旧记录播放和来源修正，不证明真实网盘。A已存歌词、账号和其他设置未更改。窗口停在Long暂停，普通歌词开启；未安装媒体服务器或修改账号。真实云/服务器完整音频、Windows/Linux及其他原版按钮覆盖缺口仍在，完整goal active，无提交/推送/发布。


### 第二十三阶段：热键录制、取消/清空、暗色主题与网盘样本定位（2026-11-15至16）

继续原完整goal，先用现有OneDrive与Google会话浏览根和BoxPlayer-E2E测试目录，确认真实登录可列文件，但所查测试目录只有视频/字幕。阿里云盘可列资源/备份盘，一处音频子目录为空；有限浏览不证明账号没有音乐。之后用户明确给出“/资源盘/一路向北.wma”，转入第二十四阶段。未上传测试文件、未重登/改账号、未打开无关私密文档。

原版07-fx/06-hotkeys.js有明确captureState及取消/清空/重复键逻辑；迁移此前按钮keydown不检查录制状态，Tab会改绑定，保存前改内存，清空后load用||回到默认。已改为点击指定按键才录制，修饰键/重复事件忽略，Esc取消，Backspace/Delete清空；空字符串和缺失值区分；save成功才替换配置，失败保留旧值/录制态并在面板内提示；重复绑定不执行/不提交系统注册，非音量动作不重复触发。加dialog语义、焦点进入/Tab循环/关闭恢复、绑定名称与当前键；补原生注册错误状态。

实屏发现共享舞台弹窗仍用了亮色app-overlay-bg配白字，热键白底白字；改为舞台暗玻璃与局部文字变量，作用于已有热键/收藏/引导共用面板，不改全局宿主主题；本轮仅热键实屏核对，收藏/引导不能冒称单独通过。帮助文案去掉Electron实现名。初次Esc关闭回归失败定位到脚本替换未命中带v-if的mask，handler定义但未接模板；已断言唯一命中接@keydown.stop，补取消与关闭两条路径回归。相关错误全部写根LESSONS。

原生最终热键包已正常退出确认false后明确路径启动，Tab导航保留Space，Return进入录制、Esc取消仍Space，再Esc明确关闭弹窗。前一暗色包实测录F9、Backspace清空后恢复原Space，全局保持关闭，未点恢复全部默认。最终包保留这些输入逻辑且自动覆盖；未声称真实磁盘故障注入。暗色截图/tmp/mineradio-hotkey-dialog-final.jpg可读；源截图首次有效inline后持久文件只捕获背景，未冒充可重复视觉证据。原版/Applications/Mineradio.app只读打开/关闭热键面板，未播放第三方歌曲或修改其设置。

本轮34文件119项通过（/tmp/mineradio-hotkey-wired-suite.log），最终热键typecheck/Vite/Rust/原签名开发包325.52MiB退出0（/tmp/mineradio-hotkey-wired-build.log），严格codesign沙箱外退出0。一次签名核验自动审批超时，按工具允许重试后退出0，没有改变签名配置或绕过审查。随后更改见第二十四阶段最终包。

原版仍有局内/全局独立tab、每行动作默认/分类/注册状态；当前热键单套配置的原外观/功能对齐未完成，design-qa.md追加blocked，不把本轮修正当全热键完成。完整goal active，无提交/推送/发布。


### 第二十四阶段：真实阿里云盘WMA、暂停误加载及目录保持（2026-11-16）

用户明确提供“/资源盘/一路向北.wma”用于验收。沿现有阿里云盘原生账号→资源盘→该文件打开音乐播放器，没有取第三方平台歌曲地址、上传/删除云文件或修改账号。旧包实际取得4:57时长并播放至1:27，详情为我的网盘/WMA；与第二十二阶段本地sample不同，这是实际云账号目录文件。暂停却让底栏加载中、时间消失、独立窗口禁用。

查music_audio.rs发现把core-idle直接当loading。mpv官方DOCS/man/input.rst说明其也表示普通暂停，不仅加载；原生状态现在结合pause/eof/core-idle/cache-wait，暂停/结束不显示loading或buffering，非暂停加载与缓存等待保留。Rust3项通过（/tmp/mineradio-native-pause-state-tests.log），包含状态组合和实际捆绑libmpv独立音频加载/暂停/seek/音量/速度/与视频会话隔离测试；不是仅mock，仍不冒充远端传输验收。官方属性文档只读取至/tmp/mineradio-mpv-input.rst，未执行远程代码；网页工具失败后curl读官方仓库成功。

重启还暴露资源盘进入后又回账号根：TauriDirectoryController原watch getter返回新数组，同来源对象更新但id不变也重置目录。挂载回归先证实同id改title让list从2次变3次并丢当前WMA，再改为多个稳定getter（source.id/sourceId、搜索词/版本、收藏标识）。显式搜索revision仍重新列根，同id展示更新保留目录。37文件125项通过（/tmp/mineradio-cloud-folder-fixed-suite.log），包括Mineradio与受影响M7/M8文件入口；未以整仓回归名义交付。首版测试读已被loading分支卸载的旧Browser wrapper，已改为每次获取当前组件并在根LESSONS记错。

最终typecheck/Vite/Rust/原开发证书包325.52MiB退出0（/tmp/mineradio-cloud-folder-final-build.log），严格codesign沙箱外退出0。正常退出旧进程确认false，再明确路径启动，资源盘标题与一路向北.wma在连续AX读取中保持，不再立即重回根。真实文件在最终包播放到1:25；点击暂停后稳定2:14/4:57，截图显示Play三角且无加载提示，独立窗口恢复可用。恢复播放后实际3:01/4:57，截图显示Pause；再次暂停后3:54→3:55（淡出收尾），最后观察3:55/4:57、独立窗口可用。最终截图/tmp/mineradio-aliyun-wma-paused-final.jpg；前次详情截图/tmp/mineradio-aliyun-wma-detail.jpg。未播放到自然结束，不称完整从头至尾或下一首自然衔接验收。

跳转边界：在暂停状态尝试Right两次，进度未变化；一次物理点舞台调用noWindowsAvailable后getApp即恢复，没有重启进程。恢复后AX点击非控件文本使焦点在HTML根，再Right两次仍2:14，故不能称远端seek已实屏通过。Rust本地seek通过只证明底层控制，不能代替这个UI缺口。怀疑现有全局输入门禁会把隐藏弹窗当活动弹窗，尚未证实/修改，留待后续。

其他明确缺口：真实媒体服务器暂无已配置账号，OneDrive/Google仅浏览通过；其他网盘音频未验收。windowBridge当前WebMusicAudioCapability明确false，原生fallback没有频谱PCM回传，不能把WMA背景图案或底栏彩色折射当真实音频反应证据；原生格式频谱、双deck/过渡能力仍需后续审查。原版热键两套配置和界面完整对齐、3D物理命中、其他系统仍未完成。保留5首曲库/已有歌词/账号/设置，当前网盘WMA暂停，普通歌词开启；无提交/推送/发布，完整goal保持active。


### 第二十五阶段：隐藏portal与音乐快捷键（2026-11-16）

承接第二十四阶段真实WMA暂停后Right无效，先保留该原生失败证据，不把Rust本地seek通过当UI通过。当前PageMusic窗口捕获先无条件querySelector Arco容器，sceneInput又把任何存在的dialog当活动弹窗。已新增两类回归，在隐藏父容器下保留Arco/role=dialog节点；旧实现使body ArrowRight没有传seek(47)，且场景门禁错误返回true，修正前2文件2失败/9通过（/tmp/mineradio-hidden-modal-before.log）。

新增共享hasVisibleMusicDialog，对当前dialog的computed visibility与各级祖先hidden/display:none检查；PageMusic额外Arco门禁也复用。只有真实可见弹窗拦截；控制按钮、输入/可编辑内容、设置面板仍保留原保护，opacity过渡不自动放行。FreeCamera、舞台与PageMusic共用sceneInput，所以没有另写不同的例外。回归覆盖隐藏祖先、hidden属性、visibility:hidden、可见dialog、编辑控件，以及真实挂载owner隐藏时向native发seek(47)、显示时不发seek。

36文件123项通过（/tmp/mineradio-hidden-modal-suite.log），类型检查退出0（/tmp/mineradio-hidden-modal-types.log）。最终typecheck/Vite/Rust/原开发证书签名包325.52MiB构建退出0（/tmp/mineradio-hidden-modal-build.log），严格codesign沙箱外退出0。该套件比第二十四阶段125少是因为本轮只跑Mineradio：新增3项，未重跑M7/M8文件入口，不能混用不同范围数字。

原生验证目前缺口：明确bundle路径getApp连续两次cgWindowNotFound，inventory确认isRunning=true；未发送退出/重启或改其他app，不据此声称本轮包已在运行中被加载。已请求用户让现有开发窗口可见，再继续同一真实WMA的键盘跳转。当前原生跳转仍未通过，完整goal active；独立源码/自动测试/构建是本轮实质进展，不标整任务blocked或complete。


第二十五阶段原生补验：用户解锁后，正常退出并以inventory确认进程停止，再从明确bundle路径启动隐藏portal修正包。同一阿里云盘WMA暂停于2:14/4:57，Right实际到2:19、Left回2:14、Right再到2:19；暂停保持正常，未误报加载，独立窗口可用。证据/tmp/mineradio-aliyun-wma-keyboard-seek.jpg。该结果补足远端UI键盘跳转，不证明自然结束/切歌、其他网盘或媒体服务器通过。

### 第二十六阶段：局内/全局快捷键与旧配置兼容（2026-11-16）

按原版06-hotkeys.js与CSS补两套独立配置、动作分类、每项默认、注册状态，加入全屏和桌面歌词；不迁入桌面/壁纸交互。新安装采用原版局内/全局默认，旧pm.hotkeys和已开启的共享全局绑定保持原行为，连只保存启用标记、没有显式绑定记录的旧用户也保留旧默认。原键不删除，v2单笔写入两套map并保留未知动作；损坏/未来版本只读并提供重试，不能覆盖成默认。物理Option字母录制兼容macOS布局，同时保留旧逻辑键匹配。

系统注册串行处理，以版本与owner生命周期隔离迟到结果。Rust在unregister_all之前核对当前音乐owner，避免非owner窗口清掉独立音乐窗绑定。每行状态以原生返回的canonical accelerator计数，不拿硬件媒体键冒充用户配置成功。系统失败留在面板，不发原始错误toast。

当前Mineradio套件37文件132项、类型检查通过（/tmp/mineradio-scoped-hotkeys-compat-suite.log、mineradio-scoped-hotkeys-compat-types.log）；数量包含当前checkout并行补充的已有测试，不全归因本阶段。此前Rust动作allowlist、owner判断、accelerator解析测试1项通过（/tmp/mineradio-scoped-hotkeys-rust.log），不等同真实系统注册。新包构建与原生面板核对另附，未提前声明完成；全局开关保持用户原off，整迁移goal active。

第二十六阶段原生补验：typecheck/Vite/Rust/原开发证书签名包325.52MiB构建退出0（/tmp/mineradio-scoped-hotkeys-compat-build.log），严格codesign沙箱外退出0。正常Cmd+Q后inventory确认false，再从明确bundle启动。热键局内/全局标签、四类动作、每项默认及逐行状态均可访问且实屏可读；局内保留Space、Shift+Arrow上一首/下一首、Arrow左右seek，切到全局显示Ctrl+Alt组合且开关仍off，再切回局内旧绑定不变。点击播放绑定进入录制，Esc取消保留Space，再Esc关闭。未写测试绑定、未点击恢复默认、未开启全局。截图/tmp/mineradio-scoped-hotkeys-local.jpg及global.jpg。

最终包沿原阿里云盘资源盘重新打开指定WMA，实际到0:14/4:57，暂停0:36，Right到0:41、Left回0:36。截图/tmp/mineradio-scoped-hotkeys-wma.jpg显示Play三角、正常时长和独立窗口可用；没有误报加载。当前停在该曲暂停0:36，普通歌词on；未清数据或改账号。真实全局注册/后台触发、原版稳定同状态视觉对照仍未验收，design-qa保留blocked。整goal继续active，无提交/推送/发布。


### 第二十七阶段：播放器内失败提示与同曲重试（2026-11-16）

继续全goal审查过渡路径，确认windowBridge当前明确available=false且只有单WebAudio/native会话，未把它改成虚报dual-deck，也未把缺口标完成。调用链同时发现loadIdx仍向全局message.error发送包含提供商原始错误的加载失败通知，control/status也直接把result.error放进底栏，与用户要求的错误反馈方式不符。

先加真实挂载owner与底栏回归，旧实现2文件2失败/13通过（/tmp/mineradio-playback-error-before.log）：原始provider URL可进入errMsg，底栏无重试。现在加载、控制/控制抛错、状态读取、HTML音频错误统一为播放器内本地化简短提示，不显示原始URL/错误，不弹全局通知。底栏保留歌曲与队列，role=status提供“重试播放”；显式重试重新解析同一owned track，仍沿精确来源门禁，不换源、不自动重试其他平台。失败结束本次transport意图、清loading/playing/sourceReady并尽力停止本会话；暂停状态不会因此被伪装加载。加载中播放按钮不重复发加载请求。

失败控制后不再继续后续音效/自动播放。异步control与status校验load generation和session，旧曲迟到错误不显示到新曲，也不停止新会话。最终回归37文件137项、类型检查通过（/tmp/mineradio-inline-playback-errors-verified-suite.log、mineradio-inline-playback-errors-verified-types.log），覆盖加载失败→同曲重试成功、control/status失败恢复、底栏重试按钮、旧control失败迟到不影响新曲。使用合成private URL字串而非真实凭据；不称真实提供商故障注入。开发包构建与原生结果另记。

第二十七阶段签名包325.52MiB构建及严格codesign退出0（/tmp/mineradio-inline-playback-errors-build.log）。正常退出确认false后启动新包，同一真实阿里云盘WMA取得0:16/4:57及Pause截图，证明正常播放未受影响；未对真实服务制造错误，不把自动失败重试当原生故障注入。

曲尾扩展验收发现新缺口：暂停1:31后连续Right实际到4:41，单次Right到4:46；恢复后持续加载，15秒后仍未变化，截图/tmp/mineradio-wma-tail-resume-loading.jpg。不能声称自然结束通过。AX下一首尝试后立即仍加载，稍后Space观察0:18/4:57，实屏随后0:19与Play三角，证明同曲重新加载后恢复且已暂停，不把等待帧当自然衔接成功。一次坐标点击noWindowsAvailable后getApp恢复，一次截图SCStreamError -3811后重读成功，未重启应用绕过问题。

该状态还暴露UI缺陷：poll把native buffering期间playing=false解释成用户暂停，加载中togglePlay新加的通用保护又阻止暂停。下一阶段将区分“仍待加载来源”和“活动来源缓冲”，保留缓冲时暂停；这只能修正可操作性，不能直接证明远端曲尾传输恢复或自然衔接。


### 第二十八阶段：缓冲期间仍可暂停（2026-11-16）

第二十七阶段曲尾等待实屏之后，添加挂载owner回归：native paused=false、playing=false、loading/buffering=true时，旧实现错误显示暂停态，toggle又被通用loading保护丢弃。修正前1失败15通过（/tmp/mineradio-buffer-pause-before.log）。现在playing在未暂停/未结束且正在缓冲时保留播放意图，只有未完成来源加载才拦截重复load；活动来源缓冲可发fadePause，不重复load。37文件138项与类型检查通过（/tmp/mineradio-buffer-pause-suite.log、mineradio-buffer-pause-types.log），最终开发包结果另附。

本阶段仅修复可操作性，不把它描述为已解决云WMA曲尾传输等待。原生格式实时FFT、dual-deck、真实媒体服务器音乐、原版完整逐页逐按钮视觉对照、其他系统仍缺，整goal active。

第二十八阶段最终typecheck/Vite/Rust/原签名开发包325.52MiB构建退出0（/tmp/mineradio-buffer-pause-build.log），严格codesign沙箱外退出0。最终两行缓冲状态/按钮保护修正尚未重启实屏；当前运行的是第二十七阶段包，同一WMA重新加载后暂停约0:19。不把已构建包冒充已加载运行。本轮无提交/推送/发布，其他客户端与参考项目未修改，保留全部现有来源与曲库。


### 第二十九阶段：WMA Range引擎隔离与废弃WebKit请求释放（2026-11-16）

先运行独立真实引擎检查：用现有ffmpeg生成297秒440Hz合成WMA到/tmp/boxplayer-mineradio-wma-range-fixture.wma，不复制用户音频。music_audio_network_tests建立仅loopback的合成鉴权/Range服务器，经过实际Gateway.register_test，再由捆绑libmpv音频引擎静音加载，连续absolute跳转、恢复到EOF，核对确实发起Range。最初沙箱不允许监听127.0.0.1，退出101；按原授权申请沙箱外运行后1项通过（/tmp/mineradio-wma-range-native-unsandboxed.log）。此结果证明该合成路径具备能力，不代替真实提供商验收。忽略测试需显式fixture变量与--ignored，普通测试不生成文件、不访问真实账号。

第二十八阶段最终包原生正常退出确认false后启动，真实阿里云盘WMA从头连续播放，实际观察1:43→4:19→0:54，同曲且中间未发seek/next/reload，截图/tmp/mineradio-wma-natural-loop.jpg，证明单曲队列自然循环。暂停后左右键跳到4:46再Space，实际4:47→0:07，截图/tmp/mineradio-wma-tail-resume-loop.jpg；这轮已缓存状态恢复到自然循环成功，不能据此抹去第二十七阶段冷曲尾等待失败。尚不能证明不同歌曲的自然交接、真实全局热键/其他账号/服务器。

代码审查另发现windowBridge在切歌/native fallback时只pause旧WebKit元素，未清src、load或metadata handlers。旧回归先2失败1通过（/tmp/mineradio-abandoned-audio-before.log），证实废弃src仍在。新增prepareWebAudio/releaseWebAudio：绑定回调后设置src，metadata成功/失败/超时清timer和回调；切换/卸载abort旧等待，pause并移除src后load，native fallback前释放失败WebKit请求，旧失败不得回退加载新会话。没有改变精确来源门禁、账户或任何第三方源策略；不把此资源缺陷直接称曲尾等待根因。

Mineradio及受影响桥接回归38文件143项、类型检查通过（/tmp/mineradio-abandoned-audio-suite.log、mineradio-abandoned-audio-types.log），覆盖切歌卸载旧src、原生fallback卸载、superseded metadata即时取消及超时清理后才进原生。最终typecheck/Vite/Rust/原开发证书包325.52MiB构建退出0（/tmp/mineradio-abandoned-audio-build.log），严格codesign沙箱外退出0；新包实屏另附。完整goal active，无提交/推送/发布。

第二十九阶段最终原生包正常退出确认false后明确bundle启动。同一阿里云盘WMA实际0:21播放，暂停后稳定截图0:54；连续Right观察4:39，单次Right实际4:44（该次按键后的截图工具报SCStreamError -3811，重读确认已执行，不重发同一键）。Space恢复，后续同曲0:06、Pause图标，未复现持续加载，截图/tmp/mineradio-wma-cleanup-tail-loop.jpg。再暂停，最终稳定截图0:45/4:57与Play三角、短进度填充（/tmp/mineradio-wma-cleanup-final-paused.jpg）。没有清理缓存或修改账号，故只称本次启动后早期跳转通过，不称确定无缓存/根因已消除。

工具动态AX diff有时提示未变化但随后截图显示已推进时间；已依实际截图核对暂停，不把无diff当时间冻结。曲尾重载瞬间的进度填充与时间存在不同步帧，最终稳定暂停帧一致；未在缺乏进一步证据时改写进度算法。真实首次等待间歇性问题仍保留历史，未以本次成功抹去。原生FFT、dual-deck、不同歌曲自然交接、媒体服务器、原版全页面按钮对照与其他系统验收仍未完成。


### 第三十阶段：同一解码流的原生实时频谱（2026-11-16）

不另取音源/不把已生成节拍图冒充FFT。先在真实捆绑libmpv上验证lavfi-complex将同一aid1用asplit分为原音频ao和内部showspectrum视频vo；2×128线性频率、对数强度、20fps、gray分支，不创建用户视频窗口。合成440Hz WMA实际音频时钟继续推进，频谱图尺寸正确（/tmp/mineradio-native-spectrum-probe.log）。再经mpv_command_ret/screenshot-raw在内存取得rgba帧，128频点峰位于预期低频1–4bin，明显高于40bin，真实测试1项通过（/tmp/mineradio-native-spectrum-pixels.log及wired-rust.log），不是凭背景动画判断。客户端ABI依据官方https://github.com/mpv-player/mpv/blob/master/include/mpv/client.h；本机导出符号已核对。

ffi读取只接受2×128、rgba、受限stride和字节长度，返回前拷贝128字节并free_node；正常播放器/缩略图未启用此分支。music_audio独立worker初始化分析图，Spectrum请求仅当前音乐owner可读；暂停、结束、core-idle无数据。frame带sessionId/sampleRate/bins，renderer不传URL或滤镜字符串，生产读取不写图片/音频文件。现有音效仍在原ao路径，频谱分支对应原图中EQ前的源分析。

windowBridge仅native fallback读取该接口，WebAudio继续原analyser。NativeSpectrumReader限制最多20请求/秒、单个在途，200ms过期，校验session/长度/范围/采样率；暂停、隐藏页、reduced-motion或不活动舞台不请求，不把迟到旧曲覆盖新曲。PageMusic传递明确的audioSessionId。舞台的RealtimeBeatEngine及Sonic频带读取同一实际频谱；无真实数据不再用sin时间函数制造音频能量，离线节拍图仍为独立可用来源。

39文件146项、类型检查通过（/tmp/mineradio-native-spectrum-stage-suite.log、native-spectrum-stage-types.log），包括真实挂载舞台向BeatEngine送128点原生频谱、暂停停止采样，以及旧会话/过期/静音/非法数据。真实Rust测试1项通过，最终签名包及原生播放结果另附。未把WebMusicAudioCapability改为true：dual-deck仍未实现。不同格式/采样率和Windows/Linux性能、真实原生舞台音频响应完整实屏验收尚待，不因合成频谱通过就标整goal完成。

第三十阶段最终typecheck/Vite/Rust/原开发证书签名包325.73MiB构建退出0（/tmp/mineradio-native-spectrum-build.log），严格codesign沙箱外退出0。首次Cmd+Q工具报frontmostApplicationChanged，inventory确认仍运行；重新getApp后正常退出，确认false再从明确bundle启动，没有kill或改其他应用。沿原阿里云盘资源盘打开同一WMA，实际0:31/4:57继续播放；临时关闭原on歌词以露出舞台，1:47正常图案与标题可见，截图/tmp/mineradio-native-spectrum-wma-playing.jpg。暂停后2:37稳定、Play三角、独立窗口可用，无误报loading，再恢复歌词on。未清缓存、改账号、修改原预设参数或播放第三方曲目。

该实屏证明新分析图未阻止真实WMA播放/暂停与舞台显示。不能仅凭这张动态图案截图量化音频相关性；数据链证据是实际libmpv440Hz频谱峰位及挂载舞台消费原生频点回归，其他格式/完整预设与CPU/功耗仍未验收。整goal active；dual-deck与不同曲目自然交接等缺口未改变，无提交/推送/发布。


### 第三十一阶段：真实本地FLAC、双音轨底层与频谱采样率（2026-11-16）

用户提供~/Downloads/music，实际仅3首FLAC。先只读枚举，再用其中两首作为显式本地样本（环境变量传路径，不把歌曲或路径固化到仓库）。原生真实双实例测试首次3通过1失败：静音预载/重叠播放已执行，但active FLAC spectrum unavailable。诊断显示enabled=true、video=2×128、pause=false、core-idle=false，却audio-params/samplerate=0。上一阶段只验证了raw FFT像素峰位和renderer合成frame，漏了native生成frame中的采样率字段；因此之前“频谱接入”不能作为真实用户音频完整数据到达舞台的证明。

修正只在asplit分析支路添加aresample=48000，并以对应SPECTRUM_SAMPLE_RATE传输；原ao支路不重采样、不改变声音输出参数。真实FLAC再次通过频谱sampleRate/bins以及预载、两轨并行推进、暂停交叠进度冻结、恢复后约三秒关闭outgoing、旧会话stop拒绝、停止释放测试。测试静音，不拿它冒充听感或实际用户界面过渡验证。旧失败见/tmp/mineradio-local-flac-dual-deck.log和spectrum-diagnostic.log，修正后见/tmp/mineradio-local-flac-dual-deck-fixed.log。

music_audio_decks从现有Electron MusicAudioOwner协议核对后实现独立音乐AudioOwner，active/prepared/outgoing均为独立libmpv；不复用视频引擎。worker只在有交叠时25ms tick，其他时间阻塞等请求，不依赖后台renderer定时器驱动；新轨真正输出时才推进mix，暂停同时暂停两轨，volume保留用户目标，seek/cancel释放prepared/outgoing并恢复当前轨音量。预载开始先在worker保留revision，再异步解析授权路径；取消、被新预载取代、换轨后的迟到Load按revision+owner拒绝。prepare只接受自有media_assets/gateway路径，prepared只允许音效/速度控制，不能提前播放。正常load/control/status保持兼容，新增可选prepare/ownerSessionId/nextSessionId及状态字段。

6项普通音乐状态/owner检查、真实引擎隔离、合成WMA Range/频谱、用户两首FLAC双实例，共10项Rust通过（/tmp/mineradio-dual-owner-all-rust.log）；前端39文件146项与typecheck通过（/tmp/mineradio-dual-owner-front-suite.log、dual-owner-types.log）。前端WebMusicAudioCapability仍false，下一阶段还要接native预载/交接与传输envelope，并验证原UI。不能把底层通过称用户已可使用crossfade。

原生UI在当前运行的上一阶段包通过添加本地音乐→系统选择器进入用户目录，Shift范围选中三首后Open；一次截图错误后重读确认导入已执行，没有重复提交。第一首实际0:40/3:46，尝试暂停后返回曲库，显示8首（原5首+新3首），截图/tmp/mineradio-user-local-library-eight.jpg。未修改/复制源文件、清库或改账号；当前库内真实样本现在可用于后续逐按钮/播放器验收。最终签名包与重启验收另附，完整goal active，无提交/推送/发布。

第三十一阶段最终typecheck/Vite/Rust/原开发证书签名包325.94MiB构建退出0（/tmp/mineradio-local-flac-dual-owner-build.log），严格codesign沙箱外退出0。准备重启时，当前原生窗口已在第三首本地FLAC、1:40/3:58，曲库仍8首；未继续退出重启，保留当前播放。不能从后续第三首状态断定是用户操作或此前暂停失效；此前只发AX暂停、未核对稳定Play图标，故上文已将“暂停完成”收窄为“尝试暂停”。新包尚未在实屏加载，不能冒称双音轨UI已验收。

后续明确工作：接上前端预载/交接/envelope并保持旧音量，验证原生UI两首真实FLAC的交叠和取消；新包重启后的8首持久化与原生频谱采样率实屏也须继续验证。第三首文件名的标题/艺人显示顺序值得再核对实际嵌入标签与解析来源，不能仅凭文件名断定标签错误。本轮不修改来源文件或参考/Electron实现，goal保持active。


### 第三十二阶段：前端双音轨连接与真实本地交接（2026-11-16）

WebMusicAudioCapability现调用music_audio_capability，初始化真实worker后才声明可用。NativeMusicDecks连接active/prepared会话、原生预载/交接、status和spectrum；正常音乐走独立双deck，旧WebMpvEmbeddedLoad仍保留WebAudio/native兼容路径。切入native时释放废弃WebAudio。URL仍经过原有自有来源授权，不扩大第三方播放范围。

预载保留当前播放，音效/速度应用成功后才ready；取消/seek/stop使迟到地址准备失效。activation在途的控制等待结果，成功控制新owner、失败控制原owner，旧owner控制和频谱拒绝。PlaybackEnvelope.handoff保留目标音量并使旧fade失效。PageMusic按实际native提交同步歌曲，即使等待期间transition epoch变化也不能漏掉已提交交接；校验load generation/session，重算队列位置，清旧歌词/节拍/元数据状态后按自有source补齐新曲。

最终40文件154项前端回归、typecheck及10项Rust通过，含用户真实FLAC双deck与合成WMA Range/FFT；日志/tmp/mineradio-dual-front-final-suite.log、final-types.log、final-rust.log（共同前缀mineradio-dual-front-）。签名开发包325.94MiB构建完成（/tmp/mineradio-dual-front-build.log），严格codesign沙箱外退出0。正常退出确认未运行后从明确bundle启动，8首曲库仍在，证明新增3首FLAC持久化，未修改源文件或原5首。

原生临时筛选周杰伦，三首队列启用3秒交叉淡入淡出。青花瓷从3:48/3:59恢复，观察至3:55后9.326秒样本已为下一首0:00/3:58；证明EOF前交接，不称精确3.000秒或听感验收。下一次从第三首3:50/3:58恢复，5.700秒观察到夜曲0:00并立即暂停，反复截图时钟稳定；恢复后观察夜曲1:00。证据/tmp/mineradio-native-crossfade-handoff.json、handoff.jpg、pause.json、paused.jpg（共同前缀mineradio-native-crossfade-）。真实底层测试另覆盖双轨同时暂停和mix冻结。

交叉淡入淡出已恢复off。收尾首次截图失败，未假定暂停动作完成；重新观察时第三首正在播放，实际点击后Play三角及1:22/3:58稳定。清空筛选、返回我的音乐、收起原先折叠的侧栏，队列关闭，最终仍1:22及Play图标。保留歌词on、音量、账号和其他设置。此前暂停后恢复再到第三首的过程不据此判定原因。

尚缺真实网盘/媒体服务器交接、物理交叠期间取消/seek和用户音量变化、全局热键、完整预设/页面/窄窗/Windows/Linux对照；prepared readiness当前基于duration而非独立首帧确认，更多格式和性能未验收。第三首标题/艺人显示疑似按文件名倒置，需先核对标签与解析，不修改源文件。完整goal仍active，无提交/推送/发布，不推进M9；Electron/参考项目及其他平台未修改。


### 第三十三阶段：本地现场合唱文件名顺序（2026-11-16）

上一阶段保留的第三首显示疑问已核对：直接只读FLAC metadata块，夜曲/青花瓷有TITLE/ARTIST/ALBUM，想你就写信文件没有这些内嵌标签。musicCatalogHints和guessArtistTitle一律把分隔符左边当歌手，将“想你就写信 (Live) - 合作歌手”倒置。新增共享titleFirstLiveRecording：左边括号Live/现场/演唱会、右边明确合作分隔符、且右边无相同现场标记才识别title-first；普通和歧义文件名沿原artist-first。它是有界文件名启发，不声称能理解所有命名。

ensureArtistTitle仅修复filename/未标来源且与旧解析完全对应的倒置，保留local_url/file_id/歌词等字段，不覆盖manual/embedded/online来源或另改标题。现有曲库脏字段保存路径负责持久化，不改用户音频、第三方播放门禁或参考/Electron实现。新增6项回归覆盖曲库/歌词一致、普通artist-first、历史精确倒置及来源保护。没有先跑旧版红测；旧实屏倒置、实际无标签和源码调用链是诊断证据。

最终41文件160项通过，typecheck退出0，日志/tmp/mineradio-filename-order-suite.log、types.log（共同前缀mineradio-filename-order-）。沿原开发签名构建325.94MiB，严格codesign退出0（/tmp/mineradio-filename-order-build.log）。Cmd+Q后inventory确认false，再启动明确新bundle；曲库仍8首，首页和歌曲页显示正确歌名。歌曲页后续显示线上补齐的合作歌手/专辑，不能把全部新增信息归因于文件名规则或声称它们来自内嵌标签。

同一本地FLAC实际播放0:51/3:58，播放器标题正确；随后暂停截图为Play三角及1:12/3:58，返回首页、收起侧栏后仍稳定1:12。保留歌词on、crossfade原off、原曲库和账号。最终截图/tmp/mineradio-filename-order-native.jpg。首页今日聆听历史中的旧文字未做破坏性重写，不声称全部历史文案已追溯修正。

本次仅Tauri本地导入/曲库/播放器识别缺陷，其他端及原版只读，未执行Android或Apple构建。完整原版页面按钮/预设对齐、真实网盘和媒体服务器双曲过渡、全局热键及其他系统缺口继续保留；goal active，无提交/推送/发布，不推进M9。


### 第三十四阶段：歌词右键与元数据身份保护（2026-11-16）

逐控件原生核对：原版词按钮右键显示校准弹层，Esc未关闭；坐标关闭报noWindowsAvailable，未操作播放/源设置。Tauri旧包同样右键时，自定义菜单之外还在AX显示WKMenuItemIdentifierLookUp等系统菜单。新增可取消MouseEvent回归先1失败4通过（/tmp/mineradio-lyric-context-before.log），MineradioLyricTiming边界contextmenu.prevent.stop后161项及typecheck通过。签名包325.94MiB、严格codesign退出0，正常退出确认false后从明确bundle启动。新包实屏右键仅自定义菜单，普通/流光radio均实际点击切换，Esc关闭；普通on及2:11/3:58 Play三角暂停稳定。截图/tmp/mineradio-lyric-context-native.jpg，不以无歌词歌曲模式切换证明多行歌词同步。

该实屏另发现补取目录把3:58本地FLAC显示成30秒Live片段，音频身份/时长未改变。PageMusic原先只保护embedded/server元数据；fetchMusicMetadata缓存/在途key还遗漏保护策略。新增挂载owner与元数据缓存回归先2失败18通过（/tmp/mineradio-metadata-identity-before.log）。现有完整title+artist、manual/embedded及server身份在播放补取时保留；缓存key纳入preserve/source；保护身份时标题归一后不等的目录结果连封面也不接受。歌词查询继续原歌名/歌手及实际时长，未新增第三方音频源或修改网盘/本地解析。

最终42文件164项通过（/tmp/mineradio-metadata-identity-final-suite.log），typecheck及最终typecheck/Vite/Rust签名开发包325.94MiB构建退出0（/tmp/mineradio-metadata-identity-types.log、build.log），严格codesign退出0。首次退出提示应用bundle已改变，刷新绑定后正常退出，inventory确认false再启动新bundle；未kill/清库。最后同一本地歌曲补取后的稳定原生结果另附。更多目录匹配/曲库后台enrichment质量与旧历史文字不在这次播放补充保护的完成范围。

本阶段仅Tauri，参考/Electron源码只读，其他平台未构建。完整迁移goal active，原版全部页面按钮/预设、媒体服务器音频/云盘双曲过渡、全局热键及其他系统验收仍缺；无提交/推送/发布，不推进M9。


第三十四阶段最终包实屏：重启后8首仍在，从CONTINUE加载同一本地FLAC，实际1:19/3:58播放，标题保持想你就写信 (Live)及原合作歌手；随后Play三角及1:53稳定，回我的音乐并收起侧栏后仍正确。截图/tmp/mineradio-metadata-identity-native.jpg。此轮未截取真实API响应，不声称线上再次返回同一个片段且被拒绝；该拒绝分支由确定性回归证明，实屏证明最终稳定身份与本地播放。歌词保持普通on，无账号/音量/预设参数修改。本阶段测试与构建命令均已结束，当前无待轮询构建任务；开发应用保持运行并暂停。


### 第三十五阶段：真实节奏分析取消、缓存与缩放控件（2026-11-16）

本阶段不修改生产代码、不构建。已有运行包的视觉控制台→系统→其他设置→节拍分析，用户第三首真实FLAC的MR运行约3秒已完成149 BPM，取AX时没有取消按钮，故不称按钮取消成功。已有20分钟BoxPlayer-Long-Check的DJ直接命中119 BPM缓存，MR也取得119 BPM并Esc关闭；不删用户缓存、不制造延迟来凑取消窗口。

切回用户第三首FLAC，选择尚未完成的DJ，开始后立即Esc，实屏明确显示“已取消分析”且开始按钮恢复，取消状态的完整AX在下一次重试前保留到/tmp/mineradio-native-beat-cancel-before-retry.txt。再按开始，真实分析完成147 BPM，证明取消后可重试。它证明原生键盘运行中取消路径，不替代鼠标取消按钮或操作系统PCM工作进程已释放的直接测量；已有owner/worker自动回归另覆盖后者。没有把缓存结果当本次解码分析结果。

视觉控制台核对原歌单架为侧栏/静态镜头/常驻、四来源开关off，未改这些参数。临时关闭原on歌词后观察频谱，坐标点击可见卡片报noWindowsAvailable，未取得命中证据。重置视角首次截图SCStreamError -3811，重读确认100%及月蚀环/歌名可见；拉近AX125%、拉远100%，均实际点击。后续一个捕捉帧只显示背景/歌单架，未稳定证明所有舞台帧，不能以此前可见帧断言完整渲染/相机稳定或旋转命中已过。/tmp/mineradio-native-stage-reset-zoom.jpg是后续背景帧，不冒称频谱可见截图；频谱可见证据在本阶段CUA重读与关闭控制台两次原始输出。

收尾恢复歌词普通on、系统其他设置和歌单架显示方式折叠、常用tab、控制台关闭、我的音乐首页、原已折叠侧栏；未改预设/音量/账号/来源/全局热键，曲库8首仍在。第三首最终Play三角及3:17/3:58稳定，/tmp/mineradio-native-beat-qa-final.jpg。实际分析新增MR/DJ缓存，测试播放正常增加聆听记录，未回滚/清理用户数据。一次工具提示bundle已变化，刷新绑定读取实际页面后继续，未重启或声称本阶段重新加载了特定构建。

原生鼠标取消按钮、3D卡片旋转后物理命中仍未验收；其他完整预设/原版全部页面按钮、真实网盘/服务器双曲过渡、全局热键与Windows/Linux缺口保留。goal active，无提交/推送/发布，不推进M9；其他平台和参考实现未修改。


### 第三十六阶段：原版来源标记和两种音乐传输授权（2026-11-16）

沿实际曲库/队列/下载/分析/桥接调用检查，不把上游快照hash当播放边界证明。原版song使用source，现存wy/kg SDK也使用这些短标记；旧musicPlaybackSource仅查provider/type/tokenfrom等字段且不认识wy/kg。新增混入完整owned-looking字段、blob和服务器身份的反例，以及原子队列/插入保护；下载转换函数直接调用也须校验。最初2文件9失败11通过（/tmp/mineradio-source-boundary-before.log）；统一门禁后第三方source及wy/kg被拒，自有文件metadata_provider标记仍允许，不把封面/歌词提供方误判成音源。

继续检查发现旧音乐桥会经media_public_prepare注册裸HTTP媒体。正常自有网盘proxyhelper及服务器contentGateway均调用mediaPorts.resolveMediaURL→media_prepare，已有窗口租约，不需要音乐桥再发公开授权。新增bridge两种能力路径反例先1失败6通过（/tmp/mineradio-owned-bridge-before.log），修正为先恢复本地已选locator，再music_audio_validate_source。WebAudio创建Audio前验证，native预载/普通load也验证，音乐不再调用media_public_prepare；其他通用视频/预览接口不改。

validator与native load共享owned_music_path，main/music窗口、精确本地协议与窗口token或远端窗口租约+gateway资源双重判定。审查初稿直接复用audio_path只按尾段token查找，新增实际Rust反例失败（source-grant-origin-before.log），遂在音乐层先验证mediafile://localhost或Windows http://mediafile.localhost、无凭据/端口/query/fragment，外部地址不能借本地token获准。普通原生测试也覆盖临时合法本地资产、跨窗口/reader拒绝和无授权裸地址。

前置异步授权另加revision，防迟到旧请求替换新歌；旧写法定向1失败7通过（/tmp/mineradio-source-grants-race-before.log），修正后通过。最终前端43文件180项及typecheck通过（/tmp/mineradio-source-grants-final-suite.log、final-types.log），原版34份源快照/资产live校验通过（source-boundary-upstream.log）。最终Rust11项通过（source-grants-final-rust.log），含实际用户两首FLAC双deck、合成WMA Range/FFT及窗口grant，未播放第三方音频或向用户曲库注入伪造记录。

首版签名开发包325.96MiB与严格codesign通过（/tmp/mineradio-source-grants-build.log）；协议origin补充后的最终包另附。原生明确bundle连接连续两次cgWindowNotFound；inventory仅证明BoxPlayer Dev正在运行，不证明窗口可读或已加载新包。同bundleId存在多个旧候选包，按明确路径重试仍失败，未退出/kill/替换数据。已异步请用户解锁并保持该窗口可见，等待本地FLAC和阿里云盘WMA实屏验收。未把真实引擎测试称真实账号/最终UI通过。

完整goal active；本阶段仅Tauri，Electron/参考及其他客户端不改，未提交/推送/发布或推进M9。完整原版预设/页面按钮、旋转后3D物理命中、真实云/服务器双曲交接、全局热键和Windows/Linux仍缺。

第三十六阶段最终协议补充包typecheck/Vite/Rust/原开发签名325.96MiB构建退出0（/tmp/mineradio-source-grants-final-build.log），严格codesign退出0。测试/构建命令均已结束，无待轮询任务。未成功读到原生窗口，故未退出旧进程或启动最终包，真实合法来源验收继续等待；不把已构建写成已加载。


### 第三十七阶段：实际曲库转换链路与入口过滤（2026-11-16）

阶段36新包真实来源实屏尚等用户窗口恢复，本阶段沿调用链继续发现trackToPlaylist枚举字段丢掉source/provider/type/tokenfrom；原本不合规对象被转换成owned-looking字段后，store门禁无法辨别。使用真实挂载PageMusicLibrary公开playFromList→Pinia的回归，旧版1失败0通过（/tmp/mineradio-library-source-before.log）。现转换先spread原记录再覆盖原播放字段，保留来源标记、metadata_provider、歌词，队列原子拒绝且不改变已有pendingLoad/loadSeq。

MusicLibraryBrowser歌曲/专辑/添加候选原先直接用props.tracks，旧元数据仍有播放入口。新增实际Browser歌曲与专辑/播放全部回归，旧版1失败4通过（/tmp/mineradio-library-source-rows-before.log）。现统一ownedTracks投影、收藏/本地歌单过滤，歌曲总数扣除已加载明确不可播放项；不假定未加载条目合规，不删除原曲库/收藏/歌单。自有文件的metadata_provider=qq及真实tokenfrom仍保留且可入队；输入数据深拷贝核对未修改。

最终44文件182项前端回归与typecheck退出0（/tmp/mineradio-library-source-final-suite.log、final-types.log）。随后只增强回归的输入快照/不同file_id判定，定向结果见/tmp/mineradio-library-source-preservation.log；生产实现没有再变。此阶段没有改Rust，不重复运行上一阶段11项引擎回归；开发包与签名结果另附。

本轮未再对不可读窗口发退出/重启指令，未清理账号/本地目录/授权或改参考项目；既有异步解锁请求仍待回复。完整goal active，尚不能宣称最终包在真实本地/阿里云盘已复验、所有预设/页面按钮已对齐或Windows/Linux通过。无提交/推送/发布，不推进M9。

第三十七阶段最后开发包typecheck/Vite/Rust/原开发签名325.96MiB构建退出0（/tmp/mineradio-library-source-build.log），严格codesign退出0。增强后的定向2文件6项通过（/tmp/mineradio-library-source-preservation.log）。所有测试/构建命令均已结束；最终包未在实屏加载，新包真实本地/网盘播放仍待验证。


### 第三十八阶段：完整响应才允许节奏分析（2026-11-16）

先重试明确开发bundle连接，仍cgWindowNotFound；未退出/重启旧应用，既有解锁请求继续等待。独立沿BeatAnalyzer实际网络读取检查，发现res.ok把局部206视为完整数据。新增六个反例：bytes0-2/10、2-4/5、未知total、正文与声明长度不符、无效或缺失range，旧实现6失败3通过（/tmp/mineradio-beat-full-response-before.log）。

现读取正文后先检查AbortSignal，再验证非空。206或带Content-Range须严格覆盖0..total-1并与正文长度一致，非法/未知/局部不创建AudioContext、不解码、不写缓存；不自动补Range、不换源。完整206正例继续解码并cache，授权头保留；正文读取中取消也有拒绝解码/cache回归。原生gateway源码转发content-range/content-length，不据此宣称真实提供商全部符合此契约。

最终44文件190项与typecheck退出0（/tmp/mineradio-beat-full-response-suite.log、types.log）。本轮不改Rust，不重跑未变化的底层11项；新开发包/签名结果另附。回归只模拟HTTP载荷，没有真实账号故障注入，也没有把已构建当作已加载。

完整goal active；真实本地/阿里云盘新包播放及分析、所有预设/页面按钮对照、3D物理命中、媒体服务器/云双曲过渡、全局热键、Windows/Linux验收仍待。其他平台/参考实现只读，无提交/推送/发布，不推进M9。

第三十八阶段typecheck/Vite/Rust/原开发签名包325.96MiB构建退出0（/tmp/mineradio-beat-full-response-build.log），严格codesign退出0。测试与构建任务均已结束；最终包未在实屏加载，等待原生窗口恢复后继续合法真实来源与界面验收。


### 第三十九阶段：最终来源包真实播放与WebView网关读取（2026-11-16）

用户回复已打开后，明确bundle成功读取，原曲3:17暂停。Cmd+Q后inventory确认false，再启动阶段38最终包。首页8首保留。原本地夜曲FLAC实际0:36/3:46播放，随后Play三角及1:23稳定，歌词文本/画布帧可见，/tmp/mineradio-owned-grants-local-native.jpg。沿已配置阿里云盘→资源盘→一路向北.wma加载，实际0:34/4:57播放，暂停后Play三角1:31稳定，/tmp/mineradio-owned-grants-cloud-native.jpg。这补足阶段36–38合法来源未实屏的缺口，不替代其他网盘/服务器/双曲过渡验收。

同一真实WMA明确开始MR分析，约4秒后就地“节奏分析失败”，无全局长错误条，未称分析通过。/tmp/mineradio-real-wma-analysis-failed.jpg截图捕捉帧只有背景，失败事实在CUA对应完整AX/原生工具输出，不能把该本地文件称有效失败弹窗图片。退出分析对话框，歌曲仍1:31暂停。

源码确认nativeFetch对loopback gateway走WebView fetch，gateway未设CORS/Expose-Headers。新增真实回环测试，修正前0通过1失败，明确allow-origin缺失（/tmp/mineradio-gateway-cors-before.log）。现gateway middleware仅应用tauri://localhost、Windows http(s)://tauri.localhost；debug另允许vite实际127.0.0.1:1428。应用Origin可读响应Range/长度，GET/HEAD与range/if-range/content-type预检，无allow-credentials；foreign Origin无allow-origin。原生mpv无Origin请求和上游凭据不变。测试26项通过（/tmp/mineradio-gateway-cors-rust.log），不据此称真实WMA解码或分析已修复；新包构建/实屏结果另附。

本阶段不重复未变化的190项前端回归，构建仍带typecheck；原版全页/预设、3D命中、真实云/服务器过渡及全局热键/其他系统缺口保留。goal active，无提交/推送/发布，不推进M9，其他客户端和参考实现未修改。

阶段39补充：原开发签名326.12MiB包构建及严格codesign通过，已实际重启。分析运行中点击取消出现“已取消分析”；后续WMA重试超时95秒，不能称分析修复。用户明确要求先跳过分析，后续不继续该项。

### 第四十阶段：跳过分析后的原生页面及混合来源测试（2026-11-16）

歌手周杰伦详情显示夜曲/青花瓷，两首本地音乐；下一首播放按钮加入夜曲后，队列为WMA与FLAC两首。临时打开3秒交叉淡入淡出，WMA从4:44恢复后10,887ms切到夜曲，末次旧曲读数4:54；反向夜曲3:35恢复后8,660ms切到WMA。两次均立即暂停并确认Play图标/稳定时间。证据/tmp/mineradio-cloud-local-crossfade.json、/tmp/mineradio-local-cloud-crossfade.json及同名jpg；只证明结束前交接与暂停可操作，未测精确混音时长或主观听感。已关闭交叉淡入淡出、移除临时加入歌曲，恢复单首WMA队列，8首音乐库未变。

专辑“我很忙”详情显示青花瓷3:59，更多菜单可打开并退出，未执行下载/删除等动作。现有“迁移验证 · 本地音乐”展开及重命名取消已操作；发现展开时卡片曲目和通用歌曲表疑似重复显示，待单独确认修正。返回我的音乐，WMA暂停1:41/4:57。全局热键/媒体服务器/全部预设和其他系统仍未验收。

### 第四十一阶段：首页入口图标清理（2026-11-16）

用户反馈图标难辨认，定位到原首页CSS唱片伪元素覆盖新增Lucide SVG。组件内关闭装饰伪元素，去旋转与重阴影，四入口统一52px方框和28px/1.75线宽；保留真实封面及原按钮动作。仅修改Tauri迁移首页，其他客户端没有本次新增卡片叠层，不搬运修改。现有首页8项通过（/tmp/mineradio-home-icons-tests.log）；构建及原生视觉结果另附。

阶段41验证补充：typecheck/Vite/Rust/原开发签名包326.12MiB构建退出0（/tmp/mineradio-home-icons-build.log），严格codesign通过。退出旧包确认isRunning=false后启动上述完整路径新包，进入我的音乐原生截图确认四入口无彩球、无旋转和重阴影，播放/音乐库/随机/历史轮廓清晰，8首仍保留。截图/tmp/mineradio-home-icons-native.jpg，未切换主题或启动歌曲。节奏分析按用户要求继续跳过，整体goal active。

### 第四十二阶段：歌单详情重复列表修正（2026-11-16）

继续非分析项验收，确认MusicLibraryBrowser歌单v-if和后续视图独立，展开后重复出现通用表。首页分支改为紧接歌单的v-else-if，保持歌曲/歌手/专辑/首页原分支行为与歌单操作事件。扩展既有真实组件回归，旧实现1失败4通过，修正后歌单/详情/首页3文件18项通过（/tmp/mineradio-playlist-duplicate-before.log、/tmp/mineradio-playlist-duplicate-after.log）。未改存储、歌单数据或其他客户端；新开发包与原生验收结果另附。

阶段42原生补充：typecheck/Vite/Rust/原开发签名开发包326.12MiB构建退出0（/tmp/mineradio-playlist-layout-build.log），系统信任环境严格codesign退出0。原生退出旧包确认false后按完整路径重启，现有歌单两首各一份，旧播放全部/歌曲表不再出现；重命名弹出原值、取消保留，添加歌曲搜索青花瓷仅匹配对应一首，未选中/提交，关闭后歌单仍2首。/tmp/mineradio-playlist-duplicate-fixed.jpg、ax.txt。操作setValue时原生截图服务一度-3811，但随后完整AX确认输入已生效和唯一匹配，未重复写入。最终返回我的音乐、收起侧栏、未启动播放。

### 第四十三阶段：首页入口、音量与队列交互（2026-11-16）

原生音乐库卡片进入歌单页，收藏卡片展开0首我喜欢的，播放按钮正确禁用。最近播放启动已授权阿里云盘一路向北，实际0:03/4:57播放、随后0:15暂停图标稳定；音量菜单静音0、取消静音恢复0.8，淡入/淡出未改。

最近队列保留13条历史身份，其中同名记录不自行去重或清理。发现队列仅显示原文件名、忽略title；AX点选F000本地曲目两次未切歌，当前保留为实屏失败。MusicQueuePanel原div role=button内含操作buttons，改为标准独立播放button及同级操作按钮；搜索匹配title/artist/album和原文件名，来源门禁和sourceIndex保留。回归3文件27项通过（/tmp/mineradio-queue-buttons-tests.log），新包实屏结果另附。原失败AX /tmp/mineradio-recent-queue-click-native.txt，返回首页后一路向北仍0:15暂停。

阶段43实屏补充：typecheck/Vite/Rust及原开发签名326.12MiB包构建退出0（/tmp/mineradio-queue-buttons-build.log）。原生退出旧包确认false后完整路径重启，最近播放恢复WMA。队列已显示“播放 夜曲”“播放 青花瓷”，下一首/移除为独立AX按钮。点击夜曲后真正切换本地FLAC，截图0:11/3:46、Pause图标及周杰伦/十一月的萧邦；随后暂停0:27。队列搜索青花瓷仅对应一条，点击后切换另一首本地FLAC3:59，随后0:15暂停Play图标。/tmp/mineradio-queue-buttons-fixed-native.txt、jpg。已清空搜索、关闭队列、返回首页并收起侧栏；13条历史队列未删除、音量0.8、8首原曲库保留。该结果验证此前AX点选失败已修正，不扩大为全部队列编辑/全部格式验收。

### 第四十四阶段：独立窗口往返与增强LRC文本（2026-11-16）

原生主窗口青花瓷暂停0:16/3:59，独立窗口按钮实际打开tauri://localhost/media.html，加载后同曲同暂停位置及Play图标；返回主窗口恢复同位置。尚未验证播放中多窗口音频物理排他，不称无双重声音。原生AX /tmp/mineradio-detached-paused-before-lyrics.txt。

本次主/独立窗口均发现歌词显示<mm:ss.mmm>内联标记。musicMetadata.parseLyricText仅清理旧整数标记，补合法增强LRC时钟清理，保留原始文本和行级时序，不引入新的逐字同步行为。新两个反例旧实现2失败，修正后相关4文件12项通过（/tmp/mineradio-enhanced-lrc-before.log、after.log）。新版构建/原生显示结果另附；其他客户端和参考项目只读，本goal不扩大到其他端修改。分析仍按用户要求跳过。

阶段44补充：typecheck/Vite/Rust/开发签名326.12MiB包构建退出0（/tmp/mineradio-enhanced-lrc-build.log），实际退出旧进程后完整路径重启。相同本地青花瓷主/独立窗口AX均为可读歌词，无内联时钟；独立窗口0:30暂停、恢复至0:48后暂停，返回主窗口0:49。主窗口返回截图已看到可读活动歌词；独立窗口截图部分帧只显示背景，不用作全部歌词外观证明。过程中-3811捕捉错误后重读确认仍独立窗口，再返回成功。原生文本/tmp/mineradio-enhanced-lrc-main-native.txt、detached-native.txt。

### 第四十五阶段：歌词光晕透明底修正（2026-11-16）

用户截图指出歌词后蓝矩形。StageLyrics.makeGlowTexture在字形drawImage后source-over整图填色，造成字外半透明；后续source-atop不能恢复透明。修正为模糊字形后source-in着色，不删除文字高亮/光晕，不改歌词或视觉设置。新增字形蒙版回归旧实现1失败3通过，修正后材质/行/解析3文件10项通过（/tmp/mineradio-glow-alpha-before.log、after.log）。新开发包及实屏结果另附。

阶段45实屏补充：typecheck/Vite/Rust及原开发签名326.12MiB包构建退出0（/tmp/mineradio-glow-alpha-build.log）。退出旧包确认false后完整路径重启，播放本地青花瓷。部分原生捕捉帧仅背景，未用此证明色块消失；独立窗口往返回主窗口后取得有效画面：2:02活动歌词可见、字形蓝/金高亮与光晕保留、矩形底色消失，随后2:20暂停Play图标同样无色块（/tmp/mineradio-glow-alpha-native.jpg、native-paused.jpg）。未改歌词/视觉设置/曲库数据。整体goal仍active，分析继续跳过。

### 第四十六阶段：本地音乐多窗口授权竞争（2026-11-16）

主窗口青花瓷2:20暂停转独立窗口，出现内联不可播放/重试；随后用户也在操作，读取时错误已消失且0:25播放，不能归因自动恢复或本轮重试（按钮查找为空，未点击）。返回主窗口0:46后用户状态再次变化，未宣称最终暂停成功。

源码确认media_restore_audio对同持久文件token直接覆盖owner，合法双音乐窗口并发恢复会撤销另一方audio_path授权。改为持有者集合，仅经持久picker校验的同token/同路径合并，普通预览仍单窗口；非音乐窗口、临时资源碰撞和不同路径拒绝；单方释放/关闭不撤销另一方。2项Rust回归通过（/tmp/mineradio-window-audio-grants-rust.log）；音乐引擎7通过4忽略（/tmp/mineradio-window-music-audio-rust.log），忽略项未冒充通过。新包另附。本修正证明授权竞争，不将其断言为原生失败唯一根因，尚未捕获底层错误码。

阶段46最终包：typecheck/Vite/Rust/原开发签名326.12MiB构建退出0（/tmp/mineradio-window-audio-grants-build.log）。实际退出旧包确认false、完整路径重启。同一本地青花瓷主窗口0:19暂停→独立窗口同位置Play三角；独立恢复播放→0:40再次暂停→返回主窗口仍0:40暂停，无加载错误。第二次转独立窗口，队列搜索夜曲唯一匹配，点选后本地FLAC0:24/3:46播放，0:48暂停→返回主窗口同曲0:48/3:46及Play三角稳定。未更改歌词/视觉/音量/来源/历史，搜索已清空、队列已关闭；未测物理双声道排他或全部格式/网络授权往返。证据/tmp/mineradio-grants-main-paused.jpg、detached-paused.jpg、return-paused.jpg、detached-queue-play.jpg、return-night-paused.jpg（同前缀）。此次两次往返成功，不能将原间歇失败扩大宣称全部消除。goal active，分析继续跳过。

### 第四十七阶段：预设验收发现清爽界面空白（2026-11-16）

原生控制台列出13项（含清爽/个人音域回响，不含preset8），原选月蚀圣环、歌词on。临时歌词off切星河，AX选择变化但部分WebGL截图仍旧画面，不算该预设画面验收通过。再选清爽界面，AX已有封面/标题而实屏中央空白。源码fresh不初始化renderer，但graphicsAvailable初始true导致DOM封面1px裁剪、歌词DOM也隐藏。

增加canvasPresentation区分模式与GPU可用性；fresh不应用WebGL辅助裁剪、启用DOM歌词、不接受3D操作，不创建歌词网格。新增挂载回归旧实现1失败1通过，修正后stage/scene相关4文件10项通过（/tmp/mineradio-clean-interface-before.log、after.log）。已恢复原月蚀/歌词on并关闭控制台；测试中恢复播放后自然结束夜曲接到原队列WMA，最终1:17暂停，不称始终停留原曲。全部预设逐画面验收仍缺，新包原生结果另附。

阶段47最终包补充：首次构建因新增测试get().exists()的TS2339失败，改find().exists()后专项2项及最终typecheck/Vite/Rust/原开发签名326.12MiB包通过（/tmp/mineradio-clean-interface-final-test.log、final-build.log）。实际退出旧包确认false后完整路径重启，清爽模式歌词off时WMA的封面占位/标题/艺人可见（/tmp/mineradio-clean-cover-native.jpg）；队列点选本地夜曲、歌词on后DOM歌词可见并随播放滚动（/tmp/mineradio-clean-lyrics-native.jpg），非粒子画面。不声称此大字号布局与原版全部对齐。最终恢复原月蚀圣环/歌词on、关闭控制台，夜曲0:54/3:46暂停Play三角；/tmp/mineradio-clean-restored-native.txt确认原预设。其余12项预设画面、窄窗和其他系统仍待验收。

### 第四十八阶段：完整前端回归与原版来源核对（2026-11-16）

原生只读观察到用户正在独立窗口手动切换（先折光蝶群，随后音域回响）并把缩放改为86%，故未再修改预设/视角，避免覆盖用户最新设置。该画面能见音域网格、旋转标题，不等于本轮执行完整拖动/全部预设验收；与此前原月蚀设置不同，以用户最新状态为准，不恢复旧偏好。

独立执行tests/mineradio与7个相关m7文件，50文件206项通过（/tmp/mineradio-stage48-suite.log）；脚本verify-mineradio.mjs --live校验34份原版源码快照、声明资产及生成文件通过。此脚本证明原版来源和排除项，不能证明所有UI行为。

沿实际调用复核musicMetadata仅import type LyricFetchDebug，当前运行时元数据/歌词走统一API；旧musicsdk的wy/kg源码含搜索/歌词逻辑，无getMusicUrl音频实现，外部无运行时调用。playbackSource检查user_id/drive_id/tokenfrom/provider/type/source外部标记，媒体文件身份通过后仍受native来源授权校验。未新增第三方平台入口或绕过门禁，不把保留类型/歌词源码当成外部音频提供。

本轮无业务改动/无新构建；最新运行包仍阶段47，其他平台/媒体服务器/其他云、所有预设逐画面、3D点击及全局热键真实派发等缺口保留。分析按用户要求跳过，goal active，无提交/推送/发布。

### 第四十九阶段：按用户要求暂停播放器验收（2026-11-16）

用户明确“跳过播放器，先记录进度”，已停止原生操作，未继续配置/注册全局热键，未改变用户绑定/开关/预设/视角。此前只读审查media_hotkeys配置受main/music当前owner约束，打开系统→其他设置看到热键设置入口；这不是系统派发验证。节奏分析、真实媒体服务器也依用户要求暂缓。已将当前成果、50文件206项/34来源校验、最新开发包及剩余项写入progress当前检查点。下一主线是M9，尚未开始；不以延期项充作通过，不标音乐goal complete。


### 第五十阶段：真实本地 Emby 音乐及交接修正（2026-11-16 至 2026-11-17）

用户恢复音乐迁移，并明确提供本机 Emby 测试音乐库。通过原生“文件→添加文件源→Emby”连接本机8096端口，保存名“本地 Emby”；凭据仅由原生登录链路保存，不写入报告。重启后仍能登录读取3首音乐，原8首本地/网盘曲库及既有歌单保留。实际从“服务器音乐”页播放青花瓷3:59、想你就写信Live3:58、夜曲3:46；三首均观测到进度推进。青花瓷0:37暂停、向前到0:43/向后到0:38、恢复到1:01及下一首切换通过。此处证明应用真实服务器来源播放和控制，不代表主观音质或所有服务器格式验收。

服务器歌曲行原为不可聚焦div，改为保留原布局的标准button，支持Tab及键盘激活、原生AX点击。library-playback-source回归验证筛选后仍使用精确server/item/source身份；相关来源与队列3文件22项通过。

旧包独立窗口曾出现暂时无法播放：loadfile受理后立即seek，远端时间轴可能尚未就绪，新增waitForMusicTimeline等待同会话有效duration后才恢复非零进度，15秒有界、切歌/卸载取消。单修时间轴包完成0:34→独立恢复播放→1:08暂停返回一次，但第二次仍失败，不能写为整体修复。后续安全日志捕获music/setVolume的SESSION_STALE，说明当前原生会话已被替换。原native主加载只校验窗口名及媒体grant，尚未限制当前音乐owner，失去owner的main迟到load仍可能替换music新会话。

最终music_audio在音频工作线程执行Load前核对当前main/music持有权，拒绝非owner的迟到加载；media_windows在创建/通知目标前转移owner，失败恢复旧owner，避免通知与权限时序倒置。grant和外部音源门禁保持。安全诊断只记固定阶段、窗口、动作和错误码，无URL、曲目ID或凭据。

最终签名326.12MiB开发包已退出旧实例并按完整路径重启。真实Emby夜曲在主窗口1:46暂停，首次独立1:47暂停返回；随后第二、第三次独立交接及返回均保持1:47，无重试提示。第三次独立恢复播放到2:20，再暂停返回主窗口2:21/3:46，播放三角及稳定进度确认暂停。日志16:00:23、16:01:00、16:01:18 UTC记录拒绝main迟到Load，和实际music会话继续存在互相印证。有限三次往返不代替长时间压力/声音排他验收。

验证：51文件210项前端通过（/tmp/mineradio-emby-final-suite.log）；最终typecheck通过；34份原版快照/生成文件校验通过；music_audio::tests 4项、media_windows路由1项通过。最终包构建/tmp/mineradio-emby-owner-build.log，codesign --verify --deep --strict通过。首次沙箱签名无法读取既有证书，改在授权系统环境使用原证书完成，没有改用临时签名。证据/tmp/mineradio-emby-owner-third-detached.{txt,png}、/tmp/mineradio-emby-owner-final-main.{txt,png}；截图已实际检查，不能用早期背景截图宣称所有3D效果通过。

恢复清理：上轮临时开启的全局热键已关闭，本轮末再次从设置确认off，绑定保留（/tmp/mineradio-emby-global-hotkeys-restored.txt）；原生曾7项注册成功不代表后台派发通过，真实后台触发仍未验证。本轮未更改预设/视角；当前用户音域回响/100%保留。服务器连接保留供后续使用。

范围：仅Tauri音乐迁移及其macOS原生验收；Electron、原Mineradio只读，未操作Android/Apple客户端。节奏分析继续按用户要求跳过；Jellyfin/Plex、其他云、全部预设、窄窗/性能和Windows/Linux仍缺。M9未开始，goal不标完成，无提交/推送/发布。


### 第五十一阶段：全局热键派发对照、曲库页面与来源文案（2026-11-17）

进展分类：上一阶段为真实Emby及原生会话修正，属于progress。本阶段先核对原运行包夜曲2:21暂停；临时启用全局热键显示7项注册、0失败，关闭弹窗后用已有Chrome窗口作为前台发送Ctrl+Alt+Space，播放器未观察到切换；同组合在播放器前台也未切换，但普通Space能实际播放。因此只有注册成功和普通键派发证据，不能据此断定系统插件失效或后台全局热键通过。Finder无可读窗口、Dock激活超时属于工具限制，不用其他GUI通道替代。原有全局热键已恢复off，绑定未改；/tmp/mineradio-stage51-global-registered.txt与global-restored.txt。

逐页实际打开“歌手→周杰伦”，详情显示两首本地曲目和本地来源；打开歌曲选项检查菜单后Esc退出，未执行下载/分享/删除。再打开专辑“我很忙”，专辑播放进入本地青花瓷FLAC，实际进度推进并3:31暂停；截图局部canvas保留旧标题，不将其用作完整舞台视觉证明。来源页暴露本地目录被driveLabel的非空drive_id兜底标成阿里云盘，混合曲库总数/提示/歌单架收藏最近数也写成网盘音乐。

修正仅显示语义：PageMusicLibrary按已注册localFolders和导入本地身份显示本地音乐及目录名，已知远端显示实际账号名称，未知drive不再直接猜Aliyun；不改播放分类/账号/数据库。MusicLibraryRail、混合曲库及歌单架计数统一“首音乐/tracks”，扫描中仍保留真实网盘扫描含义。TrialBanner补中英文和语言变化更新，去掉已持久导入音乐仍称临时的旧提示。测试混合本地导入、注册本地、远端和未知来源，不用文本常量代替来源分支验证。

相关4文件21项通过，最终51文件211项通过（/tmp/mineradio-stage51-final-suite.log），34份来源快照/生成文件校验及typecheck通过，326.12MiB原证书开发包构建和codesign深度严格核验通过（/tmp/mineradio-stage51-labels-final-build.log）。第一次类型检查指出测试快照缺必需hasDirectURLs字段，补齐后重跑，未把初次失败算通过。

新包已原生退出旧进程并完整路径重启，进程运行但cgWindowNotFound连续出现，用户回复已解锁后重绑同一进程成功。实际来源页AX及截图显示“8首音乐”、“已收录8首音乐”，local6首本地音乐、testVideo/m7/assets均本地音乐和正确目录名；/tmp/mineradio-stage51-source-labels-native.{txt,png}。服务器页仍3首、1台Emby。原8首曲库/既有歌单和账号保留，无Electron或其他平台改动。

后续尝试核对预设时选月蚀，发现预设选择绕过控制台历史，撤销仍禁用。已按原已知三字段恢复音域回响（preset7、particleStage、skull=false），不改其他参数；不继续批量切换覆盖用户偏好。舞台截图有时仅背景或旧frame，保持全部预设视觉/物理点击未验收。节奏分析继续跳过，M9未启动，goal active。

### 第五十二阶段：预设与宿主配置操作接入撤销历史（2026-11-17）

MineradioVisualConsole向宿主slot提供commit(config,label)，普通控件和宿主的预设/清爽模式、应用存档、恢复默认共享完整配置快照历史。移除PageMusic这两处绕过历史的直接替换处理；不更改预设内容、参数值、存档格式或持久化key。撤销按已有机制恢复整份修改前配置，而非只还原preset编号。

新增实际PageMusic→VisualConsole→Presets链路回归，设置自定义point=1.37，切预设及清爽模式均使撤销可用并完整恢复原配置。相关2文件26项通过，typecheck通过；汇总与原生新包结果后续追加。有限历史为既有30条，不在本阶段把所有异步封面取色/舞台拖动视角均宣称已可撤销。


阶段52最终结果：汇总51文件212项通过（/tmp/mineradio-stage52-final-suite.log），typecheck与34份原版快照/生成文件校验通过；326.12MiB原证书开发包构建（/tmp/mineradio-stage52-history-build.log）及codesign深度严格核验通过，已原生Quit→确认旧进程退出→完整路径重启。

原生验证：原音域回响选中、撤销禁用；点月蚀后月蚀on/音域off且撤销启用，点击撤销后音域on/月蚀off且历史清空。再点清爽界面，清爽on且3D缩放控件禁用，撤销再次恢复音域on/清爽off。对应/tmp/mineradio-stage52-preset-history-after.txt、/tmp/mineradio-stage52-history-restored.txt。最终夜曲1:47/3:46暂停，关闭控制台，预设/完整参数由历史快照恢复。截图此时仅背景，不冒充预设效果验收；AX只证明选中状态、按钮和撤销交互。档案/恢复默认共用commit出口，尚未为保护当前配置执行原生档案覆盖或全量reset。

全局热键仍保持off/既有绑定；分析继续跳过。所有预设逐画面、3D物理命中、真实后台热键派发及性能仍缺，goal active，未进入M9，无提交/推送/发布。下一步优先获取有效舞台画面和当前owner系统派发证据，不能用本轮撤销状态代替视觉/系统回调通过。


### 第五十三阶段：原版视觉主色模式与着色接线（2026-11-17）

上一阶段有实现和实屏证据，为progress。本阶段继续只读对照原Mineradio。07-fx/04-preset-grid-uniforms.js原版uTintStrength为custom时0.42、auto时0；原骷髅effectiveSkullVisualTint按auto读取coverPalette、custom读取visualTintColor。迁移版虽提供视觉主色选色控件，却把uTintStrength固定0、skullFx.visualTintMode固定auto，且骷髅factory没收到现有封面色板，用户颜色无法按原模式生效。

修正：MusicFxConfig补visualTintMode（auto/custom），缺字段的旧记录保持auto及原颜色，不推断用户已选择custom。UI补随封面/自定义选项；修改视觉主色自动切custom，默认同时恢复默认颜色/auto，沿已有commit记录一次完整撤销；其他颜色不切换模式。封面取色应用显式切custom。普通粒子用syncVisualTint对真实原版uniform按0.42/0同步，骷髅传当前模式及共享的可变封面色板，原factory逻辑保持。原版MR2已包含此字段，现能完整往返，不改存档格式/原数据，也未改音源或权限。

自动验证：真实生成uniform的颜色/强度切换、旧记录兼容；实际Console选色→模式custom→撤销恢复、默认回auto；MR2自定义模式与颜色往返；真实骷髅factory收到封面色板变更及自定义红色后uColorA实际改变。4文件20项通过，汇总52文件216项通过（/tmp/mineradio-stage53-suite.log）；typecheck、34份原版来源/资产/生成文件校验、326.12MiB原证书构建及codesign深度严格核验通过。日志/tmp/mineradio-stage53-tint-build.log、mineradio-stage53-upstream.log。

原生已按Quit→isRunning=false→完整路径重启新包，音乐界面原模式随封面on、自定义off，原颜色#9db8cf；点击自定义后状态切换且撤销可用，点击撤销恢复随封面on、自定义off、#9db8cf且撤销禁用。/tmp/mineradio-stage53-tint-custom-native.txt和tint-restored-native.txt。当前夜曲1:50/3:46暂停、控制台关闭。原生color well点击没有打开可观察选色面板，因此不能声称已实际选红色并验证所有GPU画面；本轮只证明UI模式及回退和原版材质的自动回归。预设仍音域回响，其他用户参数/账号/8首曲库保留。

额外来源审查发现非Sonic预设原版有逐预设相机基线、预设切换脉冲；当前适配层普通模式统一相机距离并有独立世界缩放，仍需结合有效同状态画面对齐，不能简单抄原半径就断言构图一致。保留为后续迁移缺口，不在本阶段猜测修改相机/现有布局。全部预设视觉、3D物理命中、后台系统热键仍未验收；分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段54（2026-11-17）：原版普通预设转场与涟漪

- 直接提取原`triggerPresetParticleTransition`/`tickPresetTransition`及`triggerRipple`/`updateRipples`，生成在cover-upstream.js，新增两份来源快照；总36份原版来源live校验通过。隔离DOM预设卡片动画、播放器、平台及壁纸执行；原镜头camPunch尚未应用，不宣称相机基线迁完。
- MusicImmersiveStage每帧统一推进转场和低频涟漪，封面/溢光/背面/边缘材质使用真实Float DataTexture，不再用中性纹理占位。初始化不误触发；切换期间遵循原点大小/离散脉冲并最终恢复用户自定义值；卸载释放纹理。
- 明确适配上游idle边界：外部triggerRipple标记活动，避免暂停时切换产生的涟漪被updateRipples早退丢弃。原低频阈值、滞回和冷却保持。新增2项回归验证纹理上传/3个涟漪/脉冲峰值/自定义值恢复/过期/低频冷却；相关6项、全音乐53文件218项、typecheck通过。
- 签名开发包326.12MiB构建及codesign deep strict通过。证据：/tmp/mineradio-stage54-focused.log、mineradio-stage54-suite.log、mineradio-stage54-typecheck.log、mineradio-stage54-build.log。
- 原生旧实例正常退出且inventory false后启动明确新bundle；首页8首音乐保留，最近夜曲播放到0:58暂停；控制台月蚀选择和撤销恢复音域回响通过，100%缩放/歌词off、控制台关闭。截图只见背景/控制条，未取得可核验的转场粒子帧，不能据AX或fixture把GPU视觉验收标通过。Emby真实播放验收沿用阶段50，不把最近播放这次入口扩大为再次确认服务器身份。
- 剩余：全部预设有效画面、原版相机基线/切换镜头、物理拖动缩放与歌单架构图、后台全局热键、性能和其他系统。节奏分析继续跳过；音乐goal active、M9未开始，无提交/推送/发布。


### 阶段65（2026-11-17）：实时频段输入修正与新包运行

旧原生频谱为128点，RealtimeBeatEngine却使用固定2048 FFT/44.1kHz索引，部分频段越界使内部平滑状态成为NaN；输出clamp归零掩盖了持续失效。现在按实际sampleRate/fftSize和原频段Hz计算有界RMS；WebAudio与原生均传真实格式。原生同一解码支路改为48kHz、2×1024线性频率showspectrum，FFI仅接受128/1024点且保留stride/长度/内存上限；renderer兼容旧128点并推导FFT=点数×2，保持session/TTL/单请求限制。没有额外音源或完整音频分析，未把频谱伪造为时域PCM；完整原版实时检测器仍是缺口。

修正前两项回归失败，修正后专项3文件10项通过；全音乐59文件251项通过。真实捆绑libmpv静音解码440Hz样本，1024点峰位17–21且实际播放时钟推进，原生1项通过。42来源校验、typecheck、326.14MiB个人视觉开发包构建、原证书codesign deep strict通过。日志均位于/tmp/mineradio-stage65-{bands-before,focused,native-spectrum,suite,upstream,build}.log。首次沙箱签名验证因系统信任读取受限返回CSSMERR_TP_NOT_TRUSTED；授权系统验证退出0，未重签或替换证书。

原生Quit后inventory确认false，再完整路径启动新包；我的音乐8首与月蚀设置保留。继续夜曲加载后时钟推进，点击暂停，后续状态与截图均稳定1:25/3:46。最初ScreenCaptureKit捕捉失败，Raise后取得有效月蚀频谱、标题、右侧歌单架和底栏RGB折射画面；只证明该帧显示，不以静态截图证明音频相关性或全部预设对齐。坐标drag仍noWindowsAvailable。已重新打开全沉浸式、关闭控制台、歌词off；临时视角重启为100%，未恢复此前59%，系统全屏未重新核对。源数据/账号/歌单未重置。其余预设、完整原版实时检测、物理输入/hover、后台热键与性能待续。分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段66（2026-11-17）：无有效频谱时清理瞬时节拍

实测回归发现两个旧快照边界：原生帧过期/暂停后舞台没有覆盖beatState；RealtimeBeatEngine暂停/零时长分支保留justHitFlag。前者让旧低频仍进入材质/镜头，后者可能重复触发瞬时节拍。新增回归修正前2失败6通过（/tmp/mineradio-stage66-before.log）。现无有效WebAudio/原生帧时重置引擎并发布空状态，reduced-motion仍执行该清理；已有离线节拍表继续独立叠加，不新增音频读取。暂停分支清justHitFlag，保留其原有数值衰减语义。

挂载真实舞台检查有效原生帧→超过200ms过期→新帧恢复→暂停：无数据时bass/body/snap/pulse归零且justHit=false，恢复后真实帧重新送入，暂停停止请求。另验证强瞬时节拍不跨暂停重复发出。全部音乐59文件252项、typecheck、42来源live校验通过；326.14MiB个人视觉原证书开发包构建与codesign deep strict通过。证据/tmp/mineradio-stage66-{focused,suite,types,upstream,build}.log。新包本轮未重启实屏，当前用户实例仍阶段65；没有用自动回归冒充视觉/真实音频暂停效果验收。物理输入工具故障未重试，其他缺口沿阶段65；分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段67（2026-11-17）：最新包运行与预设有效帧

明确Quit后inventory确认旧实例isRunning=false，再以完整bundle路径启动阶段66包。我的音乐仍8首，继续夜曲实际加载后播放0:21/3:46；暂停按钮后0:41，Raise取得有效截图中播放三角和0:41，后续切预设过程时间保持0:41。证明新包播放/暂停与运行，不能凭静帧量化所有残余镜头运动。

以原月蚀/100%/歌词off为基线，依次操作雨幕、折光蝶群、深海、安魂、音域、星河、唱片共7次选择。雨幕有垂直点线、折光有成组翼形线阵、深海有展开弧形线阵、安魂可见点云骷髅；星河首次截取滞留音域选择画面，Raise后才取得实际星河星点/粒子带及选中卡片的有效帧。音域与唱片此次截图仍存在切换滞后，不能称其有效画面已验收。控制台遮挡部分舞台，没有做与Mineradio同尺寸/参数/播放时刻的严格视觉比对，故不称原版完全对齐。

打开历史显示7项，原顺序为最新在前；点最早快照一次恢复原完整月蚀参数，AX月蚀on/唱片off且撤销disabled。已关闭控制台、重新开全沉浸on、歌词off；最终夜曲0:41/3:46暂停、100%、主窗口，系统全屏未重新验收。最后截图月蚀完整环、标题、固定歌单架和底栏彩色折射可见。未再尝试物理drag，也未新增源码/重建或重复自动回归；沿用阶段66的252项/42来源/类型/签名结果。其他预设/完整原版实时检测/物理输入/后台热键/性能待续，分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段68（2026-11-17）：原版歌词蒙版留白与文字测量

原StageLyrics按字宽裁画布且栅格字号42，虽使用6.1世界宽度，短标题的文字/画布比例仍与原版不同。原版10-lyrics-mask-textures.js从2048画布宽度、单行384高度、128字号及原baseline开始拟合，超长文本按原步进缩小并按drawMaxWidth压缩。现生成器直接提取begin/measure/finalize/step/finish八个布局函数及原字距measure/draw函数，只有测量context注入替换DOM创建；字体、行高、字距、4096纹理预算显式由宿主提供，宿主将已有单行/行组文本映射为payload。字距测量保留零字距整句kerning和Array.from代理对，排除上游字体异步加载/缓存全局副作用。布局常量由原AST数字声明读取，不按UI行数上限猜测。

StageLyrics按原布局画布/基线绘制白色透明字形蒙版，UV上下边界与真正文字高度同步，标题共用相同路径；外组lyricSize和普通2.05/Sonic1世界单位保持，不改用户样式、现有进度、材质、glow alpha修正和音源。未声称石印纹理、字体加载、全部原版行层/辉光像素完全复用；这些仍须更严格同状态核对。

修正前单行蒙版回归252px而非2048px失败，修正后真实StageLyrics检查2048×384、6.1世界宽度比例和基线；原版长文纹理预算/进度边界、kerning、代理对与多行四项通过。最终全音乐60文件257项、typecheck、44来源live校验通过，326.14MiB个人视觉原证书包构建及codesign deep strict通过。首次包包含错误写死的行数常量，来源审计发现后已改AST提取并完整重建；旧日志/tmp/mineradio-stage68-preaudit-build.log不是最终证据。最终日志/tmp/mineradio-stage68-{before,layout,focused,suite,types,upstream,build}.log。

原生明确退出旧实例并inventory false后完整路径启动最终包，音乐首页仍8首。夜曲真实播放，Raise取得有效标题画面：全标题“夜曲 - 周杰伦”在环内可读，文字比例比阶段67旧裁图收敛，固定歌单架/底栏彩色折射保留；未做与原版同文本/同参数/同视口像素比对，不称完全对齐。期间原生工具多次报告用户改变应用状态；点击暂停后未观察到确定暂停结果，最后有效截图2:53/3:46、暂停图标（正在播放）、音量0、音量面板展开、全沉浸off/歌词off/控制台关闭。保留当前现场，不恢复此前80%或强行关闭面板；本轮不声称暂停通过、歌词开关/多行实屏通过。完整原版实时检测、物理输入/hover、其他预设、后台热键和性能继续，分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段69（2026-11-17）：原版内置字体与无损存档

此前宿主只有system/serif/gothic/mono四族，gothic实际用黑体，原版bold-song/stone-song等MR2字体经映射丢失；PageMusic四按钮也未接控制台撤销。现新增规范lyricFont字段保存原版13内置键，旧lyricFontFamily保留：缺规范键时system→sans、serif→song、gothic→hei、mono→mono，避免把旧黑体含义突然解释为原版Gothic。默认规范键hei，不覆盖原旧设置。

生成器直接提取原builtin pattern、normalize、fontStack、fontWeight函数及原index.html的12按钮标签；原版round为可读存档键，原UI无按钮，保持原12项。只读原字体栈，FontFace/外部下载/自定义字体注册未执行。舞台DOM变量与WebGL StageLyrics/备用标题用同一原版字体栈和有效字重，stone-song固定900及50步进字重保持。控制台字体选择进入统一完整commit/undo，PageMusic旧四按钮删除。MR2转换直接保留规范键，不再覆盖成有损四族；其他原版未知字段仍沿既有snapshot保留机制。

新增13内置键往返、4旧配置兼容回归，修正前17失败；字体栈/字重/代理键拒绝、12按钮选择→完整撤销、真实舞台CSS/字形配置回归通过。4文件35专项，全部音乐61文件277项通过；typecheck、45来源live校验、326.14MiB原证书个人视觉构建及codesign deep strict通过。新增Vitest mock.contexts类型最初未显式标注导致typecheck及首构建失败，已修正StageLyrics类型并确认类型退出0才重建；旧失败日志/tmp/mineradio-stage69-type-error-build.log保留，不当成功证据。最终证据/tmp/mineradio-stage69-{before,focused,suite,types,upstream,build}.log。

本轮未操作用户正在使用的原生实例，仍为阶段68包，不把新字体系统或系统实际安装字体视为实屏通过。字体按钮暂用现有console-choice布局，原fx-font-grid的样式与字体加载/自定义上传/石印字形仍有差异，后续继续原版对齐；不能称全字体迁移完成。其余完整实时检测/物理输入/预设/热键/性能验收缺口保留，分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段70（2026-11-17）：原版字体网格样式

字体选择不再共用console-choice/fx-mini-btn的泛用flex布局。Vue保留fieldset/legend语义，在内部使用原fx-font-grid expanded与data-font，按钮沿既有规范lyricFont/commit/undo/aria-pressed；原版CSS提取白名单加入font-grid，直接复制原四列expanded、7px间距、32px最小按钮、active/hover以及Gothic/粗宋/石印宋的预览字体规则。宿主仅给fieldset去默认边框/内边距并保留已有图例样式，不手写替代原按钮绘制。CSS生成文件及hash更新，来源快照不变。

现有字体选择/完整撤销和字体栈2文件9项回归通过，typecheck、45份来源live校验、326.14MiB个人视觉原证书包构建及codesign deep strict通过。没有业务音频改变，完整277项沿阶段69基线而非本轮重复全量；本轮证据/tmp/mineradio-stage70-{focused,types,upstream,build}.log。源码针对CSS选择器和实际data-font挂接核对，不把JSDOM当网格像素验收。

原生只读核对当前用户窗口，已是BoxPlayer-Long-Check、1:02/20:00、音量0、音量面板展开、全沉浸off/歌词off；没有用测试重启覆盖此现场，因此最新字体/网格包尚未实屏，运行实例沿阶段68。字体实际安装/加载、自定义字体与石印字形等仍待；其他物理交互/预设/实时检测/热键/性能缺口继续，分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段71（2026-11-17）：原版石印宋字形纹理

直接提取原applyStonePrintTexture及lyricStableHash/lyricSeededRandom/lyricMaskStoneSeed，scratch canvas创建改为host.createCanvas注入，其余噪声/缺口/划痕/随机参数保持原函数。layout runtime接显式fontKey，只在stone-song时在已有白色透明字形蒙版上运行destination-out；原种子由文字、字号、字重、scale等组成，同一段文字重建保持同纹理，不使用全局随机改变字形。StageLyricConfig新增可选fontKey，舞台同步规范字体，行组/备用标题沿既有配置复制和签名重建获得相同路径；普通字体不创建噪声canvas。

新增实际StageLyrics回归：普通字体无噪声图写入、石印有非零噪声alpha与擦除操作、同字形重建noise像素完全相同；修正前0次噪声写入失败，修正后相关3文件11项通过。canvas对象GPU提交仍为fixture，不冒充系统截图或像素视觉对齐。完整音乐61文件278项、typecheck、45来源live校验、326.14MiB个人视觉原证书构建和codesign deep strict通过。日志/tmp/mineradio-stage71-{before,focused,suite,types,upstream,build}.log。

没有重启或操控用户当前播放现场，原生实例仍沿阶段68；字体网格/石印最终画面、系统字体实际可用与自定义字体上传仍未实屏验证。原噪声生成只在字形重建，不增加逐帧图像计算、音源读取或分析。其他完整实时检测/物理输入/预设/后台热键/性能待续，分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段72（2026-11-17）：本地字体资源与异步字形重建

只读参考index.html第10行发现原版从Google Fonts请求Cinzel Decorative(700/900)、Inter(200–700)、JetBrains Mono(400–700)、Noto Sans SC(400/500/700/900)、UnifrakturCook(700)，参考public没有字体文件。现通过独立临时pnpm工程获取Fontsource包，锁定cinzel-decorative/inter/jetbrains-mono/unifrakturcook 5.3.0、noto-sans-sc 5.3.1；vendor-mineradio-fonts.mjs仅复制上述weights的未修改WOFF2及OFL-1.1版权/许可证，保留原family/unicode-range，src改本地资源，去兼容WOFF重复。480文件含475 WOFF2和5许可证，共10,562,800 WOFF2字节。font-assets.json记录包版本、weight和文件hash；fonts.css由音乐舞台引入，verify-mineradio同步核对hash并拒绝外部CSS/URL，THIRD_PARTY_NOTICES补版权入口。既有font-src self/data/blob CSP足够，没有放宽策略。

新增LyricFontLoader仅请求当前字体栈/有效字重与当前标题/邻近歌词的unicode范围；重复签名不重请求，已可用字体不额外加载，异步成功才增加fontRevision。切字体后旧请求或卸载后响应不得重绘，缺API/失败继续原fallback，不中断音乐。样本文本上限4096字符；当前绘制仍可先用fallback。StageLyricRows签名加入fontKey/fontRevision，加载后真正替换可见字形纹理，后续进度帧复用；备用标题现有完整配置签名同步重建。接口依据MDN FontFaceSet.load（https://developer.mozilla.org/en-US/docs/Web/API/FontFaceSet/load），本地包方式依据Fontsource安装文档（https://fontsource.org/docs/getting-started/install）。

回归覆盖字体迟到/去重/可用/失败/卸载及实际行纹理重建再复用，完整音乐62文件281项通过；typecheck、45来源加480字体资源校验通过。336.32MiB个人视觉原证书开发包构建、codesign deep strict通过；额外读取最终frontendDist中480文件逐一核对hash，五family声明均存在。证据/tmp/mineradio-stage72-{font-install,focused,suite,types,upstream,build,dist-fonts}.log。首次直接pnpm add被共享虚拟存储拒绝，未执行依赖重装；实际package/lock没有新增fontsource依赖，原有并行差异保留。字体包名猜测404已纠正并写LESSONS。

未重启/操控用户当前播放，运行实例仍阶段68；不把文件复制/Font Loading API fixture/构建当成WKWebView实际字体解码或离线实屏通过。自定义上传仍未实现，其他完整实时检测/物理输入/预设/后台热键/性能验收缺口保留。没有新增外部音源/歌词服务或完整音频分析；分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段73（2026-11-17）：字体控制台实屏与舞台异常回退

读取用户旧实例时BoxPlayer-Check-A已有“暂时无法播放这首音乐，请重试”行内错误、0:00/1:30；此真实失败仍保留，不能用后续FLAC成功抹去，具体授权/文件根因待追踪。明确Quit→inventory false→完整路径启动阶段72包，首页8首库/账号/新曲目历史保留。选择真实本地夜曲FLAC，时钟0:44推进，点击暂停后1:29稳定且截图播放三角。歌词on、音量0沿用户当前值，没有恢复旧80%。

原生控制台歌词→字体与排版已实际显示12项四列网格，黑体on，Gothic按钮呈可识别blackletter字样；这只证明该按钮预览所用字体效果显示，未做离线断网/所有family逐一测量。选择石印宋后on/黑体off，撤销启用；撤销恢复黑体on/石印off及撤销disabled，完整配置路径通过。控制台已关闭。舞台截图连续只见背景，Raise及Window→makeKeyAndOrderFront后仍未见歌词/频谱；不将AX有歌词、GPU fixture或按钮预览扩大为舞台字形/石印实屏通过。原生View只有全屏菜单，未读到WebView异常堆栈，本次空白根因仍未确认。

源码审查发现独立可复现故障：renderer创建成功后若render帧抛错，RAF停止却仍graphicsAvailable=true、DOM歌词被裁剪。新增真实挂载GPU提交故障回归先失败；现首个成功帧才启用canvasPresentation，绘制异常或contextlost切可读DOM回退、隐藏旧画布、停止RAF并发stage-frame=null清底栏旧折射帧。contextrestored在当前页面/模式允许时重新调度绘制，成功后才重新隐藏DOM。只输出固定console诊断标签，无全局错误toast；不改音频/来源/账号/配置。回归另覆盖contextlost取消默认/停止帧、恢复可见画布与采样。

最终62文件281项音乐回归、typecheck、45来源加480字体资产校验、336.32MiB个人视觉原证书构建及codesign deep strict通过，证据/tmp/mineradio-stage73-{before,focused,suite,types,upstream,build}.log。渲染故障回退新包本轮未再次重启，当前实际运行阶段72、夜曲1:29暂停、黑体/月蚀、歌词on、全沉浸off、控制台关闭；字体与撤销实屏范围已从“新包未运行”更新，舞台/石印仍未验收。自定义字体、完整实时检测、物理输入/预设/后台热键/性能和本轮A行内失败继续待办；分析跳过，goal active，M9未开始，无提交/推送/发布。


### 阶段74（2026-11-17）：首帧诊断与尺寸更新回退

中断前已构建带VITE_MINERADIO_VISUAL_AUDIT=1的临时包并明确重启。诊断仅暴露固定绘制阶段、错误类别、编译JS文件名和行列，不保存message/URL/歌曲身份/账号。原生同一本地夜曲初始停scene-ready/cover-load；稍后实际读到frame-ok/render，截图可见星点、歌单架与底栏折射，没有捕获到真实GPU异常。期间歌词请求没有返回内容，保留“暂未找到歌词”而非假造文字；夜曲暂停3:20/3:46，恢复歌词on，黑体/月蚀/音量0/全沉浸off沿用。首帧延迟或采集调度差异仍未定因，不把临时诊断当完整视觉验收。可选launch_app接口不在当前运行时实现，Dock读取超时；未使用shell GUI或CDP绕过。

中断前新增setSize故障回归仍失败。恢复后将window resize、ResizeObserver、首帧RAF、页面激活和contextrestored尺寸更新接到resizeStage/drawAfterResize保护，补足阶段73只捕获draw、遗漏resizeScene异常的边界。故障转文字回退、停止无效帧并清stage-frame采样；上下文恢复成功后再显示画布，不在正常每帧增加尺寸重设。初始化边界也有受保护createScene调用。临时诊断源码默认关闭，最终普通开发包显式VITE_MINERADIO_VISUAL_AUDIT=0，不增加产品错误弹窗。

修正前GPU resize failed回归失败，修正后专项2文件3项、全音乐62文件281项、typecheck、45来源与480字体/许可证校验通过。/tmp/mineradio-stage74-resize-before.log、focused.log、suite.log、types.log、upstream.log；audit-build.log属于旧诊断包，普通最终包结果另记。原生工具目前不可用，本轮不能继续实屏；没有重启用户实例，剩余字形/完整实时检测/自定义字体/物理输入/后台热键/性能和A样本来源失败待续。分析跳过，goal active，M9未开始，无提交/推送/发布。

阶段74最终包：VITE_MINERADIO_VISUAL_AUDIT=0、个人视觉开关保留，336.32MiB普通开发包构建与原证书codesign deep strict通过；/tmp/mineradio-stage74-build.log。新包未原生运行，不把旧诊断包实屏当作此修正实屏通过。


## 2026-11-17 阶段75：自定义歌词字体上传、恢复与删除

原版上传入口已接入“歌词 → 字体与排版”，接受 TTF/OTF/WOFF/WOFF2、每款不超过 3.6 MiB、最多六款。保留原版名称规范与字重/备用字体栈，FontFace 仅解码用户选取的二进制，不接受外部字体 URL。上传先解码、持久化成功后才选用，不像原版自动淘汰旧字体或在保存失败时把临时字体当成成功。容量满时提示先移除一款，不覆盖同名字体。

字体字节单独保存于 Tauri 音乐 IndexedDB，不进入配置/历史/MR2，避免 localStorage 容量问题；启动恢复并注册后更新字体版本，让舞台标题、歌词纹理及 DOM 备用显示使用同一字体。读取失败保留原记录，错误只在字体区域显示。删除保留最近一款恢复记录，可“撤销删除”；普通设置撤销保留原机制。MR2 只保留有界 custom:id 引用，缺少字节时使用默认字体，不请求外部资源。codec 对原 normalizeLyricFontKey 的唯一调整为允许合法自定义键作为惰性数据，不按当前注册表丢弃。

写入通过单个 IndexedDB readwrite 事务读取并更新，避免两个音乐窗口覆盖彼此；BroadcastChannel 通知其他窗口重新读取。加载版本隔离避免旧解码结果覆盖新删除；上传完成前改选其他字体或卸载控制台，不再被迟到结果替换。

验证：上传/重启恢复/删除恢复、失败与数量限制、旧加载响应隔离、MR2 往返、真实两连接 IndexedDB 并发事务/回滚、挂载控制台文件选择器/撤销/迟到选择回归通过。全音乐64文件288项、typecheck、45来源与480字体/许可证校验通过，证据 /tmp/mineradio-stage75-{focused,suite,types,upstream}.log。开发包构建与签名结果另附。本轮没有可用原生界面工具，因此不重启用户现场，不把 fixture 称为 WKWebView 实际上传/解码验收。

仍缺：全部字形与预设最终实屏对齐、真实时域输入的完整原版实时检测器、物理拖动/缩放/hover、后台热键派发、性能与 Windows/Linux 运行，以及旧 A 样本来源播放失败。节奏/离线分析继续跳过；仅修改 Tauri，参考 Mineradio、Electron 与其他客户端未改；goal active，M9 未开始，无提交/推送/发布。

阶段75构建补记：普通包 VITE_MINERADIO_VISUAL_AUDIT=0 / PERSONAL_VISUALS=1 已构建完成，336.32MiB。沙盒首次签名无法读取identity，使用已有系统证书后重试退出0；codesign --verify --deep --strict 在系统证书访问环境退出0。最终dist中480字体/许可证逐项hash一致，源字体CSS由verify-mineradio校验。日志 /tmp/mineradio-stage75-build-signed.log（成功），build.log（首次沙盒失败）。没有重启用户正在运行的阶段74诊断实例，新普通包未实屏，不称整体迁移完成。


## 2026-11-17 阶段76：原版实时节拍检测与同帧PCM能量

直接提取参考项目的 processRealtimeBeatEngine、resetRealtimeBeatEngine、beatBandRms 以及 rtBeat/djMode/beatCam 默认值。原算法的快慢包络、频带、起音/人声抑制、预热、节奏锁定、MR/DJ门槛与combo保持原代码。唯一信号适配是将原字节波形RMS循环替换为宿主给出的真实RMS；不以频谱重构或伪造波形。测试在独立VM运行审计快照的原函数，两个模式各200帧与提取工厂逐帧对照，并检查确实产生多个有效命中；不能扩大成全部音乐/所有条件的等价证明。

初试af-metadata时真实解码暴露预解码数据领先播放的问题，已撤掉该路径与其额外af过滤器。最终在既有同一解码分支将频谱与 astats(reset=1) 的真实PCM RMS合成3×1024小帧：两列保留1024频点，一列由adrawgraph用24位线性能量编码传递RMS。能量窗2400样本/48kHz、20fps，与频谱在同一输出帧读回；低于-120dB按零处理，24位量化有精度上限，不宣称完整PCM/无损波形输出。没有第二个音源、完整文件读取、分析启动或用户音效链改写。FFI保留旧2列128/1024点兼容，验证尺寸/stride/内存上限；缺失RMS不假造。实现依据FFmpeg官方 astats/adrawgraph 文档与f_drawgraph.c的RGBA颜色表达式，实际捆绑库另有数值验证。

前端携带真实音频位置、RMS与本地帧序号；同一采样只运行检测一次，迟到/暂停/过期沿原隔离规则处理。WebAudio读取真实字节时域数据计算相同RMS。旧桥接无RMS时保留现有FFT兼容检测。普通粒子能量频带仍沿现有有界平滑；新命中交给原版camera调度/包络，未有离线map也可实时驱动镜头。镜头与检测共用原生音频时钟，不改用户保存的相机/字体/来源配置。

验证：65文件292项音乐回归、typecheck、45来源及480本地字体/许可证通过；Rust音乐普通单元8项、FFI帧边界1项通过。系统音频环境下真实解码5项通过：已授权本地FLAC双轨预载/重叠/暂停/完成、独立音频引擎、440Hz谱峰、RMS+静音+跳转+音效变更、WMA真实HTTP range跳转与自然结束。生成0.25振幅正弦的实际RMS与0.176776695误差小于0.0001，并在同帧验证440Hz频峰。用于数值校验的测试文件为临时生成样本，未向用户音乐库写测试条目。

证据：/tmp/mineradio-stage76-{suite-final,types-final,upstream-final,frame-parser,native-unit,native-real-final}.log；旧native-rms-*中包含被淘汰的元数据试验及失败，不作为交付结果。开发包构建结果另附。当前缺少原生界面工具，未重启或改变用户正在运行的阶段74诊断实例，不把独立解码测试称为新应用实屏验收。

仍未完成：Sonic专用详细kick监测辅助输入、全部预设/字形/字体上传最终实屏、物理拖动缩放/hover、后台热键派发、性能与其他系统运行、旧A样本来源失败。离线/全曲分析继续按用户要求跳过；原版实时检测主体已经接线，但以上差异和原生视觉验收仍保留。仅Tauri改动，Electron与参考项目只读，goal active，M9未开始，无提交/推送/发布。

参考：[FFmpeg astats](https://ffmpeg.org/ffmpeg-filters.html#astats-1)、[adrawgraph](https://ffmpeg.org/ffmpeg-filters.html#adrawgraph)、[官方f_drawgraph实现](https://github.com/FFmpeg/FFmpeg/blob/master/libavfilter/f_drawgraph.c)。这些接口资料不代替本轮捆绑库与应用验收。

阶段76构建补记：普通开发包（视觉诊断关闭、个人非商业视觉开启）构建退出0，336.34MiB；原证书 codesign --verify --deep --strict 退出0，最终dist中480字体/许可证hash一致。/tmp/mineradio-stage76-build.log。未重启用户实例，新包实屏待验；上述原生真实解码5项不代表所有界面、物理交互或全部迁移验收完成。


## 2026-11-17 阶段77：原版音域监测、Kick辅助与频谱面板

新增vendor-mineradio-sonic-audio.mjs，直接提取应用GPL数值模块06-sonic-audio-monitor.js的真实Hz频段、快慢包络、六个Kick窗口、自动/手动选频、历史阈值、冷却和触发力度，以及原readSonicRealtimeCameraSample。每个音乐舞台拥有独立监测状态；真实FFT及其sampleRate/fftSize来自已有WebAudio或原生桥接，不新增文件读取、音源请求或离线/全曲分析。监测代码是原应用数值模块，个人非商业Sonic地形着色器的许可边界保持原状。

OriginalRealtimeBeatEngine在新采样上按原主循环顺序先让实时检测器消费上一监测帧的camera辅助，再更新当前监测帧交地形。保留帧去重、会话清理、跳转重置和暂停清理；监测关闭立即清私有状态，200ms无新监测帧时捕获返回null，避免画布停止后仍显示旧能量。可选旧桥接缺RMS仍保留原FFT兼容路径；其地形使用已有真实基础频带，不能把简化输入称为详细监测。监测开关按原默认值对通用镜头辅助有效，不限定只有预设7才处理。

MusicFxConfig接原七个sonicAudio字段与原默认值/范围归一化，完整配置撤销、已有持久化和MR2往返保留。动效分类新增原“音域频谱”设置，含实时频谱、Kick自动、灵敏、范围起点/终点、阈值和力度；原sonic-audio-monitor样式和320×108画图代码直接复用，只有DOM查询/全局事件/原RAF替换为Vue宿主管理。手动开频谱面板才以48ms节流读取当前舞台的复制快照，不另发音频IPC；折叠、切分类、隐藏控制台或卸载即停止。波形条、选定区间、触发阈值、能量点、Kick进度和AUTO/MANUAL/Hz标签来自实时监测结果；读取失败只在该面板提示，清旧图并允许重试/关闭。

原版Sonic地形现在接收真实详细监测帧，替代此前8个近似平均频段和beatPulse替代Kick的接线。专门信号链测试走OriginalRealtimeBeatEngine→原监测器→原地形工厂，确认uSubBass/uBass/uEnergy及音频触发涟漪；遵循原先上传uniform、后创建涟漪的顺序，下一帧上传。未改变原版地形时序。

验证：自动/手动各160帧与审计快照的原函数逐帧对照完整frame、camera与snapshot；规范字段/MR2、重复采样/暂停/禁用/跳转/过期、复制隔离、128/1024点格式及面板开关/隐藏/错误重试与设置撤销通过。67文件301项音乐回归通过；随后追加的地形信号链在sonic-topography.test.ts两项专项通过（整组结果包含此前旧的地形测试，新增联动项单独执行，未把两次计数相加成完整套件数）。typecheck、48来源快照与480字体/许可证校验通过。证据 /tmp/mineradio-stage77-{focused,panel,suite,terrain-final,types-final,upstream}.log。

普通开发包VITE_MINERADIO_VISUAL_AUDIT=0、个人视觉开启，336.34MiB构建退出0；已有系统证书codesign --verify --deep --strict退出0，最终dist480字体/许可证hash一致。/tmp/mineradio-stage77-build.log。后端本轮未修改，Rust真实解码测试仅沿阶段76证据，不称本轮重跑或新包实屏通过。当前工具清单未提供原生界面控制能力，没有重启/操控用户窗口；当前用户运行包状态未知，最后可读实屏记录为阶段74诊断包，不能据此断言现在仍运行那一包。

剩余：原主循环通用能量/场景profile仍有宿主适配，不能称所有视觉已完整等价；全部预设/字体/歌词最终实屏与逐按钮比对、物理360拖动/缩放/hover、后台热键派发、性能与Windows/Linux运行、旧A样本来源失败仍待。离线分析继续跳过，仅修改Tauri；参考Mineradio与Electron只读。goal active，M9未开始，无提交/推送/发布。


## 2026-11-17 阶段78：原主循环能量、镜头接受与曲目动态

新增vendor-mineradio-audio-visual.mjs，直接提取11-main-loop的真实频带/动态峰值、低频/乐器/高频/RMS归一化、快攻慢放包络、liveKickFrame/liveStrongHit/liveTempoHit/liveFallbackOk及preview分支。此前raw detector hit直接交镜头的路径已取消；cameraBeats至少四项且覆盖当前时刻时，按原逻辑抑制重复live镜头。离线分析busy/timer明确固定为空，不启动分析；已有map就绪信息与可选pulse仅为宿主传入数据。

原Sonic监测现在消费主循环筛选/合并之后的pulse；原主循环计算cinemaProfileSample与实际动态能量/低频，再交原updateCinemaTrackProfile和updateCinemaDynamics。camera工厂补提取原曲目名称提示、profile重置/跟随函数，显式模式替代原podcast来源判断，不引入平台/播客接口。按audioSample.id每个新音频样本只更新一次profile，重复视觉帧仅推进原镜头包络。新会话/模式/存档map变化清相关状态，音频时间与实际原生帧保持一致。

原普通/环形/唱片/9–12粒子预设的最终bass/mid/treble增益、交叉抑制、强度限制、beat衰减、DJ section energy/change与唱片转速按原数值段投影后写入Stage材质，替代仅按低频+body估计能量及固定time*.18转速。预设5只保留原数值增益，局部变量wallpaperAudio改名discAudio；没有壁纸资产、时钟或相关动作。暂停清音频瞬时数据，但唱片角度保持原连续积分，不随音频reset归零。

验证：MR/DJ各240帧，对照审计快照原数值段的完整sample、profile、camera接受和最终预设投影；覆盖0/4/5/9/12预设、已有map就绪、低置信度、profile采样去重与新会话、名称提示及暂停角度/能量。挂载真实Stage的fixture断言原投影结果确实进入uBass/uMid/uTreble/uEnergy/uVinylSpin，不只测试独立工厂。68文件307项音乐回归、typecheck、51来源快照与480字体/许可证校验通过。/tmp/mineradio-stage78-{focused,stage-signal,suite-final,types-final,upstream-final}.log；普通初包build.log已被暂停角度修正后的build-final.log替代，最终结果另附。

本轮未修改音频后端、来源鉴权或用户数据；Rust真实解码沿阶段76证据，不称本轮重跑。原生控制工具仍未出现在工具清单中，没有操作或重启用户窗口，当前运行包状态未知；不得把源代码/fixture/构建当作新包观感验收。

剩余差异：原歌词阳光/持续高音溢光主循环尚未提取；已有map的宿主pulse overlay与原主循环精确时序仍需核对，不能因已复用map接受门槛就称全部map联动等价。全部预设/字形/字体/逐按钮实屏、物理360拖动/缩放/hover、后台热键派发、性能与Windows/Linux运行、旧A样本来源失败仍待。离线/全曲分析继续跳过；仅Tauri，参考Mineradio与Electron只读，goal active，M9未开始，无提交/推送/发布。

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
