# Tauri 网盘搜索能力核查（2026-11-20）

状态：源码审查、公开上游接口核查及 macOS 原生 App 只读复现；不是接口接入完成或全部账号验收。

## 结论

全局搜索尚未接入的云盘有 123、天翼、139、Box、PikPak；AList 也未接入。均不能以当前 App 提示推断“上游无搜索 API”。Dropbox 已接入，当前原生 App 还存在读取根目录的网络超时。阿里云盘全局搜索已有独立实现，但助手通用 driver 缺少搜索能力。

| 来源 | Tauri 全局搜索 | 上游证据与判断 |
| --- | --- | --- |
| 123 | 未实现 | OpenAPI `GET /api/v2/file/list` 支持 `searchData`、`searchMode`；Electron 已传这些参数，Tauri 的同一接口目前只传目录参数。 |
| 天翼 189 | 未实现 | 官网当前公开脚本直接声明个人盘 `/open/file/searchFiles.action`、家庭盘 `/open/family/file/searchFiles.action`，均有调用实现。网页私有接口存在；本轮未对真实搜索请求的签名、参数及分页完成账号联调。 |
| 移动 139 | 未实现 | 官网当前公开脚本声明旧个人盘 `/personalCloud/search/{version}/fileSearch`，映射到路由解析后的搜索服务 `/SearchFile`；默认服务地址为 `https://search-njs.yun.139.com/search`。另有群组搜索。网页私有接口存在，仍须按个人/家庭/群组空间分别适配。 |
| Box | 未实现 | 官方 `GET /2.0/search`；Electron `src/box/search.ts` 已实现。 |
| PikPak | 未实现 | 官方已发布 File Search 功能；公开客户端源码 Search 使用文件列表接口的 `filters.name.contains`、`trashed.eq=false`。这是网页/客户端接口的接入线索，不等于稳定公开 OpenAPI 或本轮真实账号通过。 |
| AList | 未实现 | 官方文档公开 `POST /api/fs/search`。可用范围仍取决于服务器搜索配置、索引及目录权限。 |
| Dropbox | 已实现，运行失败 | Tauri 使用 `/2/files/search_v2` 和 `/2/files/search/continue_v2`。原生 App 搜索报来源失败，打开其根目录也报“网络请求超时，请检查代理设置”。不能据此认定 token、scope、参数一定有问题，也不能证明换代理后搜索一定正常。 |
| 阿里云盘网页、OpenAPI | 已实现专用分支 | `globalSearch.ts` 先列举盘，再分别调用网页 `/adrive/v3/file/search`、OpenAPI `/adrive/v1.0/openFile/search`；通用 `alipan` driver 没有 search，助手直接调用 driver 时能力不一致。 |
| 百度、115、夸克、光鸭 | 已实现 driver.search | 均转到各自搜索模块。本轮未逐账号验证返回结果的正确性。 |
| OneDrive、Google Drive | 已实现 driver.search | 分别用 Microsoft Graph 搜索和 Drive files 的 fullText 查询。本轮未验收所有真实搜索结果。 |
| Emby、Jellyfin、Plex | 已实现 driver.search | 属媒体服务器搜索，不归为网盘未接入。 |
| SMB、NFS、FTP、WebDAV | 未实现此云端搜索路径 | 属网络协议来源；不能按网盘 API 判断。可另做目录遍历/本地索引；WebDAV 搜索扩展也依赖服务器实现，不能默认可用。 |
| BoxPlayer、本地文件夹 | 不走网盘远端搜索 | accounts 中的 BoxPlayer 被排除；本地索引/媒体库检索应单独验证，不计为缺失云盘 API。 |

## App 实际复现与错误可观测性

使用已运行、已签名的 `BoxPlayer Dev.app`，在原生侧栏搜索输入 `boxplayer-search-check`，展开“查看来源状态”，实际看到 123、天翼、139 不支持和 Dropbox 暂时失败四项。随后打开 Dropbox 来源，根目录最终报网络请求超时。未重新登录、修改代理、写入或删除云端文件。

全局搜索的 `catch` 当前只保留 `accountId/name/reason`，将 HTTP、超时、凭据读取和解析错误合并为 failed；所以搜索页面本身无法说明 Dropbox 的具体原因。`logs/shell.log` 本轮读取未找到对应 HTTP 失败诊断。已通过根目录的可见错误确认网络超时症状；搜索请求本身的底层错误仍需增加脱敏诊断后进一步核实。

源码入口：

- `tauri-app/src/features/media/electron/utils/globalSearch.ts`：全局搜索、阿里专用分支及错误归类。
- `tauri-app/src/features/media/electron/layout/PageGlobalSearch.vue:495`：四条提示的渲染。
- `tauri-app/src/features/sources/drivers.ts`、`contracts.ts`：来源与搜索能力契约。
- `tauri-app/src/features/sources/cloud.ts`：123、Box 缺少 search；Dropbox、Google、OneDrive 等已实现。
- `tauri-app/src/features/sources/{cloud139,cloud189,pikpak,alist,alipan}.ts`：缺少通用 search。
- `tauri-app/src/features/netdisk-agent/tools/readTools.ts:210`：助手直接读取 driver.search，未复用阿里全局搜索专用分支。
- `tauri-app/src-tauri/src/gateway.rs:493`：网络超时错误转成当前可见中文提示。
- Electron checkout `../boxplayer/src/cloud123/dirfilelist.ts:86`、`../boxplayer/src/box/search.ts:25`：已有接入对照。

## 上游出处

- [123 SDK 接口实现说明](https://github.com/okatu-loli/go-123pan/blob/main/docs/API.md)；官方文档链接本轮工具未能读取，结论另有本地 Electron 实际调用源码佐证。
- [天翼官网当前文件子应用脚本](https://cloud.dlife.cn/web/main/subapp/js/chunk-common.c41232a0.js)：本轮通过只读 HTTP 获取、解压，搜索 `searchFiles` 得到个人与家庭接口；不能用公开 SDK 的命令名代替服务端 API 证据。
- [139 官网当前脚本](https://yun.139.com/w/static/js/app.56b4a805.js)：本轮通过只读 HTTP 获取，搜索 `fileSearch`、`/SearchFile` 和 `search-njs`。
- [Box 官方搜索说明源码](https://github.com/box/developer.box.com/blob/main/content/guides/search/2-query-operators.md)。
- [AList 官方文件 API 文档](https://alistgo.com/zh/guide/api/fs)。
- [PikPak 官方 File Search 公告](https://mypikpak.com/ko/blog/file-search)；[公开客户端 Search 实现](https://git.runode.com/SVIP/pikpak-go/src/commit/99b56ba55585/files.go)。
- [Dropbox 官方 search_v2](https://docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/files/search-v-2)：要求 files.metadata.read，不能将网络超时当成缺少 scope。

官网脚本本轮临时只读证据：`/tmp/189-chunk-common.c41232a0.js`、`/tmp/139-real-search-audit.js`；仅公开代码，不含账号数据。

## 后续修复范围

1. 补全 123、Box、天翼、139、PikPak、AList 的通用搜索，处理空间边界、分页、取消和原始父目录身份；上游存在接口不代表可以不经账号验收直接宣称支持。
2. 统一阿里全局搜索与助手搜索能力，避免同来源在两个入口出现不同支持状态。
3. 保留脱敏错误类型及状态码，区分网络、鉴权、权限和响应解析；不能记录凭据、搜索词或文件列表。
4. 用户后续明确：Dropbox 暂不排查网络，仅保证搜索 API 接入正确。已对照官方 search_v2 / search/continue_v2 文档核对 POST 地址、首屏 query/options、后续 cursor、嵌套 metadata 解析及 has_more 分页；现有实现符合这部分契约。2026-11-20 定向运行 tests/cloud-protocols.test.ts 与 tests/m8/global-search.test.ts，16 项通过（mock 协议测试，不代表真实 Dropbox 网络验收）。当前 OAuth 不显式传 scope，不能据此证明实际 token 的授权范围；此次不扩大授权、不重登、不改变用户代理设置。

本轮仅新增检查记录并追加工作区 LESSONS；没有修改业务源码、运行构建或发布。按照用户此前明确要求，暂不提交推送。
