# M7 当前验收状态：约定范围完成

2026-11-14，Tauri `codex/dev-tauri`。完成目标范围为实施计划M7；真实提供商账号检查按用户要求后置，Windows/Linux运行归M9三平台回归；不进入M8、不改Electron main、不提交/推送/发布。

当前结论：M7 按约定开发、合成/真实文件与本机验收范围完成，停在 M8 前。2026-11-14 用户确认预设与重置之间“有明显变化”；随后工具实际恢复十段均衡器全部0dB，读回“平直”，声像关闭、音高1.00x。真实账号和Windows/Linux待验证项不计作通过。

## 逐项证据

| 实施计划M7验收条件 | 当前证据与边界 |
| --- | --- |
| 字幕/弹幕入口及媒体/字幕头一致 | Soia原版字幕菜单Find online subtitles实屏打开工具；五处请求走nativeFetch；subtitleApi/discovery/encoding/selector与native带头会话/刷新回归；弹幕解析/屏蔽回归。公开服务实测HTTP403明确记录，不把403当搜索成功；真实提供商后置。 |
| 音乐入口真实文件可打开 | sample.wav原生播放及暂停、seek、队列接线；独立mpv音频引擎真实load/speed/seek/stop测试通过，音乐/视频引擎独立。WebView解码优先，失败回退mpv。 |
| 音乐库/舞台/窗口 | 原版库、歌曲/艺人/专辑/歌单/队列/封面模块复用；本地统一扫描实际入库；Three.js舞台实屏；控制栏按钮分离/返回，独立窗只显示播放器，0:16/0:20暂停进度及80%音量保留。切换存在短暂重载，不承诺无缝。 |
| 歌词与独立透明窗口 | 原版歌词搜索/自定义/同步模块接原生传输，timeline/富配置回归；用户确认桌面流光实际显示、移开鼠标只剩透明文字、悬浮显示设置；字号/配色同步组件回归。公开歌词供应商命中率及真实服务最终结果未逐个实测。 |
| 音效/均衡器 | 已修复桥绑定音频后未创建WebAudio图的问题；原版图真实模块+bridge测试2项覆盖10段EQ、节点连通、增益、换曲重建、旧会话拒绝与图失败回退；当前原生预设/高级面板通过，用户确认听感有明显变化，已恢复平直。mpv回退不宣称支持全部WebAudio特效。 |
| 播客RSS | 官方NPR Up First RSS实际列出500期，用户点击节目并确认播放；AX进度1:40/12:32与用户截图3:03/12:32。播客专属界面仅完成GitHub调研，未接入Podlove代码，保持需求边界。 |
| 全局快捷键/媒体键 | 用户Mac媒体播放/暂停两次通过；自定义Ctrl+Option+Shift+P在其他应用暂停/恢复通过。之后原生读回Space与“启用全局热键”（关闭），恢复原状态。 |
| 图书扫描/元数据 | 同一来源遍历识别视频/音乐/图书；失败不reconcile、重叠根保留关联、跨窗原子刷新。实际重扫Alice EPUB，SQLite revision22551和书架均显示完整书名/Lewis Carroll、epub_metadata，37%阅读进度保留。手动字段/封面保护专项通过。 |
| 阅读器EPUB/PDF/TXT、书签/高亮/笔记 | 合成三格式原生正文；真实EPUB/MOBI/AZW3/FB2/TXT/PDF完整解析6项通过；真实EPUB双页与进度实屏修正。用户选择正文出现浮层，工具输入指定测试备注保存，原生显示且SQLite revision22529中kind=note持久化1条；书签/纯高亮先前落库。 |
| 独立阅读/窗口/主题 | Reader原生独立窗口与书架分离；亮色/夜间设置、细滑块、双页修正实屏；文件夹导入与音/书库嵌入主窗口，阅读器独立。 |
| Office/代码/图片/MHTML | 实际文件入口DOCX正文、XLSX工作表、JSON文本、PNG图像、MHTML安全正文通过；原生asset范围、Range、回收、安全过滤回归。 |
| 受限外部工具缺失可诊断 | 实际DOCX转换入口明确提示缺少本机LibreOffice；固定程序、隔离profile、限时限大小、owner与迟到结果回归。没有安装LibreOffice，不声称已执行真实Office→PDF转换。 |
| 网页预览UA/Referer | 原生loopback实测请求头，URL拒绝与远端命令隔离回归。 |
| 可选小窗 | 使用Soia原版PiP按钮，原生缩小至480×270并恢复原尺寸；称小窗，不冒称系统PiP。 |

## 最终自动检查与产物

- 全前端：`/tmp/m7-final-completion-tests.log`，285文件通过/2跳过，2569测试通过/7明确跳过。真实作品/播客用例在常规全量中不自动联网，跳过不计通过。
- 真实书籍加reader专项：`/tmp/m7-final-reader-validation.log`，3文件11项通过，无跳过。
- 后端：`/tmp/m7-final-all-native.log`，284通过、15既有ignored。独立音频引擎ignored用例先前已单独执行通过；未用15ignored冒充全通过。后续仅前端变化。
- 源码保真：files207映射/21 exact/2assets；library35/14/4；media121/24；Soia59。用户明确要求的改造有精确adaptation记录，窗口插槽还原后比较原模板。
- typecheck、签名debug构建和`codesign --verify --deep --strict`通过；日志`/tmp/m7-final-effects-build.log`。
- 最终可执行SHA256：`3b541eeaf00c6e4966d1a91d58f4d50593dc8f750054116c1a230475d528f8e5`；包名BoxPlayer Dev.app、313.77MiB。通过原生Quit→确认退出→完整bundle路径启动，独立开发数据目录。

详见[m7-acceptance-audit.md](m7-acceptance-audit.md)、[真实书籍](m7-real-books-validation.md)、[预览入口](m7-preview-entry-validation.md)、[桌面歌词](m7-desktop-flowing-lyrics-validation.md)、[播客调研](podcast-player-research.md)。审计日志中的旧待办按时间后续证据覆盖，不能用历史未完成描述替代本表当前结论。
