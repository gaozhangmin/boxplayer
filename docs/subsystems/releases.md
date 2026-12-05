# 发布、渠道与更新日志

本文承接原 `AGENTS.md` 的完整相关段落。源码路径以仓库根目录解释；版本、旧机器路径及历史验证仅为当时记录，不能当成当前发行状态。

发布前从实际二进制和渠道核对状态。Apple TestFlight 的官网补录按用户明确指定的版本执行，记录为 `testflight`。

此处继承的 Electron 自动发布授权只在原平台和范围内有效，不授权 Tauri 公开发行或覆盖正式产物。

## CI

`main` 使用 [Tauri QA](../../.github/workflows/tauri-qa.yml) 验证新桌面端。旧 Electron 构建与发布工作流保留在 [`electron` 分支](https://github.com/gaozhangmin/boxplayer/tree/electron/.github/workflows)。GitHub 的手动触发要求工作流存在于默认分支。旧 Electron 流程从 `main` 移除后，原有手动发布入口停用。Tauri 正式产物须采用独立的发布流程。[GitHub 手动触发说明](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)

三端 QA 稀疏检出 `tauri-app/`，用合成应用注册配置调用 Tauri CLI。Windows 使用 LZMA 生成 NSIS 安装程序，和 Linux 一样随包附带 Soia v0.41.0-r20 对应的 libmpv、libsoia_utils 及依赖。Linux 按架构核对上游归档 SHA-256，使用包内成对运行库。Windows 与 Linux 原生窗口测试运行从安装器提取的程序，打开生成的样片并检查视频尺寸和播放进度。macOS 生成包含 libmpv 及其动态库的应用压缩包。工作流核对原生程序和 sidecar，并运行前端、sidecar、Rust、UI 与播放器测试。

发行工作流在上传产物前，从每个最终 NSIS、DEB、RPM、AppImage、DMG 和 macOS 更新归档中验证运行库。检查已暂存的依赖是否都进入包内，再由对应原生架构加载 libmpv 和所需的 Soia 导出符号，确认生成样片的播放时间推进。Universal DMG 另检查双架构切片。恢复既有草稿时同样要求来源工作流的七个构建任务均已通过这一步；来源未执行、跳过或失败均停止。

手动运行发行工作流时，可指定 `verify_only=true` 执行相同的打包和验证。产物只保存在工作流中，GitHub Release 保持原状。

已完成的发行运行中，若六个架构的最终安装包已通过播放检查，可用 `source_run` 恢复 Universal 打包。工作流核对原始运行、提交、版本和六项播放检查，复用原始包并重新合并、签名和验证 Universal DMG。草稿继续指向原始包的源码提交。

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

### Release publication authorization

- On 2026-11-04, the user explicitly authorized automatic public GitHub Releases after the fix is confirmed and relevant tests pass, including the daily BoxPlayer inspection automation. No additional per-release publication confirmation is required within that scope.
- Prepare the release as a draft while builds and checks are pending. Keep electron-builder builds in draft state until the intended platform assets are complete and verified; then the agent may publish the new release and verify its public downloads and update feeds.
- A source change, passing unit tests alone, or a queued build is not proof of the reported fix. Record actual runtime verification and its platform limits; do not publish an unverified fix as complete.
- Do not delete, recreate, demote, overwrite assets on, or otherwise modify an already-public release without a separate explicit request for that exact operation. A rerun targeting a public tag must stop rather than modify that release.
- Determine the next version from the latest **public** release plus one patch version, unless the user explicitly specifies a different version. Do not move an existing public tag to new code.
- Report draft creation and build/test status accurately. Never describe a draft or queued workflow as a published release.

## 正式发布后同步官网更新日志（持久规则）

- 每次任何平台正式发布后，都必须同步 `gaozhangmin/boxplayer-site` 官网更新日志；这属于发布任务的必要步骤，不因本次只发布某一端而跳过。官网模块为 `/changelog/` 与 `/en/changelog/`，顶部导航为“更新日志 / Changelog”。
- 官网分组：Android（手机/平板/TV）、Windows/Linux（桌面端）、Apple（iOS/iPadOS、macOS、tvOS）。Apple 各平台可独立发布，按实际发布的平台标注 targets，不将其他未上线平台一起标记发布。
- 收录起点：Android 与 Apple 从 2.0.0 起；Windows/Linux 从 5.0.38 起。不生成更早历史。版本号、实际发布日期、平台与正式发布证据必须可核对，不能以构建时间冒充发布时间。
- Agent 在准备发布时，根据该正式二进制对应代码 diff 编写简中、繁中、英文三语说明，区分新增、改进、修复；复用该版本已批准/已保存的文案。CI 不调用 AI，不需要 OPENAI_API_KEY。不能把发布之后的 main 或未包含在二进制里的工作区改动写入正式说明。
- “正式发布”必须确认公开可用：Android 官方签名 APK 已发布到正式下载入口；Windows/Linux 稳定版 Release 已公开且有对应下载产物；Apple 已在 App Store 上架。仅 TF 上传/Beta 审核、商店送审、等待开发者发布、草稿 Release、排队或仅构建成功均不更新为已发布。可预存 draft，但不展示为正式记录。
- 定位官网仓库时核对 git remote；本机可有 `boxplayer-site`、`boxplayer-site-release-ci`、`boxplayer-site-changelog` 等工作区，不覆盖其他任务的脏文件。官网数据在 `src/content/changelog/releases.json`，字段与流程见 `docs/changelog.md`。运行 `node scripts/upsert-changelog.mjs <confirmed-release.json>`，按平台/版本/targets 幂等更新，保留其他端记录。
- 完成正式发布后，提交并推送官网这一条版本记录，等待官网部署成功并检查对应公开页面；交付时分别报告客户端发布、官网提交和官网部署状态。不能仅改本地数据就声称官网已更新。如部署或权限受阻，完成可做步骤并明确报告，不能漏掉官网同步。
- 用户说“触发 TF”时，Agent 先根据版本差异生成并保存文案供后续商店流程复用；该动作本身不触发官网正式发布记录。用户说“触发 App Store”时复用指定构建说明，待真正上架再同步官网；审核提交成功不等于上架。
