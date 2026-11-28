# M7 验收审计（约定范围完成）

2026-11-13，按 implementation-plan 的 M7 行及 #98/#41/#39/#54–66/#88 核对。用户要求音乐/书籍位于主屏幕子类，资料库/音乐播放嵌在右侧；阅读器和歌词窗独立。真实提供商账号后置，Electron main 只读，M8 未开始。

| 条目 | 当前可核对证据 | 当前结论 / 剩余 |
| --- | --- | --- |
| #98 弹幕 | 原接口模块、SubtitleTools、DanmakuOverlay、屏蔽词持久化；danmakuApi 与 player-view 测试 | 原版字幕工具入口实屏通过；公网上游403不计作搜索成功 |
| #41 字幕搜索/发现/带头加载 | 原 subtitleApi/encoding/discovery/selector，catalogQueue 的逐来源分页与匹配测试；native subtitle_tools/session-scoped attach | 自动回归通过；真实提供商后置，公网上游服务不保证可用 |
| #39 可选小窗 | player_mini 仅缩放/置顶现播放器并恢复原尺寸；不声称系统 PiP | Soia原版PiP按钮实屏开关及尺寸恢复通过；59文件来源校验通过 |
| #54 音乐库 | 原音乐库/收藏/歌单/歌曲艺人专辑；统一来源扫描、来源删除、跨窗通知；本地 sample 实际入库 | 本地库内暂停/继续与队列状态接线、独立/内嵌双向切换实屏通过 |
| #55 音乐播放 | WebAudio/独立 mpv bridge；原生 load/speed/seek/stop 独立引擎测试；sample 20秒 WAV 实屏显示/播放界面 | 核心播放、库内transport、Mac媒体播放/暂停键和窗口切换通过；自定义全局组合键单列待验 |
| #56 Three.js 舞台 | 原模块保真映射及本机粒子/封面舞台截图 | 通过当前 macOS 检查 |
| #57 歌词 | 原搜索/自定义/同步模块、原 PageMusic UI；provider/native public transport | 模块/回归通过；真实歌词供应商搜索未逐项实测 |
| #58 桌面歌词 | 实际从视觉控制台打开 BoxPlayer Dev · Lyrics，显示 sample/下一行，关闭后主开关恢复“桌面歌词”；rich payload测试 | 独立窗口开关/数据实屏通过；不将无歌词 WAV 说成完整时间轴同步通过 |
| #59 音效/均衡器 | 原 audioplayer WebAudio graph/FX UI；native fallback 保留基础 speed/volume，双 deck capability 明确不可用 | 原版WebAudio链路已补接，真实桥接回归及均衡器实屏通过；用户确认听感变化，已恢复平直；其他设备及fallback全特效不计作通过 |
| #60 播客 | RSS/Atom、受限 enclosure、nativeFetch、PodcastEpisodes→原播放器；fixture解析测试 | 真实 NPR RSS 列表与节目播放已通过；专属播客UI方案见调研，不混写为已集成 |
| #61 全局键/媒体键 | native global-shortcut 注册/注销、macOS media event消费；原全局键配置；系统play/pause幂等映射、实际host状态/命令回归；2026-11-14 用户实际按 Mac 播放/暂停键两次确认“能暂停并恢复” | Mac 媒体播放/暂停本机通过；2026-11-14 用户在其他应用中按 Ctrl+Option+Shift+P 两次确认暂停/恢复；原生热键设置已读回 Space、启用全局热键（关闭），恢复原状态 |
| #62 书架扫描 | 统一单次来源扫描含书籍/音乐；重叠来源、失败不清理、原子跨窗刷新、无变化不保存；真实6格式已下载入库 | 统一扫描实际重扫通过；Alice EPUB升级为内嵌书名/Lewis Carroll，37%阅读进度保留，书架实屏显示通过 |
| #63 EPUB/PDF/TXT及批注 | 合成3格式原生正文；真实6格式解析；真实 EPUB 双页37%→39%、跨窗回写；bookNotes/bookBookmarks/readerState测试 | 正文/双页/进度与书签/高亮通过；2026-11-14选区浮层、输入笔记、保存及SQLite持久化通过，见下方最新证据 |
| #64 独立阅读 | 实际独立Reader、原生控制/关闭与书架分离；2026-11-14 夜间/亮色设置及细轨道截图 | 当前macOS本机通过，测试后恢复原护眼纸色；详见 m7-preview-entry-validation.md |
| #65 Office/代码/图片/MHTML | 原 DOCX/XLSX/代码DOM fixture、MHTML sanitize；原生asset Range/origin/revoke；实际收藏点击 DOCX/XLSX/JSON/MHTML/PNG，独立窗口显示正文/单元格/图片 | 当前本机入口通过，详见 m7-preview-entry-validation.md；其他平台未验证 |
| #66 Office转PDF | 固定程序、隔离 profile、限时/限大小、原生owner；host迟到结果测试；实际 DOCX 点击转换明确提示缺少 LibreOffice | 缺工具原生诊断通过，不声称已执行真实转换 |
| #88 网页预览 | 原生实际 UA/Referer loopback检查、远端命令隔离、URL拒绝测试 | 当前macOS本机通过 |

## 最近运行

- 全前端：276文件通过、1文件明确跳过；2539测试通过、6真实样本测试显式跳过，`/tmp/m7-full-current.log`。该轮包含首版host transport测试1项；随后Office迟到/缺工具诊断加入同文件后专项2项通过，不能把新增项倒算成此前全量数量。
- 真实书籍专项：6/6通过，见 m7-real-books-validation.md；普通全量不自动下载/执行本地第三方作品。
- 原生最近：283通过/15既有ignored；独立音频引擎ignored用例另行实际执行1通过。最近改动为前端，没有重跑无变化的原生全量来扩充数字。
- source保真：files207映射/21 exact/2assets；library35/14/4；media117/27 exact。用户明确要求的阅读控件改造保留独立adaptation记录。
- 类型检查通过；最新transport签名开发包构建中，运行结果另追加。

2026-11-14 最终结论：M7约定范围完成。当前逐项结论见 m7-current-status.md；以下“active/待补”均为按时间保留的历史检查点，由后续实证覆盖。真实账号继续后置，Windows/Linux按M9目标平台回归，不进入M8、不提交/推送/发布。

### 2026-11-14 选区复验纠正

首轮 iframe 事件重绑包经用户复验仍不出现浮层，不能写成笔记通过。新增无 selectionchange 的选区变化检测和笔记输入焦点保护；专项2项、类型及media来源校验通过，新包本机复验进行中。原有书签/纯高亮已落库不等于笔记菜单通过。

本轮全前端快照 `/tmp/m7-final-frontend.log`：281文件通过/2跳过，2555测试通过/7跳过；该快照在后续选区检测修正前运行，后续新增测试不倒算入全量数字。

进一步对齐原版 getSelectedText：浮层补主文档正文选区回退（此前仅 iframe），限定 anchor 在阅读容器；补选区轮询的主文档用例，专项现为3项通过。浮层 mousedown 不再阻止 textarea 获得焦点。最新签名构建日志 `/tmp/m7-selection-final-build.log`，实际菜单与笔记保存仍待核验，不更新 M7 完成状态。

### 2026-11-14 Soia 原版播放器入口纠正

用户指出 M7 新增悬浮“小窗/字幕/弹幕”按钮改变播放器外观。现删除全部额外按钮与对应样式，保留 Soia 原组件；小窗接原 PiP invoke 适配，字幕/弹幕接原 Find online subtitles 事件，弹幕开关放工具内。原生实际点击原画中画图标后变为 Exit picture in picture 且窗口缩小，再点击恢复原尺寸；原字幕菜单 Find online subtitles 实际打开工具。默认播放器截图无自定义悬浮按钮。

播放器/适配/字幕网络专项4文件7项通过，类型检查和签名构建通过（`/tmp/m7-soia-original-controls-*`）。发现工具五处默认 fetch 绕过原生请求已修为显式 nativeFetch；两项用真实请求构造器贯穿原生 mock 传输回归，不声称真实字幕账号通过。

Soia 源码校验另发现已提交基线 PlayerHeader.vue 与 upstream-manifest 原始哈希不一致，本次 vendor 没有修改，不能把现有校验写成通过。公开原始源码读取遭网络 reset，尚需核对基线差异；不修改哈希掩盖问题。M7 active、M8未开始。

公开弹幕原生实测补充：改走 nativeFetch 后由此前 WebView 的 Load failed 变为明确 HTTP403，上游当前拒绝请求；不把403计作搜索成功。已关闭工具和字幕菜单，播放器保留原有控件。原版画中画按钮实屏 enabled/on→off与尺寸恢复通过。

### Soia来源差异已精确消除

官方 GitHub API baec808 的 SeekBar.vue 原始SHA与清单一致，已直接恢复。其余7文件逆转 MediaTrack→BoxPlayer 的纯脚本类型改名后均匹配原SHA；校验只在Vue script区域还原类型，不忽略模板/样式。`node tauri-app/scripts/check-soia-upstream.mjs`现59文件全通过，原始SHA未修改。覆盖前述“来源校验待核对”状态；最新包日志 `/tmp/m7-soia-fidelity-build.log`。

### 真实播客已通过播放链路

2026-11-14从音乐来源面板导入官方 NPR Up First RSS。原生实际显示节目列表；用户点首期后确认“已开始播放”，随后 AX 显示真实节目标题与 1:40/12:32，截图后续进度3:03。通过RSS→列表→真实enclosure→现有音乐引擎。用户指出粒子舞台不适合播客，要求先调研GitHub实现；播客专属表现方案仍在研究，不把当前粒子界面视为最终播客UI。

### 阅读笔记与音乐独立窗口补充

新增真实 BookReaderModal host组件测试，覆盖主文档选区→浮层→笔记输入焦点→正文失去选区→恢复选区→保存到store。另保留已移除章节不可恢复选区的保护，2文件5项通过。实屏笔记仍待补确认。

按用户新要求加入音乐播放器“独立窗口/返回主窗口”状态交接：保存曲目队列、进度、暂停/播放、音量、模式及速度；先停止旧owner再交给目标，新窗失败则恢复原检查点。默认库/音乐保持嵌入，手动切换才独立。原生路由专项通过，组件包含分离/回归/失败恢复3项；完整回归与实屏双向切换进行中。Electron main未修改。

### 2026-11-14 音乐播放器控件与独立窗口范围修订

用户明确：按钮应放在播放器控件上，独立窗口不含音乐库。现通过原版 MusicBottomConsole 的 window-control 插槽注入图标按钮；独立 MediaWorkspace 不挂载 PageMusicLibrary，也无返回音乐库入口。来源校验对两处插槽与原生窗口标志执行精确逆向还原后比较原模板，不放开其余模板差异。

签名开发包实屏点击底部“独立窗口”后，Music 窗口显示粒子播放器及底部“返回主窗口”，无音乐库。暂停曲目 sample.wav 的 0:06/0:20、80% 音量在双向切换后保留。另发现返回面板标志需要同步，原版自绘交通灯与原生交通灯重复，补显式面板同步和 nativeWindow 标志后重新核验。

当前全前端快照：284 文件通过/2跳过，2565项通过/7跳过（/tmp/m7-window-final-all-frontend.log）；后续面板/原生按钮小修以专项、类型与新构建为准。上一轮完整原生284通过/15跳过，未修改原生后端。真实账号继续后置，M7未标记完成，M8未开始。

播客调研结论与来源见 podcast-player-research.md；建议优先评估 Podlove UI 的 Vue 组件，播客默认采用内容优先的封面/节目/章节播放页，尚未集成新播客界面。

最终修正版 `/tmp/m7-window-controls-build.log` 签名构建通过并重启。原生实际点击控制栏“独立窗口”→Music 窗口“返回主窗口”→主窗口完整播放器，最终 AX 为 0:16/0:20 与“独立窗口”，不再停留资料库。暂停状态、80%音量保留；独立窗没有音乐库，截图只有一套原生交通灯。当前6项窗口专项通过；全量前端是前述修订前快照，不倒算新增第6项。实际连续播放切换短暂重载与Windows/Linux尚未验收。

### 2026-11-14 原生阅读笔记闭环通过

用户确认最新sample.epub选区浮层出现。工具随后在已有真实DOM选区点击“笔记”，原生textarea完整录入“M7 本机笔记验证”，点击保存，左侧实际显示正文和该备注。只读SQLite验证 media_library_document revision22529，匹配1条 kind=note，text为“Local reading fixture for BoxPlayer.”，note为指定测试备注。与此前只有2条空备注highlight区分，不将菜单出现等同于已持久化。未读取或输出其他个人笔记。

自定义全局组合键入口已打开，待后台响应检查。M7仍active。

真实书籍与阅读最新专项 `/tmp/m7-final-reader-validation.log`：3文件11项通过，其中6项真实公开作品格式、4项reader document生命周期/选区、1项真实ReaderModal host笔记输入保存流程。无跳过。当前SQLite中真实Alice EPUB仍为旧filename元数据，重扫显示项继续保持待验，不以解析测试代替。

### 2026-11-14 最终回归与重扫缺陷

全前端 `/tmp/m7-final-current-all.log`：284文件通过/2跳过、2566项通过/7跳过；原生 `/tmp/m7-final-all-native.log`：284通过/15既有ignored。真实书籍专项另11通过。此快照先于后续重扫元数据修正，后续专项不得倒算进旧全量。

实际统一“刷新媒体库”完成后，旧Alice EPUB仍显示 filename 的错误标题，发现reading_progress与reading_time调用updateBookMetadata也写metadata_updated_at，造成扫描保留旧推断。现在纯阅读patch不更新时间戳，旧污染记录按实际字段识别手动编辑，允许EPUB解析升级并保留手动封面和阅读状态。专项10通过；新包已构建，最后封面保留小修待新构建。Mac随后锁屏，已请用户解锁；不声称最终原生重扫显示通过。

### 2026-11-14 EPUB重扫最终实屏通过

签名包重启后实际点击统一“刷新媒体库”，只读SQLite revision22551记录Alice标题为“Alice's Adventures in Wonderland”、作者Lewis Carroll、metadata_source=epub_metadata、reading_progress=37。主窗口图书列表实际显示同一书名/作者和37.0%，不是只改测试数据。真实旧记录附有reader自动填充language/subjects，因此保留这些字段不能一并冻结文件名书名，最终按字段保护处理。

### 音效链路补审

发现bridge的ensureInit仅安装watcher，未创建WebAudio节点；舞台audioEl为null也不会代初始化。现解码成功后显式调用原版getAudioAnalyser创建EQ链。新增真实bridge+原版audioplayer模块测试2项：节点连接与增益、换曲销毁/重建、旧会话拒绝、图失败回退native。`/tmp/m7-audio-effects-bridge.log`通过；`/tmp/m7-final-effects-build.log`签名构建和codesign --verify --deep --strict通过。

最终全前端 `/tmp/m7-final-completion-tests.log`：285文件通过/2跳过、2569项通过/7跳过；真实书籍专项另11通过。四套保真files207/21/2、library35/14/4、media121/24、Soia59全部通过。原生Rust实现无后续改动，最近完整284通过/15既有ignored。

Mac再次锁屏，最新音效包尚待重启/实屏控件检查，不能把已构建等同于已运行。M7保持active，M8未开始。

### 2026-11-14 音效修正版已运行

锁屏解除后原生Quit确认退出并按完整路径启动音效最终包。实际载入sample.wav，音效快速面板从“平直/关闭”切为“人声/已启用”，高级控制台显示10段增益：-5/-6/-4/-3/+3/+4/+5/+4/-3/-3。之前AX点击仅聚焦时不计生效，键盘激活后明确读到状态变化。最新控制台已留在均衡器，等待用户对“人声↔重置”的听感确认；尚未恢复平直，不标M7完成。当前逐项审计见m7-current-status.md。

### 最终收尾：音效听感及设置恢复通过

2026-11-14用户对“人声/重置”听感确认“有明显变化”。工具随后点击重置均衡器并激活，原生明确读回“平直”，31/62/125/250/500/1k/2k/4k/8k/16k十段均为0dB；声像关闭、音高1.00x，关闭音效面板。至此m7-current-status.md所列当前必需验收项均有对应证据，M7约定范围完成；不扩张为真实提供商、Windows/Linux、LibreOffice实际转换或公开字幕服务成功验收。M8未开始。

### 2026-11-14 完成后修正：音乐舞台灰白蒙层

原因是 PageMusic.vue 亮色主题覆盖了整个舞台的 vignette 与文字变量。已删除舞台级浅色覆盖，亮色文字变量限定于设置/详情等面板。保真检查121 mappings/24 exact、vue-tsc、开发包构建和 codesign --verify --deep --strict 通过。日志：/tmp/music-stage-theme-types.log、/tmp/music-stage-theme-build.log。原生Quit确认退出后按完整bundle路径启动，sample.wav实屏确认：亮色外壳、暗色舞台无白雾、标题白色；视觉控制台打开仍保持亮色且舞台不泛白。仅修改Tauri适配，Electron main未改，未发布，M8未开始。

### 2026-11-14 完成后修正：歌词封面重叠与底栏入口
普通歌词 showLyrics 状态现同步隐藏四组 WebGL 封面对象，包含无歌词空状态；背景粒子不隐藏。歌词模式选择从视觉控制台移到底栏，切换时打开歌词，流光模式下底栏层级高于流光画布。保真检查仍121 mappings/24 exact，新增明确模板还原映射以继续检查未授权模板漂移。类型检查、14项既有相关测试、签名开发包构建通过，日志 /tmp/music-lyrics-controls-{typecheck,tests,build}.log。完整路径重启后，原生实屏确认独立Music窗口普通歌词空状态无中央封面、底栏选择流光后显示流光并保留控制栏。后续返回操作遇到用户切换窗口，未声称完整往返验收；实际有歌词内容、Windows/Linux未另做实屏。本轮仅Tauri，Electron main继续保持未修改，M8未开始。

### 2026-11-14 完成后修正：阿里目录浏览
修复aliDirectoryEntry对未知目录大小和整数字符串的不兼容，移除列表左上角裸错误段落并使用toast。33项目录/协议测试与2项控制器测试通过，vue-tsc、开发包构建通过。日志 /tmp/ali-directory-browse-tests.log、-ui-tests.log、-types.log、-build.log。原生Quit确认退出后完整路径启动，在现有阿里账号进入资源盘和下一层子目录均显示内容，无左上角报错。仅只读浏览，不改云端文件或账号。真实Open通道与Windows/Linux未执行，Electron main未改，M8未开始。

### 2026-11-14 完成后修正：移除音质占位入口
应用户要求删除MusicBottomConsole的WAV/来源音质按钮、音质弹层与本地菜单状态，保留歌词模式选择。保真121 mappings/24 exact和vue-tsc通过，/tmp/music-remove-quality-build.log开发包构建成功；原生退出确认后完整路径重启，独立Music窗口实屏确认底栏无音质按钮和弹层，歌词模式仍显示。仅Tauri变更，M8未开始。

### 2026-11-14 完成后修正：文件卡片悬浮主题
FileBrowserCard移除brightness(1.12)悬浮滤镜及硬编码暗色背景；卡片使用secondary底色/border描边，悬浮与键盘焦点使用secondary/foreground混色，选中使用primary混色与边框。文件保真207映射/21模板/2资产、vue-tsc、开发包构建通过，日志/tmp/folder-hover-theme-types.log、/tmp/folder-hover-theme-build.log。原生完整路径重启后，设置中从浅色切到深色，阿里盘根目录实屏确认暗色底与卡片边界；随后恢复浅色并读回选中/已保存，主页面浅色灰卡片边界清晰。工具不支持hover，未声称自动悬浮/选中交互实屏通过；对应样式已做源码核对。Electron main未改，M8未开始。
