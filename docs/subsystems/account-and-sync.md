# 账号与会话

路径按本仓库根目录解释。修改前核对当前源码和调用者；本文不宣称已完成运行验收。

## 职责与源码

- [boxplayerAuth.ts](../../src/utils/boxplayerAuth.ts)：官网登录 code 换取 app session、Supabase 会话与访问 token、订阅读取、设备扫码登录。
- [userdal.ts](../../src/user/userdal.ts)：网盘账号装载与 provider 分流；不等同于官网 Pro 会话。
- [userstore.ts](../../src/user/userstore.ts)：网盘用户状态，检查 provider/account 标识的所有读写者。

## 运行路径与状态

网页登录回调 → exchangeBoxPlayerLoginCode / restoreBoxPlayerAuth → 既有 session 存储 → getBoxPlayerAccessToken → API/订阅读取。设备登录的 pending/scanned 仍是等待，不等于认证失败；退出或取消后不能保存旧轮询结果。

## 失败与兼容边界

官网账号、网盘账号和订阅权限分开追踪。fetchBoxPlayerSubscription 的 invalid_auth_token 分支有会话重试逻辑；改 token 优先级时同时核对 AI、订阅与购买入口，不能只改登录按钮。

网盘容量独立于身份与会话刷新：夸克读取 `/1/clouddrive/member` 的 `total_capacity/use_capacity`，天翼通过当前账号签名请求 `portal/getUserSizeInfo.action` 的 `cloudCapacityInfo`（个人空间）。缺失、无效或失败的容量响应保留上次值并返回失败，身份/会话刷新不得把容量重置为零；不把家庭容量混入个人账号汇总。

夸克身份与容量请求独立执行，身份接口失败不能阻止容量刷新；合并时先身份、后容量，避免较慢的身份响应覆盖新容量。账号刷新将失败结果传回调用者，不能把身份成功当作容量成功。账号弹窗从响应式账号列表读取当前账号容量；底层 `UserTokenMap` 不是响应式对象，不能只依赖其 Pinia getter 的缓存值显示刷新结果。

## 验证与维护

先读 [开发与执行约束](../agent-development.md) 和 [代码标准](../code-standards.md)。验证按本次用户要求及平台限制执行；未运行的测试、构建和真实设备检查要明确标注。契约改变时同步本文，并核对旧调用者。

## BoxPlayer 服务域名

Electron 的网页登录、购买、设备码、订阅和兑换都使用 `https://boxplayer.cc`。发布配置无需提供 `BOXPLAYER_SITE_URL`。搜索、刮削与 BoxPlayer 托管 AI 使用 `https://api.boxplayer.cc`。Supabase 项目、应用回调 scheme 和已保存会话的存储键沿用原协议。

## 会员激活平台

Electron 发送运行时平台 darwin、win32 或 linux；旧版 Supabase 登录由服务端按会话标识绑定。 官网按购买时间保留历史权益。新购 Android 和 App Store 方案按设备筛选；官网全平台方案可在各端激活。

## 2026-12-03 桌面 Pro 图标

设置的外观区提供琥珀影院、复古唱片、口袋放映机、街机和录像带。选择 Pro 图标时重新核对当前 BoxPlayer 账号的桌面或全平台权益。主进程只加载随包提供的图标，选择保存到本机，启动时可离线恢复。默认图标可随时恢复。macOS 更新运行中的 Dock 图标，Windows 和 Linux 更新主窗口图标，安装包和系统启动器沿用打包图标。

## 2026-12-04 应用图标设置布局

现有 Pro 图标组支持独立折叠；默认图标改为紧凑的默认／恢复默认按钮。图标选中不再绘制边框，勾选和锁标记移动到名称下方。当前 Electron 只有 Pro 图标组，不增加 Tauri 的标准配色目录。图标标识、资源、权益校验及持久化方式保持不变。

vue-tsc 和现有四项 appIcon Vitest 测试通过；未启动独立 Electron 实例，未进行 Windows/Linux 设备验收。未发布。


### 2026-12-04 移除默认图标按钮

Electron 应用图标设置移除“默认／恢复默认”按钮及对应样式，保留 Pro 图标选择、已保存选择和原生默认回退。vue-tsc 通过；未启动独立应用或执行 E2E。 未发布。


### 2026-12-04 Pro 图标按设备有效权益解锁

Pro 图标按当前设备订阅接口返回的 isPro 解锁，购买渠道仅用于套餐展示；选择前仍刷新订阅，不因 Apple 或历史跨平台商品标识二次拒绝。接口继续携带 X-BoxPlayer-Platform，未授权设备仍由服务端拒绝。 未发布。


### 2026-12-04 统一会员显示名称

会员标识统一显示 BoxPlayer Pro，不显示 Apple、Android 或全平台来源；购买方案适用范围、周期及有效权益不变。vue-tsc 及 unifiedProBadge 两项测试通过；未进行 Electron 实机验证。未发布。
