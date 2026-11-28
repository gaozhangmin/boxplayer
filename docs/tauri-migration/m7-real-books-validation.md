# M7 真实书籍验收（进行中）

2026-11-13。范围为 Tauri M7；Electron main 只读，真实网盘账号验证后置，未进入 M8。

## 文件来源与完整性

按用户要求从网上下载完整真实作品，替代只依赖合成内容的阅读验证。原始链接、文件字节数及 SHA-256 见 [来源清单](m7-real-book-sources.json)。文件在本机 `tauri-app/tests/assets/m7/real-books/`，已忽略，不将完整第三方作品写入 Git。

| 格式 | 真实作品与来源 | 当前实际检查 |
| --- | --- | --- |
| EPUB | Alice's Adventures in Wonderland，Project Gutenberg | 原版 ReaderKit 15 个 section 全文读取；原 EPUB 解析器识别 Lewis Carroll 及完整书名 |
| MOBI | 同作品，Planet eBook | 原版 ReaderKit 15 个 section 全文；Tauri 独立阅读窗实际显示正文、插图与 13 章目录 |
| AZW3 / KF8 | 同作品，Project Gutenberg 官方 KF8 下载 | 原版 MobiRender 19 个 section 全文；不是将 MOBI6 任意改后缀冒充 KF8 |
| FB2 | 同作品，Linguabooster 公共下载 | XML 完整、原版 Fb2Render 2 个 section 全文（包含完整作品，不以 section 数推断章节数） |
| TXT | 道德经，Project Gutenberg | UTF-8 中文、原版 TxtRender 82 个 section 全文 |
| PDF | Alice's Adventures in Wonderland，Planet eBook | pdfjs 读取 111 页；抽取 1、5、10、50、100 页正文并校验作品内容 |

所有解析用例实际执行并通过：6/6。此结论限于完整文件解析和上表实际运行项；不代表六格式翻页、批注、进度重开均已实屏通过。CBR/CBT/CB7 等漫画格式尚无本轮真实文件验收，不能从扩展名白名单推断已支持。

## 执行方法与环境

```sh
BOXPLAYER_REAL_BOOKS_DOM=/tmp/boxplayer-m7-dom/node_modules/jsdom/lib/api.js \
  pnpm --dir tauri-app exec vitest run tests/m7/real-books.test.ts --configLoader native --maxWorkers 1
```

真实样本是可选本机数据；缺少样本或 `BOXPLAYER_REAL_BOOKS_DOM` 时明确 skip，不运行下载，也不将跳过算作通过。当前临时目录使用 pnpm 安装的 jsdom 26.1.0，未改 Electron 的共享依赖。标准 DOM 用于 ReaderKit 的 XML namespace 与章节 DOM；默认 happy-dom 无法正确完成 EPUB namespace 查询。PDF canvas 的可选本机模块不可用，当前校验正文提取而非用其声称像素渲染通过。

实际日志：`/tmp/m7-real-books-tests.log`。普通 M7 加播放器回归 70 通过、真实格式用例 6 明确跳过，随后以上专项 6 全部通过；不能将两者的 skip 混写成一次全量通过。

## 测试发现与修正

统一扫描此前只按文件名推断书名/作者，导致 Alice-in-Wonderland 被拆错。新 `sourceBookMetadata.ts` 通过原生授权资产接口复用原版 `extractEpubMeta`，仅对不超过 50MiB 的本地 EPUB 执行，有超时、读取上限、目录切换失效和资源释放。远端扫描不自动下载整本书，既有手动元数据与阅读状态由原 store 合并规则保留。来源扫描专项 7 通过。

本机原生界面工具期间多次出现无效元素/无窗口；浏览器正在被用户操作，未继续抢占账号页面。MOBI 正文实屏观察有效，但失败的翻页/其他格式尝试不记通过。新修正版签名包构建与后续实屏记录继续追加；M7 当前不标完成。

## 新包复核

`/tmp/m7-real-books-final-build.log`：签名 debug app 构建成功（313.75MiB），已通过原生 Quit、观察退出、按准确 bundle 路径重新启动。原模板校验最终为 117 映射 / 28 exact，文件与媒体库校验通过；类型检查通过。

重启后实际双击真实 EPUB，独立 Reader 显示 Gutenberg 作品信息、Lewis Carroll、完整目录与正文 HTML，页码显示 Chapter 2 / 16、Page 2 / 3。随后点击下一页的观察结果变为主窗口，无法据此确认翻页成功或判定根因；不记通过。中文 TXT 随后的 AX 操作无效，也不冒充实屏通过。EPUB/MOBI 当前仅能确认真实正文展示；元数据修正后的重新扫描、六格式完整交互验收继续待办。

## 2026-11-13 23:20 阅读器面板与双页缺陷修正

用户实际截图证明旧双页右侧文字叠加。原因是 ReaderKit 在 body 多栏分页，适配层又对 html 施加 column-count/column-width，产生嵌套分页。现在删除 html 分栏，只清除历史覆盖，保留 ReaderKit 的单一分页所有权。新增 reader-pagination 回归验证单/双/滚动切换清理且不改变 body 的引擎尺寸。

同一真实 EPUB、Chapter VI / 第 8 个目录项在签名修正版重新打开，恢复 37% 进度；实屏左右两页均正常逐行排版，无右栏重叠。下一页后原生 AX 显示页码 1–2 → 3–4、进度 37% → 39%；返回书架实际显示 39.0%。这是首次明确证实真实 EPUB 双页翻页与跨阅读窗进度回写，不再使用此前无效点击作为证据。

面板使用新增 `readerControls.css`：正文纸色与工具配色分开；亮色/护眼为不透明白面板，夜间为不透明深色；本地主题变量统一绿色，布局切换为可聚焦按钮，设置分组/字号/输入框/滑条/按钮统一。下拉门户独立主题。已构建并替换运行包，尚未取得新版展开面板的完整亮/暗实屏对比，不将此视觉复核写成通过。

验证：M7 与播放器专项 75 通过 / 6 真实样本用例显式跳过（真实样本上一节单独执行 6 通过）；类型检查和签名打包成功。日志 `/tmp/m7-reader-controls-regression.log`、`/tmp/m7-reader-ui-final-build.log`。Electron 同源 helper 仍有旧双页覆盖，但按用户要求 main 不改动，只记录待后续单独处理。M7 仍未整体完成。

## 书架反复闪空列表修正

用户 23:24 实屏确认书架会频繁闪到空文件夹；这是实际数据刷新缺陷。此前 force load 先清空 books/分页，且 loadNextPage 回写规范化数据又产生变更事件；force 还清空 hydration 缓存，导致读写和元数据补全反复触发。新实现保留当前数据、用单一数据库快照原子提交，保持已加载页数和 hydration 缓存，过期分页响应丢弃；无内容变化的 document update 不保存、不递增版本、不广播。失败保留原列表并报告错误。

新增慢读取、进度刷新、连续刷新无写回、失败保留列表、无变化保存的回归。M7/播放器专项 77 通过 / 6 真实格式显式跳过，typecheck 与签名构建成功，开发应用已退出后按精确路径重启。重新打开真实 EPUB 后，通过原生 Window 菜单返回主书架，实际读到 12 本藏书、5 作品/12 文件、没有空文件夹。

阅读面板亮色实际截图确认不透明白底、绿色主题/滑条/目录选择、分组分隔线与统一输入框；正文不会透出工具面板。夜间切换仍受工具 offscreen 限制，未标通过。新增原生按钮让“显示/隐藏面板”、四边触发与锁定状态可由辅助功能操作。

### 最新签名包复核

`/tmp/m7-transport-final-build.log` 构建成功后，按精确路径重启。实际从主侧栏进入图书，切换“最近阅读”再返回“全部图书”，截图保持 5 作品 / 12 文件，没有闪空；两次只读数据库观察的 revision 均为 22515，没有此前刷新循环产生的持续写入。专项 `pnpm --dir tauri-app exec vitest run tests/m7/unified-source-scan.test.ts --configLoader native --maxWorkers 2` 再次 7/7 通过，含慢读取不清空、失败保留、重复读取不保存与无变化不广播。

同包音乐 sample 原生观察到进度 0:07 → 0:14，证明嵌入播放仍可运行；音乐库 transport、媒体键仍未因这一观察而记作通过。M7 总体验收继续保持未完成。
