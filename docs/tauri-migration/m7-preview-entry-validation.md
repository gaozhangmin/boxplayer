# M7 本机预览入口验收

2026-11-14，macOS 签名 Tauri 开发包，独立数据目录；不改 Electron main，不使用真实提供商账号。

## 收藏目录入口修复

原生 m7 收藏仅出现子目录；定位到 controller 与原版文件面板两层视频过滤。两层均补入既有 `fileView` 类型识别，不改原点击路由。新回归覆盖收藏目录的 DOCX/XLSX/MHTML/JSON/EPUB/WAV 可见与 DOCX 打开；连同文件浏览/路由/元数据专项 4 文件17测试通过，`/tmp/m7-favorite-previews-tests.log`。类型检查与签名构建通过，`/tmp/m7-favorite-previews-build.log`。

重启后原生同一 m7 收藏确实显示上述各文件，逐项点击并检查独立窗口：

| 文件 | 原生观察结果 |
| --- | --- |
| sample.docx | Preview 显示正文“BoxPlayer M7 DOCX fixture” |
| sample.xlsx | Preview 显示 Fixture 工作表，Milestone / Value、M7 / 7 单元格 |
| sample.json | Preview 显示实际 JSON 文本 |
| sample.mhtml | sandbox iframe 显示“BoxPlayer M7 MHTML”和 Safe local preview |
| sample.png | Viewer 显示128×128应用图标，缩放/旋转/翻转工具可见；图片复制自本仓库 src-tauri/icons/128x128.png |
| sample.epub | 独立 Reader 显示 M7 Synthetic Book 标题及 Local reading fixture for BoxPlayer 正文 |

DOCX 点“转为 PDF”后原生明确显示“Office 转 PDF 需要本机 LibreOffice，请安装后重试”。据此确认缺失工具诊断，不声称真实转换执行成功。PDF/TXT 原生正文及真实 EPUB/MOBI 另见真实书籍记录。

## 阅读滑块及夜间面板

用户反馈灰色背景长方块。实际 Arco track 是24px点击区域，绘制轨道位于伪元素；旧样式把整个区域上色。去除整块底色，4px圆角细轨道、16px白底绿边圆钮、轻阴影及焦点光圈。原阅读状态/分页专项5项通过，`/tmp/m7-reader-slider-tests.log`；类型检查与签名构建成功，`/tmp/m7-reader-slider-build.log`。

最终包原生打开 sample.epub 并展开所有面板：夜间截图确认轨道无背景块、圆钮清晰、面板不透明深色；切回原先护眼主题后，亮色工具面板同样细轨道无背景块，正文保留独立护眼纸色。截图同时确认书签主按钮白字对比。此次未成功执行书签按钮（一次 offscreen 拒绝），不能记作书签原生交互通过。

M7 仍 active；真实账号、其他平台及审计表剩余项目后续核验，不进入 M8。
