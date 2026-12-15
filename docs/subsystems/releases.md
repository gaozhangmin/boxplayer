# 发布、渠道与更新日志



## 桌面统一发布（2026-12-15）

有两种调度方式，使用同一套构建、成品校验和草稿脚本。

- 本机入口使用已登录三个仓库的最新版 gh、Python 3.11+、Node 和 jq。在当前公开仓库 main 执行 `python3 tauri-app/scripts/release-desktop.py v6.0.5`，按版本替换标签。添加 `--verify-only` 仅验证，添加 `--prerelease` 创建预发布草稿。本机要保持在线直到任务汇总完成，临时文件结束后自动清理。它自动传入 `local_driver=true`，网页手动发版不要勾选此项。本机入口无需在公开仓库存储跨仓令牌。
- 网页入口从 `gaozhangmin/boxplayer` 的 main 手动启动 [Tauri Desktop Release](../../.github/workflows/tauri-release.yml)。填写与 tauri.conf.json 一致的版本标签。Windows 和 Linux 仍在 GitHub 托管机打包。两个 macOS 任务在 Ubuntu 上调度，编译、测试、签名、公证、DMG 和更新包的播放检查全部在私仓的自有 Mac 执行。六个目标均验证成功才能创建草稿，正式发布仍需人工操作。

| 架构 | 私仓 | 自有 runner 标签 |
| --- | --- | --- |
| Apple Silicon | gaozhangmin/boxplayer-build | self-hosted, macOS, ARM64, boxplayer-tauri |
| Intel | gaozhangmin/XbyVideoHub | self-hosted, macOS, X64 |

两个私仓的 `desktop-runtime.yml` 调用同一个 [macos-native.yml](../../.github/workflows/macos-native.yml)。只接受所有者从私仓 main 发起的任务，只编译与传入 SHA 一致的公开仓库 main。若等待期间 main 已前移，重新发起。私仓仅传入桌面白名单密钥。网页入口调度使用公开仓库的 `MACOS_BUILD_TOKEN`，由 gaozhangmin 签发，仅给上述两个私仓 Actions 读写权限。签名和公证凭据在两个私仓各自维护，轮换时同步更新。不能用公开仓库默认 GITHUB_TOKEN 调度私仓。单独检查机器时，用 `gh workflow run desktop-runtime.yml -R gaozhangmin/<私仓> --ref main -f source=<公开仓库main完整SHA> -f version=<不带v版本> -f request=<唯一标识> -f preflight=true`。预检不安装依赖、不签名、不公证。完整构建需 Xcode、Homebrew 和可用的登录图形会话。

Windows 和 Linux 的 QA 与发布共用 `tauri-app/scripts/playback-runtimes.json`，恢复压缩包后重新核对 SHA-256。macOS 使用同一个复合操作，按架构、Xcode、SDK、Homebrew 依赖、mpv 构建脚本和补丁计算缓存键，缓存未命中时自动构建。缓存按仓库隔离，公开 QA 与私仓不共享二进制缓存。每次发布验证架构、加载、CoreAudio 属性和实际播放。私仓只回传 DMG、更新包、签名及校验清单。调度端检查唯一请求、工作流、主分支、原生 runner、成品播放步骤、源码、版本、架构、文件集合和 SHA-256。任一失败即停止生成草稿。

## CI

`main` 使用 [Tauri QA](../../.github/workflows/tauri-qa.yml) 验证新桌面端。旧 Electron 构建与发布工作流保留在 [`electron` 分支](https://github.com/gaozhangmin/boxplayer/tree/electron/.github/workflows)。GitHub 的手动触发要求工作流存在于默认分支。旧 Electron 流程从 `main` 移除后，原有手动发布入口停用。Tauri 正式产物须采用独立的发布流程。[GitHub 手动触发说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

三端 QA 稀疏检出 `tauri-app/`，用合成应用注册配置调用 Tauri CLI。Windows 使用 LZMA 生成 NSIS 安装程序，和 Linux 一样随包附带 Soia v0.41.0-r20 对应的 libmpv、libsoia_utils 及依赖。Linux 按架构核对上游归档 SHA-256，使用包内成对运行库。Windows 与 Linux 原生窗口测试运行从安装器提取的程序，打开生成的样片并检查视频尺寸和播放进度。macOS 生成包含 libmpv 及其动态库的应用压缩包。工作流核对原生程序和 sidecar，并运行前端、sidecar、Rust、UI 与播放器测试。

发行工作流在上传产物前，从每个最终 NSIS、DEB、RPM、AppImage、DMG 和 macOS 更新归档中验证运行库。检查已暂存的依赖是否都进入包内。Linux 还逐一核对包内共享库和别名的 ELF 架构，防止系统同名库掩盖随包库错误。对应原生架构加载 libmpv 和所需的 Soia 导出符号，确认生成样片的播放时间推进。macOS 分别提供 Apple Silicon 和 Intel 安装包。恢复既有草稿时同样要求来源工作流的六个构建任务均已通过这一步；来源未执行、跳过或失败均停止。

手动运行发行工作流时，可指定 `verify_only=true` 执行相同的打包和验证。产物只保存在工作流中，GitHub Release 保持原状。

使用 `source_run` 可复用已通过成品播放验证的六个架构安装包。若 macOS ARM64 包来自另一轮构建，用 `arm64_run` 指定来源。工作流核对两轮应用源码一致后生成草稿，草稿指向 `source_run` 的源码提交。

桌面安装包仅携带一份编译后的 Bun 宿主 `boxplayer-host`。媒体获取与传输分别启动独立进程，传输以 `--transfer` 进入上传协议。

Windows NSIS 安装器内置英文和简体中文，启动时可选择语言。整体采用浅冰蓝与纯白无边框窗口（`380u × 236u`）配合自绘视觉图与圆角蓝色主按钮（由 `tauri-app/scripts/generate-windows-installer-assets.py` 生成 24-bit BMP）：默认首页为「极速安装」并附带许可/隐私协议勾选与「自定义安装」入口；自定义安装页支持路径编辑、目录选择弹窗及「同意协议 / 创建桌面快捷方式 / 加入开机自启」选项；进度页、完成页与重装维护页沿用统一浅色视觉并保留 NSIS 进度日志与一键启动；卸载和静默更新沿用固定在 Tauri CLI 2.12.4 的上游模板。模板和素材位于 `tauri-app/src-tauri/installer/`，升级 Tauri CLI 时对照上游 NSIS 模板核对安装、升级和卸载行为。

macOS Dock 与 Finder 使用 `tauri-app/src-tauri/icons/icon.icns`，Tauri 的 macOS 开发运行也从同一 ICNS 加载应用图标。2026-12-02 起母版为同目录的 `icon-macos.png`，1024 × 1024 画布内的圆角底板约占宽高的 79%，四边保留透明留白。更新时由母版生成 16、32、128、256、512 点的 1×、2× PNG，再用 `iconutil -c icns` 生成 ICNS。Windows ICO 与 Linux PNG 单独维护。

Linux deb 使用 `tauri-app/src-tauri/linux/boxplayer.desktop`，通过 `Exec` 的 `%u` 把浏览器交给桌面入口的 OAuth 回调 URL 传给应用。QA 校验安装包中生成的桌面入口。

## 跨会话发布说明

每次用户可感知的改动在提交正文末尾添加一条 `Release-Note` 尾注。类型选 `added`、`changed` 或 `fixed`。例如 `Release-Note: fixed - 恢复桌面首页的服务器播放列表操作`。纯内部变更写 `Release-Note: none`，合并和 squash 时保留原尾注。

发布代理先从 GitHub 核对上一正式版标签和实际候选提交，再运行：

```sh
python3 scripts/tauri-release-notes.py collect --base <上一正式版标签> --source <候选提交>
```

报告列出完整提交范围、各项尾注和缺少尾注的提交。查阅未记录提交、最终源码差异及子模块变动，合并重复项目，删除已回退的变化。将审核后的三语说明写入 `release-notes/tauri-<标签>.json`，字段包含 `tag`、`base_tag`、`base_commit`、`diff_sha256` 和 `notes`。`notes` 用 `zh-Hans`、`zh-Hant`、`en-US` 保存 Markdown。先提交源码再采集范围，最后提交说明文件，源码指纹会忽略这些版本说明文件本身。

Tauri 发布 CI 以 GitHub 上一正式版为基线，验证源码指纹后才开始打包。GitHub Release 草稿和 `latest.json` 复用同一份三语说明，包恢复流程复用原构建所验证的说明。官网发布代理使用同一份审核内容生成官网分组记录。

## 发布通知

GitHub Release 公开时，Discord 和 Telegram 独立发送并记录消息 ID。预发布和稳定版各有回执，同一标签转为稳定版时会发送正式发布通知。CI 自带令牌发布时显式调用通知工作流，每半小时补查发布记录以覆盖漏掉的事件。草稿不会发送。

```sh
gh workflow run tauri-release-announcement.yml --ref main -f tag=<已公开标签> -F verify_only=true
gh workflow run tauri-release-announcement.yml --ref main -f tag=<已公开标签> -F verify_only=false
```

第一条检查说明、产物、频道配置和已有回执。第二条发送缺少回执的频道。提供方明确拒绝的请求可自动重试。超时、取消或回执保存失败会留下未确认状态并使工作流报错，需先核对群消息。确认群内无该消息后，用相同标签及 `-f retry_unconfirmed=discord` 或 `-f retry_unconfirmed=telegram` 重试指定频道。若群内已有消息，使用实际消息 ID 补记对应提交状态（context 为 `tauri-release/<标签>/<频道>` 或 `tauri-prerelease/<标签>/<频道>`）。

## 发布授权

仅在对应渠道明确获授权、产物与验证完成后，将草稿转为公开版本。覆盖或删除既有公开产物需要单独授权。默认版本基于上一公开正式版，用户指定版本优先。源码、排队、草稿及正式公开分别核对。

## 官网更新日志

正式渠道公开可用后，按官网仓库的 `docs/changelog.md`，使用该二进制的已审核三语说明，更新 `src/content/changelog/releases.json` 并读回部署。版本、实际日期、平台和正式发布证据分别核对。测试渠道、送审和草稿保持对应状态。
