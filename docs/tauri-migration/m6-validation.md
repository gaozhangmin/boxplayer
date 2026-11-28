# M6 验收记录

日期：2026-11-13。用户授权：完成 M6，原版任务页面、并发调度及各盘上传协议；真实账号检查后置；Electron main 不动；停在 M7 前。

状态：用户约定范围内的 M6 开发、自动/本机合成验收及签名开发包交付完成，停在 M7 前。真实账号继续后置；以下不代表真实云服务、实际 OS 通知/休眠/关机效果或 Windows/Linux 已通过。

## 源码与运行边界

- Tauri：`codex/dev-tauri`，基线 `4f6369e6f74ce06a622ad617068632c226d8465c`，本轮改动尚未提交。
- Electron：`main`，只读上游 `74c257584fad841e455f7ab2f16f177a96007ac7`；工作区清洁，未执行 Electron 构建或发布。
- 原版上传/目录协议：`tauri-app/native/transfers/upstream.json`，40 个映射、253 个原函数体校验。快照与目标 hash 可复验；文件 UI 207 映射 / 23 精确模板 / 2 资产，媒体库 35 / 14 / 4。
- 入口：`drive/nativeTransfers.ts` → `transfer/runtime.rs` → 下载内核，或原生 `boxplayer-transfer-host` → 既有 TS SDK → Rust IO/HTTP。任务 UI 不持有凭据或可恢复会话。
- 没有追加 aria2 运行依赖。沿用原任务 DTO 的兼容字段不等于启动 aria2。

## 实施计划逐项检查

| 项目 | 本轮实现及证据 | 结论范围 |
|---|---|---|
| #20 拖拽上传 | 原生 Drop 授权路径；在当前文件区内转换坐标后复用上传入口；切换来源、只读来源、弹窗及卸载时丢弃过期回调 | 组件/原生接线检查；真实拖拽上传后置 |
| #21 原上传协议 | 12 家原 `StartUpload` 路径分别执行成功 fixture 及源文件变化拒绝；115 秒传/OSS/续传，四家大文件分片，缺回执/重名错误，编译宿主 IPC | 逐盘合成通过；非真实服务通过 |
| #22 下载及并发 | 严格 Range/ETag；无 Range 回退；断网/短长响应/摘要错误；并发上限；暂停/取消；共享及单任务限速；真实子进程退出；过期链接刷新；版本变化不拼接 | 本机 HTTP、文件及进程 fixture 通过 |
| #22 完整入口 | 多选/递归/空目录、媒体库/服务器下载排队、服务器选定版本、Box/Dropbox ZIP；任务保存源身份而非直链；旧任务号不复用 | 自动检查及编译通过；远端 ZIP/服务器后置 |
| #27 后台与系统 | 独立进程生命周期、四任务页 controller、通知/任务栏/防休眠接线、默认关闭的可取消关机、独立设置及 revision 冲突处理 | 设置原生读取/保存通过；OS 实际效果未验收 |

下载 fixture 覆盖校验过的续传、不支持 Range、错误区间、ETag 变化、401/403、断流、暂停中调整线程、不同内容目标冲突、真实退出恢复、未记账尾部截断、原子发布恢复、空文件与未知长度流。未知长度 ZIP 在 EOF 后确定最终长度，暂停后不盲目信任旧归档；没有远端摘要时，只报告本机计算 SHA-256，不声称已与云端摘要匹配。

上传保护覆盖受保护状态分片、失败读取不当作新会话、旧分片回收、源长度/修改时间/本机身份校验、任务分组清理、来源身份、未知请求回执、明确会话过期重建及超大数字 ID。已有 SDK 对冲突选项的各盘差异保留，不声明所有提供商支持完全相同的冲突模式。

## 各盘协议合成证据

| 提供商 | 执行到的原版路径 |
|---|---|
| 阿里网页登录上传 | proof/hash 端口、预上传、PUT、完成回执 |
| 百度 | MD5/预创建、定位上传、multipart、创建文件回执 |
| 123 | 初始化、两个分片、完成回执及分片字节一致 |
| 115 | 秒传；9 MiB OSS 两分片及回调；恢复时跳过已确认第一分片 |
| 夸克 | 原预上传/签名/PUT、ETag、完成回执 |
| 139 | 原根目录与路由 URL/请求函数、SHA-256、分片及完成 |
| 天翼 189 | 原加密参数/签名、初始化/分片地址/PUT/提交 |
| 光鸭 | 资源中心令牌、OSS 内容发送及任务回执 |
| OneDrive | 直传及 251 MiB 合成会话，连续 Content-Range |
| Dropbox | 直传及 151 MiB 合成 start/append/finish 会话 |
| Box | 直传及 51 MiB 合成会话；分片长度/区间/完成、预检冲突 |
| Google Drive | resumable、9 MiB 两分片/308、缺最终文件 ID 拒绝完成 |

上述大文件由合成 IO 产生，不读取用户大文件、不调用真实提供商。每家另有源文件变化拒绝测试。编译宿主用真实 stdin/stdout JSON 帧交互，但 native RPC 回答是合成的；Rust 真实文件/HTTP 测试与此分层组合，不冒充完整真实账号链路。

## 自动验证

- 前端全套：250 文件，2447 项通过。日志 `/tmp/m6-ui-acceptance.log`。
- 原生全套：最终任务编号修正后 **273 通过 / 13 既有忽略 / 0 失败**。日志 `/tmp/m6-task-identity-native-all.log`。
- Bun 原协议及编译宿主：32 通过 / 170 断言。日志 `/tmp/m6-packaged-host-validation.log`。最后补修包中实际已签名 `Contents/MacOS/boxplayer-transfer-host` 另执行 IPC fixture，1 项通过，日志 `/tmp/m6-exact-bundled-host.log`。
- `pnpm --dir tauri-app typecheck`、宿主 typecheck、原文件校验、Vite 打包通过。
- 原生 13 项忽略为既有 live OAuth/代理、OS vault、共享协议外部 fixture 和 mpv/HDR/缩略图运行条件，不计为本轮通过，也没有为 M6 新增跳过。

复验命令（仓库根）：

```sh
pnpm --dir tauri-app typecheck
pnpm --dir tauri-app exec vitest run --configLoader native --maxWorkers 2
pnpm --dir tauri-app build:boxplayer
pnpm --dir tauri-app exec bun test native/transfers/tests
node tauri-app/scripts/verify-electron-files.mjs
node tauri-app/scripts/verify-electron-library.mjs
node tauri-app/scripts/check-transfer-upstream.mjs
# 使用本仓库 .local/cargo、.local/rustup；本机 HTTP fixture 需要监听权限。
cargo test --offline --manifest-path tauri-app/src-tauri/Cargo.toml --lib
```

## macOS 原生与开发包

- Apple Silicon debug app：307.71 MiB；使用既有本机开发签名，未公证、未发布。最后补修构建日志 `/tmp/m6-final-signed-build.log`。`codesign --verify --deep --strict` 通过。
- 最终二进制 SHA-256：主程序 `a4477afc2001d50611168745c68d40c5d5be771fdeaf2e747f8dfc1654753834`；上传宿主 `e033d52a67ac0ba20aba252db95db745350cbb565c76badf59dc7f38caa6bea7`。
- 按完整包路径启动；确认空队列「下载中」原版侧栏、工具栏、筛选与计数正常。AX 包含四任务页及原右键操作；非空行/菜单选择由组件 fixture 验证，未在用户账号制造任务。
- 首次截图仍显示下层来源页，Raise 后明确显示任务弹窗，不将先前截图当作任务页通过证据。
- 原生设置显示下载并发 3 / 线程 4 / 上传并发 3；四项限速 0；通知与防休眠开启、自动关机关闭。保持这些值保存，原生返回「已保存」。未修改账号或媒体库。
- CUA 坐标点击/滚动返回 `noWindowsAvailable`；不能据此声称四页逐一坐标操作或窄窗口均已实屏验证。AX 点击、设置保存和关闭返回已实际完成。
- 补修前通过原生 Quit，观察 `isRunning:false`，随后才替换包；最终通过完整路径重启，观察到主屏幕正常、既有来源仍在；未启动另一套 Electron 或修改其数据。

## 明确后置

1. 12 家真实账号完整上传/下载、服务端限额/签名挑战、真实过期/冲突、回读 hash/长度，以及 Box/Dropbox ZIP 与媒体服务器下载。
2. 实际 OS 通知授权/送达、防休眠断言、自动关机；本次未执行关机，不把开关可见当作 OS 效果通过。
3. Windows/Linux 目标机、打包签名/通知/休眠/关机效果与跨平台性能。
4. 不支持的 PikPak 本机上传、只读网络共享上传、BT/磁力/远程 aria2 不属于 M6 恢复内容。

后置项没有标绿；不启动 M7，不提交/推送/发布。
