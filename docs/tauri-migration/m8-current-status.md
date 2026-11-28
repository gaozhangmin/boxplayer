# M8 当前状态

2026-11-14 用户授权以 goal 继续下一里程碑：进入 M8，完成后停在 M9 前。M7 的暂停边界已被此授权取代。保留 Electron 原界面/业务，Electron main 只读；真实账号检查继续后置，未提交、推送或发布。

| 范围 | 当前实现 | 待验收/剩余 |
| --- | --- | --- |
| #100/#74 全局搜索、跨网盘、PanHub/TMDB/热搜 | 原页已挂载，原生跨来源搜索、流式通道与取消回归已接入 | 完整Agent入口/实际搜索与转存链路最终审计，真实账号后置 |
| #67 AI 服务商配置 | Vue供应商目录/模型管理、原子配置与冲突重放、Rust Gateway/探测、profile vault隔离已实现并回归 | 空配置目录/内置模型原生已验；真实密钥/账号/切换后请求后置 |
| #68 搜索 Agent | 现有搜索页接原对话/卡片，Pi读工具/批准/取消、Rust会话/审计已接并回归 | 分享/下载实际交接、完整工具/会话恢复及主题原生最终验收 |
| #70/#117 文档 AI | 原Vue面板/Pro提示、PDF worker/本地解析、内容哈希索引/原文引用、Rust深读与恢复已实现并回归 | 主机文件入口、面板与亮暗主题/Pro提示已验；实际模型/引用/停止原生验收未完成 |
| #71 OpenDataLoader | 原双栏工具、Rust受限执行/取消/资源租约、官方解析器四格式集成及原生PDF/缺依赖已验 | WebView到系统已安装解析器的完整成功链、保存对话框/Windows运行尚未验收 |
| #72 Reedy 书籍 AI | 原SQL/CFI/chunker/backend/agent，事务索引/排名融合、防剧透/取消、记忆/技能/指标已实现并回归 | 实际书籍问答/引用定位/停止原生验收未完成，真实模型后置 |
| #73 媒体获取 | 原存储/工作流、原生端口、管理页/通知去重/落地扫描桥接已实现；按用户要求撤下侧栏入口 | 与网盘Agent统一入口后续设计；完整唤醒/搜索/转存/字幕最终审计，真实账号后置 |

当前不宣称 M8 完成。基础检查日志：/tmp/m8-stream-fetch-tests.log、/tmp/m8-initial-native-tests.log；后续检查追加本页，不把类型检查或导入源码等同于原生业务通过。AI 工作台、CLI 安装/执行器不在本阶段范围。

## 2026-11-14 用户更新：cc-switch AI 底座，纯 Vue 界面

用户要求参考本地 `/Users/yunqi/Downloads/cc-switch`，从添加供应商到 Rust AI Gateway 复用；进一步明确 **React 组件不能直接复制接入，界面必须 Vue 重写**。这一要求覆盖本阶段旧 AI 服务商 UI 的保留要求，其他原界面复用边界不变。

当前已实现：

- Vue `ProviderCatalog.vue`：分类计数、名称/域名/别名搜索、原图标、双列卡片、多版本选择、窄窗和亮暗主题变量。`ProviderManager.vue`：原生 vault 配置存储、添加/编辑/移除/选择默认服务商；没有 React runtime 或 TSX。
- 来源数据、纯分类/搜索/排序函数、图标与 Rust 网关源码按 CC Switch 4.0.31 本地源码归档迁入，MIT 许可保留；`verify-cc-switch.mjs` 校验164个来源映射及无React依赖。
- Rust Gateway 编译原协议转换模块：Chat / Responses / Anthropic / Gemini、工具调用、推理、媒体及SSE边界；BoxPlayer host 将统一AI请求路由到所选供应商，密钥从现有vault按请求读取。前台流式取消沿用 intelligence_fetch 生命周期；后台媒体获取同样走原生网关。
- 后台获取进程已接双向原生端口：配置不依赖窗口；原6类提供商执行器由Rust请求注入账号授权及刷新、每次请求前后验证账号身份；巡检配置持久化。原工作流数据和账号身份保持隔离。尚未实测真实账号转存。

实际验证：Vue类型检查和前端构建通过；Vue目录组件2项、本机HTTP网关3项、CC Switch原Rust回归703通过/1原忽略；后一回归首次受系统代理影响，NO_PROXY限定回环后原样通过。后台进程此前29项、Rust进程3项通过，后续集成变更仍需最终重跑。macOS开发包318.64MiB构建/签名完成并通过原生菜单退出旧实例，观察停止后启动明确完整路径；AX实际显示分类、108家分组目录、DeepSeek筛选只剩1家、选择后原生Vue表单预填Anthropic格式/API地址/模型，取消未保存配置。截图工具本次ScreenCaptureKit参数错误，因此没有亮暗像素验收。AX发现版本数插值错误已修正并补回归，待下一包复验。

仍未完成：账号登录型供应商授权/刷新/移除及网关身份绑定、原生供应商连接与模型列表检查、已有配置迁移兼容、完整媒体获取管理原页/通知/落地扫描、完整文档/搜索Agent/Reedy集成审计和原生验收、最终全量回归。**M8仍active，未到M9，未提交/推送/发布。**

上述版本计数修正后，M8定向前端3文件8测试全部通过（含流式fetch、跨账号搜索与Vue目录），来源校验164/73映射通过。日志`/tmp/m8-frontend-focused.log`。运行包仍为前述318.64MiB，计数文案修正尚未替换进去；其余AX目录/搜索/表单结论对应该包，不夸大为全部M8实屏完成。

## 2026-11-14 追加：供应商独立导航、模型检查及配置兼容

用户进一步要求左侧直接显示“添加供应商”，右侧整页显示目录。已将供应商管理和添加分为设置窗口独立侧栏路由，移除AI/媒体获取偏好内的供应商嵌入；右侧不再受768px设置表单宽度限制，目录独立滚动，常用窗口按卡片实际宽度自动双列。选择供应商后配置表单保持在同一右侧内容区。

供应商模型列表接入CC Switch原`services/model_fetch.rs`（候选地址、兼容子路径、模型响应解析保留；Rust HTTP/日志宿主适配，JSON限制2MiB）。已加入草稿连接测试、取消和晚到结果丢弃，错误不返回供应商原始正文/Key。既有provider:记录及旧默认模型可投影到管理列表，只有用户保存/选择才转换为新网关配置；多窗口冲突重新读取文档并重放操作，供应商和默认设置一次保存。账号登录型供应商仍未完成授权，当前明确禁止未授权记录保存，不冒充已支持OAuth。

验证：设置导航/目录/配置/搜索/流式等17项前端回归通过，另1项探测取消回归通过；Rust网关及模型探测6项、本次迁入原模型列表32项通过。类型检查、来源校验165映射及318.97MiB签名开发包构建通过。原生菜单退出、观察isRunning=false后，从明确路径启动最新包；实屏浅色右侧双列供应商目录、侧栏添加供应商、版本数正确。前一导航修正版还查看暗色目录截图，主题随后恢复原浅色。未保存合成供应商、未操作用户账号、未提交/推送/发布。日志：`/tmp/m8-provider-routes-tests.log`、`/tmp/m8-provider-cancel-tests.log`、`/tmp/m8-provider-probe-tests.log`、`/tmp/m8-original-model-fetch-tests.log`、`/tmp/m8-provider-grid-build.log`。

M8仍active：OAuth授权/刷新/移除及绑定、媒体获取完整管理/通知/落地扫描、文档/搜索Agent/Reedy端到端和最终全量验收仍需继续，未进入M9。

## 2026-11-14 追加：xAI 原生设备码授权（真实账号后置）

已接入纯Vue授权账号选择/登录/取消/移除面板，Rust复用CC Switch原xAI设备码与刷新管理器。令牌留在原生加密vault，配置只保存账号绑定；关窗取消其授权会话，账号移除取消在途Gateway请求。完整类型校验防止损坏账号存储被误报为空列表。CC Switch原xAI Responses清理、命名空间工具转换/恢复和整数参数规范化编入统一Gateway，仅官方xAI Responses源启用。

验证：Vue授权与配置6项、原生账号生命周期4项、vault marker存储2项、原xAI及兼容模块60项、Gateway/模型探测7项通过，Vue类型检查通过。Gateway首次沙箱运行无法监听本地端口，申请回环fixture运行后原样通过；真实上游未测试。来源生成器已覆盖本次授权适配与DTO提取，167个映射校验通过。日志：`/tmp/m8-xai-ui-tests.log`、`/tmp/m8-auth-typed-store-tests.log`、`/tmp/m8-auth-storage-tests.log`、`/tmp/m8-xai-compat-tests.log`、`/tmp/m8-xai-gateway-tests.log`、`/tmp/m8-xai-final-types.log`。新开发包构建/运行结果待下方追加；当前不能宣称xAI真实登录通过。其他OAuth及完整M8剩余项仍需继续。

原生补验收：`/tmp/m8-xai-native-build.log` 的320.33MiB签名开发包构建完成。通过应用菜单退出并观察isRunning=false后启动明确完整bundle路径，实际截图核验左侧“添加供应商”、右侧全页搜索/分类/双列目录；选择xAI显示原生账号选择和登录入口，未授权时模型探测/保存禁用。未发起真实设备码请求，未修改用户账号/AI配置，已返回供应商目录。当前光标/主题仍为原浅色设置。M8继续active，未提交/推送/发布。

## 2026-11-14 追加：Copilot 原生授权与模型路由

已迁入CC Switch原Copilot授权管理器/模型路由及原测试fixture，Vue账号面板增加GitHub官方设备码入口；存储适配独立vault，登录提交与取消共享提交锁，持久化失败回滚内存，移除账号取消未完成登录及在途Gateway。模型列表按账号实际能力读取；推理请求按本次请求模型采用原路由解析出的Chat/Responses协议与端点，使用原Copilot请求身份头。未授权草稿仍禁用保存/探测。生产清空凭据保留对应store版本，避免不同供应商格式相互混用。

测试：`/tmp/m8-copilot-final-tests.log`中67项通过（原Copilot授权与模型路由、适配回滚/取消/损坏存储、服务归属/来源限制、回环HTTP网关请求路径和身份头）；Vue授权4项及类型检查通过（`/tmp/m8-copilot-ui-tests.log`、`/tmp/m8-copilot-types.log`）。169来源映射校验通过。首次迁入漏测试fixture及测试模块路径多一层已修正，并记录根LESSONS。真实GitHub登录/刷新/订阅模型推理未执行，GHES自定义域名登录UI仍待迁移；Codex/Claude授权及M8其余业务继续active。开发包结果待下方追加，未提交/推送/发布。

原生补验收：`/tmp/m8-copilot-native-build.log`的321.53MiB签名开发包构建完成。菜单退出并观察isRunning=false后启动完整bundle路径；实际AX和截图检查GitHub Copilot表单、官方API地址、“使用GitHub账号登录”按钮及无授权时保存/探测禁用。未点击真实登录、未产生设备码、未保存测试供应商或修改用户账号；已返回完整供应商目录。其他账号/真实网络业务不由本次表单验收证明。M8仍active。

## 2026-11-14 追加：Codex原生授权与专用后端

已接入ChatGPT设备码及原PKCE浏览器回调登录、原账号代际/刷新/移除逻辑；BoxPlayer宿主仅提供窗口会话归属、取消提交门和独立vault。原模块对外部Codex CLI auth/config/模型文件的同步端口被明确隔离，不读写安装中的Codex数据，纯ID token身份解析原样提取。Vue重写授权入口，浏览器模式不显示虚构设备码。

专用Gateway接workspace/originator/version身份头、官方Responses路径，抽取复用原Codex请求约束；上游强制SSE，客户端非流式时汇总完整终态，缺失终态报错；保留文本与工具调用。专用模型服务迁入原端点、版本参数、身份头和模型解析，补2MiB有界读取。Embedding不支持时明确报错。

验证：原Codex授权56项通过（首次沙箱无法监听回环端口，申请后原样复跑）；完整本轮Codex相关392项通过，覆盖PKCE/刷新/模型/协议、宿主归属/损坏存储/来源限制、必需请求字段及非流式汇总/截断错误；Vue授权5项、类型检查、174来源映射通过。日志：`/tmp/m8-codex-original-tests.log`、`/tmp/m8-codex-integration-tests.log`、`/tmp/m8-codex-ui-tests.log`、`/tmp/m8-codex-types.log`。一次Rust浮点fixture语法错误已修正并记录根LESSONS。开发包构建/实屏结果待下方追加，真实账号登录/刷新/推理仍未执行。Claude官方能力、GHES入口与M8其他业务仍需继续，未提交/推送/发布。

原生补验收：`/tmp/m8-codex-native-build.log`的323.29MiB签名开发包构建完成；菜单退出旧实例，观察isRunning=false后启动完整bundle路径。实际AX与截图显示Codex官方API、Responses格式、ChatGPT设备码与浏览器登录两入口、未授权时保存/探测禁用。未发起真实登录或新回调监听，未保存测试配置；最后已返回供应商目录。Claude官方源码进一步核对发现其账号管理依赖外部Claude Code目录/终端切换，不能据此声明已有通用OAuth网关。相关能力与M8其余部分继续审计，goal仍active。

## 2026-11-14 用户调整：去除账号登录目录，统一模型展示与切换

用户明确要求去掉账号登录分类，并明确已添加模型与内置模型的展示/切换位置。供应商目录过滤整个login分组及其卡片，原来源归档不改，已保存供应商不删除。左侧管理入口改为“模型与供应商”，添加供应商仍独立。管理页显示当前模型、内置模型、已添加供应商与模型三部分；内置DeepSeek V4 Pro沿用原模型ID和Pro权限。供应商记录保存已获取/已配置模型ID列表，编辑时保留旧模型；选择模型后点击“使用此模型”原子保存供应商模型与默认AI设置。切回内置清除活动BYOK密钥/虚拟地址，但保留供应商记录与密钥，后续可切回；配置冲突仍重放操作。

12项目录/配置/导航回归及2项模型管理组件回归通过，类型检查通过（`/tmp/m8-model-management-tests.log`、`/tmp/m8-provider-manager-tests.log`、`/tmp/m8-model-management-types.log`）。开发包及实屏结果待追加。与此并行的M8媒体获取任务/巡检/通知原页已按原模板迁入并接原生client，来源校验124映射/27原模板通过；该业务入口尚未完成回归与原生验收，不属于本轮模型界面通过范围。未提交/推送/发布，goal仍active。

原生补验收：`/tmp/m8-model-management-final-build.log`的323.31MiB签名开发包完成，退出并确认旧实例停止后启动完整bundle路径。AX和截图实际核验“模型与供应商”侧栏、当前模型、DeepSeek内置卡片及原Pro门槛、已添加供应商区域；本机无已添加供应商，未注入fixture或修改账号/AI设置。目录显示全部104家与模型厂商/第三方平台/云服务商/本地分类，无账号登录分组及卡片。真实配置切换不在空配置实屏中虚报通过，原子切换由配置测试与组件测试覆盖；最后保留模型管理页。M8继续active。

## 2026-11-14 追加：媒体获取原管理页与原生通知

主侧栏增加获取任务、追剧巡检、获取通知，挂载Electron原三个页面（template原样保留），仅client适配原生sidecar及事件桥；不引入AI工作台。任务查询/取消/重试/清理、巡检查询/结束/执行、通知查询/已读/清理走既有原生白名单。原页面轮询在卸载时退出，原生调度与状态轮询继续独立于WebView。

原生轮询新增系统通知投递：独立SQLite表记录通知ID，首次初始化仅建立历史基线，之后新结果只投递一次，应用重启也不重放；投递先提交记录，OS失败通过主窗口错误事件反馈，在应用内仍可查询完整通知。系统弹窗仅通用结果文案，不包含分享链接或凭据。此处是至多一次投递，不宣称OS可靠送达；未在用户账号上制造获取任务或发送测试系统通知。

3项原页面/native调用回归通过（任务取消、巡检、仅可见通知已读，以及卸载后不再轮询）；3项Rust投递去重/重启/历史基线/无效批次测试通过；类型检查及124映射/27原模板校验通过。日志：`/tmp/m8-acquisition-pages-tests.log`、`/tmp/m8-acquisition-notification-tests.log`、`/tmp/m8-acquisition-effects-types.log`。签名包及原生页面结果待追加。落地扫描、完整资源获取/定时唤醒及其余M8能力继续审计，goal仍active。

原生补验收：`/tmp/m8-acquisition-management-build.log`的323.37MiB签名开发包完成，菜单退出并观察旧实例isRunning=false后启动完整bundle路径。真实AX逐一核验获取任务/追剧巡检/获取通知三个入口、原页文案、空状态及按钮；通知页截图布局正常，没有错误toast。当前无获取任务，未点击执行巡检或创建测试任务，未修改真实账号。获取通知页读空列表不会修改业务记录，未测试OS弹窗送达。M8继续active，未提交/推送/发布。

## 2026-11-14 追加：获取完成后的入库扫描与身份隔离

完成/部分完成任务由主窗口后台桥接到现有M4媒体库目录扫描；扫描源取原任务目标而非前台选中网盘，阿里目标明确编码driveId/fileId，其他提供商沿用原folderId。扫描前后通过sidecar重新读取任务快照并调用原生账号身份校验，仅成功后在原生持久化表写完成标记。失败、取消、任务/目标变化均不写标记，间隔重试；重启后恢复未确认任务，已确认任务不重复扫描。已有扫描忙时等待，卸载后停轮询。当前扫描仍依赖主WebView生命周期，与M4原实现一致；原生任务调度不依赖它。

审计修正：带原生accountIdentity的driveTargetId哈希加入该不可变身份，来源ID重新登录不再覆盖旧任务目标；无身份的既有目标ID保留，不给旧任务自动补新身份。该问题与修正已记根LESSONS。resolveLanding仅返回无凭据的来源/盘/目录DTO，来源替换、任务未完成或任务删除拒绝解析。

验证：12项目标/原生请求端口回归通过，5项扫描桥接回归通过（目标驱动/阿里盘、成功确认与重启跳过、失败/取消重试、账号/目标变化、忙与重入、非终态过滤）；前端及sidecar类型检查、73来源映射校验通过。日志：`/tmp/m8-landing-native-target-tests.log`、`/tmp/m8-landing-scan-tests.log`、`/tmp/m8-landing-final-types.log`、`/tmp/m8-landing-sidecar-types.log`。完整进程/sidecar回归、签名包及原生启动结果待追加；真实获取落地扫描仍未验收，M8继续active。

补验证：完整sidecar32项和原生进程3项通过（`/tmp/m8-landing-sidecar-tests.log`、`/tmp/m8-landing-process-tests.log`），包含隔离临时目录、进程重启和不存在任务的入库位置拒绝。`/tmp/m8-landing-scan-build.log`的323.39MiB签名开发包构建完成，旧实例菜单退出并确认isRunning=false后从完整bundle路径启动；实际主库与获取任务空状态正常、无错误toast。没有真实完成任务，未触发云盘扫描或修改用户来源；不能把本次空状态启动当作真实落地入库通过。M8继续active，未提交/推送/发布。

## 2026-11-14 追加：后台内置AI与旧配置兼容

修正后台runtime遗漏boxplayer-cloud、旧命名供应商未填baseUrl被当作未配置的问题。runtime_model统一向sidecar提供虚拟原生网关及占位Key，不复制真实模型密钥；Rust从vault解析当前供应商，旧OpenAI兼容与Ollama沿用既有默认地址。内置AI在原生绑定BoxPlayer账号，复用subscription刷新逻辑并验证Pro，再向固定AI地址注入Bearer；请求/刷新/流式响应前后检查账号身份，移除或更换时拒绝接收结果；上游失败仅向客户端返回通用错误。

选择内置模型时保存apiAICloudAccountId，前后台一致使用该账号；账号移除不回退到其他账号。旧配置未绑定且只有一个BoxPlayer账号时沿用，多个账号时要求重新选择确认。模型页显示账号名称，切换全局账号不会静默更换已绑定模型账号。账号列表读取与UI展示不代表真实Pro/模型服务已验收。

验证：4项内置原生账号/请求体/回环HTTP注入与脱敏/换号拦截、11项网关回归（含旧配置与运行时占位密钥）、8项前端账号绑定/模型配置/切换回归通过，类型检查及来源校验通过。日志：`/tmp/m8-cloud-forward-tests.log`、`/tmp/m8-cloud-gateway-regression.log`、`/tmp/m8-cloud-ui-final-tests.log`、`/tmp/m8-cloud-final-types.log`。两处实现/测试错误已记录根LESSONS。签名包/原生启动结果待追加，真实账号登录/会员/模型调用继续后置。

仍需继续：旧AI Gateway的Vercel SDK协议后台适配（不能当作普通OpenAI地址处理）、完整调度/转存/字幕与搜索Agent/文档/Reedy端到端审计及最终回归。没有将本轮内置模型兼容修正当作M8完成，goal仍active，未提交/推送/发布。

原生补验收：`/tmp/m8-cloud-runtime-build.log`的323.46MiB签名开发包完成；退出旧实例并观察isRunning=false后启动完整bundle路径。实际模型管理页显示内置DeepSeek、Pro要求与“尚未登录BoxPlayer账号”，按钮禁用；当前无BoxPlayer登录账号和供应商，未注入fixture、未选择模型、未发送真实会员或模型请求。原生启动正常，无错误toast。此处只证明界面与空配置启动，真实账号刷新/Pro/推理仍后置，M8继续active。

## 2026-11-14 追加：Vercel AI Gateway SDK 原协议兼容

旧 ai-gateway 和迁移后的 vercel_gateway 配置使用已安装的原 Vercel V3 SDK，覆盖图书问答、Agent provider 和后台媒体获取模型工厂。前台虚拟原生 fetch 与后台 modelHttp 保留原方法、模型协议头、prompt/tool 请求体和响应/SSE；Rust 固定官方服务地址、从 vault 注入真实 Key，不把占位密钥或 Cookie 转发给上游。旧配置投影与切换保留协议标识，只有用户明确选择/保存才迁入；前台格式选项明确为 Vercel AI Gateway SDK。

草稿获取模型走 V3 /config，校验 v3 specification 并仅提供文本/embedding模型；草稿连接测试使用 V3 prompt 请求和 content 响应，不落库、不误发 /chat/completions。取消沿用窗口/请求归属控制；非官方地址拒绝，错误正文脱敏。原 SDK 模型及流事件仍由 SDK 解释。

验证：5项Rust协议/本地HTTP/SSE/草稿模型与连接/脱敏测试通过；9项目录/模型管理/旧配置迁移切换测试通过；完整sidecar33项通过，其中实际SDK generate/stream/embed/迁移配置工厂均通过；前端及sidecar类型检查通过。来源校验73/124/174映射与27原模板通过，仅更新已审阅 resources.ts 的适配记录。日志：/tmp/m8-vercel-native-final-tests.log、/tmp/m8-vercel-ui-tests.log、/tmp/m8-vercel-full-sidecar-tests.log、/tmp/m8-vercel-front-final-types.log、/tmp/m8-vercel-sidecar-final-types.log。两处sidecar类型错误已修复并记录根LESSONS。

签名包构建与实屏检查进行中；未使用真实 Vercel Key 或调用真实模型服务。M8继续active，完整调度/转存/字幕、全局搜索Agent、文档/Reedy端到端审计仍待完成。未提交/推送/发布。

原生补验收：/tmp/m8-vercel-native-build.log 的323.59MiB签名开发包构建完成，旧实例菜单退出并观察isRunning=false后从完整bundle路径启动。实际AX确认添加目录为104家、无账号登录分类/卡片；模型与供应商页截图显示当前模型、内置DeepSeek Pro要求与已添加区域。表单显示模型获取/测试入口，原生下拉控件本次未能稳定选中SDK选项，不能声称该下拉选中实屏通过；协议逻辑由上述SDK/配置/HTTP回归覆盖。未保存任何草稿/测试供应商，未修改账号。完整本轮M8前端31项通过（/tmp/m8-vercel-all-ui-tests.log），类型检查、sidecar33项与Rust5项通过。当前设置窗口保留模型管理页。M8仍active，真实账号与其余业务审计继续后置/待完成，不把本次界面验收当作整个M8完成。

## 2026-11-14 用户反馈修正：详情页、设置行与应用账号入口

用户三张实屏指出原组件宿主未对齐。LibraryWorkspace补原#xbybody祖先，激活MediaDetail原cinematic布局和原浅色分支；详情激活时通知主宿主隐藏重复WindowBar并取消外层padding，返回/卸载恢复。原详情组件及14个声明原模板均未修改。SettingAPI原组件外加IntelligencePreferences局部宿主，按Electron settings-reference的卡片/行结构补齐间距、边框、折行、控件尺寸与亮暗变量，供应商独立页面不受影响。主侧栏底部账号按钮直接打开原BoxPlayerAccount，专用于BoxPlayer登录/退出；不再挂载聚合网盘AccountManager。网盘来源保留在Files入口，不移除账号记录。

验证：40项前端回归通过，含底部账号只挂载BoxPlayerAccount并保留原网盘账号数据；首次新增测试providerId字面量类型错误已修正，最终构建内类型检查及Vite通过。35项library来源映射、14原模板、4资产校验通过。/tmp/m8-ui-alignment-build.log的323.59MiB签名包已退出旧实例、确认isRunning=false后从完整bundle路径启动。真实AX及截图验证同一Test Jellyfin AV1 HDR10条目详情亮/暗两态：原双栏内容、隐藏海报和单标题栏；AI偏好亮/暗两态卡片、开关及说明换行正常；账号按钮实际仅显示BoxPlayer登录，没有网盘账号列表。未登录/退出账号、未改动AI/获取配置；主题验收后恢复浅色且观察已保存。真实会员/账号流仍后置。

本轮开始审计Reedy发现当前JSON集合存储和简单词频融合尚未达到原SQLite FTS5/BM25/RRF与事务契约。已提取原migrations.ts的schema到assets/reedy-schema.sql供后续移植，尚未接入运行；不能把当前设置文案或基础单元测试当成完整Reedy通过。M8继续active，未提交/推送/发布。

## 2026-11-14 追加：Reedy原数据库行为与原子索引替换

按Electron ReedyDb.ts逐项移植到Rust reedy_db.rs，原REEDY_DB_SCHEMA SQL直接提取并校验：分块、向量、meta、记忆/记忆向量、技能和指标独立表，FTS5 unicode61/BM25与cosine各取topK×3后按K=60进行RRF；返回原独立vectorRank/ftsRank、CFI/章节/分块DTO。关键词空、向量维数不符不制造语义命中；提供position_index边界过滤，阅读器实际位置映射仍需审计。记忆沿用scope隔离、稳定ID更新、向量距离与recency评分，指标导出原ts/event/payload等字段。

每次IPC一个SQLite事务，FTS重建、跨书分块批次、记忆与向量、清空/擦除共同提交或回滚；数据库操作放spawn_blocking。首次请求把旧reedy_* JSON记录在同一事务内迁入，成功才写标记，JSON备份保留；损坏/缺失引用返回错误并回滚，修复后可重试，不静默丢数据。wipe清除旧备份并推进全局代际，避免重启恢复已擦除记录。

前端保留原chunker/provider：先取原生版本，在内存组装分块和向量；新replace-index一次提交meta/chunks/embeddings/FTS。取消向下传embedMany，取消后不提交；普通embedding失败清掉全部局部向量，统一提交关键词索引。索引版本和全局擦除代际检查拦截另一个窗口清空或更新后晚到提交。新索引构建期间保留上一份可用索引，进度仍由原页面展示；崩溃不留下半份新索引。

验证：8项原生回归通过，覆盖独立排名/RRF、FTS/无向量/边界、晚批次触发SQL错误回滚、原子替换/清空和wipe后的冲突、记忆向量更新/回滚/外键级联、JSON迁移失败重试/重启/技能保留、8并发连接无丢写及原指标DTO。5项前端回归通过，真实chunker分章节/引用字段、整体提交、embedding取消不提交、失败关键词回退、版本冲突不覆盖、空提取清旧数据；类型检查通过。13项Reedy来源映射及原SQL提取校验通过（scripts/verify-reedy-upstream.mjs）。日志：/tmp/m8-reedy-sql-final-tests.log、/tmp/m8-reedy-index-tests.log、/tmp/m8-reedy-index-types.log。

签名包与原生启动进行中；未访问用户书籍数据库索引或写测试记录，所有数据库测试用临时目录。审计确认阅读器Agent尚未传入检索防剧透边界、提取的纯文本引用尚需核对真实CFI定位/取消UI，仍需继续，不把这些数据库fixture当作完整书籍AI实屏通过。原intelligence来源清单另有5个前序适配hash未同步（Cloud账号绑定/Vercel/GlobalSearch），本轮只更新已审阅Reedy映射，不批量确认其余差异。M8仍active，未提交/推送/发布。

原生补验收：最终数量/维数核对修正后8项原生回归再次通过；/tmp/m8-reedy-sql-final-build.log的323.99MiB签名包构建完成（含类型检查和Vite），退出旧实例并观察isRunning=false后从完整bundle路径启动。真实图书入口正常显示14个既有文件/8个作品及阅读进度，没有错误toast。未打开具体书籍、未构建用户索引或发送真实模型请求；本次仅原生集成启动，不代表AI问答/引用定位通过。数据库自动验收仍限定隔离临时目录；索引替换还校验实际行数、向量维数和元数据一致。原引用/防剧透链路待下轮继续，M8 active。

## 2026-11-14 追加：阅读器提取、CFI引用、可信阅读边界与取消

ReaderKit.getChapterDoc的异步结果/section.createDocument或load已接入，保留所有章节Document交给原chunker；加载章节之间和fetch支持取消。原CFI类与6个DOM/比较声明从既有ReaderKit原样提取，不引入另一种引用算法；来源及提取文本逐声明校验。DOM分块保留原窗口/重叠策略，start/end字段改为真实CFI，end明确落在前一文本节点。新增:cfi-v2索引命名空间要求旧偏移索引重建，旧索引不删除。

阅读器显式索引补上Reedy分支，沿用前轮原子replace-index。Agent内容检索由应用当前位置（章节、CFI或可定位段落）计算最大已读chunk.position_index，semantic/关键词/失败回退均传相同边界；位置无法定位只允许已完成前章，完全无已读块时不发模型内容问答而明确提示，不用无界检索或整章fallback绕过。当前边界是完整已读块，当前位置尚未完成的块暂不检索；不是精确逐字可见区跟踪。

原CitationCard挂到原聊天消息，保存sectionIndex/CFI/章节/引文，加载历史时保留，点击走既有goToPosition章节+CFI接口。该UI入口和存储接线不是实屏跳转通过。请求准备、章节读取、索引、Agent embedding、SDK/cloud流均接AbortSignal；会话/模式切换、读窗清理时取消并拒绝晚到token/引用/错误。原“发送中停止图标”改为真正可点击停止，显式索引有取消入口。

验证：52项前端回归通过（含本轮12项chunker/原CFI起点解析/排序、异步全章节、边界、Agent回退与取消、引用历史及SDK停止，以及既有M7选择/分页）；再补章节读取取消4项通过，新增其中1项，非两批简单相加。Vue类型检查通过。14项Reedy来源与原算法提取、124媒体映射/27原模板通过。日志：/tmp/m8-reader-chain-tests.log、/tmp/m8-reader-extract-cancel-tests.log、/tmp/m8-reader-citations-types.log。修正事实已记根LESSONS。

签名构建及原生入口验收进行中。尚未以真实配置发模型问答，引用实际跳转/完整书籍AI对话、技能记忆指标业务接线、文档AI/解析/引用及M8其余审计仍需继续。M8 active，未提交/推送/发布。

原生补验收：/tmp/m8-reader-citations-build.log的323.99MiB签名包完成（含最终类型检查/Vite），菜单退出旧进程并确认isRunning=false后启动完整bundle路径。原图书页正常；取消临时列表选择后双击既有M7 Synthetic Book，独立Reader实际显示EPUB标题、章节、正文、既有高亮和原阅读界面，无错误toast。当前无AI供应商/BoxPlayer Pro配置；AI入口显示Pro标识，未发模型调用。原生工具无法稳定点选隐藏的聊天页签，因此未把索引/停止/引用按钮的运行态和点击跳转标为实屏通过，也未保存合成供应商来绕过该缺口。书籍只限既有合成fixture，未改AI/网盘配置。M8继续active。

## 2026-11-14 追加：阅读技能、记忆与本机指标进入实际聊天回合

原SkillChips挂入BookReaderModal现有聊天页，读取原生enabled技能，选择后由ReedyAgent重新验证技能并应用原instructions及工具白名单；读取所选文本、阅读位置、原段落检索和已检索引用工具可用于原技能流程，伪造CFI的addCitation拒绝。原ReedyChatPanel本身仍是上游未接线占位组件，不用它替换原聊天页面。内容问题若只有位置metadata或没有检索段落，不显示模型的无依据文本，不报告成功。

readerMemory按原MemoryConsolidator阈值6/最多3条/JSON输出/阻止危险key移植，增加严格key校验、异步写入和取消；每6条可用会话检查一次。book/user scope都沿原scopeKey绑定当前书籍，未扩大为跨书全局记忆。记忆放untrustedContext而非系统指令，可选向量查询/写入。生成时记录已读chunk上限，防剧透时未知/后续位置的记忆不进入上下文；回答保存readBound，回到更早位置也过滤较晚或无边界助手历史。新问题取消仍未完成的前轮整合，失败提示且保留已完成回答。

本机指标接实际Agent回合，记录turn/session/book标识、耗时、工具/引用计数、用量与技能ID；不记录正文、选中文本、模型密钥或完整请求。发生指标/记忆存储错误给可恢复提示，不冒充已保存。模型摘要仍使用用户已选择的模型，真实上游调用未验收。

验证：M8前端54项全部通过（新增记忆阈值/校验/上限/取消/损坏输出/边界过滤、技能白名单/引用约束/不信任记忆、无证据不输出、本机指标无正文、历史边界保存）；Vue类型检查通过。15项Reedy映射（含原MemoryConsolidator来源）及原CFI/SQL提取验证通过，124媒体映射/27原模板通过。日志：/tmp/m8-reader-memory-full-tests.log、/tmp/m8-reader-memory-types.log。签名构建/原生启动进行中。

本轮审计新增待修：services/agent/session.ts实际Pi streamFn仍强制openai-completions，Vercel专用SDK并未覆盖该独立通道，旧ai-gateway还会因endpoint为空失败。不能依据前轮普通SDK测试宣称阅读器/搜索Vercel Agent已支持；后续需以真实Pi工具回合fixture验证专用SDK桥。完整阅读器问答/引用/停止实屏、文档AI、全局搜索/媒体获取最终审计仍待完成，M8 active，未提交/推送/发布。

原生补验收：/tmp/m8-reader-memory-build.log的323.99MiB签名开发包构建完成（含类型检查/Vite）；菜单退出旧实例并确认isRunning=false后从完整bundle路径启动，主库/来源/获取入口正常、没有错误toast。未修改真实AI或网盘设置、未执行真实摘要/记忆写入；当前模型未配置，技能/记忆/指标的模型运行态不能按此次启动验收通过。本轮54项为隔离fixture回归，M8继续active。

隔离实屏验收的新增前置：当前SystemVault的OS service固定且entry仅按原始id命名，intelligence.ai-config.v1等固定slot未包含数据目录；仅设置BOXPLAYER_DEV_DATA_DIR还不能证明Keychain命名空间隔离。未启动新profile或写合成配置，避免覆盖既有vault marker。需先核对/修复具兼容性的profile namespace，再安排独立本机模型fixture实屏；现有用户profile保持未修改。

## 2026-11-14 追加：开发目录凭据隔离与实际 Pi/Vercel 通道

SystemVault 使用 canonical payload 目录 SHA-256 命名空间和 scoped AAD，避免固定 AI 配置槽位跨 profile 冲突。旧加密 marker 仅认证本目录 payload，保留原 marker/备份；退出 tombstone 阻止复活，不自动返回无目录归属的旧明文。旧明文及搬移新目录需重登录；WebView 存储隔离不由此证明。7项 Rust vault 回归通过，测试未使用真实 OS keyring（/tmp/m8-vault-profile-tests.log）。

实际 runBoxPlayerAgent/Pi 现按 Vercel 协议走原 SDK V3 单回合桥接，保持 Pi 工具执行/批准、终结工具白名单、usage/cache 语义与取消；SDK不执行工具。旧 ai-gateway 空 endpoint 不再误走OpenAI地址解析。真实 Pi+SDK合成SSE覆盖工具调用→结果→最终回答、托管/旧Gateway、拒绝写操作、终结工具列表、401、流中取消和截断；异常/未闭合流不报告成功。M8及导航17文件71测试、Vue类型检查通过，媒体124映射/27模板及Reedy15映射校验通过。日志：/tmp/m8-profile-final-tests.log、/tmp/m8-profile-final-types.log。

/tmp/m8-profile-vercel-build.log 的324.01MiB签名开发包完成；菜单退出旧实例并观察isRunning=false后从完整bundle路径启动。实屏底部账号入口仅BoxPlayer登录/会员，无网盘账号列表，关闭后恢复主界面正常。未写入合成供应商、未修改真实配置、未发起真实模型或网盘请求。本轮不代表实际阅读器引用/停止、文档AI、完整获取唤醒验收；M8继续active，未提交/推送/发布。

## 2026-11-14 追加：文档原面板、解析/引用/索引与PDF深读

迁入原DocumentAIModal与Pro提示，两个template原样保留，file menus恢复此前M5延后的原文档AI节点；移除旧ai-workspace跳转，主窗直接挂面板，来源窗只交接metadata事件。普通文件能力读取不暴露远程URL/headers，200MiB/800万字符上限，本地PDF worker逐页、DOCX、EPUB spine与TXT/MD解析；支持取消与PDF资源清理。索引ID追加实际SHA-256，重新打开先读内容核对，可复用同内容本机索引/深读记录，内容变更独立索引。引用可打开对应来源解析出的真实原文页/章节，摘要不匹配明确要求重分析；包含后加入来源。

索引私有组装后一次replaceIndex事务落盘，version冲突/失败/取消保留旧索引；embedding校验与完整关键词降级。单/多来源问答与20页深读使用真实Pi Agent，携带取消、无证据不输出、属性/文本转义。阅读任务Rust迁入原SQL和DTO、事务回滚、重启暂停、保留完成单元/页码引用、拒绝越页/取消后结果；文档审计进入native metrics，记录来源/状态但不含正文/Key。原文显示为真实解析文本，非完整PDF视觉阅读器；OpenDataLoader仍待实现。原书籍Markdown手写HTML拼接改用原HTML-disabled MarkdownIt，新增HTML/code/javascript链接回归。

当前验证：全量前端306文件2665通过/7真实文件依赖用例跳过（/tmp/m8-document-full-tests.log）；随后文档面板/host/取消/内容摘要/Pro边界等定向新增后，M8+导航23文件97通过（/tmp/m8-document-final-tests.log），最新文档脚本改动待下方最终追加；Rust深读2测试通过（/tmp/m8-document-reading-native-tests.log），类型检查通过。来源校验：文档11映射/2原template/原SQL、媒体124/27、Reedy15、文件207映射/21原template/2assets。开发包构建进行中，原生UI结果后续追加。真实账号、真实模型、实际深读/问答仍不标通过，M8 active，未提交/推送/发布。

## 2026-11-14 用户调整：移除侧边栏媒体获取

用户明确“媒体获取放在侧边栏是不对的，先移除，等后面和网盘Agent放一起”。MainSidebarNav删除媒体获取分组及获取任务/追剧巡检/获取通知三个入口；保留业务页面、原生任务/通知/调度及已有数据，不在其他位置新增入口，待网盘Agent统一设计。导航回归回到主屏幕/媒体库/文件三组，并断言三个获取入口不出现。此前已完成的获取管理实屏记录仅代表旧入口，不作为当前产品导航。

文档324.23MiB开发包已菜单退出旧实例并观察isRunning=false后从明确bundle路径启动。原生本地m7目录可见sample PDF/EPUB/TXT等；该目录当前走另一个原生媒体卡片菜单，右键PDF仅出现通用媒体项，尚未显示此次恢复的原文件管理器文档菜单。故文档面板/Pro提示/亮暗原生验收不能按此次启动标通过；该独立入口仍待补接。用户随后切到阿里根目录，保留该状态。未使用真实模型、未进行文件写入或修改账号。

移除入口原生验收：/tmp/m8-remove-acquisition-sidebar-build.log 的324.23MiB签名开发包构建完成。按菜单退出旧实例、观察isRunning=false，再从完整bundle路径启动；实际AX确认主屏幕/媒体库/文件三组之间不再有媒体获取、获取任务、追剧巡检或获取通知。13项回归与类型检查通过（/tmp/m8-remove-acquisition-sidebar-tests.log、/tmp/m8-remove-acquisition-sidebar-types.log），来源校验35映射/14原template/4assets通过。获取任务/后台/数据未删除，后续入口与网盘Agent一起设计。M8整体仍active，未提交/推送/发布。

## 2026-11-14 继续：主机文件卡片文档入口

本机m7列表实际使用TauriDirectoryController→MediaPanRight，与先前恢复的原网盘文件菜单是两条调用链。本轮为支持格式的非目录卡片添加“AI分析”，controller将已授权sourceId与本地解码后的fileId交给现有文档面板，携带同目录文档候选；在ensureBrowserMedia前返回，不制造视频库记录。2项新增测试覆盖真实卡片菜单→controller→面板交接和非文档隐藏，M8/导航25文件102通过、类型检查、文件207来源校验通过（/tmp/m8-native-document-entry-tests.log、/tmp/m8-native-document-entry-final-tests.log、/tmp/m8-native-document-entry-types.log）。签名包构建进行中，原生结果待追加。媒体获取侧栏继续移除，不新增替代入口。

OpenDataLoader补审：Electron原handleOpenDataLoaderConvertPdf拼出clouddrive-cli的docs convert，但当前配套core/commands.mjs没有docs/convert实现，不可复制该空链路冒充功能。已核对[官方Python/CLI用法](https://opendataloader.org/docs/quick-start-python)，受限调用应定位固定opendataloader-pdf程序，使用原JSON/HTML/Markdown/text输出语义；当前本机未找到该程序，尚未安装/运行外部程序，缺依赖/取消/输出边界与实际工具界面继续待实现。不将PDF.js回归当作#71通过。

主机文档入口原生补验收：/tmp/m8-native-document-entry-build.log 的324.23MiB签名开发包完成，旧实例菜单退出且isRunning=false后从完整bundle路径启动。滚动到实际可见的sample.pdf后右键显示“用AI分析”，点击打开原版Pro提示；仅关闭提示后原文档面板显示sample.pdf、四个快捷提问、来源/输入框、禁用发送及正确Pro说明。又以sample.txt查看深色面板截图，卡片/文字/输入框对比正常；之后将设置恢复原浅色并返回m7文件页。非Pro门槛在本地文件读取/索引之前，不调用真实模型、不绕过权限，也未改变账号或保存供应商。媒体获取侧栏仍无独立入口。此处仅证明真实入口和布局/权限，不证明实际引用跳转、生成/停止或真实索引；对应服务仍由fixture回归覆盖，M8继续active。

## 2026-11-14 继续：原 PDF 双栏工具与受限 OpenDataLoader 执行

已迁入 RssPdfTools 原 template/styles 和 PdfViewPanel 原格式标签/布局；HTML 唯一模板替换为无脚本 sandbox iframe，惰性 DOM 清理导航、事件、表单及网络资源，CSP 限制外连。主机 PDF 文件菜单与原文件管理器均接 PDF 工具，不经视频入库；本地工具不受文档 AI Pro 门槛影响。

Rust pdf_tools 提供固定程序查找、原生选择 PDF 的不透明持久授权、已有 owner-bound media capability 输入、四格式转换/保存/取消。输入上限200MiB，输出合计16MiB/32文件/4层目录，拒绝 symlink/无效JSON/空产物；本机有界复制、远程仅已授权网关，取消/超时终止 Unix 进程组。Windows Job Object 源码已接入，但未在 Windows 编译/运行。临时产物复用媒体 lease，保存对话框期间持有 lease；缓存/切换/移除/关窗清理，关窗取消任务，迟到结果不覆盖当前文件。生产仅查找固定已安装 opendataloader-pdf，不提供安装器、任意路径或 shell 执行。

验证：Rust PDF9项、媒体资源2项、完整前端309文件2680通过/7跳过，之后菜单/文档26文件113通过；本机原生实屏发现 loading 重建画布后未重绘，补 loading/canvasRef 依赖及真正 render 调用回归，PDF11项和类型检查通过。日志：/tmp/m8-pdf-tools-native-tests.log、/tmp/m8-pdf-tools-assets-tests.log、/tmp/m8-pdf-tools-full-ui-tests.log、/tmp/m8-pdf-tools-final-ui-tests.log、/tmp/m8-pdf-tools-canvas-tests.log、/tmp/m8-pdf-tools-canvas-types.log。

官方 OpenDataLoader 2.5.22 npm 归档完整下载并核验 registry SHA512，独立忽略目录 .local/pdf-tools 保存官方 JAR/Apache-2.0 license，复用现有 Java；没有系统安装、修改 PATH 或用户配置。显式 ignored 集成测试使用同一 Rust run/collect 和公共 sample.pdf，实际返回 JSON一页及四格式中的“BoxPlayer M7 PDF fixture”，1项通过（/tmp/m8-pdf-tools-official-native.log）。该测试专用 launcher 不进入生产查找或 bundle；不能据此宣称用户系统已有解析器或已完成 WebView→官方解析器全链路。

/tmp/m8-pdf-tools-missing-build.log 的325.09MiB签名开发包已菜单退出旧实例并观察isRunning=false后运行。sample.pdf右键实际显示PDF工具，打开原双栏、格式标签与持久缺依赖提示；该轮画布空白已发现并修复，修复版重建/实屏结果待追加。未使用真实账号或模型、未修改系统依赖、未提交/推送/发布。媒体获取保持无侧栏独立入口；完整M8继续active。

来源审计：文档14映射/3原template与原SQL已校验；媒体总校验存在并行音乐线程的 source/target 漂移，本轮不刷新或覆盖其代码/哈希，不能声明整体媒体校验通过。PDF工具的本机官方解析和UI缺依赖是分别验证的边界。

修复版原生补验收：/tmp/m8-pdf-tools-canvas-build.log 的325.09MiB签名包已菜单退出旧实例、观察isRunning=false并按完整bundle路径启动。可见sample.pdf卡片菜单打开PDF工具，左栏实际绘制“BoxPlayer M7 PDF fixture”，右栏仍正确为空JSON并保留系统缺依赖提示；不伪造转换产物。未更改账号/系统依赖/AI设置，M8继续active。

## 2026-11-14 继续：搜索页接入原网盘 Agent 对话

进一步实际调用链审计确认：前几轮仅迁入Pi基础服务，没有迁入AISearchAgent/useAISearchChat；PageGlobalSearch的介绍文案不能当作Agent入口通过。现GlobalSearchWorkspace在现有搜索页内提供搜索/网盘Agent切换，不增加主侧栏分组或AI工作台控制器；AISearchAgent复用原对话布局及原卡片，剔除D3空间分析/文件整理快捷按钮。原卡片19个template保持一致；DriveSelectorCard以账号+drive组合键修复同账号多盘误选。

当前工具链：真实Pi调用网盘范围选择→跨来源搜索/公开PanHub→原电影检索投影，支持读取现有获取任务/追更/通知、本机偏好记忆（明确指令+确认）。调用中的账号代际/取消/页面销毁拒绝旧结果，错误不转成成功空列表。搜索实现原先对不支持search的来源返回空数组，现明确能力错误。单账户多盘也必须选择，用户选择的账号/drive/platform须重新核对当前来源。

搜索对话改为Rust SQLite存储（search_agent_store.rs），仅main窗口可访问；序列化版本检查拒绝覆盖其他会话、存储失败停止模型调用；40对话/每对话50消息/1MiB/深度等有界。原审计的compact统计语义迁到原生run/evidence表，run/session归属、工具事件去重与终态约束；不保存原prompt或任意工具结果到审计，历史做凭据字段/签名链接脱敏。不引入D8工作流账本、CLI执行器或计划审批。

当前仍是进行中的迁移：分享导入/下载的实际确认与文件浏览器交接、对话旧状态恢复/完整原生工具和主题验收需继续；不会把这一读工具阶段当成#68完成。媒体获取仍无独立主侧栏入口，其统一管理位置遵循用户“后面与网盘Agent一起”的决定。

验证：真实Pi+Vercel合成SSE驱动工具回合，搜索结果卡片/原生审计历史、等待多账号选择、同账号双盘独立选择、账号变化丢弃旧结果、存储冲突阻断、取消迟到结果等6项；连同已有Vercel7项和全局搜索4项，17通过（/tmp/m8-search-agent-final-tests.log）。Rust原生历史脱敏/重开/版本冲突/无效快照回滚、审计去重/跨session/取消终态2通过（/tmp/m8-search-agent-store-final.log）；类型检查通过（/tmp/m8-search-agent-types.log）。24来源映射/19原卡片template校验通过。325.26MiB签名开发包完成（/tmp/m8-search-agent-native-build.log），原生入口验收进行中。

原生补验收：325.26MiB首包显示搜索/网盘Agent切换、原聊天空状态、历史栏、快捷问题；未配置模型时输入/发送禁用，没有发起真实模型/网盘请求。浅色截图发现原#xbybody主题选择器在当前宿主失效，已改为实际global-search-host并跟随主题文本变量，重新签名构建（/tmp/m8-search-agent-theme-build.log）。菜单退出旧实例、观察isRunning=false后从完整bundle路径运行；浅色/深色原生截图与AX均核验通过，最后在通用设置恢复原浅色并返回Agent页面。未写入合成供应商/密钥，也没有发送合成聊天到真实模型。

最新完整前端311文件通过、2文件跳过，2691测试通过/7跳过（/tmp/m8-search-agent-full-ui-tests.log）；类型/构建包含本轮主题修正。现有媒体总来源校验仍因并行音乐改动漂移，未刷新其hash或覆盖其实现。M8继续active；实际分享导入/下载的目标选择交接、运行中会话重启恢复、完整原生工具业务仍需继续，不能依据当前只读Agent与空配置入口宣布#68或M8完成。获取侧栏保持移除，未提交/推送/发布。

## 2026-11-15 用户纠正：媒体获取以指定 mediary-scout 当前目录为权威源

用户再次明确“媒体获取不是让你直接复用 /Users/yunqi/mediary-scout 吗”。经当前源码逐文件核对，旧运行链 engine.ts→upstream/worker.ts 的61个workflow文件来自Electron vendor/mediary-workflow旧集成副本，不是指定目录当前版本。指定workflow有104份生产文件，旧运行61份中只有10份与当前指定目录完全一致、51份不同，另43份未纳入；差异包含品牌改写及实质业务变化，不能把51份全视为品牌差异。worker当前1473行/旧925行、PanSou当前390行/旧277行，存在上游新增调度/恢复/资源健康等链路。

之前来源映射与引擎测试只证明旧副本的保真，降级为旧实现历史记录，不能证明本次用户要求已满足。后续来源基准明确改为指定目录packages/workflow/src及实际所需宿主模块，保留0BSD许可证；React UI不直接复制，仍使用Vue宿主界面。已有BoxPlayer账号/模型/系统桥接复用，指定源码的获取业务不得另写一套替代。

当前仅完成纠偏盘点和隔离适配准备：104份生产源码原样暂存到tauri-app/.local/scout-current-audit/host/upstream，记录每份SHA256与当前运行树是否相同；source-audit.json明确标为staged only。暂存Bun构建定位到旧宿主BoxPlayerStorageExecutor依赖旧副本特有isBoxPlayerDriveAuthError，需把这类BoxPlayer扩展从核心源码移回宿主；新源尚未激活、未运行用户数据库、未宣称迁移通过。该要求继续纳入M8，目标仍active。

同时保留本轮搜索Agent交接修改：原分享账号/目录确认UI已接prefill，实际读取/转存等待用户；下载仅接受本会话实际观测结果，交已有传输执行器并区分queued/completed。恢复将未结束run标interrupted、保留部分回答、不自动重放写操作。29文件135项定向通过、Rust恢复3项通过、类型检查通过；这些尚未重建原生包，不替代指定媒体获取源的迁移验收。

## 2026-11-15 指定 mediary-scout 当前引擎已切入运行源码

本次以 /Users/yunqi/mediary-scout/packages/workflow/src 为唯一当前获取引擎源，sync-scout-workflow.mjs 原样导入完整104份生产文件，逐份保存原始snapshot/hash与0BSD许可证。99份完全相同，5份明确适配：domain/storage-brands类型与资源种类、skill的宿主品牌注册口、PanSou的严格URL分类注册口（4份），以及agent-model的Bun fetch.preconnect兼容（1份）。worker、runner、orchestrator、调度/恢复/资源健康/跨盘业务保持当前原实现；不拿旧worker回归冒充当前源。BoxPlayer新增品牌/鉴权/特有技能移到hostBrands.ts，原六品牌不被覆盖。指定源原文件104份清单和实际运行树做全量集合校验，--live还比对指定目录新增/删除及内容，不只校验已知旧文件。

旧upstream.json保留Electron宿主/历史归档证据，当前核心权威改为native/boxplayer/scout-upstream.json；verify-electron-boxplayer只检查12份保留宿主映射，再调用verify-scout-workflow校验当前核心。build-boxplayer打包前强制该校验，避免未来不经审阅退回旧副本。原始第三方源码保留项目原名和许可，不再为运行命名检查改写上游业务文本。

验证：指定当前源码的16个原测试文件已按原内容归档，开发测试脚本仅重定向本机模块路径、去除应用不使用的PostgreSQL测试barrel导出；243项原测试通过（/tmp/m8-scout-current-durable-tests.log）。首次沙箱EPERM阻止127.0.0.1超时fixture监听，申请本机回环权限后原测试完整通过，未跳过/放宽。宿主35项通过，含原worker工具回合、实际本机SQLite、进程协议、严格品牌/URL扩展和旧数据库升级（/tmp/m8-scout-current-runtime-tests.log）。旧结构fixture由切换前实现生成，仅合成账号/目录/排队任务，当前引擎打开及再次打开均保留账号代际、任务状态和目标目录；未读写真实用户库作测试。

实际运行导入闭包与宿主测试类型检查通过；未用于桌面应用的PostgreSQL服务端适配不属于本次类型/运行范围，源码仍原样保留。全前端313文件通过/2文件跳过，2699项通过/7跳过（/tmp/m8-scout-current-full-ui-tests.log）。/tmp/m8-scout-current-native-build.log 的325.46MiB签名macOS开发包完成，含指定引擎及本轮搜索分享/下载/会话恢复；原生重启观察待追加。真实模型/网盘请求和实际后台转存仍后置，不把这些fixture写成真实账号通过。M8继续active，未提交/推送/发布。

## 2026-11-15 用户纠正：旧网盘 Agent 不迁移；搜索错误回到结果区

此前“搜索页接入原网盘 Agent 对话”记录为已撤销方向，不再作为M8完成条件或新版产品设计。当前 GlobalSearchWorkspace 只挂载普通 PageGlobalSearch，入口不再导入 AISearchAgent，原生 lib.rs 不再注册 search_agent_store。新版网盘 Agent 待重新设计；媒体获取仍无主侧栏独立入口，指定 mediary-scout 获取引擎保留，不复制旧 Electron Agent 界面。

截图搜索故障源码核查：Tauri Google/Dropbox/OneDrive SourceDriver 未接 search，阿里 search 错用目录的 order_direction 及 order_by=name；当前按既有 Electron 搜索接口契约补三家 search/分页/取消，并改阿里 order_by=name ASC、marker分页。真实账号400尚未请求复验，不能声明线上已恢复。

搜索失败改结构化来源状态：失败不携带原始后端消息到UI，在搜索结果区域显示简短状态、折叠来源详情与重试；保留成功来源结果，失败时不显示“没有结果”，新查询清除旧状态，取消/迟到回调不覆盖当前查询。重试期间保留可用结果。样式使用现有主题变量，未做原生亮暗实屏验收。

验证：17项定向回归通过（/tmp/m8-search-feedback-tests.log），包含真实Vue失败/重试展示、部分成功保留、取消/账号替换、阿里排序/marker及三家请求与游标；类型检查通过（/tmp/m8-search-feedback-types.log）。本轮仅Tauri范围，Electron只读，不修改Apple/Android/API/官网，未运行其构建或设备测试。原生开发包未在本轮替换，真实账号/模型继续后置，M8保持active。

本轮前端 Vite 构建通过（/tmp/m8-search-feedback-build.log，10.35s）；这不是原生包重建或真实账号验收。仅更新已审阅的PageGlobalSearch来源适配记录，不刷新并行音乐来源哈希。

## 2026-11-15 继续：搜索取消补审与签名开发包

修改关键词时原来仅取消本地搜索，旧PanHub流及TMDB响应可能写回新查询。当前同时取消两通道，清旧结果/错误，流回调、完成及catch复核当前controller和signal；TMDB解析后、catch及finally均遵守取消边界。公开搜索错误仅显示国际化简短说明，不暴露原始服务端消息。

25个M8回归文件106项通过（/tmp/m8-search-feedback-m8-tests.log），三文件18项专项包含真实Vue输入变更后迟到错误回归（/tmp/m8-search-feedback-final-tests.log）。最终构建 /tmp/m8-search-feedback-final-native-build.log 完成325.25MiB macOS开发包，包含宿主类型/来源校验、前端类型/Vite、Rust编译和开发签名；codesign --verify --deep --strict 在可访问系统证书环境下返回0。沙箱内曾因信任存储不可访问返回CSSMERR_TP_NOT_TRUSTED，不据此误判包损坏。

原生UI验收未完成：构建前AX可读旧应用，构建后菜单退出及重新绑定均收到cgWindowNotFound，应用库存仍isRunning=true。已请用户打开可访问窗口，未强制杀进程、不声称已观察退出或启动新包；当前运行实例不能按最新包验收。未做真实账号/模型请求。

live mediary-scout104份、CC Switch174份映射及文档14映射/3原template/原SQL通过。本轮已审阅并更新PageGlobalSearch和中英i18n目标hash；媒体总来源校验仍受并行音乐修改漂移影响（/tmp/m8-search-feedback-media-provenance.log），不刷新其哈希或覆盖音乐代码。迁移计划#68按用户指令改为新版重设计/不迁移旧Agent。M8仍active，未提交/推送/发布。

最终范围补审见 [M8逐项验收审计](m8-acceptance-audit.md)。首次全量前端312文件通过/2跳过，2693项通过/7跳过，1项HTTP403旧文案断言失败（/tmp/m8-final-scope-full-ui-tests.log）；当前实现正确区分401与403，已同步旧断言并单独复验10项通过（/tmp/m8-http-status-final-tests.log），不把首次全量日志改称全绿。窗口再次绑定仍cgWindowNotFound，尚未确认新包实际运行；继续保留原生实屏未通过状态。

## 2026-11-15 解锁后原生补验

用户回复已解锁后AX恢复。菜单正常退出旧实例，应用库存观察isRunning=false后从明确bundle路径启动325.25MiB签名开发包。主侧栏无媒体获取分组；搜索界面无旧网盘Agent标签。以用户截图原关键词gg搜索，真实返回26条阿里云盘结果，无400、顶部长条错误或假无结果。浅色实屏可读且悬浮行保留灰底；未切换主题、改账号、创建获取任务或落盘私人搜索结果。

只将本次关键词成功路径标为真实验证；三家网盘结果/全部分页、部分失败提示/重试及暗色失败态仍由源码和回归覆盖，不扩写为原生全通过。用户期间切换公开/普通搜索，观察公开TMDB候选返回后回到普通结果，不据此宣称完整资源聚合/获取通过。窗口阻塞已解除，M8其余缺口按验收表继续，未提交/推送/发布。

## 2026-11-15 模型配置导航及主题原生补验

最新签名包设置窗口实际检查：左侧模型与供应商/添加供应商分别导航右侧完整页面；模型管理的当前使用/内置模型/已添加供应商分区正确。当前尚未选择模型、没有已添加供应商，内置模型显示Pro与BoxPlayer未登录门槛，使用按钮禁用；不写虚构模型或密钥制造验收。添加供应商104预设，四分类且无账号登录类。浅色与深色供应商列表截图均核验文字、边框、图标和背景；已恢复原浅色并返回原搜索页。真实供应商保存/切换/请求仍后置，不根据空配置页面称已验证。

巡检补验：engine.test新增真实临时SQLite与模拟时钟回归，09:00启动补跑已错过06:00/08:00时点一次，同日tick和数据库重开不重复，次日再次运行，外部网盘/资源/模型调用计数均为0。连同原worker/未绑定运行时测试3项通过（/tmp/m8-patrol-restart-tests.log），不改动业务源码或用户数据库。此证据不是系统实际睡眠/唤醒、退出后自动启动或真实巡检转存通过；M8仍按验收表继续。

## 2026-11-15 最终开发交付

当前源码全量前端313文件通过/2文件跳过，2694项通过/7跳过（/tmp/m8-final-clean-ui-tests.log）；跳过为M7真实图书6项及播客1项。相关Rust原生模块50项通过，包含官方OpenDataLoader公共PDF四格式转换；Vercel首次2项失败属于HTTP头名大小写断言，按协议语义修正测试解析后5项复验通过，业务转发未改。首次失败与复验日志都保留，详见 [M8开发交付](m8-delivery.md)。

mediary-scout104/CC Switch174/文档14/Reedy15当前来源校验通过；原生主进程与获取sidecar可执行文件路径均确认在最新签名bundle内。最后仅改测试/文档，不为此重复替换运行实例。模型/文档/Reedy/获取本轮实现、自动回归及macOS开发包检查完成；真实模型、转存、字幕落盘、系统睡眠/唤醒等延期/覆盖限制保持未验收，不借用合成测试宣称通过。旧网盘Agent仍不迁移，媒体获取无主侧栏独立入口。停在M9前，未提交/推送/发布。
