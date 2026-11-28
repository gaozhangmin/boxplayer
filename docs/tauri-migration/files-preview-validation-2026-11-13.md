# 文件页缩略图、元数据及主题修正

日期：2026-11-13。Tauri `codex/dev-tauri` 的 M6 后续修正，不推进 M7。Electron main 只读核对，结束时工作区干净；没有修改账号、媒体库或文件来源路径。

## 实现

- 文件首页本地根卡片进入实际 localFolder 路由；回到文件首页时清除上一来源的标题与返回状态。收藏文件夹仍优先沿用原收藏路由。
- 媒体库设置使用宿主亮暗色变量并左对齐，收紧侧边栏间距。宿主主题覆盖原版 scoped 的橙色强制声明，含被传送到浮层的下拉菜单和添加文件源按钮。
- SourceEntry、原文件模型到海报卡片的适配保留提供商缩略图。私有远端图片通过 native source_artwork 转为图片数据，保留 CSP；Google 重新按文件 ID 取得缩略图并仅向其 CDN 使用所属账号凭据，重定向逐次校验；Dropbox 使用所属账号调用原生缩略图接口。阿里既有 mscache 缩略图路径保留。
- 无可用提供商图片的视频，懒加载账号绑定的 source_thumbnail；非视频的缺图占位不再显示视频图标。刮削海报仍优先。
- local_video_preview 在同一次受限 libmpv 首帧提取中返回缩略图、时长、原始解码分辨率、HDR 和 Dolby Vision。与旧缩略图共用单工作队列、超时及有界内存缓存，切页后丢弃旧响应。原始分辨率取 video-dec-params，避免误用缩小后的预览尺寸；DV 读取选中视频轨的 dolby-vision-profile，HDR 读取解码 gamma。
- 本地海报列表显示时长、分辨率及 HDR/DV 标签；DV 优先，不按文件名猜测。原 Electron 模板新增部分逐项登记在来源清单，未取消剩余原模板校验。

参考：[mpv 属性定义](https://github.com/mpv-player/mpv/blob/master/DOCS/man/input.rst)、[Jellyfin 测试源](https://fra1.mirror.jellyfin.org/test-videos/)。

## 验证

- 全量前端：251 文件、2453 项通过；其后新增共享预览队列回归，另见 `/tmp/files-preview-final-tests.log`，不把不同轮次数字直接相加。
- 原生：274 通过、14 项未默认执行，`/tmp/files-preview-native-all.log`。另显式执行真实 libmpv 首帧预览：SDR、本地 HDR10、DV P5、4K DV P8.1 均通过。HDR10=1920×1080/HDR=true/DV=false；P5=1920×1080/HDR=true/DV=true；P8.1=3840×2160/HDR=true/DV=true，时长均29.95秒。证据 `/tmp/files-real-{preview,hdr,dv5,dv81}.log`。
- 原 testVideo 在当前工作区缺失。公开 HDR/DV fixture 由视频首段加 HTTP Range 尾部 MP4 索引构成稀疏文件，仅验收首帧解码和元数据；中段未下载，不能宣称完整播放、色准或 HDR 信号验收。首次对未完成下载运行时无法解码，补齐索引后再执行通过。
- Typecheck、Electron 文件与媒体库来源清单均通过；文件清单207映射、21 exact模板，媒体库35映射、14 exact模板。签名开发包307.87MiB，`codesign --verify --deep --strict`通过。
- 原生实屏：新版启动后，媒体库设置为亮色、内容贴近左侧；文件首页右侧assets进入后显示真实缩略图、时长和分辨率；返回文件首页标题复位。Google已有账号只读浏览中，文档、表格、图片缩略图实际加载；非预览类型保留普通文件占位。菜单图标及添加按钮为绿色，禁用项灰色。
- Google核验短暂切换网格后恢复原列表；结束时保留assets列表页面。没有登录、扫码、上传、删除、重新收藏或刮削。未对其他网盘做真实账号验收。
- 已保存testVideo来源当前报目录不可读，不能进行该来源的实屏HDR标签验收；未擅自更改其路径或数据。本次使用独立公开fixture验证原生元数据。

## 后续：内容区重复边距

用户补充截图后，纠正此前将“内容区左侧”误认为侧栏/设置页的理解。文件页外壳content-body的左右32px与原文件组件内边距叠加，文件首页列表达到64px。通过主入口files-content标记移除非服务器文件页外壳padding，保留原组件自身边距，不修改原Electron文件模板。签名构建/typecheck及两份来源清单通过（/tmp/files-inset-build.log）；精确路径退出旧进程并启动新包，实屏确认文件首页封面左侧留白缩小一半、assets目录列表同样贴近内容区左侧。结束时保留文件首页。
