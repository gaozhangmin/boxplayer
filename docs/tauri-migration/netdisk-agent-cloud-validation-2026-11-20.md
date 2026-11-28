# Agent 逐功能真实网盘验收

日期：2026-11-20。用户要求每个功能至少使用一个真实网盘通过；本地文件、模拟服务、空态或单纯入队不能代替真实云端正向结果。范围为当前 Tauri macOS 签名开发应用；Windows/Linux按原要求排除，暂不提交/推送。

本轮通过实际 App 操作，Rust日志与只读账本核对；凭据留在原生层。主要使用已登录夸克的 `BoxPlayer-E2E/BoxPlayer-AgentQA-20261120` 和专用子目录，上传内容为公开合成验收文档、字幕和已有合成测试视频。

## 当前验收总表（2026-11-25 更新）

以下是当前结论；后文为历史过程，旧失败/待验证已由后续结果取代时，以本表及最新追加为准。“核心通过”仅指本行列明的真实操作，不表示该功能全部边界通过。

| 功能 | 当前判定 | 真实网盘已验证的行为 | 待验证 / 已知限制 |
| --- | --- | --- | --- |
| A1 上下文与工作区 | 核心通过 | 夸克目录锁定/解锁、选中项、抽屉展开后会话连续；**媒体详情页「让助手搜源补全 / 修复」交接**（《共助2：国际》`media_detail` 动态芯片 `搜源补全`/`反馈坏源 / 换源`）、**全局搜索「让助手继续处理」交接**（`global_search` 动态芯片 `发起自动获取 / 追更`/`比对网盘已有资源`）、**840px 共享管理副窗叠加抽屉（`预览交接模式`）及跨窗交接至主窗**（`source_manager` 动态芯片）；亮色/暗色主题与 960×760 窄窗实屏通过（主题已恢复跟随系统） | 相关预览与会话分支已实现并真实回归：阿里剧集映射及海报展示、123 会话分支切换与历史起点审批隔离通过；全会话执行证据尚未按分支归属，副窗底栏偶现“未配置模型” |
| A2 搜索与过滤 | 通过 | 夸克、百度、Google Drive、OneDrive、光鸭云盘 5 家支持检索的真实网盘全部命中；非目录、扩展名、64B 条件过滤；阿里 OpenAPI / 123 / 139 诚实声明不支持云端检索接口（不伪装 0 命中）；修复百度根目录不传 `folderId` 时默认 `'0'` 触发 `百度详情文件标识不匹配`（现已规范映射 `'/'` 并实机复验通过） | Dropbox 仅核对搜索 API 接入（本机超时） |
| A3 容量 | 核心通过 | Google Drive、OneDrive、阿里 OpenAPI、百度、123、夸克、光鸭、115、天翼及 **139云盘（`45.00 GB`，剩余 `44.95 GB`，无需重登）** 共 10 家实际返回容量；11/26 重新登录后的 115 再次实际查询成功（总 15.00 GiB、剩余约 3.89 GiB） | Dropbox 超时（不调查连接）；115 旧来源曾刷新令牌失败（服务码 `40140137`，原因待确认）；天翼此前 HTTP 429 原因未确认；11/26 单次真实容量查询已成功（60 GiB 总量、剩余约 59.89 GiB） |
| A4 分享检查与转存 | 通过 | 夸克单文件与 5 个外部分享验活下钻、5 集双选 E03/E04→L2 审批→独立鲜读核验；跨账号锁定上下文拒绝静默回退（夸克↔光鸭双向实测）；**夸克 4 链接混合批次**（1 有效 + 2 显式失效 `41011`/`41012` + 1 未知格式）与 **光鸭 3 链接多平台实测**（2 有效含子目录钻取 `38.2 GB`/`47.5 GB` + 1 显式失效 `code=200` `alive:false`）均准确归类 | 异常重启恢复边界仍以单测为主；自建分享被提供商 404/code 41017 拒绝 |
| A5 Scout 获取与管理 | 通过 | 电影/剧集获取、缺集 E5 补全、换源、记忆增删、去重保护；北京时间 06:00 巡检睡眠唤醒触发并完成换源；**满盘多盘回退全链路通过**（超额夸克 `-40.94 GiB` 自动落盘备用光鸭 `3.8 GB`）；**真实云端非空暂存缺集恢复实机通过**（`95a04485-...` 18.8s 内将 `S01E05` 迁回 `Season 01` 并删暂存）；**光鸭外挂中文字幕真实落盘通过**（对照 OpenList 补齐 `resolve_res → create_task` 后消除 `code=354`，`6a45825b-...` 《星际穿越》ASSRT `candidateId=603581` 经 9 次轮询 `task_status=2`、`file_seen=true` 真实落盘 `fileId=1972228882663428163` 并自动按主视频重命名为 `Interstellar.2014...Gyy.srt`） | 其余不支持外链离线的网盘按能力边界不触发外挂离线字幕 |
| A6 Diff 执行与 Undo | 通过 | 夸克 `mkdir→rename→move`、部分勾选、未选保留、严格核销、三步 Undo 及鲜读；计划外改名触发 stale 拒绝；**光鸭云盘 L2 五步全闭环与安全 Undo 实机通过**（对照 OpenList 补齐异步核销及实时空目录核验）；**123 mkdir→rename→move 与一次安全 Undo 实机通过**，创建回执 `dirID` 已接入 | 123 写入确认后受控进程退出→重启回读核销→Undo 已实测；123 独立 `stat` 未接入，真实网络超时与响应丢失仍待补 |
| A7 条件批量下载 | 通过 | 夸克视频+字幕一次两任务及 SHA 核验、关闭抽屉续传；**第二家真实云盘 Google Drive** 仅筛选 2 个 `.srt`（排除 `.mkv`）批量下载落地并核对字节与 SHA-256；**123 单视频通过 Agent 下载并与本地原件 SHA-256 一致**；115 同一测试视频落盘 1,914,409 B，SHA-256 与原件记录一致 | 其余提供商未逐家实测；115 曾出现 403，最终重试成功的原因未确认 |
| A8 文档理解与命名 | 核心通过 | 夸克 PDF/DOCX/EPUB/MD/TXT 实际读取、多文档引用问答、无向量降级；MD 内容命名/部分审批/SHA 校验/Undo；Google Drive 同一运行搜索句柄直接解析 DOCX 1/1 并返回 SHA-256（只读、无计划）；光鸭 200 MiB + 1 B 超限拦截；123 新上传 TXT 的 Agent SHA 与本地原件独立计算一致；同一文件 ID、相同大小覆盖后，同进程重新读取 SHA 与新内容一致，旧计划被写前检查拦截 | 真实 123 同 ID、同大小文件覆盖后，原计划由 SHA 摘要不匹配分支拦截并鲜读确认未改名（见 11/26 追加） |
| A9 资产体检 | 核心通过 | 115 测试目录视频和两份字幕实时摘要 3/3 核验（请求间隔修复后）；夸克实时 SHA 重复识别/L3 回收站；空目录识别、新增子项 stale 拒绝与 L3 清理；**123 网盘默认 2.00 GiB 阈值真实大文件提醒通过**（`12.39 GiB` 仅提醒、0 删除）、样本文件 L3 回收站，以及空目录 L3 执行与新增子目录后的 stale 拦截实机通过；**OneDrive 非回收站来源拦截实机通过**（`trashSupported:false`、`planId:null`、显式能力提示禁止降级 L4、且诚实标明 `AGENT_HASH_UNAVAILABLE`） | 123 回收站按用户决定标记可用；列表与恢复未完成实测：真实根目录请求混合正常及回收项，根目录测试目录 `49992173` 仍在回收站；完整列表范围未确认，严格拦截保留。Quark 不支持远端还原；未做永久删除。体检最多纳入 120 个条目、计算 32 个文件摘要并探测 12 个子目录；220 项真实目录已验证明确报告 100 项未纳入。已选后页目录优先及模型对重复执行限制的说明均已于 11/26 真实复测通过 |
| A10 媒体自愈 | 核心通过 | 夸克电影 `ForBirds` 实时识别→批准 `rename`→自动重扫→`movie#13930` 入库；**修复剧集自愈 2 处缺陷**（搜 TMDB 前剥离 `SxxExx`/分集标题；拆分保留 movie/tv 各 5 条避免电影截断剧集）并在阿里 OpenAPI 真实未匹配剧集 `Fallout.S01E01`/`S01E02` 实机复验命中 `辐射 (2024) - S01E01/S01E02.mkv (TMDB #106379)` | 阿里 OpenAPI 未接入无界面重命名（诚实预览提示）；光鸭剧集真实写盘与自动重扫落库已通过（见 2026-11-25 记录）；阿里 OpenAPI 仍仅预览 |
| A11 增量上传 | 通过 | 夸克同名目录复用、旧文件 ID 不变、新 delta 增量上传并鲜读核验；**百度数字 `fs_id` 路径解析修复**并实机验证 `ignore`/`refuse`/`auto_rename`/`overwrite` 全部 4 种冲突策略；**123 网盘原生分片上传修复并实机通过**（对照 OpenList 规范 `parentFileId`/小写 `etag`/`duplicate` 映射并放行官方上传域 `openapi-upload.123242.com` 后，`b74ecd73-...` 74 B `sample-agent123-restore-qa.txt` 与 `61a8cd73-...` 850 B 均 `completed`，获真实 123 `fileId` `49969154` / `49883158`） ；**123 同名目录 ignore 增量回归通过**（原目录及 20 个旧文件 ID 保持不变，新增 020 实际落盘，鲜读共 21 项） | 其余提供商未逐家全冲突矩阵实测；123 万级上传在 420 项完成后出现分片及完成确认失败；36 B 单项完成接口多次实际返回 20103，含义未知，隔离队列保持暂停；新 10.78 MiB 视频非秒传和 30 文件批次已实际完成并鲜读；220 文件批次中 219 回执完成、1 回执未知但文件内容已对照一致，20101 真实重试及批量吞吐仍待实测 |
| A12 Recipe 与定时 | 核心通过 | 夸克自定义 Recipe + 已保存 DeepSeek + 内置 AI 切换均读取真实夸克成功；北京时间自然到期提醒并点击生成待审批 Diff（写回执 0）；测试规则已删 | 用户确认放行第二家外部 BYOK 与失败回退；该部分未实测 |
| A13 本地云目录索引 | 通过（用户确认） | 夸克/百度快照重建与直接本地入口 1–2ms 命中；真实 123 收藏目录及子目录后台索引、139 单源清除与 123 索引隔离已实测 | 用户决定不再测试自然周期并确认通过；清除与写入真实并发和实际断网环境未验证 |
| A14 跨盘接力 | 通过 | 夸克→百度 `128.6 MB`（含断点/重启恢复）、**Google Drive→百度**（修复百度 `fs_id` 解析后 `rly_76aabf55` 准确落盘 `/BoxPlayer-E2E/mpv-multitrack.en.srt`）、**Google Drive→光鸭**（修复 `upload.rs` 光鸭 `get_info_by_task_id` “上传中”被吞缺陷后 `rly_19b1541d` `1.91 MB` `completed` 落盘 `1972137603480883227`）**3 对真实网盘全部通过**；另实机验证 **OneDrive→Emby 不支持上传目标显式拒绝**（0 字节写入）及光鸭中断态 `paused` 保缓存 | 按用户决定标记可用；真实断网故障未以断网环境模拟 |
| A15 本地 MCP | 通过 | 夸克 `mkdir`/`rename`/`move`/L3 回收站（含物理回收站 159B 确认）与 Undo；旧令牌 401；**非夸克提案拒收实机验证**（百度/123/光鸭均返回 `isError:true` + `该网盘尚未接入 MCP 文件实时快照`）；关闭后端口拒绝连接（`Errno 61 Connection refused`） | Claude Code 真实提案、审批、指定目录落盘与 Undo 已通过；Cursor/Goose 未逐一运行，服务已关闭 |

### 2026-11-26 计划验收条件复核

每个 A1–A15 至少有一条真实网盘操作证据，详见上表；这不等于计划的每个完成标志都已满足。以下列出直接影响计划完成判断的缺口，其他供应商逐一扩展与非计划附加边界见上表：

| 计划条件 | 当前证据与缺口 |
| --- | --- |
| NA-P1/P2 真实整理闭环 | 多来源真实执行、部分审批、刷新与 Undo 已有记录；123 写入确认后的受控重启已核销。真实网络响应丢失仍未覆盖。 |
| NA-P3.1 多格式摘要与命名 | 夸克 PDF/DOCX/EPUB/MD 四种格式同次摘要、SHA 校验并生成四条待审批命名 Diff 已实测；命名截断及尾随标点修复后，真实 PDF/DOCX 回归通过；语义质量仍取决于正文。 |
| NA-P3.5 多 BYOK 按 Recipe 路由 | DeepSeek 与内置 AI 真实使用通过；第二家外部 BYOK 及失败回退未实测，用户确认放行。 |
| NA-P4.1 本地索引 | 真实 123 多层后台索引与单源清除已通过；用户确认通过并停止自然周期测试；并发清除实机未验证。 |
| NA-P4.2 断网续传 | 多对真实网盘接力和暂停/重启恢复通过；实际断网后恢复仍未覆盖。 |
| NA-P4.3 外部 MCP 客户端 | 本机 MCP 客户端真实云盘读写、审批、Undo、令牌失效和关停已有证据；Claude Code 真实闭环通过，Cursor/Goose 尚未逐一验证。 |

当前 MCP 关闭；自动中文字幕已恢复关闭。123 自然周期复测已按用户要求停止，临时收藏已移除。不提交、不推送。

## 历史执行证据（按时间追加）

### 本轮追加（真实上传与获取创建）

- A11：通过Agent的 `transfer_plan_upload`、macOS系统选择器只授权 `/tmp/BoxPlayer-AgentCloudQA-20261120`。预览后实际提交文件夹及5个文件，原生六任务全部 `completed`。目录任务 `349bb701-266d-4d87-b37a-1e4f0c2ebec8`，云端目录 `cdaf7915d50e4ccc8c90a88ccc8661c8`；有效视频11,302,222B，字幕65B，文档410B，两份重复TXT各159B。五个子任务parent均为该真实云目录，且均有非空fileId。目录新增文件的二次增量仍待修复/验收。
- A5：模型真实检索确认 Bao(包宝宝)2018 / movie#514754，使用同夸克测试目录创建两次均返回“媒体获取账号或请求无效”；随后只读状态仍无获取任务。未发生影片转存，不计通过；正在核对native targetIdentity与创建请求绑定。
- 两部开放授权短片 Sintel2010/movie#45745、Big Buck Bunny2008/movie#10378 的真实聚合搜索仅有磁力或无关同名夸克分享，未把无关作品当正向候选。该轮未创建获取任务。
- 另发现失败后目录刷新缺口：部分动作已成功但后续动作抛错时，原生命令提前返回，丢失已记录dirty scope；上传完成也没有当前目录刷新消费者。已补错误路径dirty通知和按实际上传完成事件刷新当前来源/目录；定向15项通过，原生复验待新包。

### 第一批修复的构建前回归

22文件184项Vitest通过（`/tmp/agent-cloud-batch1-vitest.log`）；Rust `agent::` 排除MCP服务器用例后53项通过（`/tmp/agent-cloud-batch1-rust.log`）；Vue与host两类类型检查通过。source stat/Undo/远端hash/history/A9/A11/mode为源码和回归证据，未据此宣布真实网盘通过。A4新模块此批保持未注册，不能列为已接入。

A1追加：实际夸克根目录锁定上下文后进入测试子目录，锁定范围保持；解锁后跟随到已上传CloudQA目录；通过文件右键“选择”选中有效视频，助手显示已选1项；展开完整工作区后同一会话和历史保留，上下文仍为相同夸克目录/所选文件。此链路真实云盘正向通过。

A7追加：点击助手下载所选有效视频后，系统目录选择器可定位专用目标，但确认按钮始终禁用；本轮主动取消，未创建该11MB视频下载任务。此前64B真实往返证据仍有效，但本轮不把新下载算通过，待新包复验。

第一批签名包：`/tmp/agent-cloud-batch1-native-build.log`退出0，342.54MiB，沿用既有开发身份；本包不含A4新转存入口。准备通过原生Quit后重启实际复验，不以构建成功替代云盘验收。

### 当前接续状态

- 电脑操作工具重新绑定确切开发包路径仍返回 `cgWindowNotFound`；应用清单显示进程在运行。已请求用户恢复主窗口到当前桌面，等待恢复期间没有以CLI直调网盘代替App验收，也没有把新修复标为实机通过。
- A4新转存链路正在集成与复审。审查发现重叠文件集合的持久幂等、任务结果与目标文件关联、响应父目录核验三个阻塞点；修正与回归完成前不交付此功能，也不计真实云盘通过。
- 继续检查A13完整分页/空目录快照更新，以及分享验活结构化错误被显示为`[object Object]`、鉴权/网络失败被误判失效的边界。此处仅为源码调查状态。

### 2026-11-21 接续回归（尚未实机）

- 分享检查使用三态结果：网络、鉴权、不支持和账号不匹配保留未知，只有提供商明确取消/过期判失效；显式来源不可静默回退其他账号。
- A13完整收齐分页后原子替换父目录快照；完整空目录清旧项，失败/取消/不完整分页保留原快照。120项仅限制签发句柄，不截断索引。旧Ali异形缓存跨scope迁移尚未处理，不声称已清除该类历史缓存。
- A10显式folderPath严格匹配，空字符串表示明确根目录；未知父目录不加入限定范围。新增2项回归在旧实现失败，修复后11项媒体自愈专项通过。
- 主线程合并上述调用链回归：6文件95项通过，`/tmp/agent-cloud-followup-integration.log`。未由此增加真实云盘通过项。
- A14发现暂停错误被吞、relay创建时账号身份缺失、并发状态覆盖与清理失败仍完成，正在修复。A12自定义Recipe工具白名单未进入执行环，正在补模型目录与执行前双重限制；自然到期现有语义为通知后点击生成，不称自动后台生成计划。

### 第二批修复冻结与合并回归

- A4三个复审阻塞已消除：逐文件持久claim防重叠重发、绑定任务返回的目标fid集合、严格检查服务端实际PID。Rust11项、host13项专项及独立复审为源码证据；真实Quark任务字段与转存闭环尚未验证。
- A12模型工具目录与实际执行均限制Recipe白名单，自定义及定时生成强制plan-only；缺失Recipe明确失败。自然到期仍只提醒，点击才运行目录检查和生成计划，已校准文案。
- A14持久化双账号身份并逐阶段核验、每job串行、暂停失败不伪暂停、清理失败可重试且不报完成；旧无身份记录不自动认领当前账号。下载首次落盘即绑定身份。
- 主线程合并验证：24文件248项Vitest（`/tmp/agent-cloud-batch2-vitest.log`）、73项Rust Agent（排除MCP server专项，`/tmp/agent-cloud-batch2-rust.log`）、4文件45项host（`/tmp/agent-cloud-batch2-host-tests.log`）通过；Vue及host类型检查、来源审计通过。日志均为合成回归，不是网盘调用证据。
- 第二批macOS签名开发包已开始构建，日志`/tmp/agent-cloud-batch2-native-build.log`；构建完成与实际新进程启动仍须分别核实。当前没有新增真实云盘通过项。

第二批构建最终退出0，343.35MiB，沿用既有Apple Development签名与`com.boxplayer.migration.dev`。构建后再次绑定确切App路径仍返回`cgWindowNotFound`，无法正常Quit旧进程、重启并操作新包；当前正在等待用户恢复主窗口到桌面。没有绕过App审批直接操作真实网盘，也没有把上述回归或包产物记作云端功能通过。原有测试样本及待Undo的空Season 01保留，未清理用户数据；未提交/推送。

签名完整性：沙箱内`codesign --verify --deep --strict`受系统信任服务访问限制报`CSSMERR_TP_NOT_TRUSTED`；按只读权限重跑同一命令退出0。Bundle ID从产物Info.plist核对，不从包名推断。

### 2026-11-21 窗口恢复后的真实云盘复测

- 用户继续后成功连接确切开发包，原生菜单Quit旧进程，再以相同路径启动第二批343.35MiB签名包；真实夸克目录访问正常。
- A6旧计划`plan_c5bf4c22-58ff-4eba-9b91-11e4c0d424bc`通过App Undo：mkdir回执变reverted；重新从夸克根进入QA，旧空Season 01已消失，原64B文件仍在。旧记录安全撤销正向通过。
- A6新计划`plan_8ec54b09-f7cc-4b8c-98de-71e6168106bf`，run`run_5568f74a-8874-43b5-9b8d-d58b85524221`，hash`1833a68977`：在CloudQA生成5步，只勾mkdir+视频rename+move，未勾字幕两步。mkdir、rename真实成功，move仍失败；真实新名称自动出现在文件页，证明部分成功dirty刷新有效。发现新缺陷：同计划前一步改名导致后一步沿用旧句柄快照而误判外部修改，已交修复，整体整理不计通过。
- 对该新计划App Undo后，mkdir和rename回执均reverted，视频自动恢复Acceptance.Show.S01E02.mp4，未勾选字幕动作无回执；未操作其他来源。
- A8真实夸克读取MD及两TXT，3/3解析，410B周报SHA与原fixture一致`e1c225e0599a...`，重复TXT均`c8e48779dd25...`，摘要命中合成里程碑/1200预算。生成2条命名建议，只勾周报一条，plan`plan_ec69164f-184f-4a0b-8ea9-67adb853afa5` / run`run_b9bc4585-2b7b-44ec-810b-c1610af3da4f` / hash`ab9c503f15`，rename succeeded，另一TXT无执行回执。目标真实名称/父目录回读与Undo继续核对中，暂不把整个A8记为完成。

A8后置追加：App通过source_list_directory实时回读5文件，周报新名正确、410B，两个159B TXT和65B字幕均原名保留；新签发句柄核对同一`file_id=0cfcf087f00e44efa58b7b05f49bbd7b`、原父目录`cdaf7915d50e4ccc8c90a88ccc8661c8`。点击Undo后该rename回执变reverted，未选TXT仍无回执。**真实云端MD/TXT读取、内容命名、部分审批、实时SHA写前校验及Undo已有正向证据**；多格式PDF/DOCX/EPUB、问答引用及内容变化拒绝仍待云端补测。点击Undo返回窗口不可见，但只读账本已确认动作执行，未盲目重复点击；恢复窗口后还需观察原文件名。

串行整理修复冻结：执行器依据本计划已验证的rename/move成功回执延续文件预期状态，后置stat不符时停在reconciling；恢复时只重建受控回执链，不采用任意当前列表。定向回归后，主线程在允许本地合成HTTP fixture的环境运行84项Agent原生回归全部通过（MCP server专项仍排除，`/tmp/agent-cloud-chain-native-final.log`）。第三包签名构建已开始（`/tmp/agent-cloud-chain-native-build.log`），真实rename→move→Undo仍待窗口恢复后新包复测，不提前记通过。

下次增量上传的本地delta准备：`delta-note.txt`为58B合成文本，SHA256`b05fcbff7e823ee50e784f0159913eb49f347e685dea238129a72fc66efa6378`，仅写入既有`/tmp/BoxPlayer-AgentCloudQA-20261120`，当前尚未提交该delta上传。

第三包最终构建退出0，343.37MiB，同签名身份；`codesign --verify --deep --strict`只读验证退出0。App/宿主进程仍运行，但再次连接确切包路径仍`cgWindowNotFound`，新包尚未重启加载，完整整理修复不能记实机通过。已异步请用户恢复主窗口，当前真实后续验收受此阻塞；未提交/推送，未临时开启MCP，未清理回收站。

### 2026-11-21 工具切换中断

用户再次恢复前台后，确切开发包AX读取成功，显示当前CloudQA及文档计划undone；准备通过App菜单Quit旧进程时电脑工具返回`Transport closed`，随后工具更新明确移除`mcp__cua_repl`。新发布computer-use技能路径`/Users/yunqi/.codex/plugins/cache/openai-bundled/computer-use/1.0.1001980/skills/computer-use/SKILL.md`不存在，按已提供技能根搜索（含hidden/no-ignore）亦未找到替代副本，不能加载其新控制API。此时阻塞为电脑操作工具/技能不可用，不是要求用户再次恢复窗口。未确认Quit生效，未重启第三包，未新增任何真实网盘通过项。

用户明确要求启动后，已用`open -a`精确包路径启动；只读确认主进程及boxplayer-host新启动时间为2026-11-21 16:24（主机Asia/Shanghai），产物可执行文件修改时间为2026-11-21T03:40:03Z，Bundle ID仍com.boxplayer.migration.dev。不是将旧进程前台化当新包启动。最新工具清单重新出现node_repl，但computer-use版本目录的skills子目录实际为空，旧CUA接口已移除，新控制技能与API无法加载；尚不能实际点击和回读网盘功能，未新增通过项。启动/进程证据与功能验收分开。

### 新接口恢复后的实际验收追加

安装包内找到同版本完整computer-use技能并成功通过node_repl/@oai/sky读取和点击Tauri；随后CUA接口重新可用。原缓存空目录不能再视为全控制能力缺失，排查遗漏已记root LESSONS。

A6新真实计划`plan_8f4b25b0-6eee-44c5-b137-3bb707c4da3f` / run`run_8d54b9f5-0c4c-425c-9d44-d06583eab17a` / hash`b237f83557`，5动作只选前3视频整理，字幕两步未选。mkdir+rename成功，move初次后置stat未一致进入reconciling，点击只读核销后succeeded；在文件页实际进入Season 01，看到11,302,222B对应的新名视频。父目录实时list确认字幕65B及其余MD/TXT原位。未以回执单独代落点核验。

完整Undo第一轮move reverted后，下一rename因即时回读不一致停stale；再次通过App实时重检Undo后，mkdir/rename/move三回执均reverted，字幕两步无回执。目录页当前存在旧列表显示，仍需鲜读原名/季目录消失。**真实三步整理与可恢复撤销已发生，但不计无故障完整通过**：云端写后即时一致性/重试体验，以及核销器对move父目录的严格判断仍须检查。

本轮另发现助手目录浏览接线缺口：source_list_directory只将handleId/name/type/size暴露给模型，却要求下一次folderId为原始目录ID；模型将hdl_当folderId，两次返回空列表而非错误，无法自主浏览真实子目录。不能将该空列表当Season 01真实为空。需增加受限目录句柄解析或明晰安全目录标识合同，并对非法ID拒绝而非空成功。

### 2026-11-22 继续真实验收与修复

- A9真实夸克CloudQA体检确认159B重复1组，两份实时SHA一致`c8e48779dd...`；11MB视频超限明确未核验。仅选择duplicate-a.txt，L3二次确认后plan`plan_aeae6594-6669-4725-bb72-7d05202fb7ae` / run`run_b8950992-cfdb-4f4d-ac32-b7635dfa9bf7` / hash`a427e6ca5a`的trash succeeded。回收站列表后置与保留副本仍待完成；不以回执直接宣布整项通过，未永久删除或清空回收站。
- A5通过主窗助手真实创建Bao/movie514754下载任务`d75e2e9d-752f-4c48-96af-5a545fcc699e`，目标只为夸克QA非根目录，无备选盘。此前native账号参数错误不再复现；实际进入search，最终no_coverage，finishedAt=2026-11-22T01:52:19.473Z。没有正确影片落地，获取不算通过。另只读检索/验活Inception/movie27205真实夸克分享，成功下钻确认正片和字幕；样本最小15.8GiB超过当前夸克约4.8GB剩余，未创建该获取任务，改查小于1GB短片候选。
- 任务页刷新阻塞实查：Rust仅在前台exchange中读宿主stdout并逐个await后台native请求，慢搜索拖住状态回包；无前台请求时worker也无法收到原生回复。新增持续独立reader、有界16并发native派发、原子writer和host teardown取消；状态回包不等待慢后台请求。任务页刷新合并、卸载后不展示晚到数据。
- source_list_directory新增folderHandleId及兼容folderId中hdl_的受限解析，只能当前run/source目录handle；Ali保留真实drive/file复合位置。核销恢复已成功mkdir/rename依赖，验证move完整ID/name/parent/type/size，拒绝backend仅存在即成功的假阳性。
- 主线程回归：25文件261项Vitest、85项Agent Rust（排除MCP server专项）、4项宿主协议测试及typecheck通过；日志`/tmp/agent-live-final-vitest.log`、`/tmp/agent-live-followup-rust.log`、`/tmp/agent-host-pump-full-tests.log`。均为合成证据。本轮新签名构建日志`/tmp/agent-live-followup-build.log`，真实修复复验尚待。

### 2026-11-22 10:12 新包实际启动与目录句柄正向复验

- 通过原生菜单退出旧进程，精确路径启动第四包343.86MiB；主进程PID15459启动于10:12:26、宿主15487启动于10:12:30，`codesign --verify --deep --strict`退出0。确已操作新构建，不是只构建或打开浏览器预览。
- 主窗实际打开夸克并新建会话，创建For the Birds/movie13930单次获取，真实run `8a979281-29e8-4c02-9357-0e6ca1e007ea`，target `tmdb_movie_13930@bp_d52414f90680c27ad91d`，只用Quark QA子目录，不添加备选盘。当前运行中，未确认转存落地，不计A5通过。搜索期间任务页可正常刷新，不再一直卡加载。
- 目录句柄实测：先列QA父目录6项，取得CloudQA的`hdl_56194469-960c-491a-83c2-c5c752948aaa`，再使用`folderHandleId`下钻，实际返回4文件：有效视频11,302,222B、字幕65B、DocInsight001.md410B、duplicate-b.txt159B。原先hdl当原始ID返回空目录的问题在新包正向复验通过；也核对A8 Undo后周报原名存在、A6 Undo后视频原名恢复且Season 01不存在。
- A4工具严格绑定当前上下文，根目录不能通过模型参数改成子目录。准备切回文件页实际进入目标后，工具再次报cgWindowNotFound；主进程和宿主仍在，未发现退出记录。已请恢复窗口，未用原生私有端口绕过桌面批准。

### 解锁后继续真实操作（2026-11-22）

- 桌面解锁后原生AX恢复，未重置账号或库。For the Birds run8a979281最终02:29:08Z结束no_coverage，11个关键词（含鸟鸟鸟）；检查到合集分享失效、单片候选报告空文件。无影片落盘，不计A5通过；已保存失败原因，不能将另一个分享转存成功代替Scout获取通过。
- A6计划plan_3a55b858-081e-4cf2-a121-a5d8c29fd518 / run_9b1a821b-4bf5-4c00-bd39-f60686bbd431 / hash2d1a83ec22，仅选mkdir+视频rename+move。移动后首次读回进入reconciling，稍后严格核销成功；App Undo一次返回undone，三回执reverted，未选字幕两动作无回执，文件页恢复Acceptance.Show.S01E02.mp4。真实恢复通过，写后即时一致性仍有待改善。
- A4主窗实际进入CloudQA，打开受控私密卡片，公开分享768892c30a62读取失败。新增安全阶段诊断、签名重启后实际错误为“分享目录失败（列表返回了其他父目录，已拒绝）”。定位为分享虚拟根0与服务端分享者实际父ID不同；已绑定私有session的根父映射，混合/变化拒绝，目标父ID不放松。16项宿主回归及类型检查通过，新包等待复验。尚未转存或提交审批，不计A4通过。
- A11通过系统目录选择器实际授权/private/tmp/BoxPlayer-AgentCloudQA-20261120，目标QA父目录、ignore，提交7项。父任务4b7489e4-c234-4f90-8961-84f9d220223c失败UPLOAD_PROTOCOL，delta任务7ae067fb-9430-40ef-a824-71001c97bcf3暂停UPLOAD_PARENT，未上传，不计通过。根因为原生创建层无同名目录合并。新增非upstream包装层实时完整分页检查，ignore下复用精确同名目录及同大小文件，失败/歧义/类型大小不同拒绝。5项定向及compiled host测试通过；40份原始协议映射253函数体审计保持通过。
- 最新合并诊断/根映射/增量修复构建日志/tmp/agent-share-delta-combined-build.log，未运行新包前不计实机修复完成。源码和验收记录保留，未提交或推送。

### A4/A11真实正向追加

- A4根父映射修复包签名构建成功并原生Quit/重新启动。App私密卡片真实读取768892c30a62，单选视频128632724B，生成并批准plan_6f8ba238-a6e9-4db9-8bd7-68ef90ce3824 / run_082eeb8c-e1c1-4fc3-83fa-56cb3246fb9f / hash2b026c393d。执行succeeded/completed；任务目标fid97162a6c896c43d5b337bd9248cd3f19与实时目标列表关联一致，父目录CloudQA、名称/大小全匹配。主文件页自动出现视频。真实单文件选择→L2审批→任务关联→落点核验通过。尚未声称多层多选/异常恢复全覆盖。
- A11在新包上传页仅有本轮失败上传组，点击“开始全部”恢复该组。七任务全部completed：父目录复用cdaf7915d50e4ccc8c90a88ccc8661c8；四个已有文件ID分别仍为50a3d3b035a24264ad3caa5d5ee5bf15/a8e34646c5c24f9e9fc07bebe8604301/0cfcf087f00e44efa58b7b05f49bbd7b/e4c4aaab8ec74fb08262a50f3b59b63a；delta-note.txt58B新fid02a397b6d2ae4ce6a4e70553a4dd005d，duplicate-a.txt159B新fid7aff258652164c5a9e6ac20f58dc4c73（旧副本仍在回收站）。主窗助手鲜读真实目录返回7项，最终文件清单仍待对照。未把此前失败入队记为成功。
- A5进一步查明Scout使用旧POST/api/search，而Agent使用/api/search/stream；同词“鸟鸟鸟”Scout真实快照只有2个不可用候选，与Agent18条含可转存视频不一致。已让host适配层复用既有聚合流解析器，保留原工作流ResourceProvider协议、严格终止帧与失败语义，Rust仅增加固定同域stream端点。17项host回归与类型检查通过，104份工作流审计不变。尚未装入新包重新获取，不计A5通过。

A11后置完成：App source_list_directory run_8aa50510-51ef-4b7f-b31f-69f3d06daab5真实签发7文件句柄，全部父ID为CloudQA；delta58B、新duplicate-a159B及其余四旧文件、A4转存视频名称/大小/文件ID均与原生完成记录一致。**Quark同名目录复用、旧文件跳过、新增文件上传真实通过。**

A7新有效视频下载：通过Agent当前run句柄与系统目录选择器，只下载Acceptance.Show.S01E02.mp4到/private/tmp/BoxPlayer-AgentCloudQA-download-20261120，随后关闭抽屉。原生download任务1998fe23-0956-4fe9-b080-f14dc89644e1 completed，11302222B；实际文件SHA256=30f19d65b19f606f5352deb956843692cb6cee9a5bcfb43fce549f94e3bd29ce，与原合成源完全一致。单视频原生下载/关闭抽屉继续传输真实通过。

Scout统一搜索修复包/tmp/agent-scout-stream-build.log构建成功，原生Quit再启动后主屏幕可读；点击Quark时工具再次cgWindowNotFound，尚未创建修复后的新获取任务。测试证据为17项host、4项Rust宿主、host类型检查和104份工作流审计通过，不能替代A5真实获取。

收尾状态：Scout搜索包已通过App菜单Quit并实际启动，点击Quark时窗口工具再次cgWindowNotFound，因此修复后的获取任务尚未创建。最后追加ignore未知大小不当0的安全边界，5项上传宿主回归19断言通过，完整包含修复的包构建日志/tmp/agent-cloud-final-followup-build.log；此边界尚未加载实机。全Agent验收仍未完成，A5/A10/A12/A14恢复/A15云端MCP等不可标全通过。

### 2026-11-22 文件行扁平按钮实屏与Agent继续验收

- 用户要求重新打包启动。/tmp/agent-flat-file-rows-build.log退出0，343.86MiB，沿用既有签名；codesign --verify --deep --strict退出0。通过原生菜单Quit旧进程，精确包路径启动。
- 实际入口：主窗文件→添加文件源→Sources窗口→我的夸克网盘。真实根目录5行，实屏确认行内选择框、收藏星、标签、图片预览按钮无玻璃背景/描边/阴影；顶部新建/上传/导入分享/排序等原玻璃按钮保留。样式实屏验收通过，未修改文件/收藏状态。
- 回到主窗夸克助手，新会话创建Scout For the Birds/movie13930单次获取，新目标为CloudQA子目录（与旧QA父目标不同），run94a9b30b-9442-4566-b574-2794ae18ad6d，2026-11-22 12:10北京时间启动。通过统一聚合搜索包实际运行，进度已显示鸟鸟鸟/For the Birds搜索；尚未落地，不计A5通过，不把A4此前手动转存的视频当本轮Scout产物。
- 同时从App发起只限夸克/百度的AgentQA20261120跨盘只读搜索，待实际结果；未查询Dropbox。

A2追加正向：主窗限定Quark与Baidu对AgentQA20261120真实source_cross_search，4条句柄：Baidu /BoxPlayer-E2E下64B视频一条；Quark两个不同父目录的同名64B视频及测试目录一条。两盘均有实际命中，不以零命中算通过。

A12真实云目录自然定时正向：App创建自定义Recipe CloudQA定时整理验收，slug cloudqa-schedule-20261122，指定已保存DeepSeek BYOK；绑定Quark CloudQA目录，保存北京时间12:20槽位。12:20:27自然触发提醒，完整工作区显示到点通知，点击“生成待审批Diff”后实际读云目录并生成5条整理动作，plan_df389b31-3b6e-4ea4-bdd4-9c1e395c60c5 / run_5b1a7fc9-2e96-4c67-b7be-2d4aa3c69e7c / hash02eec03b0a，awaiting_approval，写入回执0。未批准或执行。之后只删除本轮临时定时规则与Recipe，App读回定时0、自定义项消失、原内置Recipe6项保留。

Scout run94a9b30b于12:25:03北京时间结束no_coverage，依然无正确视频落地。定位进一步遗漏：可见Agent api.boxplayer.cc而Rust runtime api.xbyvideohub.com；上一轮只统一path不充分。现已对齐完整origin并增加frontend/native契约与精确域名路径拒绝测试，1项通过，正在构建/tmp/agent-scout-current-origin-build.log。仍未把A4手动转存结果算Scout成功。

### 当前API域名Scout获取正向与MCP真实缺陷修复

- 当前API origin包真实启动后，App创建Bao/movie514754新目标CloudQA，run d7d12969-44e4-429b-935b-1b98899d5796，12:37:48北京时间结束succeeded。工具轨迹有inspectStaging→flattenMovie→markObtained→finish。持久化landing目录9afb3cb30e5e4f62be971c96efd18db9，媒体库真实新增Quark条目fileId951202a35d274bd88a095fa76ec6a57e，Bao.2018.2160p.DSNP.WEB-DL.DDP5.1.Atmos.DV.H.265.mkv，TMDB514754，名称包宝宝；新包主页最近添加和电影行实际显示包宝宝7.5/8分钟/2018。不同于旧QA父任务no_coverage及A4手动ForBirds转存。通知和实时目标文件列表仍需核对。
- 用户当次允许临时MCP，原生设置仅127.0.0.1自动端口启动。本机client内存令牌，未授权tools/list401，initialize/index/proposal200；首方案plan_7121aec5-0622-4f45-bf9c-be5c54366e16经桌面批准在CloudQA创建mcp-cloud-20261122，App实时目录鲜读确认存在。Undo暴露账号快照空导致身份报错，未篡改旧run身份或跳过守卫。
- 修复：MCP无句柄mkdir也在规划期从原生来源锁定账号代际，拒绝执行旧无绑定外部提案，不在已执行run补认当前账号。96项串行Agent回归通过（并行初跑relay一次SQLite TRANSFER_STORAGE，完整串行复核通过），构建/tmp/agent-mcp-cloud-identity-build.log退出0/343.88MiB，已原生Quit再启动。
- 同一次临时MCP验收重启后新会话端口64683，新绑定方案plan_da4c9592-d27f-4bbe-8932-38b21ac29b1e / run_861b65e8-5937-45bc-92a7-ee996b2d75b4 / hashf2fe281aa0，目标mcp-cloud-bound-20261122，经App批准已创建，正在实际Undo。客户端20分钟上限并等待当场令牌轮换；服务尚在本轮临时测试期间，最终必须关闭。

### MCP云端Undo、安全关闭及Scout通知后置核验

- 绑定方案plan_da4c9592-d27f-4bbe-8932-38b21ac29b1e实际App Undo返回undone，唯一mkdir回执reverted。随后App助手实时列CloudQA确认mcp-cloud-bound-20261122不存在，旧无绑定方案目录mcp-cloud-20261122仍存在，未通过修改账本补认旧身份。
- 本机客户端/tmp/agent-cloud-mcp-bound-20261122-result.json记录轮换旧令牌HTTP401；设置页关闭MCP后显示未监听任何端口，127.0.0.1:64683连接返回61/ECONNREFUSED。测试客户端退出0，临时令牌未落盘。仅云端mkdir+审批+Undo通过，不宣称远程MCP rename/move/trash已支持。
- Bao落地目录实时返回唯一视频Bao.2018.2160p.DSNP.WEB-DL.DDP5.1.Atmos.DV.H.265.mkv，978254782B；与本轮Scout landing及catalog file951202a35d274bd88a095fa76ec6a57e关联。App获取任务显示已完成/已加入媒体库，通知页实际显示包宝宝已获取入库、933MB、11/22 12:37。没有清空用户通知。最新343.88MiB包系统codesign --verify --deep --strict退出0。
- A10准备：App中仅将CloudQA测试目录加入收藏并扫描；扫描前该范围unmatched=0，扫描后只读catalog确认测试视频及ForBirds128632724B为unmatched。开始真实媒体自愈，不将零条结果当通过。测试新增收藏需在验收后清理或明确保留原因。

A10实测缺陷：plan_d4fab55a-060d-4480-ae4a-339d8310818a / run_3fa5b590-0999-48ea-8822-94311fc12e87 / hash5f667b46a2，App仅批准ForBirds单文件rename，云端成功并显示自动重扫；只读catalog file97162...实际文件名已变，但type仍unmatched、tmdbId空。不能把重扫提示当完成匹配。根因扫描按相同大小复用旧未匹配元数据，忽略名称变化。已App Undo恢复原名。源码调整：仅文件名/大小未变的已匹配条目复用缓存；unmatched重扫允许重试，manual元数据保留。53项定向回归及类型通过，待最终签名包实际复验。

A5找源记忆正向：获取成功后App找源记忆页实际有works-baobaobao-4k，绑定本轮CloudQA connected storage。仅删除本轮失败测试记忆niao-empty-share-quark-b，App提示已删除；刷新后仍消失，成功Bao及其余7条记忆保留。未清空用户记忆。

A10追加安全缺陷：Undo后旧catalog fileName仍是规范中文名；再次Recipe hashd0370ffd1f竟提出愤怒的小鸟2016/TMDB153518，实际文件为ForBirds2000。未批准，无写入。修复器现改从实时handleItem.name解析标题/年份，年份不一致或媒体类型不一致不生成动作。新增旧库名滞后与错年/错类型回归，55项定向测试通过，最终实际复验待新包。

A10第二轮修复包实际运行：hash3adec00081 / run_9464a6b4-593e-4a97-85a3-2180299fe4eb正确建议ForBirds2000/TMDB13930；执行云rename成功后扫描确已重试，但仍unmatched。继续定位规范名(2000)未从扫描searchTitle去掉，重复把年份放在title与year；已Undo恢复测试文件。四种英文/中文括号的失败回归复现，修复后59项定向回归、类型检查通过，最终包/tmp/agent-repair-normalizer-build.log等待实测。此时A10仍未通过。

### A10真实云盘自愈完整正向（最终包）

最终包/tmp/agent-repair-normalizer-build.log已实际原生Quit再启动。App重跑媒体自愈，run_397d0807-e94c-4430-b3f3-3396d074fdc9 / hash7cb51dea82，仅批准ForBirds单条rename。实时云端文件ID97162a6c896c43d5b337bd9248cd3f19保持，名称改为鸟！鸟！鸟！ (2000).mkv；自动单目录重扫后只读catalog为type=movie、tmdbId=13930、name=鸟！鸟！鸟！、scrapeRetrying=false。主文件页实际显示已匹配片名，Acceptance.Show.S01E02.mp4保持未匹配且未改名。**真实重命名→自动重扫→正确影片匹配通过**，不是仅看到重扫提示。本轮新增59项相关定向回归/类型通过；未提交推送。

A14有效视频恢复专项开始：App新会话实时读取Quark源和Baidu /BoxPlayer-E2E目标，确认无同名后仅复制97162.../128632724B，conflict=refuse、不删除源、不猜SHA。创建rly_e9d4fb8d-cf99-4643-8813-a0f2ffcc6385，download454eab10-9e5c-46e9-ac90-23ef6e660200。App暂停后relay paused、底层download paused，offset4193263B，尚未完整落缓存、未上传。未算完成。

A14重启恢复后置：两次暂停采样offset4193263B稳定；原生正常Quit、同包同数据目录启动后，relay/底层下载仍paused、原ID与4193263B保留。通过App运行证据点击断点续传后复用同downloadID进入running，但首次新采样offset1211358B低于原断点，说明本轮重新下载，不能算字节级断点成功。其后进度持续增长，尚未上传/完成。当前强ETag字段存在，但不凭此倒推重启前响应/复用方式；下载回退准确原因尚未确证。

A9续验：Sources夸克根路径下拉可实际显示回收站，但AX将两个选项合为普通文本，键盘无法进入，坐标点击亦未进入。DirTopPath仅补menuitem角色、名称与Enter/Space操作，新包/tmp/agent-trash-navigation-build.log已构建，尚未加载（避免打断运行中接力/只读查证）。不将入口显示当回收站列表通过。

Scout追更样本准备：Forky只找到阿里线索，未创建任务；Pixar Popcorn实际3个夸克分享同规格单一合辑722676627B，无法确认逐集覆盖，未创建任务。改查Dug Days逐集样本，不以无资源/合辑充当追更成功。

A14续传缺陷源码复现：无验证器的范围探测错误带If-Range空字符串；旧串行前缀在threads>1重启时重新划分分片，从0下载。两个新增合成断言均先失败，修复后完整transfer::40项通过。原真实任务已App暂停于108223454/128632724B，同下载ID454eab10...，准备签名新包从此断点复验，不修改账本/部分文件。

A14修复包真实复验：App暂停于108223454B，正常Quit、签名包实际启动后同download454eab10...从该断点恢复，新采样110090125B，未回退。最终源下载128632724B、SHA256=0f3d755170a0e5964adf566c1ecb8af149edb5a04b73db9a16903cb20617ea0a。转入百度上传94ea36db-4a91-4419-a74b-e42ac1d25e29；App暂停后底层paused/offset125829120B，完整受控缓存存在。再次正常Quit/同数据目录重启，ID/offset125829120B/完整缓存保持；App恢复后同uploadID完成、目标/BoxPlayer-E2E/鸟！鸟！鸟！ (2000).mkv，随后relay completed且staging文件不存在。**真实下载断点+上传暂停+上传重启恢复+清缓存通过**。正在从百度独立下载目标核对SHA，不能以编排completed单独替代内容回读。

A9回收站正向：菜单可访问性修复包实际加载后，AX独立暴露“回收站”菜单项，点击进入真实Quark回收站8项。实际看见本轮duplicate-a.txt159B（旧副本），其他项未操作。只选该副本点还原返回此来源不支持该回收站操作；源码supportsRemoteTrashRestore明确排除quark，现有Quark确未接入restore。**体检哈希去重→L3双确认移入回收站→回收站实物验证通过；App还原未支持/未通过**。未永久删除或清空回收站，旧副本继续保留。

A14落点鲜读：App新run_c6efa3a9-784f-4c01-b3d8-51d4f0fcd35a实时列Baidu /BoxPlayer-E2E返回5项，目标鸟！鸟！鸟！ (2000).mkv/128632724B并签发新句柄；Quark鲜读确认原97162...保留。独立下载弹原生目录面板但Open按钮一直disabled；/private/tmp及workspace专用目录均如此，Raise/Return不改变。已显式Cancel并Stop本轮重试，未创建新下载任务。transfer_entry选择器补发起window父绑定，待新包验证；不把下载目录已选择当回读成功。

助手长查证缺陷：Dug Days连续6轮只读工具完成后没有总结，亦未创建追更。保留6轮执行边界，耗尽时明确追加未完成提示；TMDB候选ID/类型/年份及分享层字节数/前5条目作为有界不可信摘要保留，避免下一轮只剩数量而重复查证。38项相关回归及类型通过，未将此源码修复算真实追更成功。

### 当前阻塞与继续入口（2026-11-22 14时后）

/tmp/agent-dialog-parent-build.log签名包构建成功343.88MiB，包含父窗口绑定、6轮耗尽提示、有界候选摘要。尝试App原生菜单重启时工具突然cgWindowNotFound，精确包路径重新连接仍失败；尚未重启加载此包，未将父绑定修复或摘要修复宣称实机完成。当前旧App无活跃下载/上传/MCP（接力completed，独立回读原生面板已Cancel、Agent已Stop）。已请用户恢复桌面主窗口；不以绕过桌面授权的CLI下载代替App验收。

继续顺序：原生Quit并启动最新包→Baidu目标128632724B独立回读，目标SHA应0f3d755170a0e5964adf566c1ecb8af149edb5a04b73db9a16903cb20617ea0a→追更只复查Dug Days一个已知公开分享46c0a00ec2ac/目录105c7fbcf57c4c2fba307cdad9f52069（先前实际列5视频），查询真实TV元数据，若五集总2GiB以内再创建track到Quark CloudQA。此前会话六轮耗尽没有创建任务；不能将五视频回执当追更已通过。其它可用5视频公开分享fdce7fa53935/5c41443db1b0498e816b4acadcc562ec、15f8f0870397/4bc28ec02601412cae7b8e979f94bc19。不要重查全部16个分享再耗尽。

保留现场：CloudQA测试收藏本轮新增，源ForBirds已正确匹配并保留；旧无绑定MCP目录仍在；old duplicate-a159B在Quark回收站且App不支持restore。没有永久删除，未提交/推送。

### 2026-11-22 恢复窗口后继续

用户恢复前台后原生菜单Quit旧进程、精确包路径启动/tmp/agent-dialog-parent-build.log新包。实际回读再次弹目录面板，Open已可用；工作区inspection/agent-relay-baidu-readback-20261122点击Open成功，原生单文件任务8e37a57e-62cd-488e-8228-b8a779a1b6b2创建并running（128632724B）。父窗口绑定实机正向通过；正在等待目标独立下载完成核对SHA，未提前宣布内容回读通过。

A5逐集获取实测：App通过TMDB核实Dug Days=tv114501/2021（中文逗逗的日记），公开夸克分享46c0a00ec2ac目录105c7fbcf57c4c2fba307cdad9f52069真实S01E01-05五文件，共1261761824B。mode=track新run c636331a-163d-458f-aac8-66b9403d2255，目标CloudQA/bp_b160416f340153e7fd6a。步骤有两次transferCandidate→moveToSeason→inspectTargetDir→markObtained五集→discardStaging→finish，但最终failed（workflow_failed: 网盘不支持此获取操作），不得计追更通过。持久化season初始storageDirectoryId为空，episodeStates未写入，需复验真实文件/恢复落库。

定位nativeRuntime外层Proxy虚假暴露可选withCleanupBudget，真实QuarkStorageExecutor不存在该方法；工作流withStagingCleanup在finally调用后抛错。用原withStagingCleanup与真实原生代理的合成回归复现同消息；修复仅在host能力声明层不暴露未实现的cleanup reserve和batch subtitle方法，不修改104份指定原工作流。13项host回归/65断言、host类型及104份审计通过，构建/tmp/agent-scout-cleanup-build.log等待实际复验。

A7批量条件入队：App按Acceptance.Show.S01E02前缀+mp4/srt后缀在真实Quark CloudQA筛选，仅2个实时句柄一次调用transfer_queue_downloads。原生目录面板切到/private/tmp/BoxPlayer-AgentBatch-20261122时AX setValue后Open禁用；改为点击GoTo输入框/Cmd+A/typeText实际键入路径（含末尾斜杠）/Return，Open可用。说明之前把全部禁用现象归因父窗口不足，记录已校正。选目录后实际产生video3e6c80ed-38f1-459e-a340-6688ab132fc8与srt e1793372-aad0-4807-b97f-05d20b8abcd2，仅两项；字幕已completed并匹配原SHA，视频等待结束。

A7双文件条件下载正向完成：视频3e6c80ed...completed/11302222B，真实文件SHA256=30f19d65b19f606f5352deb956843692cb6cee9a5bcfb43fce549f94e3bd29ce；字幕e1793372...completed/65B，真实SHA256=70fbc68f76081597b2f98b92e1f1349eea84333eeb1bf52b5d63a35de83f2b70。专用目录仅上述两文件，其他目录/电影/MD/TXT未入队，真实条件筛选→一次双任务→实际字节内容一致通过。

A8多格式多文件问答正向：原生选择器仅选/tmp/BoxPlayer-AgentDocFormats-20261122内合成三文档，上传到Quark CloudQA全部completed：PDF665B/fid9f7ee93861384c41a1279c9e5a3a6cea、DOCX860B/fidb838841017bc4235b246f531de3f5804、EPUB1796B/fide72e927891954c5291450d1615bad179；无覆盖。App doc_insight_analyze仅选这三fileIDs，实际解析3/3、SHA核验、generateRenameDiff=false。回答预算1200CNY、Remaining task字幕校验、保留原文件直到独立目标回读SHA匹配，均对应正确原文和文件名；retrievalMode=lexical_fallback，charCount89/102/95，未假装向量检索，无写入。结合此前MD/TXT内容改名+Undo，五格式各自真实云端读取已有正向；200MiB边界/内容改变写前拒绝仍按合成测试和待补边界区分。

A14独立内容回读正向完成：Baidu下载任务8e37a57e-62cd-488e-8228-b8a779a1b6b2 completed，实际文件inspection/agent-relay-baidu-readback-20261122/鸟！鸟！鸟！ (2000).mkv为128632724B，单独读取文件计算SHA256=0f3d755170a0e5964adf566c1ecb8af149edb5a04b73db9a16903cb20617ea0a，与Quark源下载及relay校验一致。结合前述源仍在、Baidu鲜读正确落点、下载续传、上传暂停重启同ID恢复、staging清理，**本轮真实有效视频跨盘接力闭环通过**。没有把单一completed代内容核验，没有删除源。

A2条件筛选补测：实际source_cross_search只传Quark/Baidu两UUID、AgentQA20261120，返回4命中；非目录+.mkv+64B条件保留Quark两个不同fid/父目录文件与Baidu一个文件，排除Quark同名测试目录。不存在其他大小命中时如实说明，不伪造排除项。

### 2026-11-22 追更收尾成功与新发现的季集入库缺陷
- 真实夸克新运行 `9705a99d-6624-47fc-811a-64ae94ef31cc` 已 succeeded，完成于北京时间15:33:10；复用了此前已落地的五个MKV，不将本次重试记作重新转存。
- `tmdb_tv_114501_s1` 的五集 obtained/confirmed 已持久化。实际季目录 `9a273b347125499ab99103697e2ef595`，文件01–05.mkv总计1,970,973,667字节。verifiedFileIds尚为空，未声称该字段已回填。
- 后置检查发现五条媒体库记录仍unmatched：数字文件名加网盘不透明目录ID无法提供片名/季号。当前补齐原生获取快照→landing scanner→catalog的明确媒体提示，且复核响应ID/季集及手工数据保护。
- 合成回归：catalog/landing/descriptor共47项通过，host storage9项通过；前端/host类型检查通过，104项指定workflow文件审计通过。签名开发包正在构建。
- 新修复尚未真实验收：本次电脑操作工具返回cgWindowNotFound，库存仅证实BoxPlayer Dev进程运行，无法确认窗口。已请求恢复窗口；不将源码/合成检查记为真实网盘通过。

### 2026-11-22 新包真实夸克季集入库回归
- 已实际Quit并启动元数据提示修复包。新建同作品被拒绝，未创建新任务；随后从App任务页点击旧失败任务c636331a的“重试”（使用产品重试语义，会更新该任务状态，不称为新run）。15:50:53北京时间真实结束succeeded。
- 原生只读按五个既知fileId核对，01–05.mkv均type=tv、tmdbId=114501、seasonNumber=1、episodeNumber=1–5、scrapeRetrying=false。App“所有电视剧”出现逗逗的日记；详情显示共5集及松鼠/小狗狗/气味/花/科学各集简介。未点击播放或观看标记。
- 追更页5/5/5，点击立即巡检显示“全部追更巡检完成”，未重复转存。该步骤证明完整季巡检，不代表缺集或未来新集补全均已实测。
- 又发现详情来源误显示阿里云盘，实际source仍为真实夸克；nativeFile漏传cloudType且详情默认猜阿里。已修复映射及未知来源文案。另将重复追更的领域错误显式安全透传，避免误报存储失败；不转发provider任意错误文本。
- 后续合成检查52项与host13项通过，双类型检查与104workflow审计通过；来源文案及重复追更提示新包待实际回归。

第二个修复包已完成签名打包（/tmp/agent-landing-source-build.log，343.88MiB），但重启前电脑操作工具连续两次返回cgWindowNotFound；尚未加载第二包。因此来源标注及重复创建错误提示仍是“源码/测试/打包完成，真实回归待继续”，不能算通过。已请求恢复当前桌面可见窗口。本轮未提交或推送。

### 2026-11-22 当前总表整理及继续实测
- 已将顶部旧局部状态改为完整A1–A15当前表，每项分别列真实通过范围与待验证；历史过程保留，不再让首屏旧失败误导当前结论。
- 原生Quit后启动agent-landing-source包，App详情五集仍存在，来源显示“夸克网盘”。同目标仅一次重复scout_create_run明确返回“该媒体已加入追更，不能重复创建；请使用立即巡检或换源”，未新建run。两项实屏回归通过。
- 换源页选默认“逗逗的日记(tmdb_anime_114501)”，填写仅S01E01、较小中文字幕版本、不动2–5集及保留原版要求，真实提交失败“找不到该作品的追踪记录”。没有换源任务，不记通过。
- 根因表单从展示分类anime重建作品Key，原生目标实际tmdb_tv_114501。改优先使用原生targetId内作品标识，缺失时anime归TV；同时历史消息查询使用相同Key。15项控制台回归及类型检查通过，签名构建/tmp/agent-replace-identity-build.log。等待新包真实重试。

换源修复实机追加：agent-replace-identity包已签名且通过原生Quit/精确路径实际启动。默认选项现在tmdb_tv_114501，同一S01E01要求提交成功，message msg_d719b0b1-ba13-4249-9456-b395b9871564，真实任务fb44f405-ab5e-416d-b873-68cea02275a4/kind replace_request/running，App历史显示processing。默认作品标识及提交修复通过；换源完整后置尚在观察，不以入队算通过。

### 单集换源真实结果与未通过条件
- fb44f405-ab5e-416d-b873-68cea02275a4于北京时间18:01:34 succeeded；本轮工单done并绑定同run。新文件24f3c27158664db589828de291763172 / S01E01_Squirrel!.mp4 / 290228589B实际位于原Season 01；App鲜读run_c24ce1cc-121f-45ed-bb68-2b9c713e60c6签发6句柄。原01.mkv及02–05的文件ID/大小/父目录全部保留，符合旧版保护语义，不将保留旧版本身算bug。
- rejected_resources持久化本工单S01E01旧01.mkv497710546B。新版本小于400MiB已有证据，但中文字幕未被证实，指定带字幕候选转存出现code32003容量限制；不把“换好1集”通知当全部需求达标。原生reply.note确实保存字幕未核验/容量失败说明，控制台却未透传或展示reply，导致用户只能看到成功。
- 增加有界工单results投影（仅episode/outcome/note/size，链接/凭据脱敏）和App逐集结果说明，明确新版本落地与旧版保留，并展示限制。16项Vue、5项host回归、双类型检查、104workflow审计通过；/tmp/agent-work-results-build.log构建中。实际结果说明展示仍待新包复验，不提前算通过。
- 完成上述真实只读核验后再次取AX出现cgWindowNotFound。当前无运行中换源任务；MCP关闭，未清理回收站或删除其他集。

工单结果说明包最终签名构建成功，343.88MiB（agent-work-results-build.log）。窗口仍无法连接，未重启加载该包，展示修复仍待实屏；完整A1–A15计划未标完成。当前总表已包含真实换源后置、字幕待证、容量限制及下一步，不提交/推送。

### 2026-11-22 恢复前台后的工单结果与A6真实变更保护
- 实际原生Quit并启动agent-work-results包，换源历史[done] S01E01显示“已落地新版本（旧版保留）”，完整呈现中文字幕未核验及code32003容量限制；坏源列表实际显示1条01.mkv记录。结果展示修复实屏通过，不把字幕需求标为达标。
- A6新计划plan_3297aa8e-4c4a-4919-a988-6bae10b782b8/run_82a42c98-f551-4a4b-bb96-6e2db19537e6/hash2d4641658c，视频rename勾选、字幕未勾。通过Sources真实夸克CloudQA文件界面将Acceptance.Show.S01E02.mp4改为Acceptance.Show.S01E02.external.mp4，再批准旧计划：UI stale，原生run stale/AGENT_PREFLIGHT_STALE，视频回执failed、字幕无回执。plan审批状态approved与run执行stale分开记录，不混为成功执行。
- 随后Sources恢复原视频名并刷新确认原名及字幕原名存在。真实计划外变更→写前拒绝通过，未执行计划目标名。
- 同时发现普通文件rename实际成功却报“夸克文件详情标识、名称或父目录不匹配”；恢复改名也同样误报，均鲜读确认已发生而未重试写入。后置确认对详情字段不完整/滞后缺少父目录列表核对。补只读严格列表回退，复核ID/名称/类型与父目录，POST不重发；负向字段不符仍拒绝。失败回归先复现，修复后70项定向及类型通过，/tmp/agent-quark-postcheck-build.log构建中，待实际双向改名新包回归。

### 2026-11-22 普通文件改名复测未通过与索引清除隔离
- 第一版列表回退包实际启动后，测试文件改为postcheck名称仍误报失败，不能判修复通过；随后经App恢复原名，独立刷新确认Acceptance.Show.S01E02.mp4及字幕原名在位。
- 核对普通层使用file?fids，而已真实工作的原生QuarkCookieClient使用file/info?fid，响应为data对象。已将修改/移动后置核对切到正确identity路径，明确端点参数白名单，保留列表回退与严格检查。回归fixture改为真实协议，70项通过/类型通过；第二包agent-quark-info-build.log待新包实测。首版误判已记根LESSONS。
- A13清除前百度索引19条，仅/根14与/BoxPlayer-E2E5；其他来源58条。App运行证据页点精确百度sourceId下“清除索引”，来源由4减为3；只读核对百度0，其他58条全列有序SHA与清除前一致（9cbb0c7664071a1719017fff1250755fd764359323204b1688c7cea5d82172df）。单源清除隔离通过，未删除云文件。
- 新会话准备仅重读百度/和/BoxPlayer-E2E及本地索引搜索时，setValue返回cgWindowNotFound，重连同错；指令尚未确认输入/发送，未重建缓存。当前百度索引暂为0，其他索引原样，恢复窗口后须先完成App重读并核对19条恢复，不把单源清除当重建已通过。

### 2026-11-22 百度索引重建实际完成
- 恢复前台后确认此前重建指令已在输入框但尚未发送；本轮点击发送，实际run_cd912673-b6bf-447c-b2ad-11536d954fe2 completed，无错误。
- source_list_directory仅百度/和/BoxPlayer-E2E，恢复14+5=19条；source_local_index_search同来源查询AgentQA20261120命中64B测试视频1条，2ms。全索引77条，仅代表已覆盖目录，不宣称全盘或万级性能通过。
- 独立只读核对其他来源58条全列有序SHA仍为9cbb0c7664071a1719017fff1250755fd764359323204b1688c7cea5d82172df，与清除前一致。真实单源清除→其他来源隔离→实时重建→本地检索通过；百度缓存已恢复，不再处于0条状态。
- 随后原生Quit并启动agent-quark-info端点修复包，Sources同一夸克视频改为Acceptance.Show.S01E02.verified.mp4，弹窗正常关闭、列表自动显示新名，没有旧误报；正在恢复原名并核对后置。

### 2026-11-22 普通改名修复真实回归通过及A9准备
- file/info端点修复包实际Quit/启动。Sources进入同一夸克CloudQA，Acceptance.Show.S01E02.mp4→Acceptance.Show.S01E02.verified.mp4成功，弹窗关闭且目录自动更新；恢复原名也成功，无旧失败提示。独立刷新仅见视频原名与字幕原名，临时名不存在。真实普通改名/恢复/后置确认通过。
- 准备A9时Sources实际进入mcp-cloud-20261122，显示0/0与空文件夹。该目录为前轮专用无绑定MCP残留，不改旧账本，不将清理当旧方案Undo。
- 检查清理执行器发现empty_directory原仅规划期探测子项，写前stat不包含子项变化。新增执行前directory_is_empty复核，未知拒绝、非空stale；定向完整执行合成测试空目录成功/新增子项0写入已通过，Agent串行回归进行中。尚未对真实空目录执行清理。
- 通过App另提交仅预览recipe_hygiene_scan（Quark CloudQA，自定义largeFileThresholdGiB=0.01），用于验证真实大小提醒与默认未选L3，不把该阈值说成默认2GiB。当前等待报告。

### A9真实空目录计划、后续子项与执行拒绝
- App单次recipe_hygiene_scan产生plan_027e3912-7023-41d1-9521-02c510059f55/run_493922c3-d93d-4791-9b0d-ed7a8901b931/hashe6897d36f2，自定义0.01GiB阈值报告2大文件（仅提醒，无大文件清理动作）、1组已核验重复/2文件超限未知、2空目录。3条L3动作初始全未勾选；没有清空未知或伪装全量去重。
- Sources已确认专用mcp-cloud-20261122为空后，通过原生系统选择器仅上传53B合成文本BoxPlayer-EmptyGuard-20261122.txt。task b405ae0e-f174-41b5-af6c-8759fa4fa1fe completed，真实parent 3e88d7b5a44040329a75e6c675dceac5，file b849f3c18c354b3b9982810ad52b2d4b。Sources刷新实际列出该文件。
- 空目录guard新包实际Quit/启动，只勾mcp目录动作并L3二次确认后批准旧计划：UI stale，“目录已不为空，已阻止空目录清理”；原生run同stale/AGENT_PREFLIGHT_STALE。另两动作未勾。Sources重新下钻仍有1个53B文件，目录及内容未删。真实规划期空→新增文件→执行前守卫拒绝通过。
- 清理测试收尾准备把53B文件移到CloudQA父目录。整理菜单AX合为文本，坐标尝试未打开目标选择器，返回无可移动文件/目标，未见移动。给四菜单项补menuitem/名称/键盘入口，类型通过，agent-organize-menu-build.log构建中；需新包精确操作后再正向空目录清理。不把该菜单尝试算通过。

agent-organize-menu-build.log最终签名构建成功343.88MiB，重启前AX与精确包重连两次均cgWindowNotFound；已请求恢复前台。菜单修复尚未实际加载，不算通过。原mcp专用目录及53B子项仍保留，旧清理plan为stale，不会继续执行；未以CLI绕过App搬移文件。下次必须先完成移动和正向空目录清理收尾。

### 2026-11-22 菜单修复包实际加载与空目录收尾继续
- 原生Quit后精确路径启动agent-organize-menu签名包。Sources整理菜单实际独立暴露“整体上移一层/拆开到当前目录/选择目录并移动”等项；通过明确“选择目录并移动”进入目标树，选择CloudQA父目录并提交。
- 原mcp-cloud-20261122刷新显示0/0、空文件夹；后退CloudQA看到BoxPlayer-EmptyGuard-20261122.txt/53B，实际移动完成。该文件未删除；新菜单可访问性与普通夸克move后置已正向验证。
- 新建会话点击资产体检重新读取当前CloudQA，正在生成新计划。旧hashe6897d36f2保持stale，不重试旧清理。下一步只选择mcp空目录，保留重复副本/另一个空目录，完成L3确认和回收站后置。

### 2026-11-22 空目录正向清理完整通过
- 新包精确移动菜单入口正向后，53B测试文件已移到CloudQA父目录，原mcp目录Sources显示空。新会话再次Recipe生成plan_fc629dc2-0293-4335-a322-e2a1c28eabca/run_e3a48fc1-eb42-40c3-8476-31b7a13b3854/hash25d8f3d3f3，3动作默认未选，仅勾mcp空目录+L3二次确认后执行。
- 原生run completed，唯一所选trash succeeded，另外duplicate-b与ForBirds空目录均未选且无回执。主窗目录自动移除mcp；Sources独立刷新CloudQA确认mcp不存在、53B文件及duplicate-b和另一个目录保留。
- Sources夸克根路径菜单进入真实回收站19项，实际出现mcp-cloud-20261122/0B/19:26:08。未点击还原、彻底删除或清空；旧无绑定MCP方案未被修改，这次是全新hygiene方案清理。
- 结合此前非空拒绝、哈希重复清理、自定义阈值2大文件仅提醒，A9核心流程已有真实通过；Quark还原不支持和默认2GiB实物边界保留限制。53B合成文件保留在CloudQA作为后续分享验收样本。

准备A4第一步导航时AX即cgWindowNotFound，精确包重连同错，未开始分享或改变访问权限；已请求恢复前台。当前没有运行中获取/传输测试，A9待审批项中的未选动作没有执行。


### 2026-11-22 A4组合分享真实拒绝与诊断修复

- 通过Sources仅选择公开合成53B TXT及410B MD创建组合分享；新建目标BoxPlayer-AgentShareQA-20261122，实际刷新空目录0/0，目标ID7f2c54c07ce442b1b5a0b202e458d492。
- Agent私密卡成功读取两个文件，均勾选后生成plan_172aef7e-4cf1-4b55-be41-e4647d563d02、hash09c6d3c716，run_2ee8a6ce-5f5e-4c1d-b50a-7d6879e5ff4a。App批准后receipt failed，私有转存记录rejected/task为空；Sources目标刷新仍空，无成功落点。不能把该失败算多文件通过，也不能在缺少错误码时认定具体提供商原因。
- 发现提交拒绝被统一笼统文案覆盖：新增仅持久化HTTP状态和数字提供商code的拒绝诊断；不保存/回显提供商任意message、链接或token。修复正在回归，未由源码变更宣布实机修复。


### 2026-11-22 拒绝诊断新包实测与容量接入边界

- 新增数字诊断的Rust分享专项12项通过；来源审计通过。签名构建/tmp/agent-share-rejection-build.log成功，343.90MiB；已通过原生菜单Quit并启动确切开发包。
- 同一组合分享在新卡片重新读取/双选，生成hash ce993c2562待审批方案，App批准后明确显示HTTP 404、提供商代码41017。诊断修复已实机通过，但该分享正向转存仍失败；不凭数字code猜测具体原因。下一次改用此前已成功的外部公开分享检查多文件场景，避免重复提交同一被拒样本。
- A3真实source_space_overview返回15个来源状态；只有夸克执行容量适配并返回数值。源码queryMultiDriveSpace仅进入quark/guangya分支，其余默认跳过。旧提示“当前无容量查询接口”诱导模型误称百度/阿里服务端不支持，已改为Agent未接入、容量未知，不能据此判断提供商没有API；Vue类型检查通过。此文案修复尚未重新加载实屏，不宣称多盘容量通过。
- 新包诊断实测后窗口再次cgWindowNotFound，确切路径重连仍失败；暂停的是电脑UI操作，未以CLI网盘直调或模拟结果代替App验收。全计划仍未完成。


### 2026-11-22 外部分享子目录多选真实成功

- App只读调用PanHub检索及share_inspect_tree，实际验活并下钻5个外部夸克分享；最小MP4版5集共1261761824B，不把推广文案当指令。ForBirds公开分享仍只有单文件，不用来冒充多选通过。
- 新验收会话继续锁定Quark目标7f2c54c07ce442b1b5a0b202e458d492，私密分享卡进入小逗的日子.2021子目录。仅选E03(205211369B)、E04(224331088B)，其余E01/E02/E05保持未选。
- plan_9c3f085b-7e75-4fff-a83b-e24f9e2c25c1 / run_0ba11226-8059-4215-929a-d6d8cf74d5be / hash47329f18d4，App批准后completed/已落地；真实task3d3436b10c134fc6936119c178f34bf0。
- 原生verified落点：S01E03_Flowers.mp4 fidbbd6ed95a6e045cabcef0a4a5c12cdbb/205211369B，S01E04_Smell.mp4 fid31530f4da1244c3dbfb82b5843acdbca/224331088B，均在所批目标父目录；可信taskTargetIds精确绑定这两个新ID。App另发source_list_directory实际仅返回2项并签发2个handle，名称/大小准确，确认未转存E01/E02/E05。

A4收尾：App独立目录鲜读确认仅两文件，无额外目录或未选集数，子目录选择/多选/L2/真实任务/落点闭环通过。当前继续A6新目录mkdir/rename/move部分审批与Undo，未停止在单项成功。


### 2026-11-22 A6新目录回归再次复现即时回读问题

- plan_51f83d28-85a2-4435-b866-60b497f7a181 / run_f038b182-a7e2-4082-9c66-45f4ec611c10 / hasheb93075622：5个L2动作中仅勾选mkdir及E03 rename/move，E04两动作无回执。mkdir、rename succeeded，move进入reconciling。
- App文件页独立确认：目标根目录仅Season01与原名E04；Season01内为AgentAcceptance - S01E03.mp4，实际写入正确。回读核销后completed；Undo逆向move已reverted，但后续rename前一次实时读取又误报stale。正在保留严格校验前提下补有界只读重查，不重发move。
- 新回归在旧执行器明确失败AGENT_POSTFLIGHT_UNVERIFIED（/tmp/agent-move-postflight-before.log）；补正向有界重查后89项Agent回归通过。再加入Undo已确认move后同类读取守卫及测试，完整回归与新包实测仍进行中，不把源码修改当无故障实机通过。

A6修复构建前：追加Undo移动后短暂旧父目录覆盖，完整90项Agent原生测试通过（/tmp/agent-move-postflight-regression.log）；首次无放行回归的7项失败均为合成本地HTTP端口被沙箱拒绝，放行同一回归后全过。/tmp/agent-move-postflight-build.log签名343.91MiB成功，已原生Quit/启动新包，当前实际生成c62aa61444并仅选E03三动作复测。旧计划Undo全部reverted，另发App目录鲜读确认原名E03/E04且Season01不存在。


### 2026-11-22 A6修复包无手动核销真实回归通过

- 签名343.91MiB包已重新启动；plan_4d310a33-12de-4989-9286-1407f6d1535e / run_1cfbd251-fde0-4dc9-aa90-53cb885ad8a3 / hashc62aa61444。只选mkdir、E03 rename/move三项，均直接succeeded/App completed，没有点击回读核销。
- 同一App Undo一次完成undone，三receipt全部reverted，E04两未选动作始终无回执。
- 独立另发source_list_directory实时列出2个文件并签发2handle：S01E03_Flowers.mp4/205211369B，S01E04_Smell.mp4/224331088B；无Season01，父目录准确。正向执行→Undo→云端鲜读闭环通过。真实超时与重启仍另列待验证，不把有界一致性重读冒充网络超时恢复。


### 2026-11-22 A12显式Recipe模型路由真实通过

- App管理页创建临时Recipe rcp_1f9d7538-5d70-4c7a-ac27-8643b43a9e73，固定只读source_list_directory当前夸克测试目录。先选择boxplayer-cloud配置：run_8a9709c0-0775-443e-93f3-2a04904a38d7 completed，实际assistant model_id=deepseek/deepseek-v4-pro，2个正确文件。
- 同一Recipe改为已保存DeepSeek配置并再次运行：run_6fad1f60-17a8-455a-96e7-2f41bd60cbf7 completed，实际deepseek-flash，真实同目录2项一致；并未静默跟随同一全局配置。
- App删除该临时Recipe，页面恢复6项，原生count0；未改全局模型、未生成Diff或写网盘。此次是一个内置配置与一个外部BYOK的两路验证，不冒充两家外部BYOK，也未实测失败回退。结合此前自然到期提醒→待审批Diff实测，A12核心链路通过。


### 2026-11-22 Scout电影预定等待门禁及隐藏任务修复

- App TMDB只读核实Avatar4/movie216527为未来影片，scout_create_run reserve目标仅夸克7f2c54c07ce442b1b5a0b202e458d492；run fa9ff74f-f995-4953-9641-60e6361b65b1，reserved/queued，未发搜索/转存。
- 真实任务页刷新仍只显示旧7条完成记录，预定不可见且无法取消；源码证实listRuns只读active+通知，而上游reserved故意不active且无完成通知。另UI取消状态未含reserved。
- 保持上游原样，原生SQLite适配器独立有界读取reserved完整快照，合并任务列表；取消按原snapshot movie/account/storage调用既有untrack事务，运行中拒绝，其他盘保留。22项host（含跨重启/跨盘取消隔离）、19项UI和两类类型检查通过，构建/tmp/agent-reserved-visibility-build.log进行中，真实显示/取消待新包复测。


### 2026-11-22 电影预定列表与取消真实回归完成

- /tmp/agent-reserved-visibility-build.log成功签名343.92MiB，已App Quit后启动新包。实际任务页显示“阿凡达4：图鲲骑士 已预定 quark / 已预定，上映后自动获取”，预定跨重启可见。
- 只点击该任务的取消，提示任务结束，刷新任务列表不再有该作品。只读数据库该run count0，原有DugDays追更仍1条；未改变其他任务、未转存该未来影片。reserve等待→可见→取消闭环通过。
- 继续点击真实清理异常暂存进行当前网盘巡查；空巡查不代替异常样本恢复正向验收。


### 2026-11-22 Scout异常空暂存真实清理

- 无样本巡查扫描2盘/清理0/恢复0只算调用；随后Sources在CloudQA专用DugDays作品目录实际新建staging-agentqa-empty-20261122，刷新为Season01+空暂存2项。
- 主窗点击清理异常暂存，报告扫描2盘/清理1/恢复0；Sources独立刷新只剩Season01，样本消失。原生removeDirectory走trashFiles，未永久删除；未触碰剧集视频。含文件暂存恢复仍待下一步。


### 2026-11-22 非空暂存真实发现动画分类缺口

- Sources新建staging-agentqa-recovery-20261122于专用DugDays作品目录，将A4新转存的E03副本fidbbd6ed95a6e045cabcef0a4a5c12cdbb/205211369B从AgentShareQA移动进去；该副本独立于原Season01五集。AgentShareQA当前仅E04，非误丢文件。
- 实际暂存巡查返回queued0：host将所有target根仅赋tvCid，而该作品title.type=anime，seasonsForShow严格分类因此未匹配；UI还遗漏skippedUnmatched。
- 修复为按每个storage实际TV/Anime状态设置对应分类，保持上游不变，报告显示未匹配/未移除；新anime非空恢复回归4项host、16项UI和两类typecheck通过。签名构建/tmp/agent-anime-staging-build.log进行中，真实非空恢复仍待新包。测试副本保留上述暂存，不把0恢复当通过。

非空恢复新包接续：/tmp/agent-anime-staging-build.log成功签名343.92MiB，原生Quit/启动后再次点击清理异常暂存，报告扫描2盘/queued1/skippedUnmatched0/notRemoved0。真实恢复run f2020492-55eb-4887-a3ce-c522b201e935，staging fid44e2f988327c4628bc633d6856e7045c，原生succeeded/finished2026-11-22T13:57:53.642Z。正在App独立鲜读作品/Season01确认实际文件去向和原集保留，不以任务结束状态替代落点后置。


### 2026-11-22 动画非空暂存恢复清理后置通过

- 新包真实queued1且恢复任务succeeded，步骤记录依次readSkill/inspectStaging/inspectTargetDir/readSkill/inspectTargetDir/discardStaging/inspectStaging/finish。此样本为已有完整季中的E03测试副本，走检查后discard，不冒充缺集补入。
- App独立目录读取作品只剩Season01，搜索staging-agentqa无结果；精确另发source_list_directory到Season01返回6项，ID/父目录/名称/大小与此前完全一致：原01–05.mkv及S01E01_Squirrel!.mp4均保留，未替换。
- A4新转存E03副本已作为此次恢复样本被清理；AgentShareQA当前仅E04。原五集及原换源E01未动。非空完整季暂存恢复清理通过；真正缺集落入与字幕仍待后续，不以succeeded或discard推导补集成功。


### 2026-11-22 A13直接本地快照入口补齐（尚待实屏）

- 发现原SQLite索引只能经在线模型工具发起，不足以给用户直接离线操作。EvidenceAuditPanel补关键词/单源表单，复用agent_index_search；仅SQLite，不调用模型/provider，不自动签发写权限，显示快照时效警示、耗时与结果元数据。
- 31项P4回归通过，新增表单行为断言只发生一个agent_index_search且携带指定sourceId，界面结果/耗时/写前校验提示正确；Vue typecheck通过。签名构建/tmp/agent-local-index-ui-build.log进行中。
- 准备真实快照复测时窗口再次cgWindowNotFound，重连失败；该入口尚未加载/实屏验收，不能计离线通过，也没有人为插入万级假目录冒充云盘。

A13新入口构建最终成功：343.92MiB签名包，/tmp/agent-local-index-ui-build.log。末次确切App路径重连仍cgWindowNotFound，尚未Quit当前旧进程/加载新入口；待窗口恢复后继续真实快照操作。此前A4/A6/A12/电影预定/anime暂存结果均已按实际后置更新，不宣称全量完成。


### 2026-11-23 本地索引入口首次实屏

- 已原生Quit旧进程并启动本地索引新包，在运行证据直接输入S01E04并限定夸克，真实快照命中1项/1ms/totalIndexed79，file31530f4da1244c3dbfb82b5843acdbca、parent7f2c54c07ce442b1b5a0b202e458d492、224331088B正确；未发送模型请求。
- 原生来源下拉选择百度后AX仍显示夸克，实际查询AgentQA命中2条夸克64B，明确不计百度通过。发现来源只显示UUID且旧结果容易与新选条件混淆，改为带账户名称的显式来源按钮，条件变化清空旧结果；回归与新包复验进行中。


### 2026-11-23 本地索引双来源直接检索通过

- 来源按钮修复31项P4回归及typecheck通过，/tmp/agent-index-source-picker-build.log签名343.92MiB成功，App原生Quit/启动新包。
- 运行证据页直接点“我的 百度网盘”，Value:on后输入AgentQA20261120，命中1项/1ms/总索引79：file330000706526820、parent/BoxPlayer-E2E、64B。
- 改点“我的 夸克网盘”，旧结果立刻清空；输入S01E04再查询命中1项/2ms：file31530f4da1244c3dbfb82b5843acdbca、parent7f2c54c07ce442b1b5a0b202e458d492、224331088B。来源隔离、名称和切换行为实屏通过。该表单只走原生SQLite，不发模型/提供商请求；没有断开机器WiFi，不能称实际断网环境通过；79条不冒充万级性能。
- 同批A1全局搜索接力：搜索页AgentQA20261120实时命中夸克3项+百度1项；点让助手继续处理，新会话搜索上下文保留，助手重新取得4个只读句柄，确认无TMDB匹配后未创建Scout任务。没有把同名/同尺寸当成已做内容SHA去重。


### 2026-11-23 混合分享与专用缺集验收启动

- App批次share_inspect_tree：外部ForBirds有效128632724B；构造不存在的Quark share ID返回alive:null/操作失败；不支持域名返回unknown/null。准确分类有效1/明确失效0/未知2，没有把协议失败当死链，且无转存或Scout创建。明确过期样本仍未覆盖。
- 为验证单集缺口，Sources仅将专用DugDays原05.mkv（fid6cf17c768e9845feae250ce30e339a36/425560240B）移动到AgentShareQA备份目录；原Season01鲜读剩01–04及S01E01_Squirrel共5项，未删除文件。测试追更旧任务公开状态摘要保存/tmp/agent-tracking-before-reset-20261123.json（6条，无凭据）。
- App点击该唯一测试追更取消并点击确认，但后续数据库核实原追更/旧6run仍在，取消并未生效；此前操作不能记作取消成功。随后委派mode=track重建TV114501、目标严格CloudQAcdaf7915d50e4ccc8c90a88ccc8661c8、无备选盘；要求识别已有1–4只补E5。任务创建/实际落地尚待核验，备份原05保留。

缺集验收纠正：Agent复核原追更仍在且不能保证scout_create_run单集范围，未创建任务；原05备份仍保留。正在查取消popconfirm事件，不能将点击动作当成功状态。


### 2026-11-23 追更取消确认的实际操作缺口

- 两次AX确认后弹层仍在、后端追更记录未变；截图显示正确作品确认弹层，坐标点击又返回noWindowsAvailable。因此只确认电脑工具未成功触发，不把它直接归因为原生取消API失败。
- UI改为具名作品/季的固定alertdialog确认区及原生button，复用原取消API和国际化键；等待成功才关闭，失败保留确认。20项页面/Scout回归与Vue typecheck通过，/tmp/agent-tracking-confirm-build.log构建进行中。
- 原05.mkv已安全在ShareQA备份，Season01剩原1–4及换源E1；旧追更仍在，未创建新补集run。新包取消/后置及补集尚待继续，未以源码或确认点击算完成。

追更取消新包实测：/tmp/agent-tracking-confirm-build.log成功343.92MiB，原生Quit/启动新包；固定具名确认点击后页面显示“还没有追更任务/已取消追更，网盘文件不会删除”，原生tracked count0。取消真实通过。另开会话只提交一次track创建，目标同CloudQA非ShareQA、无force/备选盘，允许专用目录正常整理并要求核验已有1–4/补E5。新run和实际落点仍待核对。


### 2026-11-23 Scout单季缺E5真实补全闭环通过

- 新确认区取消旧测试追更后tracked0，再仅提交一次track创建run23e6eb52-d7f5-4d8a-9961-24c90063ac52，type1_package_init；真实运行2026-11-23T02:39:03.291Z–02:40:05.291Z，最终succeeded。步骤含inspectTargetDir/searchResources/transferCandidate/inspectStaging/moveToSeason/inspectTargetDir/markObtained/discardStaging/finish。
- App独立source_list_directory季目录返回6项：原01–04的ID分别d7316b95dc714012ba1dbf9352abdb00、dba32e8fe6ab475496adcf9a70d69908、4237276817ca4903aa86f428be90601c、07c089bb50064bbd9b07759bdd0411f7，名称/大小均与基线完全一致；原E01mp4 fid24f3c27158664db589828de291763172/290228589B保留。
- 仅新E5：Dug.Days.S01E05.2160p.WEB-DL.DDPA5.1.HDR.HEVC-FLUX.mkv，fid74aaa1ec9a3f45ff89617ea10824c0cd/1468888077B/parent9a273b347125499ab99103697e2ef595。备份ShareQA仍有原05 fid6cf17c768e9845feae250ce30e339a36/425560240B和A4E04副本；未覆盖备份。
- App追更页5/5/5、本季完整；开发video_catalog中该新fileId实际tmdbId114501/season1/episode5，完成后自动入库。新播集自然到来与字幕不据此算通过。


### 2026-11-23 半屏真实结果页面复查

- 原生Window→Move&Resize→Left，保持左右分栏；真实追更5/5/5卡片及各操作按钮未重叠，顶栏和Recipes按行换行。
- 运行证据页长AgentQA文件名将状态撑出卡片，长来源ID也溢出，清索引按钮被挤换字。已补min-width:0、强制长词换行、rowhead可换行、状态和按钮不缩不拆字。来源按钮在半屏正常。待签名新包同尺寸实屏，不把CSS修改当通过。

半屏修复实机收尾：/tmp/agent-evidence-narrow-build.log签名343.92MiB成功，Quit/启动后相同Window→Left半屏截图显示长文件名可换行、completed/cancelled状态留在卡片内、来源ID不溢出、清索引不拆字；来源按钮仍可换行，左右分栏保留。已使用Return to Previous Size恢复窗口尺寸。亮暗主题仍待补，不据此称全部尺寸主题通过。


### 2026-11-23 本地索引继续复测与MCP缺口修复中

- 当前已加载签名开发App，运行证据直接选择百度/关键词AgentQA20261120，实屏命中1项/3ms/总80项，file330000706526820、parent/BoxPlayer-E2E、64B；改选夸克旧结果清空，S01E04命中1项/1ms/总80项，file31530f4da1244c3dbfb82b5843acdbca、224331088B及ShareQA父目录正确。没有调用模型，机器没有断网，不计实际断网/万级通过。
- A15云盘rename/move/trash原代码明确拒绝，正在补夸克可信实时stat签发Handle，客户端名称/大小不作为快照；改名移动L2、回收站L3仍需桌面审批。源码、合成回归与真实云盘结果分开记录，当前尚未构建/启用/实测此扩展。

MCP扩展合成回归：完整Rust agent::共103项通过（包括本地HTTP审批/Undo、夸克请求父目录/根目录/移动目标拒绝及真实快照元数据完整性），/tmp/agent-mcp-cloud-agent-regression.log；前端P4 31项通过，来源审计通过。首次受限沙箱运行两项HTTP监听失败，提升测试权限重跑后上述103项全通过。签名构建/tmp/agent-mcp-cloud-snapshot-build.log进行中；尚未实际启用MCP服务或标为云盘通过。

MCP扩展签名构建成功344.01MiB（/tmp/agent-mcp-cloud-snapshot-build.log），原生Quit旧进程并启动新包。用户当次授权后临时开启127.0.0.1服务，未认证401；错误父目录请求被拒绝。正确改名+移动plan_83fe8eef-ff32-4688-b004-e8c996d56574/run_0ca1202e-02bc-4d2f-b46a-6c923539d542，App显示2个L2动作，桌面批准后均已落地/completed。后置独立鲜读、Undo和L3仍进行中，不据此提前记全通过。


### 2026-11-23 A15夸克改名/移动/撤销与L3真实闭环

- plan_83fe8eef-ff32-4688-b004-e8c996d56574/hash c4c7957be2df：App批准2项L2后独立source_list_directory鲜读ShareQA，DocInsight001.md同fid0cfcf087f00e44efa58b7b05f49bbd7b已变MCP-CloudQA-20261123.md/410B，目录由2增至3项；点击Undo后两个回执reverted、run undone无错误码。再次独立鲜读CloudQA15项/ShareQA2项，文档原名回原父目录、目标改名文件消失，原05/E04未变。
- plan_7320f057-d44d-458b-bdf4-dff60a699e50/run_0d6567aa-2167-4387-86f1-7842779af75e/hash ba5d9d31641f：duplicate-b.txt fid e4c4aaab8ec74fb08262a50f3b59b63a的L3提案默认0/1，逐项选择后仍需额外回收站确认才能批准。真实执行succeeded，鲜读CloudQA14项、不含duplicate-b，duplicate-a159B及DocInsight001410B保留。没有永久删除；尚未在物理回收站列表独立读取本轮条目，不能将源消失当成已恢复验证。
- 本机Python MCP客户端未认证401、错误实际父目录拒绝；完成后App轮换令牌，旧token401实测；关闭后客户端收到连接拒绝，临时进程退出。记录/tmp/agent-mcp-cloud-20261123-result.json不含令牌。
- 来源窗口截图复查：行内选择框、收藏、标记和预览图标均为平面效果；工具栏仍为既有样式，符合只移除文件行玻璃效果的范围。
- 新发现：完成/撤销的MCP方案仍保留待审批横幅。已按原生会话详情过滤approved等已处理计划，draft/awaiting_approval保留。31项P4回归及Vue类型检查通过；修复包和实屏复验待继续。
- 字幕边界已核对nativeRuntime/nativeStorage及nativeRuntime.test：仅光鸭暴露字幕落盘，当前来源清单无光鸭；当前未具备该功能真实账号条件，已请求用户在App补充来源，不将夸克视频落盘算字幕通过。


### 2026-11-23 光鸭登录失败与字幕能力澄清

- 用户尝试新增光鸭后，在读取账号身份阶段失败，不能归因为账号本身。原生guangya.rs使用POST /v1/user/me，保留GuangYaClient.validateToken使用GET；原生subject还漏解析该客户端读取的sub。已改为GET与sub兼容（旧user_id/uid/id继续保留）。4项光鸭Rust回归通过，/tmp/guangya-profile-regression.log；登录新包/tmp/guangya-profile-fix-build.log进行中，实际重新登录尚未验证。
- “当前桥接仅开放光鸭”不是其它网盘没有API。115/123上游StorageExecutor含transferSubtitleUrl(s)，Tauri对它们使用BoxPlayerStorageExecutor/open接口适配，代理隐藏字幕方法；还需结合现有账号令牌/API类型接入，不能只去掉能力gate假装已支持。夸克普通SRT真实上传已通过，是“App下载后上传”的另一条路径，不能与Provider外链离线直存混为一谈。已撤回将新增光鸭账号作为唯一前置条件的说法。

光鸭登录实机收尾：/tmp/guangya-profile-fix-build.log签名344.03MiB成功，原生Quit/启动后用户重新获取短信并登录；App已保存“我的 光鸭云盘”，主窗口侧栏同步出现该来源，Sources真实根目录5项可读，BoxPlayer-E2E原有视频与两份SRT可读。来源原生ID589503ac-8aae-4534-994b-db0a3d89e561。身份GET/sub修复实际通过，未记录手机号或验证码。


### 2026-11-23 内置字幕留空配置接线修复（真实链路待验）

- 又发现配置缺口：媒体获取设置标注Token留空使用内置服务，但boxplayer_runtime传空值使Scout字幕工具门禁关闭。现改为仅在自动中文字幕启用且私有Token留空时传非凭据标记；nativeRuntime将此标记的ASSRT搜索/详情读请求转到现有BoxPlayer内置API并适配响应。自带Token仍只走ASSRT，不发给BoxPlayer。原上游Scout源文件不改。
- 私有resourceHttp仅增加两个精确字幕路径且限制GET；不扩展任意主机。6项宿主、2项原生、3项引擎、32项光鸭列表相关回归以及两类类型检查、来源审计通过。/tmp/agent-managed-assrt-build.log签名344.03MiB成功，已实际Quit/重启加载。没有据此标记真实字幕落盘通过。
- 光鸭专用目录已在App创建：BoxPlayer-E2E父1949832485852123219下新建BoxPlayer-AgentGuangyaQA-20261123，ID1971806295223246932；Agent独立列父目录4项确认，原1.83MB视频和193/206B两份字幕保留。新空目录进入时列表解析失败，正采集仅字段类型/计数的诊断，不把错误当成功空目录。
- 实际App公开资源检索：带品牌词“黑客帝国 光鸭”0条，去品牌“黑客帝国”336条；助手展示8组计数合计138而非336，尚不能凭这个截断摘要认定所有结果均无光鸭。未新建Scout任务，未转存影片。

字幕实际测试偏好：已通过App将“自动中文字幕”从原off临时改为on，私有Token保持空白，使用内置服务。测试结束必须恢复off；记录/tmp/agent-subtitle-preference-restore.json。当前MCP仍关闭。


### 2026-11-23 光鸭电影与字幕首次真实运行

- 临时自动中文字幕on、私有Token空白，真实创建一次download/movie603至589503ac-8aae-4534-994b-db0a3d89e561的QA父1971806295223246932，无force/备选盘。run d089cdc5-abc6-4360-85f1-4116b1d1f263，connectedStorage bp_7f246e5556e016477799，最终succeeded。
- 真正执行viewSubtitleSnapshot及transferSubtitle；不等于字幕落地。独立App列QA父1个目录，电影目录1971811549964755039仅有黑客帝国.The Matrix.1999.2160p.HDR.BluRay.REMUX.TrueHD.7.1.HEVC.mkv，69691501113B，Handle hdl_d79a1dfd-ac31-4ccb-996e-2280b80af366。没有外挂字幕，通知自身也标“可能无中文字幕(兜底)”。原视频保留在专用QA范围，未动其他用户文件。
- 当前选中ASSRT候选715078；现有公开内置详情接口实测200/data[]。再次查公开候选662221有The Matrix.1999.ass和._The Matrix.1999.ass，说明并非所有字幕包都没有单文件。尚未提交后续补字幕工单，不将有候选算落盘通过。
- 发现service.toRunView硬编码fetchSubtitles:false，不能据此推断后台字幕未启用。已以真实字幕步骤/已保存任务偏好呈现，并持久化新任务字幕意图，显式任务关闭会阻止全局字幕设置强行启用。10项宿主回归通过；新增夹具枚举错误经类型检查发现并修正，host类型检查最终通过。
- /tmp/agent-subtitle-state-build.log签名344.08MiB成功，已实际重启。包含搜索完整来源计数、内置字幕、状态视图及空目录明确成功格式分类；后续真实复查仍继续。自动中文字幕仍临时on，结束必须恢复off。


### 2026-11-23 字幕第二次真实后置与偏好恢复

- 换源工单msg_c70b642b-0c6a-442b-a4e3-b5b92ccee875对应run e1b3d5b0-1892-46d7-92d7-af3b6740e595已结束；此次不当以换源流程测试仅补字幕，执行了资源搜索/转存/清理，不能称为取消成功或字幕通过。错误与防护修复见工作区根LESSONS。
- 独立App鲜读run_6d911526-c621-4761-84bf-21d7b3c0b233完成，原电影fileId1971811640813219858、名称及69691501113B保留，无字幕。留下两个新测试资源包装目录1971816040134807594与1971816011307356233，后续仅在QA范围可恢复清理，不触碰原电影。
- 自动中文字幕已在App恢复原off；MCP保持关闭。先前“临时on/结束须恢复”已完成恢复。光鸭登录已实际成功并在重启后保留。
- 新增换源入口明确仅补字幕意图拒绝（入队前），以及点击式可访问目录导航；11项宿主、74项UI回归和两类类型检查通过。尚未以新包完成实际拒绝与空目录复测。
- 字幕工具此前仅记录调用前参数，缺少结果。新增私有受限诊断，仅UUID任务ID、固定状态/原因、落盘数量和数值HTTP/提供商错误码；不记录URL/文件名/原始错误/凭据。源码与合成测试不代表真实字幕成功。

- 诊断专项13项宿主通过；随后新增日志失败不影响字幕结果的边界，7项诊断/原生桥接测试通过；host类型检查通过；2项Rust资源契约通过。既有74项UI及Vue类型检查通过。来源审计通过。
- /tmp/agent-subtitle-guard-diagnostic-build.log退出0，签名开发包344.11MiB完成。构建后确切App路径仍cgWindowNotFound，当前应用清单显示在运行；不能通过原生Quit/重启加载，因此本包尚未实际运行验收，不把构建当修复通过。等待用户恢复当前桌面窗口，原片与两测试包装目录状态未更改。

### 2026-11-23 添加来源本地文件夹行材质回归

用户截图中本地文件夹行仍为长胶囊阴影，图片来源行为平面。SourceManager所有provider-row显式退出全局玻璃控件，并在组件内清除胶囊圆角/阴影/反射/模糊；来源选择及添加行为保持。25项source-manager现有回归通过（/tmp/source-row-flat-regression.log），签名打包中（/tmp/source-row-flat-build.log）。电脑工具确切App路径仍cgWindowNotFound，本轮尚未完成新包实屏，不标视觉通过。

添加来源行修复签名打包退出0；新包尚未通过窗口加载与视觉复验，未提交/推送。

### 2026-11-23 文件源错误位置与假空目录修复
用户截图421a02ca显示SourceDriveManager在整个PanRight之前显示错误，同时PanRight显示空目录。错误/重试现移到panfilelist内容区：无条目时以失败状态替代所有列表模式的空目录；已有条目的分页失败或操作失败仍保留条目，在内容区显示提示。新增从失败到点击重试成功的组件回归，34项source-drive-manager测试及Vue类型检查通过。打包日志/tmp/source-directory-error-build.log；不据此宣称光鸭响应问题已解决或新包实屏通过。

文件源错误位置修复签名构建退出0；窗口工具仍cgWindowNotFound，未加载/实屏验收新包。

### 2026-11-23 主文件页错误状态与文件行操作去玻璃
用户截图13777334为主文件页，不是来源管理窗。补TauriDirectoryController居中互斥错误状态，错误时旧目录卡片不再混显；重试仍绑定原失败目标。FileBrowserCard下载显式退出材质，全局对主文件卡片、compact-row、原生fileitem/griditem、source/saved行及文件上下文菜单操作去除背景反射、阴影和模糊。保留工具栏控件。48项三入口回归与Vue类型检查通过；初始fixture缺事件订阅和transfer_snapshot已补齐，未修改生产失败为空来让测试通过。新包/tmp/file-row-error-flat-build.log打包中；尚未加载实屏。

主窗口错误/文件行去玻璃修复签名构建退出0，344.11MiB。确切App路径仍cgWindowNotFound，未加载新包，视觉回归待验。未提交/推送。

### 2026-11-23 新包实际重启及UI验收
通过原生菜单Quit后以确切包路径启动344.11MiB新包。主窗真实光鸭E2E文件行download仅图标，无圆盘/阴影；进入QA电影下的空包装目录，真实错误“ack:missing:unknown,data:object,keys:”居中，重试后仍居中且不混显旧卡片/空目录。两项实屏通过。Sources添加本地文件夹仍见玻璃底，明确未通过；继续加入最终强制平面规则。光鸭空响应缺成功标记，增加仅顶层键名的脱敏诊断以定位，不直接当空目录。

同包Sources实屏：光鸭E2E四条真实文件（原视频、193/206B字幕及QA目录）鲜读成功，checkbox/收藏/标记均平面无玻璃；进入电影中的同一包装空目录，错误/重试居中于工具栏下内容区，无空目录图标，Sources错误位置也实屏通过。添加来源本地行仍未通过，修复新包47项定向回归后打包中。

第二次Sources本地行实屏仍失败后，追到entries/sources/App.vue实际导入AddFileSourceModal；此前SourceManager修改未覆盖该入口。已改实际source-picker/source-group按钮，不把仍失败结果算通过。光鸭新诊断envelope:msg/data，结合既有GuangYaClient明载msg为空/success表示成功、code可省略，修复list成功判断；只有明确msg成功且data:{}可空，失败msg/显式失败/坏列表仍拒。39项真实组件/光鸭协议合成回归通过，/tmp/actual-source-row-guangya-build.log打包中，继续新包实测。

最新actual-source-row-guangya包已原生Quit/重启，实屏添加本地文件夹平面样式最终通过。来源窗原来失败的同一零宽装饰Matrix包装目录1971816011307356233现真实列空成功，无错误；电影父仍含原片及两测试包装目录，原始E2E视频/字幕保留。已通过Sources交接主窗提交只读Agent任务：独立列该空目录，再查一次PanHub黑客帝国完整sourceCounts及光鸭优先样例；不含写操作，等待实际结果。

Agent只读回归run_a147a805-8ea7-47e4-9ce0-66427d3702a6 completed/no error，plans0/receipts0；真实光鸭目标1971816011307356233空目录读取成功。PanHub黑客帝国450条、14类完整sourceCounts、sampleTruncated=true、guangya4且实际样例包含光鸭，修复实际通过。
新一轮字幕验收改用正常独立movie_init：自动中文字幕从原off临时on，Token未改，MCP关闭。只向刚鲜读为空的专用子目录1971816011307356233提交一次603 download，无force/备选/换源；父目录原片不在写目标内。任务结束需恢复off，运行后置继续记录。

### 2026-11-23 第三次字幕正常获取实际后置（未通过）
- 本次是独立正常movie_init，不是换源：run e3cb494f-8e4b-482a-a019-c142871bbddb，storage bp_3fe4849a3993dfd7d726，目标仅1971816011307356233。最终succeeded于2026-11-23T05:18:59.201Z；App通知“可能无中文字幕(兜底)”。
- 公开字幕候选715078与662228被尝试；13:18:44受限日志：status=no_target_change, reason=not_landed, landed_count=0，无HTTP/提供商错误码。只表明原执行器没有核实目标文件，不能据此断言提供商无API或单纯超时。
- 独立App鲜读run_5457d640-117c-44d1-9511-56895509bcb2 completed/no error：测试目标下电影目录1971832233684172842，只有新视频1971832309886136419（69691501113B），没有字幕。父电影目录1971811549964755039中原视频1971811640813219858、同名同大小仍在；由原生handle账本核对ID，未因模型仅见handle而放弃身份核对。
- 新测试电影仅写专用子目录，父原片保留。自动中文字幕已在Settings实际恢复off，MCP实际关闭；主窗交还，无运行中的本轮获取或模型任务。
- 继续发现诊断缺口：原执行器把所有无fileId终态归为not_landed。新增私有轮询观察只记录匹配任务数值status、poll次数和fileSeen布尔，不记录taskID/URL/原始响应；8项宿主回归及host类型检查通过，Rust编译定向检查单列日志/tmp/subtitle-poll-diagnostic-rust.log。该后续观察代码尚未打包/实机验证，不能替代字幕通过。

### 2026-11-23 补齐主窗口光鸭列表真实回归
用户截图e9105c61仍为旧ack诊断。没有据此假定用户加载状态；直接在当前App主窗从光鸭根→E2E→GuangyaQA→原电影目录鲜读3项，再进入零宽测试目录→新电影目录真实列1视频成功。随后从原电影父→H合集→Matrix1 FRDS目录，真实空目录显示“空文件夹”，无“列表响应无效”。至此主窗非空/空目录、Sources空目录与Agent独立空读均有实际证据。根因仍为列表适配遗漏msg为空/success成功契约，code可省略、空data:{}不能被误判结构错误。
另记录独立未通过项：含视频目录出现“光鸭云盘请求失败，请检查账号或来源权限”短通知，列表条目仍成功显示；可能来自下载地址/缩略图链路，但尚未据调用关联证实，不将其混成列目录失败，也不宣称整个光鸭能力已全部正常。本轮未新增获取或文件写入。

### 2026-11-23 全局错误反馈排查补充

见[错误提示审计](error-notification-audit-2026-11-23.md)。新增修复Sources列表header遗漏的操作错误，统一底部通知并保留原云端移动后同步重试；通知恢复后换ID、禁止初始空状态关闭、重试阻止默认自动移除，销毁后不重新弹出。最终46项定向、109项兼容回归和Vue类型检查通过；其余来源兼容回归结果见审计，未替代真实网盘验收。

344.11 MiB开发签名新包已实际重启，光鸭根目录及E2E目录真实读取通过，操作失败/重试的AX链路通过；坐标输入`noWindowsAvailable`导致底部卡片最终视觉仍待复验。此项不能记为全Agent通过，字幕落盘未通过状态不变。无永久删除、无提交/推送。

### 2026-11-23 恢复前台后的真实视觉复验通过
- 已加载最新portal签名包。Sources真实光鸭根目录5条，点击云下载触发不支持操作：红色错误卡片实际显示在右下角、列表顶部无裸错误。点击卡片重新加载，5条真实文件保留；等待异步恢复后通知在AX和截图均消失。未执行云端写入。
- Sources选择框/收藏/标记为平面图标；主窗光鸭E2E真实boxplayer-e2e.mkv的下载按钮为无圆盘、无阴影的独立图标，实屏通过。工具栏材质按已有边界保留。
- 此结果覆盖此前底部通知视觉待复验，不代表字幕或所有Agent边界已通过；继续按主表待验项执行。

### 2026-11-23 A3与A15待验后置补齐
- A3直接Recipe空间概览（local-tool-runner，无模型）：真实16来源报告，夸克剩余80.7MB/10.02GB，光鸭剩余1.70TB/2.00TB。新增光鸭容量正向；其他未适配盘继续明确未知。
- A15独立Sources进入真实夸克根目录→目录导航→回收站，鲜读25条。看到duplicate-b.txt 159B、时间2026-11-23 11:12:38，与11月23日MCP L3样本名称/大小/时间对应；旧duplicate-a.txt159B也仍在。补齐物理回收站存在证据，不仅依据源目录消失；未选择、还原、清空或永久删除任何项目。未重新开启MCP，服务保持关闭。
- A5字幕新增独立正常包宝宝movie514754下载run01a1b041-71f6-47d2-8045-5eb38ec1be59，目标仅光鸭QA父1971806295223246932、storage bp_7f246e5556e016477799；前置检查无同光鸭目标任务后仅创建一次，无备选/force/换源。自动中文字幕原off临时on，须结束后恢复off；Token未改。当前仍搜索中，未判字幕通过。

### 2026-11-23 字幕轮询独立样本
- 包宝宝run01a1b041-71f6-47d2-8045-5eb38ec1be59于14:29进入暂无资源，未到字幕步骤，不能作为字幕正向；QA父多了对应包装目录，未删除任何既有内容。
- Sources在既有光鸭QA父下实际新建SubtitlePollQA-20261123，创建成功后鲜读为空。来源副窗交接主窗后get_active_context确认folderId1971851093124640795；Agent先误把原始ID作folderHandleId，被只读句柄校验拒绝，随后用folderId成功鲜读0项，未绕过句柄验证。
- 在该独立空目录仅创建一次正常movie603任务47da9576-43c5-40c2-addb-19e46fd8a932，fetchSubtitles=true、trackingEnabled=false，无备选、force、换源。后续需核对实际字幕及数值轮询诊断，并恢复自动中文字幕off。

### 2026-11-23 字幕第四轮后置及候选预检修复
- run47da9576-43c5-40c2-addb-19e46fd8a932已succeeded，独立Agent两次鲜读确认新电影目录1971851376017879041仅1个MKV、无外挂字幕；仍未通过。持久化步骤6=viewSubtitleSnapshot、7=transferSubtitle(candidateId715078)，仅1个视频转存回执，无字幕转存回执；本轮shell.log无字幕离线诊断，不能推断网盘轮询失败。
- 保留上游sandbox在详情请求失败/详情无文件时直接返回failed（chunksTotal0）而不调用网盘。新增内置ASSRT搜索前12候选最多2并发详情预检，过滤空/ZIP-only/AppleDouble-only候选；详情失败或还有未检候选且没有正向项时明确未知，不伪装空。转存仍重取详情；私有Token路径不变。12项专项回归、宿主类型检查及104个指定上游来源审计通过。
- 自动中文字幕已通过实际Settings恢复off，MCP保持off。预检修复包构建中/tmp/managed-subtitle-preflight-build.log，尚未实际正向回归，不标字幕通过。

### 2026-11-23 候选预检新包真实回归（字幕仍未通过）
- 344.11MiB开发证书签名包已通过原生Quit/精确路径重启。Sources新建SubtitleVerifiedQA-20261123，空目录实际确认，ID1971855148928643121。
- 正常movie603单次run e9d12825-4ec7-43f5-8f11-953f355ffdeb，target tmdb_movie_603@bp_99e7d4d0321a46aa1624，无force/备选/换源。已succeeded，字幕步骤改选662221，证明不再重复选择先前空详情715078；但这不证明字幕落盘。
- 独立App鲜读目标根1目录，子电影目录1971855443540754463仅1个MKV/69691501113B，无srt/ass或字幕子目录。字幕仍未通过。持久化步骤9为transferSubtitle662221，仍无scout_subtitle诊断；尚未确定详情请求/进入网盘前的具体断点，不归罪提供商无API。
- 公开内置详情CLI诊断715078与662221均返回HTTP403；与App请求上下文不同，只是独立诊断现象，不能作为App失败根因或真实功能通过证据。
- 已在实际Settings恢复自动中文字幕off，MCP保持off。最后关闭设置窗口时电脑工具返回ScreenCaptureKit -3811（音视频捕捉失败），无法继续可靠原生操作；没有停止或取消后台写任务，本轮获取及只读核验均已结束。
- 所有既有QA样本保留，没有永久删除。完整A1–A15边界仍未全部通过，主表未改成全通过。

### 2026-11-23 A3容量接线及真实多盘回归

原实现仅对quark/guangya发容量请求，其余直接跳过；不是提供商没有API。新增sources/capacity.ts，复用原生账号HTTP网关接入Google、Dropbox、OneDrive、Box、阿里网页/OpenAPI、百度、123、115和天翼会话版个人空间；不把账号密钥发给模型，不把缺失数据写成0，过期/失败明确报错，来源身份变化拒绝旧结果。Box和阿里网页本机无对应已连接账号，未称真实通过。

30项容量+Agent运行回归与Vue类型检查通过，/tmp/agent-capacity-tests.log及types.log；签名包344.11MiB（/tmp/agent-capacity-build.log）已原生Quit并以准确路径重启。在App新会话点击空间概览，无模型代算，真实16来源结果如下：

| 来源 | 本轮实际结果 |
| --- | --- |
| Google Drive | 剩余14.22GB / 15.00GB，通过 |
| OneDrive | 剩余4.60GB / 5.00GB，通过 |
| 阿里OpenAPI | 剩余0KB / 106.86GB，通过；没有把超额已用伪装未使用 |
| 百度 | 剩余1.03GB / 5.00GB，通过 |
| 123 | 剩余1.21TB / 2.00TB，通过 |
| 夸克 | 剩余80.7MB / 10.02GB，通过 |
| 光鸭 | 剩余1.57TB / 2.00TB，通过 |
| Dropbox | 请求超时，仅执行一次查询，按用户范围不调查连通性；未通过 |
| 115 | 刷新令牌失败，未通过；未重置账号 |
| 天翼 | 原生天翼服务请求失败，未通过；尚未取得容量响应，不能用fixture数值当真实结果 |
| 139 | 仍缺当前登录会话的userDomainId容量身份适配，未完成；不猜值发请求 |
| Emby | 不适用容量写入调度 |

新增已接入盘不再显示“Agent尚未接入”；剩余139、鉴权/服务失败仍保留未完成状态。未新增权限、未改账号/代理设置、未提交/推送。当前App停在新会话的真实容量报告。

### 2026-11-23 CLI/代码缺口排查与签名包重编（待桌面复测）

因当前终端会话未挂载桌面 CUA 工具，本轮仅完成无需桌面点击的 CLI、协议诊断、边界单测与调试包重建（未执行真实网盘桌面点击或截图验证，主表待验证及字幕/容量未通过状态维持不变）：
- A5 内置字幕断点排查：`https://api.boxplayer.cc/api/subtitles/assrt/search?query=Inception` 与 `detail?id=662221` 单独实测均返回 HTTP 200（`662221` 含 `The Matrix.1999.ass` 与 `._The Matrix.1999.ass`）；但 `boxplayer-api/server/middleware/rateLimiter.ts` 对 `/api/subtitles/assrt` 限制为 10 次/60s，原 `verifiedManagedAssrtSearch` 单次并发预检最多 12 个候选易耗尽限流，导致随后的 `transferSubtitle` 详情请求受限并在 `sandbox.ts` 返回 `failed`、跳过 `transferSubtitleUrl` 而不触发 `scout_subtitle` 日志。已在 `managedAssrt.ts` 改为找到 5 个可用候选即停止继续预检（不足仍最多 12 项），在 `nativeRuntime.ts` / `subtitleDiagnostic.ts` / `boxplayer_runtime.rs` 补齐 `detail` 遇到 429 时的单次受控重试、`resourceHttp` 默认头与 `scout_subtitle_assrt` 脱敏诊断。
- A3 139 / 天翼容量排查：核对 OpenList `drivers/139` 契约，`/user/disk/quota/detail` 依赖 `userDomainId`（网页 Cookie `ud_id` 或邮箱 SSO），现有 Web 登录仅提取 `Basic Authorization`，不猜值发请求；另在 `cloud189.rs` `sign_request` 为未指定头补充 `Accept: application/json;charset=UTF-8`、`Referer` 与 `User-Agent` 默认头。
- A8 200 MiB 边界：在 `tests/netdisk-agent/document-insight.test.ts` 补充远端列表虚报 `size: 0` 时依据实测字节超过 `200 * 1024 * 1024` 拦截的回归测试（正好 `200 MiB` 放行，`+1 B` 拒绝且不生成 Diff）。
- 修改后回归与构建验证：`pnpm typecheck`、`pnpm test:boxplayer`（全部通过）、`pnpm test:scout-workflow`（16 文件 243 项通过）、`vitest run tests/netdisk-agent/ tests/source-capacity.test.ts tests/source-drive-manager.test.ts`（26 文件 308 项通过）、Rust `boxplayer_runtime`（3 通过）、`cloud189`（6 通过 / 1 ignored）、`agent::`（103 通过 / 0 failed，允许本机 loopback 环境，含万级索引 `<50ms`），以及 `BoxPlayer Dev.app` 调试签名包（344.11 MiB）构建通过；Playwright `workspace-layout.check.mjs` 因本机缺少 `chromium_headless_shell-1234` 可执行文件未运行；修改前全量 `pnpm test` 因 11-23 底部错误提示改版在 15 个旧内联断言测试文件失败（`tests/netdisk-agent/` 无失败）。未提交、未推送。

### 2026-11-23 恢复桌面验收：来源能力误判

实际App从天翼来源打开助手，新建对话时仍保留已锁定的光鸭上下文。要求仅查天翼容量，模型先读取Scout能力矩阵，将deferred误判为账号未连接并要求登录，未调用容量工具。解锁切至真实天翼上下文后再次要求定向查询，实际source_space_overview只返回1个来源，结果仍为天翼服务请求失败；未查询Dropbox、未写文件或修改账号。

修复get_active_context提供白名单connectedSources（sourceId/name/providerId），不暴露账号身份字段/域名；明确Scout获取能力不代表登录、目录或容量能力。20项运行回归及Vue类型检查通过；签名修复包构建中，模型路由修复尚待新包真实复测。

修复包344.11MiB构建退出0（/tmp/agent-connected-sources-build.log），原生Quit后准确路径重新启动。新建会话锁定光鸭根目录，要求仅查天翼与Google容量：实际get_active_context→source_space_overview，回执恰为2个来源，未调用Scout状态或Dropbox。Google实际总16106127360B、已用839477609B、剩余15266649751B；天翼仍服务请求失败。跨来源身份发现/工具选择修复真实通过，天翼容量仍未通过。另独立点击天翼个人空间，真实列目录同样失败，未把容量故障当成单一API缺口，未重置账号。

### 2026-11-24 持续Goal启动与验收环境

用户明确授权全部测试网盘内文件/文件夹新增、修改及删除，Goal保持active，永久删除仍须当次确认。实际进入设置将自动中文字幕由off临时打开，MCP保持off；进入Sources光鸭BoxPlayer-E2E/BoxPlayer-AgentGuangyaQA-20261123，打开新建菜单后CUA会话重置，准确App路径重连返回cgWindowNotFound。尚未新建目录或创建获取任务；自动中文字幕目前仍on，恢复桌面后继续测试并最终恢复off。已异步请求恢复Sources窗口，未以CLI云盘直调替代App验收。

等待窗口期间全量前端回归发现15文件24失败，原因为底部提示迁移后的旧文字断言/缺少toast.dismiss mock，以及原生可访问菜单已由悬停改为点击。保持业务后置断言，仅更新通知位置和入口；定向15文件123项通过，Vue类型检查通过。全量重跑中。历史脱敏日志另证字幕曾有detail200后光鸭polls16/task_status1/file_seen=false，以及提供商code354；含义尚未从本轮任务实屏核对，不猜测错误含义，不计字幕通过。

全量复跑已完成：434文件通过、2文件跳过；3619项通过、7项跳过、0失败（/tmp/agent-goal-full-tests-final-20261124.log）。这是回归证据，不是新增真实网盘通过。再次准确路径连接仍cgWindowNotFound；Goal未完成，等待桌面恢复继续A5字幕及其余实际边界。

### 2026-11-24 Goal第二轮窗口阻塞与天翼诊断

再次连接准确开发App路径仍cgWindowNotFound；同一桌面不可见条件已连续两轮，尚未恢复实际操作。继续修正天翼原生parse：先判HTTP错误，再解析成功JSON，保留401鉴权分类；其他非200只返回数字HTTP状态、不包含正文。此前容量/列目录仅通用错误不足以判定是否鉴权失败。新增HTML403/429/503、401、坏JSON与成功JSON回归；编译验证中，不计真实容量通过。

天翼状态分类Rust定向测试通过（/tmp/agent-cloud189-status-test-20261124.log，1测试涵盖6种响应），签名构建已启动，进程会话76710，日志/tmp/agent-goal-diagnostics-build-20261124.log。当前不能重启App验证，桌面恢复请求仍待回复。

2026-11-24窗口恢复，344.13MiB诊断包已原生Quit后重启。实际天翼个人空间返回HTTP429，明确为限流响应，暂停重复请求而不重置账号。光鸭Sources真实根/QA目录读取成功，现有SubtitleLandedQA目录仅星际穿越MKV一项，无字幕。Sources文件行checkbox/收藏/标记/文件图标实屏为平面；点击云下载出现底部“该文件操作尚未接入”，证明该入口仍存在能力展示缺口，不视为离线任务管理通过。新字幕GoalQA目录创建已提交，待结果核验。

### 2026-11-23 夜间至 2026-11-24 上午 Goal 实机验收与缺陷闭环

本轮通过实际运行的 macOS 签名开发包 `BoxPlayer Dev.app`（`344.13 MiB`，`codesign --verify --deep --strict` 退出 0）+ `cua-driver` 桌面操作 + 原生 SQLite/日志只读核验，完成多轮真实云盘验收、发现并修复 4 处真实缺陷、重编重启并实机复验：

1. **A1 亮/暗主题与窄窗实屏通过**：在 `BoxPlayer Dev` 主窗完整工作区实屏切换亮色（`/tmp/agent-a1-light.png`）、暗色（`/tmp/agent-a1-dark.png`）与 960×760 窄窗（`/tmp/agent-a1-dark-narrow.png`）并逐图核验，布局折行与对比度无重叠遮挡，结束后已恢复 `theme = system`（跟随系统）。
2. **A2 多盘跨源搜索扩展通过**：`run_e8c0b7b2-0f8b-4730-a206-145bc9bc6b81` 在 6 家真实网盘执行 `"BoxPlayer"` 跨盘检索：Google Drive 命中 12 项、OneDrive 命中 1 项、光鸭命中 3 项；阿里 OpenAPI / 123 / 139 均明确返回 `暂不支持云端检索接口`。叠加此前夸克与百度验证，5 家支持检索的可用真实网盘全部通过。
3. **A4 跨账号边界 + 失效链接混合批次修复并实机复验通过**：
   - 跨账号边界（`run_cb988bcf-55c2-4253-8ae5-ba470c412196`、`run_297cedce-5deb-4e86-a7df-25459e89f7d5`）：锁定光鸭上下文检查夸克分享链时拒绝静默回退到夸克账号（`alive: null`）。
   - 缺陷发现与修复：此前 `run_8723833e-f4c9-4080-9021-eb682d9ae889` 将真实失效/取消夸克分享（`41011`/`41012`）误报为 `alive: null`（`媒体获取存储操作失败`）。在 `native/boxplayer/driveOperatorHost.ts` 新增 `classifyDeadShareError`，仅对提供商明确失效码（夸克 `41011`/`41012`/`41027`、光鸭 `201`/`200`）返回结构化 `{ ok: false, shareStatus, shareReason }`，并在 `src/features/netdisk-agent/tools/shareInspect.ts` 归类为 `alive: false`（同时保持鉴权/网络/提取码错误/原始抛出异常仍为 `alive: null`）。
   - **新包实机复验（`run_391eeae8-9a29-4d3e-9e4d-d1dcf0ad71d0`）**：4 链接混合批次实机返回：
     - `https://pan.quark.cn/s/768892c30a62` → `alive: true`（1 视频 `128,632,724 B`）
     - `https://pan.quark.cn/s/b69bbf20594e` → `alive: false`（`分享已确认失效：分享链接已过期失效`）
     - `https://pan.quark.cn/s/96c66040f97e` → `alive: false`（`分享已确认失效：分享链接已被取消`）
     - `https://example.invalid/s/abc123` → `alive: null`（`分享状态未知：暂无法识别该分享链接格式`）
4. **A5 ASSRT 字幕预检修复（实机过预检与详情，但光鸭 `code=354` 仍阻断落盘）**：
   - 在 `src-tauri/src/boxplayer_runtime.rs` 新增严格受限非重定向 `HEAD` 探活 `probeAssrtSubtitleUrl`（仅限 `assrt.net` / `*.assrt.net`，拒绝 `/download/error/` 与 HTML/XML 报错页，5s 超时），在 `native/boxplayer/managedAssrt.ts` 将预检收敛为 9s 预算 / 3 并发 / 最多 6 探测 / 3 命中，在 `native/boxplayer/nativeRuntime.ts` 增设 90s 一次性详情缓存消除二次 `detail` 429。
   - 实机回归 `85c1585b-fcbc-4df1-a661-6981054fe32c`（星际穿越 @ 光鸭 `SubtitleFinalQA-20261123`）：`scout_subtitle_assrt kind=search status=ok http_status=Some(200) total=15 eligible=1 checked=6 failures=4`、`kind=detail status=ok http_status=Some(200) total=2 eligible=2 checked=1 failures=0`（0 次 429，0 次 15s 超时），成功进入光鸭 `/cloudcollection/v1/create_task`，但光鸭对两份 `.srt` 均立即返回 `http_status=Some(200) provider_code=Some(354)`、`landed_count=0`。后续 `ce16211f-6242-4502-851a-14c64f30663a`（盗梦空间）直接转存自带中字版本未触发外挂下载。**外挂字幕真实落盘维持未通过**。
5. **A5 满盘多盘回退连修 3 处生产缺陷并实机全链路通过**：
   - 先行 `66f6aebd-956e-4390-ad72-bce0247d3ea2`（机器人总动员 `movie#10681`）在夸克尚余 `84.6 MB` 时落盘夸克 41 GB，使夸克进入真实超配额态（`total 10,758,389,760 B` / `used 54,720,741,219 B` / `remaining -43,962,351,459 B`）。
   - 随后的真实多盘回退测试连续暴露并修复 3 处生产代码缺陷：
     - 缺陷 1（`d6b91eb6`，飞屋环游记）：`engine.ts` 调用 `createBoxPlayerResourceProvider(config, brand)` 仅传主盘单品牌，过滤掉备用盘兼容链接。修复 `resources.ts` 新增 `allowedResourceTypesForBrands` 并在 `engine.ts` 取所有多盘品牌并集。
     - 缺陷 2（`7d8579f8`，寻梦环游记）：`driveIdentity.ts` 与 `driveClients.ts` 的 `PROVIDER_ROOTS` 遗漏 `guangya: ''`，导致 `guangya_root` 映射为 `'0'`、触发光鸭 `create_dir code=144 父目录不存在`。修复补充 `guangya: ''`（及 `quark: '0'`）。
     - 缺陷 3（`ce906a1d`，头脑特工队）：上游 `GuangYaStorageExecutor::normalizeId` 拒绝空串根目录 `""`。在 `engine.ts` 新增 `resolveEffectiveDriveTarget`，当光鸭目标为根目录 `""` 时自动解析或创建顶层 `BoxPlayer` 文件夹并以其真实 `fileId` 作为作用域与父目录。
   - **新包实机复验通过（`daab5708-cda1-49a7-8f89-d7bba940e0ee`，《疯狂动物城》 `movie#269149`，主盘超额夸克 `bp_b160416f340153e7fd6a` → 备用光鸭 `bp_ac96214973974b82cf79`）**：夸克被硬空间门拦截（0 写入），自动回退至备用光鸭并完成转存与入库（`materializedFileIds: ["bp_ac96214973974b82cf79::1972112488844165216"]`，`4,097,005,543 B` / `3.8 GB`，`kept: 1`，`status: succeeded`），通知 `notification_daab5708-cda1-49a7-8f89-d7bba940e0ee` 携带 `driveLabels: ["光鸭"]`。
6. **A5 北京时间 06:00 定时巡检实机观察**：系统睡眠唤醒后，`boxplayer_sweep_claims` 登记 `{"date":"2026-11-24","slots":["06:00"]}`（`boxplayer_last_sweep_completed_at: 2026-11-23T22:00:01.647Z`），自动完成 `d56bec0d-b868-4630-b340-d11d85e0abfb`（`replace_request`，`succeeded`，7.88 GB 新版落盘光鸭 `1972084868844822549`，旧版保留）。
7. **A7 第二家真实云盘（Google Drive）条件批量下载通过**：`run_f9e2ed3c-2e2b-414f-9a63-89637d86d200` 在 `我的 Google Drive / BoxPlayer-E2E` 仅筛选 `.srt`（排除 `.mkv`），原生下载任务 `01d0fd65-2965-405f-8a84-f294810ef673`（`mpv-multitrack.en.srt`，193 B，SHA256 `f8207636daff2000825cdd104593977983b9208657bb70a42f60e345e0fbc782`）与 `7fbb061f-ca1a-425d-8a71-8b45d75720f0`（`mpv-multitrack.zh.srt`，206 B，SHA256 `727c251a6e65e01e7ba9412ab5b20504d9b79c8f220ac6127d40cc1267de3d24`）均 `completed` 落盘 `/tmp/BoxPlayer-AgentGDriveBatch-20261124`，未下载 `.mkv`。
8. **A9 默认 2.00 GiB+ 真实大文件提醒 & 123 网盘 L3 实测**：
   - `run_d77fe8e2-a908-47fe-ad6b-6177cff65e0b` 在 `我的 123网盘` 根目录直接点击 `资产体检`（默认 2.00 GiB 阈值、无自定义阈值），实机识别 `泳者之心.2024.2160p.HDR.WEB-DL.H265.DDP5.1.Atmos.ADWeb.mkv — 12.39 GiB` 仅统计提醒且 0 删除动作，并诚实提示 2 个文件未核验重复。
   - 在 `我的 123网盘 / BoxPlayer-E2E` 实测：`plan_ddb38037-cedc-405e-bdb8-4c0ec1ec75ce`（空目录 L3）被 Rust `operator.rs:471` 安全阻断（`此来源尚无完整实时目录核验，已停止撤销`）；`plan_fc8c167f-0ab0-4c8b-8eb9-50ee1f3c5154`（`run_e8f9a48e-07e5-4452-b480-91e81516a0f0`，hash `bd92eb65ca`，样本文件 L3 默认未勾选 + 二次确认）执行成功（`rcpt_f582e621-...`，`{"affectedIds":["46105235"],"ok":true,"op":"trash","platform":"cloud123"}`），`BoxPlayer-E2E` 鲜读由 17 项减至 16 项。
   - 在 Sources 切换 123 回收站时，123 OpenAPI v2 `/api/v2/file/list?trashed=1` 返回混合 `trashed:0/1` 记录，被 `cloud123FileTransport.ts:53`（受 `tests/file-cloud123-trash.test.ts:18` 约束）严格拦截报错 `123 回收站项目身份或状态无效`，故 123 远端回收站列表/还原未通过。
9. **A14 第二对真实网盘（Google Drive → 百度网盘）跨盘接力通过**：
   - `rly_9b3a452c-0687-43d2-8586-6de4ff706782` 将 Google Drive `boxplayer-e2e.mkv`（`1,914,409 B`，SHA256 `c3ec533ed0643ef849add3b0161a3646676317b2ddccbd4f9eb5cb31ebde1044`）接力至百度 `/BoxPlayer-E2E`（上传任务 `368f8734-a855-400d-976e-6142fb1c4642` `conflict="auto_rename"` `completed`，落盘 `/1094711482849030/boxplayer-e2e.mkv`），中转缓存目录已自动清理，源盘保留。
   - 另实测 Google Drive → 光鸭接力 `rly_0eca7289-bfc7-4842-a160-d47c48df09c5` 在目标上传 `47f156fd` 返回 `UPLOAD_PROTOCOL` 时准确转入 `paused` 且保留已校验本地缓存，未假报完成。
10. **本轮定向回归与设置恢复状态**：
    - `pnpm test:boxplayer`（21 文件 110 项全通过，416 expect）、`pnpm vitest run tests/netdisk-agent/share-inspect.test.ts`（45/45 通过）、`pnpm typecheck`（0 错误）、Rust `cargo test boxplayer_runtime` 全部通过；当前签名开发包 `BoxPlayer Dev.app`（`344.13 MiB`）校验通过；未执行 `git commit` / `git push`。
    - 临时设置：`theme` 已恢复 `system`，`localMcpEnabled` 保持 `false`（`localMcpPort = 0`）；因验收尾声系统锁屏导致桌面窗口不可见，设置页中的「自动中文字幕」开关仍待解锁后在「设置 → AI 与媒体获取」恢复为关闭（已如实提示，不伪称已恢复）。

### 2026-11-24 上午续测：剩余计划项验收、3 处生产缺陷修复与实机复验

本轮对照 `netdisk-agent-plan.md` 继续逐项实测此前未测边界，期间新发现并修复 **3 处真实生产缺陷**，完成单测/类型检查、重新构建签名 `BoxPlayer Dev.app`（`codesign --verify --deep --strict` 退出 0）并重启实机复验：

1. **NA-P1.6 媒体详情页接力 & 全局搜索接力 & 840px 共享副窗叠加抽屉全通过**：
   - 在电影详情页（《共助2：国际》`TMDB:736820`）点击「让助手搜源补全 / 修复」，主窗自动切入 `AgentWorkspace`、绑定 `我的 阿里云盘 / 共助2：国际 / 已选 1 项` 并切换 `media_detail` 动态芯片（`搜源补全` / `反馈坏源 / 换源`），自动执行 TMDB 与 PanHub 检索。
   - 在全局搜索输入「黑客帝国」并点击「让助手继续处理」，主窗切入 `AgentWorkspace`、绑定 `搜索：黑客帝国` 并切换 `global_search` 动态芯片（`发起自动获取 / 追更` / `比对网盘已有资源`）。
   - 打开 `BoxPlayer Dev · Sources` 并调整为 `840×700` 窄窗，打开 AI 助手呈现 `预览交接模式` 叠加抽屉与 `source_manager` 动态芯片（`排查当前网盘目录` / `主窗继续处理`），截屏确认无重叠遮挡；点击「主窗继续」成功跨窗交接至主窗工作区（注：副窗底栏偶现 `未配置模型`，不影响交接主窗执行）。
2. **A15 本地 MCP 非夸克拒收 + 夸克实时审批 + 端口关闭复验通过**：
   - 临时开启本地 MCP（`127.0.0.1:55314`），实测向 `boxplayer_propose_plan` 提交百度、123、光鸭 3 家非夸克远端写提案，全部显式返回 `isError: true`、`该网盘尚未接入 MCP 文件实时快照`。
   - 实测通过本地 MCP 提交夸克 `mkdir`（`plan_c08c8bf8-...` → `rcpt_5d972880-...`，`createdId: f0d7f445191a4d2089dae1da37846f1c`）与 `move`（`plan_42d7e9a5-...` → `rcpt_88593c90-...`），均唤醒桌面审批后人工点击批准落地。
   - 测试完成后立刻在设置页关闭本地 MCP 并清空剪贴板，复测 `http://127.0.0.1:55314/health` 返回 `Errno 61 Connection refused`。
3. **A5 真实云端非空暂存缺集恢复实机通过**：
   - 在已追踪的夸克番剧目录 `逗逗的日记 (2021) {tmdb-114501}`（`627c7451e0bc416a934785a171f66844`，`tmdb_tv_114501_s1`）创建 `staging-qa-missing-ep-20261124`（`f0d7f445191a4d2089dae1da37846f1c`）并将第 5 集 `Dug.Days.S01E05.2160p...mkv`（`74aaa1ec9a3f45ff89617ea10824c0cd`，1.47 GB）由 `Season 01` 移入暂存目录。
   - 在 `AgentWorkspace` 点击「清理异常暂存」（`scout_clean_staging`）返回 `扫描 13 个网盘：清理 0 个空暂存，调度恢复 1 个`；`boxplayer.db` 核验 `workflow_runs` 记录 `95a04485-521e-4f94-aaa5-c5e5ad4800f6`（`kind: staging_recovery`, `status: succeeded`, 耗时 18.8s），`agent_steps` 完整执行 `inspectStaging` → `inspectTargetDir(season:1)` → `moveToSeason(["74aaa1ec9a3f45ff89617ea10824c0cd"])` → `discardStaging` → `markObtained(["S01E05"])`，真实云端将缺集迁回 `Season 01` 并清除残留暂存目录。
4. **A4 光鸭多平台分享检测、A6 光鸭 L2/Fail-Closed、A9 OneDrive 拦截、A14 Emby 拒收均通过**：
   - **A4 光鸭分享**：在光鸭上下文实测 3 条光鸭链接：`1964343773162172440_ar0X3dw2ZPdm4m-i`（`alive: true`，`头脑.特工队 (2015).mkv` `38.24 GB`）、`1969776299587326030_aeXRAybIXUmlUV1M`（`alive: true`，成功下钻子目录读取 `47.50 GB` 视频 + `45 B` txt）、`0000000000000000000_invalidtest`（`alive: false`，`分享链接错误或不存在`）。
   - **A6 光鸭 L2 与 Fail-Closed**：`plan_01897c6a-...` 在光鸭 `BoxPlayer-E2E` 执行 `mkdir boxplayer-e2e`（`succeeded`，`1972133308672987187`）+ `move`（返回 `ok:true` 但后置目录查询未匹配故停在 `reconciling`）；点击 Undo 严格按无完整实时核验策略 fail-closed（`此来源尚无完整实时目录核验，已停止撤销`）。
   - **A9 OneDrive 非回收站来源拦截**：对 `我的 OneDrive` 执行 `recipe_hygiene_scan`，返回 `trashSupported: false`、`planId: null`、能力提示明确禁止降级 L4，同时对不可获取远端哈希的文件诚实标明 `AGENT_HASH_UNAVAILABLE`（`duplicateCheckComplete: false`）。
   - **A14 不支持上传目标拒绝**：尝试 `OneDrive → 我的 Emby` 调用 `transfer_create_relay`，入队前显式报错 `目标网盘（emby）不支持上传，禁止接入跨盘搬运`（0 字节下载/上传）。
5. **本轮新发现并修复的 3 处生产缺陷 + 新包实机复验全通过**：
   - **缺陷 1（百度数字 `fs_id` 上传路径错误 + 百度根目录 `'0'` 列举报错）**：`uploadPlanner.ts` 原 `normalizeUploadParent` 对百度数字 `fs_id`（如 `1094711482849030`）盲目拼成 `"/1094711482849030"`，导致差量比对误判“远端缺失”且将文件上传至错误的根目录文件夹 `/1094711482849030/`；`mediaScoutTools.ts` 的 `transfer_create_relay` 亦直接透传 `fs_id`；`readTools.ts` 对百度根目录不传 `folderId` 时默认填 `'0'` 触发 `百度详情文件标识不匹配`。已新增 `resolveUploadParent` 调用 `baiduDirectoryLocation` 解析真实路径，并规范百度根目录为 `'/'`。
   - **缺陷 2（光鸭原生分片上传最终确认轮询被误判拒绝）**：`src-tauri/src/transfer/upload.rs` 对光鸭 `providerHttp` 遇到非零业务码直接返回固定文案 `光鸭云盘拒绝了上传操作`，吞掉 `/nd.bizuserres.s/v1/file/get_info_by_task_id` 的 `文件上传中` 状态，导致 `GuangyaUploadDisk` 首次轮询即报 `UPLOAD_PROTOCOL`。已放行该轮询接口的上传/处理中响应。
   - **缺陷 3（A10 剧集自愈 TMDB 匹配失败）**：`mediaRepairRecipe.ts` 既未对剧集文件名剥离 `SxxExx`/分集标题（如把 `Fallout.S01E01.The.End...` 整串查 TMDB），又在 `defaultSearchTmdb` 中对电影在前、剧集在后的合并数组做 `.slice(0, 5)` 截断导致所有剧集被电影挤掉。已新增 `extractRepairSearchTitle` 并分别保留电影与剧集各 5 条候选。
   - **构建前回归**：新增 2 项定向回归测试，Vitest 4 文件 68/68 通过、`vue-tsc --noEmit` 0 错误、Rust `cargo test transfer::upload` 10/10 通过。
   - **重启新签名包实机复验（PID `88593`）**：
     - **A10 剧集自愈**：对阿里 OpenAPI 未匹配 `Fallout.S01E01`/`S01E02` 调用 `recipe_media_repair`，准确生成 `辐射 (2024) - S01E01.mkv` 与 `辐射 (2024) - S01E02.mkv`（`TMDB #106379`）。
     - **A2 百度根目录直列**：不传 `folderId` 列举百度根目录直接成功，不再报错。
     - **A14 Google Drive → 光鸭接力**：`rly_19b1541d-5c40-467f-86a3-33db3abb4314`（上传 `e446a305-5fc8-495c-bb0a-31e7549d6c31`）将 `boxplayer-e2e.mkv`（`1.91 MB`）完整搬运至光鸭 `1971806295223246932`，`status: completed`，获得真实光鸭 `fileId = 1972137603480883227`。
     - **A14 Google Drive → 百度接力（数字 `fs_id` 解析）**：`rly_76aabf55-ae0c-4f46-8d69-be49e1197931`（上传 `b64dadd3-0d96-495c-941b-ce5ff9e2090a`）传入 `targetParentId: "1094711482849030"` 自动解析为 `"/BoxPlayer-E2E"`，`status: completed`，准确落盘 `/BoxPlayer-E2E/mpv-multitrack.en.srt`。
     - **A11 百度桌面冲突策略闭环**：传入 `targetParentId: "1094711482849030"`（解析为 `/BoxPlayer-E2E`）复验同一 `mpv-multitrack.en.srt`：`conflict="refuse"` 准确识别远端同名文件跳过（`toUpload: 0, skippedExisting: 1`）；`conflict="overwrite"` 提交上传任务 `d82ac459-c5b6-43cb-80d0-35edbc6830c1` 并 `completed` 落盘 `/BoxPlayer-E2E/mpv-multitrack.en.srt`。
6. **最终设置恢复与仓库状态**：
   - 已在 `BoxPlayer Dev · Settings → AI 与媒体获取` 实屏将 **「自动中文字幕」恢复为关闭**（截屏核验灰色关闭态）；
   - `settings.json` 核验：`localMcpEnabled = false`、`localMcpPort = 0`、`theme = "system"`；
   - 未执行 `git commit` 或 `git push`。

### 2026-11-24 下午续测：对照 `~/OpenList` 修复 4 项网盘 API 缺陷与实机全通过

对照 `~/OpenList/drivers/{guangyapan,123_open,139}` 逐一比对失败与缺失接口，在不破坏上游审计（`scripts/verify-scout-workflow.mjs` 104 文件、`scripts/check-transfer-upstream.mjs` 40 文件 / 253 协议体均全绿）的前提下在宿主与原生层落地 4 项修复，完成定向回归、双侧载二进制重建与签名版 `BoxPlayer Dev.app` 重启实机复验（4/4 全部真实云端通过）：

1. **A3 139云盘实时容量接入与实机通过**：
   - 修复：`src-tauri/src/accounts.rs` 新增严格限定单端点 `cloud139_quota_origin`（仅允许 `POST https://user-njs.yun.139.com/user/disk/quota/detail`，无查询串/凭据/片断）；`src-tauri/src/cloud139.rs` 对 `user-njs.yun.139.com` 统一使用与 OpenList 一致的签名头；`src/features/sources/capacity.ts` 接入 `'139'`（MB 转字节 + 范围校验）并补单测。
   - **实机复验（`run_e3999f84-2b80-48f6-925a-ff4a8e8b7ae9`）**：无需重登现有 139 账号（`96d5312d-f90a-43d8-8278-b01eae0006bd`），`source_space_overview` 实时返回 `supported: true`、`totalBytes: 48,318,382,080`（`45.00 GB`）、`usedBytes: 52,428,800`（`50.00 MB`）、`freeBytes: 48,265,953,280`（`44.95 GB`），0 报错。
2. **A6 光鸭异步 `move`/`delete` 轮询 + 实时 `stat` 与空目录核验 Undo 实机通过**：
   - 修复：新增 `native/boxplayer/guangyaHostOps.ts`（`guangyaMoveFilesAndWait` / `guangyaDeleteFilesAndWait` 捕获 `data.taskId` 轮询 `/nd.bizuserres.s/v1/get_task_status` 并在 404 时回退 `/userres/v1/get_task_status` 直至 `status === 2`）；`native/boxplayer/driveOperatorHost.ts` 接入光鸭完整分页 `stat` 与异步 `move`/`trash`；`src-tauri/src/agent/operator.rs` 新增 `guangya` 实时空目录核验（`POST /userres/v1/file/get_file_list` + fail-closed `guangya_directory_empty_response`）；`src-tauri/src/agent/executor.rs` 扩展 `move` 后置短暂一致性重试至 `guangya`。
   - **实机复验（`plan_8633b3db-6c28-4198-87d1-88b927a2be9c` / `run_74324682-16f4-41b2-ac4b-36f6c0d5f6ca`）**：在光鸭 `boxplayer-e2e`（`1972133308672987187`）执行 `archive_movies` 5 步（2×`mkdir`、1×`rename`、2×`move`），一次 **5/5 全部 `succeeded`**（无 `reconciling`、`run_status=completed`）；随后点击「安全撤销 Undo」，完成逆向 `move` / `rename` / 实时空目录核验 / 异步 `delete_file`，**5/5 全部 `reverted`**（`run_status=undone`）。（另前置 `plan_27f90c62-...` 遇到目标目录已存在同名 `boxplayer-e2e.mkv` 被光鸭自动改名 `boxplayer-e2e(1).mkv` 时，严格后置校验拒绝假阳，符合安全约束。）
3. **A5 光鸭外挂中文字幕真实落盘修复（消除 `code=354`）并实机通过**：
   - 修复：在 `native/boxplayer/guangyaHostOps.ts` 的 `createGuangYaHostStorageClient` 中对齐 OpenList `drivers/guangyapan/offline.go:35-84`，对 HTTP/HTTPS 字幕直链在 `/cloudcollection/v1/create_task` 前先调用 `/cloudcollection/v1/resolve_res`，并在 `native/boxplayer/nativeStorage.ts` 接入。
   - **实机复验（`6a45825b-b445-4521-866e-8d5b385c1b06`，《星际穿越》@ 光鸭 `BoxPlayer-E2E`）**：临时开启「自动中文字幕」后，`shell.log` 实录 `scout_subtitle_assrt kind=search status=ok eligible=1` → `kind=detail status=ok` → **`scout_subtitle run=6a45825b-b445-4521-866e-8d5b385c1b06 status=succeeded reason=landed landed_count=1 http_status=None provider_code=None polls=9 task_status=Some(2) file_seen=true`**；`boxplayer.db` `agent_steps` 核验 ASSRT `candidateId=603581` 落盘 `fileId=1972228882663428163` 并自动按主视频重命名为 `Interstellar.2014.2160p.UHD.BluRay.REMUX.HEVC.HDR.DTS-HDMA5.1-Gyy.srt`，最终通知不再出现「⚠️ 可能无中文字幕(兜底)」。
4. **A11 123网盘原生分片上传修复并实机通过**：
   - 修复：`native/transfers/ports.ts` 对 `https://open-api.123pan.com/upload/v2/file/create` 请求体按 OpenList `123_open/upload.go` 规范为 `parentFileId`、小写 `etag` 并按 `check_name_mode` 映射 `duplicate`；`src-tauri/src/transfer/upload.rs` 增加脱敏拒域/失败诊断日志，实机立即捕获 123 OpenAPI v2 返回的官方分片上传域 **`openapi-upload.123242.com`** 被 `allowed_host("123", ...)` 拦截；放行 123 官方上传域（`123242.com`、`123592.com`、`123684.com`、`123865.com`、`123912.com`、`cjjd19.com`）并重编重启（PID `70566`）。
   - **实机复验**：在 `BoxPlayer Dev · Sources → 上传中` 触发重试后，`transfers/transfers.sqlite3` 核验此前失败的 **`b74ecd73-7d7e-474e-9e30-a1ea92d89d9a`**（`sample-agent123-restore-qa.txt`, 74 B）与 **`61a8cd73-b351-4744-8a9f-14b5142c0497`**（`a.txt`, 850 B）均 **`status: "completed"`**、`errorCode: null`，获真实 123 云端 **`fileId = "49969154"`** 与 **`"49883158"`**。
5. **定向回归、构建与设置恢复**：
   - 回归全绿：`verify-scout-workflow.mjs`（104 文件）、`check-transfer-upstream.mjs`（40 文件 / 253 协议体）、`pnpm test:boxplayer`（含新增 `guangyaHostOps.test.ts` 3/3）、`bun test native/transfers/tests/protocols.test.ts`、`pnpm vitest run tests/source-capacity.test.ts`、`pnpm typecheck`、`cargo test`（`accounts::cloud123_clear_boundary_tests`、`cloud139::tests`、`agent::operator::tests::undo_directory`、`transfer::upload::tests` 10/10）。
   - 签名构建：`pnpm build:boxplayer` 重编 `boxplayer-host` 与 `boxplayer-transfer-host`，`pnpm tauri build --debug --bundles app` 与 `codesign --verify --deep --strict` 均退出 0。
   - 临时设置已全部恢复：`自动中文字幕` 已关闭（`BoxPlayer Dev · Settings` 复验 `ASSRT Token` 输入框禁用态）、`settings.json` 核验 `localMcpEnabled = false`、`localMcpPort = 0`、`theme = "system"`；临时文件 `/private/tmp/00-agent123-qa.txt` 已清理；未执行 `git commit` 或 `git push`。

### 2026-11-24 字幕落盘独立鲜读

在已启动的 BoxPlayer Dev 中新建只读助手会话，针对光鸭父目录 `1971806295223246932` 实际调用 `source_list_directory` 并下钻《星际穿越》目录 `1972228577385197643`。实时返回两项：视频 `Interstellar.2014.2160p.UHD.BluRay.REMUX.HEVC.HDR.DTS-HDMA5.1-Gyy.mkv`（75,395,231,469 B）及同名 `.srt`（136,244 B）。这独立确认上节 run `6a45825b-b445-4521-866e-8d5b385c1b06` 的字幕确实仍在真实光鸭目录；本次没有写操作。此前 `SubtitleGoalQA-20261124` 的《黑客帝国》旧包任务 `36a7b9e9-dcd9-4984-92e2-13c271d47ccf` 完成时提示可能无中文字幕，不能用新任务的字幕结果倒推该旧任务成功。

### 2026-11-24 123 回收站混合响应回归（未通过）

核对 OpenList 的 123 实现发现提供商列表参数 `trashed` 可能失效，尝试允许混合状态并由列表层过滤；定向 20 项及类型检查通过，签名包 `/tmp/agent-123-trash-mixed-build.log` 构建并实际重启。真实 123 回收站虽不再报状态错误，却显示空列表；此前已将测试文件 `46105235` 移入回收站，现阶段未证明该列表包含子目录回收项，不能判定回收站为空或恢复通过。为避免错误的空状态与清空确认，已撤回试验修改，恢复严格拒绝混合响应；安全包 `/tmp/agent-123-trash-rollback-build.log` 构建中。

新建的独立空目录 `AgentTrashRootQA-20261124`（根目录 ID `49992173`）仍在真实 123 根目录，没有回收或删除。助手只读确认目录为空，但根目录体检返回 0 个空目录，源码显示最多探测前 12 个子目录，不能据此说明所有子目录非空；该边界待修复与回归。回收站列表和还原继续标为未通过。

安全回滚包 `/tmp/agent-123-trash-rollback-build.log` 构建退出 0，已通过原生 Quit 后按准确路径重启；试验版不再运行。独立测试目录保留在 123 根目录供继续验收。

### 2026-11-24 空目录体检范围修复与真实 123 回归

体检将选中目录优先纳入最多 12 个实时探测，并对超出上限及读取失败的目录报告 `unverifiedDirectories` 和 `directoryCheckComplete`。定向测试 13 项与类型检查通过，签名包 `/tmp/agent-hygiene-dir-coverage-build.log` 已重启。真实 123 根目录选中 `AgentTrashRootQA-20261124` 后通过 Sources 交接执行体检，实际识别 1 个空目录、1 个目录未核验，生成默认未勾选的 L3 方案 `plan_c36dce40-52dd-42af-b00f-c50d6a14416f`，未执行或删除；此正向结果覆盖先前漏检样本。体检仍是有界扫描，不代表全部目录完成检查。

实机同时发现来源副窗发送 `backup_root` 导致 123 根目录首次体检失败，模型改用真实 `0` 才成功。已修复副窗发布实际路径并兼容旧 123 上下文；来源、索引、体检三组 52 项测试通过，待新包实机回归。

根目录修复包 `/tmp/agent-source-root-context-build.log` 构建退出 0，已原生 Quit 并重启。新包从 Sources 真实 123 根目录选中测试文件夹，直接点击资产体检：首次 `recipe_hygiene_scan` 成功，无 `backup_root` 错误，返回 1 个空目录与 1 个未核验目录，生成待审批计划 `plan_ba7873f0-5566-437d-9d86-e677cfa25974`，默认未勾选；根目录上下文接线真实通过。另发现助手文字错误声称计划没有动作，尽管界面显示 1 条 L3；已在工具回执补充真实计划 hash、状态、动作数量和预览项，并将未核验提示写入持久化计划摘要。72 项定向测试及类型检查通过，助手文字修复仍需新包实机回归。

计划回执修复包 `/tmp/agent-hygiene-plan-receipt-build.log` 构建退出 0，并已原生重启。真实 123 根目录重新选择同一测试目录并运行体检：`plan_59011655-3a2d-41e6-ba1a-5256de866807` / hash `8eab89f2…` 含 1 条默认未勾选 L3 动作；助手回答正确列出同一计划、hash、动作数量与目标，亦说明 1 个目录未核验，右侧审批树与文字一致。未批准、未回收。此为本次单次真实模型回归，不保证所有回答均无误。

### 2026-11-24 123 根目录回收样本复现

当前签名包内通过 Sources 选择唯一测试空目录 `AgentTrashRootQA-20261124`（`49992173`），使用可恢复回收快捷操作；真实根目录从 15 项变为 14 项，目标消失。随即打开 123 回收站，实际显示 `123 回收站项目身份或状态无效`，证明问题在已知根目录回收样本下仍可复现。测试目录当前处于回收状态，尚未恢复；未执行永久删除或清空。此结果不证明提供商列表的完整范围，继续保持失败保护与未通过状态。

### 2026-11-24 123 回收响应范围诊断

仅增加状态数量、保留严格拒绝策略的诊断包 `/tmp/agent-123-trash-status-diagnostic.log` 签名构建并实机启动，真实根目录回收站请求返回 14 个正常项目、1 个已回收项目、0 个未知状态。根目录已回收测试目录存在，之前子目录样本未出现在该页；这证明按当前根目录响应过滤不足以证明全盘回收站完整。诊断计数代码已撤回，恢复原有失败保护；回收站列表与恢复仍未通过，样本 `49992173` 仍在回收状态，未清空或永久删除。

去除临时计数诊断的安全包 `/tmp/agent-123-diagnostic-restore.log` 构建退出 0，已原生退出诊断版并重启常规版；保留混合状态失败保护。

### 2026-11-24 123 布尔参数真实对照

对照 `~/OpenList/drivers/123_open/driver.go`：该实现注明 123 列表的 `trashed` 筛选失效，普通目录列表逐项过滤。为验证是否仅为参数编码问题，将请求参数临时由 `1` 改为 `true`，严格拒绝混合结果；19 项测试与类型检查通过，签名包 `/tmp/agent-123-boolean-probe.log` 实际重启并读取真实回收站，仍返回正常 14、已回收 1、未知 0，与 `1` 一致。参数试验已撤回，不将其计为回收站修复。全盘范围、已回收样本恢复仍未闭环；不清空回收站。

撤销布尔参数试验的安全包 `/tmp/agent-123-bool-restore.log` 构建退出 0，已原生退出试验版并启动安全版。

### 2026-11-24 文档内容变更回归准备

真实夸克 `BoxPlayer-AgentCloudQA-20261120` 只读鲜读 15 项，确认 `DocInsight001.md` 等样本存在。App 点击文档摘要实际读取 7/7 文档并生成 SHA-256 绑定的 7 项重命名计划，hash 前缀 `e5dc5083ab`；已将默认勾选全部清空（0/7），未批准、未写盘。下一步需用受控同名内容变更后批准旧计划并核验 stale 与零写入；本次仅完成准备，不标该边界通过。

### 2026-11-24 文档变更样本上传受阻

通过 Sources 真实夸克测试目录选择本地 101 B 的 `duplicate-a.txt` 并提交上传，任务 `0cad3e38-2f2b-4d6a-af95-bc044841a717` 实际返回 `UPLOAD_PROTOCOL`，日志显示上传 API 请求失败；不能推定原云端 159 B 文件已改变，也不能将 A8 写前内容变化边界标为通过。已对照 `~/OpenList/drivers/quark_uc` 确认其使用相同上传接口族；原有日志未保留 HTTP 状态，正在补充仅含提供商及状态码的诊断并待重建复测。旧计划保持 0/7，未批准。

状态诊断包签名构建成功并实际重启，同一任务重试仍失败；脱敏日志确认夸克返回 HTTP 400，尚无法确定具体业务原因。进一步限定日志只记录固定接口名称和数字错误码，定向 Rust 测试通过，后续需新包复测。上述上传及 A8 内容变化校验均未通过。

第二个诊断包构建并实际重启后重试同一任务，日志记录 `upload_pre`、HTTP 400、`code=32003`。夸克官方分享转存错误码文档将 32003 描述为主盘空间不足；这是不同接口的官方码表，故本次上传可能因容量不足，尚须结合当前容量或清理测试空间后复核，不能单凭码表认定上传已修复。来源：https://github.com/quark-clouddrive/quarkclouddrive_offical/blob/main/skills/quarkclouddrive/references/file-saveas.md 。旧计划仍未批准，A8 边界未通过。

随后通过 App 实际执行空间概览，夸克显示剩余 0 KB，报告的已用量约 50.96 GB 又高于总量 10.02 GB，容量数据存在矛盾；该结果与空间不足的推测一致，但不能证明精确余量。123 显示剩余约 1.21 TB；切换来源时页面暂时只显示标题，目录未加载，本次尚未在 123 完成新的文档样本操作。

### 光鸭文档变更测试准备

在真实光鸭 `BoxPlayer-E2E/BoxPlayer-AgentGuangyaQA-20261123` 新建 `AgentDocStaleQA-20261124`，上传 159 B 合成 `duplicate-a.txt`；已上传记录增加且刷新目录实际显示该文件。通过 App 文档摘要读取 1/1、SHA 前缀 `c8e48779dd`，生成 `plan_94f9ecaf-3486-4dd9-9d50-a3cad4c3e2db`、hash `42e279282d`，一条改名动作，已清空选择，未执行。模型回复却称没有动作和 hash，与工具回执和审批树不一致，需修复并回归。变更内容尚未上传，不能标记 A8 内容变化拦截通过。

已在文档工具模型回执补充真实 `planHash`、`actionCount`、`planStatus` 和预览项，与体检回执保持一致；20 项运行时测试及 Vue 类型检查通过，签名包 `/tmp/agent-doc-receipt-build.log` 构建中。实际模型回答回归仍待新包验证。

签名包构建退出 0 并实际重启；同一光鸭 159 B 文档再次执行摘要，生成 `plan_5d2e593d-7d1f-485f-a0e9-263cdfa85a74`、hash `3de805352f…`、1 条 L2 动作，助手文本中的 ID、hash、数量、目标与审批树一致；已清空选择，未执行。助手称状态为 `draft`，而界面显示 `awaiting_approval`，状态措辞仍需处理；此次仅确认之前“无动作、无 hash”问题的单次真实回归，不代表模型输出全无错误。A8 内容变化拒绝仍待验证。

源码核对：`agent/commands.rs` 在保存计划后将**运行**状态设为 `awaiting_approval`，`agent/ledger.rs` 将**计划**记录保存为 `draft`；两者是不同对象，可同时成立。助手称计划 draft 与界面显示运行待审批并非状态数据互相矛盾，但产品文案应区分两者；本次未改状态机。

补充范围核对：`agent/hashing.rs::resolve_remote` 的执行前原生实时 SHA 取链目前仅列出 Quark、115、百度、PikPak，未接入光鸭。光鸭读取并生成计划不代表光鸭可执行该文档重命名；不能把光鸭可能出现的“无法复核”拒绝当作内容变化检测通过。当前光鸭原始 159 B 文件未变，计划未执行；需先接入并验证安全取链，或在已有支持的真实来源完成同一文件内容变化测试。

对照 `~/OpenList/drivers/guangyapan/driver.go` 与现有 `src/features/sources/guangya.ts`，两者均以 `POST /nd.bizuserres.s/v1/get_res_download_url`、`fileId` 取签名下载地址；现有调用在前端来源适配层，尚不能直接作为执行器原生凭据与身份绑定的证明。后续接入须在 Rust 原生侧验证账号、响应和地址，再复用受限流式哈希与写前身份复核；当前未实施接入或执行计划。

已在 `agent/hashing.rs` 接入光鸭原生取链，限定 HTTPS、拒绝地址凭据和片段，并沿用账号/句柄检查与限量流式摘要。新增合成响应校验，摘要模块 5 项测试通过；签名包 `/tmp/agent-guangya-hash-build.log` 正在构建。光鸭真实取链及旧计划执行前复核仍未验证，不计通过。

光鸭摘要包构建退出 0，已通过原生 Quit 后按准确路径启动；当前尚未执行文档计划，真实 SHA 取链和写前拦截仍未通过。

新包对光鸭原始 159 B 测试文件批准计划 `plan_5d2e593d-7d1f-485f-a0e9-263cdfa85a74`（hash `3de805352f…`）：App 实际显示重命名动作“已落地”、运行 `completed`；随后安全 Undo 显示“已撤销”、运行 `undone`。此正向结果证明未变化的真实光鸭文件可通过执行前摘要并执行/撤销；尚需目录鲜读核对及内容变更后拒绝，不能将后者标为通过。

随后通过 App 的 `source_list_directory` 对光鸭目录 `1972344081936482390` 独立鲜读，返回唯一文件 `duplicate-a.txt`、159 B；改名目标不在目录，确认 Undo 后原名恢复。内容变化后拒绝仍待验证。

为内容变化边界重新在该目录生成待审批计划 hash `4b29b554df…`，绑定原始 SHA `c8e48779dd…`，已清空选择（0/1），未执行。光鸭现有文本接口为创建流程，尚未证明同一文件身份的原位内容更新；不可把同名新文件替换误认为原文件内容变化。

### 2026-11-24 百度文档变化回归准备

在真实百度 `/BoxPlayer-E2E` 通过 Agent 增量上传 159 B 合成 `duplicate-a.txt`，传输任务 `b6b200e7-fdaf-4f11-a03c-bc4bcddd67ca` 为 completed；随后在 Sources 独立刷新目录，实际看到该文件及 159 B。选中文件运行文档摘要，真实读出 SHA-256 `c8e48779dd25240bee0d4ee962d8f96250152e7d3d14ad8917c9a775c015e260` 和一条重命名建议，但仅为只读预览，无计划 ID/hash；明确请求可审批计划后仍是预览。源码 `readTools.ts` 的无界面写入列表不含百度，故不能用当前百度路径完成旧计划的内容变更拦截测试；未覆盖文件、未执行重命名，A8 该边界仍待验证。后续须先核对百度原生执行和身份预检链路，再决定能否安全接入，不能仅改能力名单。

### 2026-11-24 百度文档预览能力提示回归

核对 `agent/operator.rs` 与 `native/boxplayer/driveOperatorHost.ts`，百度普通文件管理已有独立改名链路，但 Agent 尚无百度实时 stat 与写入执行器，不能仅放开前端能力列表。修正文档预览项：无界面写入未接入时 `allowed=false`，附明确原因，并把 `writable` 和 `capabilityNotice` 传给模型。定向 28 项测试及 Vue 类型检查通过，签名包 `/tmp/agent-baidu-preview-notice-build.log` 成功并真实重启。对百度 `/BoxPlayer-E2E/duplicate-a.txt` 再次实际执行文档摘要：读取 159 B 和原 SHA，界面显示百度命名建议仅预览，助手也明确报告 `allowed:false`、无计划、不可审批执行；此为提示修复通过，并非百度 Agent 写入或内容变化拦截通过。百度样本未改名或覆盖。

### 2026-11-24 剧集自愈测试准备

参考 `~/OpenList/drivers/guangyapan/util.go`，光鸭上传令牌请求按目录与名称创建任务，没有可证明保持原文件 ID 的覆盖参数，因此不能将同名上传视为 A8 同身份内容变更。为 A10 准备独立的合成 `Fallout.S01E01.mp4`（11,302,222 B）；在真实光鸭 QA 目录通过 Agent 两次打开系统上传选择器，均选中文件但 Open 始终禁用，已取消，未提交新上传任务。A10 剧集写盘、重扫与 A8 内容变化拦截均仍待真实回归。

### 2026-11-25 光鸭剧集样本与来源切换

Sources 中从百度直接切换光鸭时仅显示标题；先切到“添加”再进入光鸭后可正常列目录。为避免复用旧来源浏览状态，`AddFileSourceModal.vue` 使来源切换按所选 ID 重建浏览器；相关 16 项测试与类型检查通过，签名包 `/tmp/agent-source-switch-build-20261125.log` 已构建，尚待实际重启回归，不能判定修复通过。

使用真实光鸭 `BoxPlayer-E2E/boxplayer-e2e.mkv` 经 Sources 复制到 `BoxPlayer-AgentGuangyaQA-20261123`；复制回执提示“尚未唯一确认新副本”，目标目录独立列表实际出现同名 1.83 MB 文件。仅对目标目录该条执行重命名为 `Fallout.S01E01.mkv`，App 返回成功并显示新名称；没有重复复制。尚未确认独立 file ID、媒体库未匹配状态或自愈计划，不计 A10 剧集闭环通过。

来源切换试验包已签名并原生重启：Sources 先选百度再直接选光鸭，仍只显示光鸭标题、没有文件浏览器；按来源 ID 重建 `FileSourceBrowser` 未修复，改动已撤回。此缺陷继续待定位，不能标记通过。

已通过 Sources 的 `Ctrl+C` 真实复制测试视频并将目标条目改为 `Fallout.S01E01.mkv`；光鸭复制回执仍提示未唯一确认，目标列表可见该条目，尚需核对文件 ID 和扫描结果。直接切换空白问题经新包复现，重建浏览组件试验无效并已撤回；从“添加”进入光鸭可恢复列表，作为临时操作路径。


### 2026-11-25 光鸭剧集自愈真实闭环

光鸭新建隔离目录 `AgentRepairTVQA-20261125`，将测试副本移动后独立鲜读仅有 `Fallout.S01E01.mkv`（1.83 MB）；通过主窗口将该目录加入收藏并扫描。Agent 媒体自愈实际读取 1 条 unmatched，生成 `plan_f8fe5b89-2723-41a1-a86c-2da6568027b3` / `run_e5dc31b3-4038-4c35-924f-f8f85fb3fb9d`，hash `23c80e1cb6e0ad2815b9da9a308f28b7115cfde88d49b150b07996eeced0290e`，建议 `辐射 (2024) - S01E01.mkv`。App 批准执行后，主窗口显示“辐射”，账本 plan `approved`、run `completed`；独立只读媒体库核对光鸭 fileId `1972356882704535560`，文件名为建议名称，`type=tv`、`tmdbId=106379`、`seasonNumber=1`、`episodeNumber=1`、`scrapeRetrying=false`。剧集改名→自动重扫→正确匹配真实通过。隔离目录收藏保留供后续验收；复制最初的未确认回执仍独立记录。

Sources 收藏对话框曾显示 `[object Object]`；修正 `FileSourceBrowser.vue` 中收藏/扫描错误提取，16 项相关测试与类型检查通过，签名包 `/tmp/agent-favorite-error-build-20261125.log` 实际启动，但此次主窗口收藏成功，未复现原失败，故该错误显示修复尚无同路径实机回归。

### 2026-11-25 真实大文档上限准备

在本地生成合成 `oversize-qa.txt`，大小 209,715,201 B（200 MiB + 1 B），通过 App 的增量上传提交至光鸭隔离目录 `1972358045785337875`；任务 `6d869083-e526-4ede-a2f6-614de4085c85` 当前 `running`。仅入队和运行不能证明上传落盘或 A8 超限拒绝，须等待完成并鲜读大小后执行文档分析。

光鸭上传任务 `6d869083-e526-4ede-a2f6-614de4085c85` 实际 completed，文件 ID `1972361075972837448`、大小 209,715,201 B。App 在同一真实目录执行文档摘要，发现 `oversize-qa.txt` 并报告超过 200 MiB 已跳过，解析 0/1、重命名 0；真实超限拒绝通过。当前摘要同时笼统显示“SHA-256 已核验”，且大小四舍五入为 `200.0 MiB`，容易误解：已修正为零解析时明确未读取或核验，并显示精确字节数；28 项定向测试和类型检查通过，修正后的实机回归待签名包。

修正包 `/tmp/agent-oversize-notice-build-20261125.log` 已签名并实际重启。在同一光鸭目录再次运行文档摘要，App 显示“已解析 0/1 份文档（未读取或核验任何文档）”，跳过理由显示 `209715201 字节`超过 200 MiB，生成 0 条重命名建议。大文件上限及修正后的提示实机回归通过；同一文件身份的内容变化写前拦截仍待验证。

### 2026-11-25 来源切换空白修复

以实际组件切换测试复现：旧来源的 `onUnmounted` 清理晚于新来源初始化，单例端口抛出 `A source browser is already mounted`，导致新浏览器空白。将清理移至卸载前，旧实现对照测试失败、修复后 4 项定向测试及 Vue 类型检查通过。签名包 `/tmp/agent-source-switch-lifecycle-build-20261125.log` 构建成功并原生重启；Sources 真实百度→光鸭直接切换显示 6 项，光鸭→百度直接切换显示 15 项，两方向均能加载文件源浏览器。此前按 key 重建组件的无效尝试仍保留为历史记录。

随后补跑来源浏览及 139/天翼操作回归，3 个测试文件共 25 项通过（`/tmp/agent-source-switch-lifecycle-tests-20261125.log`）。另外从百度直接切换至真实 123 来源也显示 14 项；此项仅证明浏览切换，不代表 123 回收站恢复通过。

### 2026-11-25 123 目录空状态核验准备

对照 OpenList 发现 123 列表的 `trashed` 筛选失效，不能仅凭单页或过滤后的根目录判断全盘回收站完整。Agent 的原生空目录检查新增 123 分页读取，逐项严格检查父目录、文件 ID 和回收状态，跳过已回收项，遇到未知状态、重复游标或未完成分页均拒绝确认；合成响应测试通过（`/tmp/agent-123-empty-test-20261125.log`）。此为源码和测试证据，签名包及真实 123 非空/空目录、执行与 Undo 回归尚未完成；123 回收站列表仍保持失败保护。

签名包 `/tmp/agent-123-empty-build-20261125.log` 已实际重启。真实 123 隔离目录中，资产体检识别空目录 `AgentEmptyVerifyQA-20261125`，L3 二次确认后执行；计划 `plan_0f2b4a5c-6f18-44c1-b9f4-83fd1caab185` / run `run_ce6d412f-4f3a-4717-a974-b1af6269e13b` 为 completed，回执 `succeeded`、`affectedIds:["49627864"]`；Sources 独立鲜读该目录已从父目录消失。另生成 `AgentNonemptyGuardQA-20261125` 的空目录计划 `plan_4c180b7d-8636-48da-93a2-04c88105f38b`，审批前在其内部新建 `KeepChild`；执行返回 `AGENT_PREFLIGHT_STALE`、明确提示“目录已不为空，已阻止空目录清理”，Sources 刷新确认父目录与子目录均存在。空目录正向操作及新增子项后写前拒绝真实通过；该回收操作没有宣称可 Undo，123 回收站完整列表和恢复仍待解决。

为验证 123 新建目录 Undo，从 `BoxPlayer-E2E` 复制 1.83 MB 的 `boxplayer-e2e.mkv` 到隔离目录并鲜读确认；Sources 单文件重命名失败，刷新后原名仍在。排查发现单文件对话框的 123 分支调用的是明确拒绝操作的占位函数，而不是已接入身份核验的受控改名链路；已接回通用改名入口，增加实际对话框回归，19 项相关测试及 Vue 类型检查通过，签名包和真实改名回归待完成。助手自然语言新建请求只产生只读预览，不计作可审批计划或 Undo 成功。

改名修复包 `/tmp/agent-123-single-rename-build-20261125.log` 实际重启后，单文件改名为 `AgentUndo.Show.S01E01.mkv` 成功，Sources 刷新后名称仍存在，真实回归通过。以该文件生成剧集分季计划 `plan_974e1ce9-c584-4a1d-b291-0a8329855757`（hash `1ccfafd742…`），仅选择 mkdir：云端实际出现 `Season 01`，但回执为 failed、run partial，不能认定执行或 Undo 通过，也不能重复创建。源码发现 123 mkdir 的实际回执字段 `dirID` 未被 host 解析；已修复并对创建后存储错误改为待核销，避免把可能已落盘的目录当作确定失败。host 合成回执回归通过，修复后签名包及新目录的真实执行/Undo 尚待验证；原 `Season 01` 保留待后续安全处理。

修复包 `/tmp/agent-123-mkdir-reconcile-build-20261125.log` 已签名重启。将测试副本改为 `AgentUndo.Show.S02E01.mkv`，重新生成计划 `plan_9700b543-0aa3-4cf4-947e-54da6beaee12` / `run_78ed89bf-cb1d-4b43-89cd-9b808fb57a10`（hash `6bd804e61a…`），仅选择新建 `Season 02`：App 显示已落地；点击安全 Undo 后显示已撤销，返回父目录再进入确认 `Season 02` 消失、原 `Season 01`、非空保护目录和测试视频保留。账本 run `undone`、回执 `reverted`，回收 `affectedIds:["49969751"]`。123 新建目录及空目录安全 Undo 真实闭环通过；旧失败回执历史仍保留，回收站列表/恢复和其他动作的 123 撤销尚未因此通过。Rust operator 9 项、host 6 项及 host 类型检查通过。

### 2026-11-25 123 三步整理及历史缓存

同一真实 123 隔离目录生成计划 `plan_bf05f41d-5a80-4bba-9a79-e9b991645017` / `run_dd7b8c67-a4fb-4f75-a0d4-d070bf9fdf84`（hash `82d49772b6…`），完整批准 mkdir、rename、move，App 三项均显示已落地；进入 `Season 02` 独立看到改名后视频。点击一次 Undo 后三项显示已撤销，账本 run `undone`，3 条回执均 `reverted`（视频 ID `49992281`、目录 ID `49830549`）；返回上级再重新进入父目录，确认原名视频恢复、`Season 02` 消失。123 三步执行与 Undo 真实通过。

实测还发现：从已撤销的季目录首次返回时，父目录显示的是旧导航快照；再次重新进入后显示正确。定位为目录变更只刷新当前目录而未失效历史快照，已补历史失效及返回时重新读取，4 项相关组件测试和 Vue 类型检查通过；签名包及同路径实机复测尚待完成。

签名包 `/tmp/agent-dirty-history-build-20261125.log` 已实际重启，在同一真实 123 目录再次执行三步计划 `plan_1f16072d-e440-4cf9-8859-d8f4ba8f70d4` / `run_76c57a6b-6238-42a4-8ef0-eb9841c8c296`（hash `29e378c4ea…`）；进入 `Season 02` 后点击 Undo，三步显示已撤销，账本 run `undone`、3 条回执 `reverted`。从子目录首次返回父目录即显示原名 `AgentUndo.Show.S02E01.mkv`，不再显示 `Season 02`；历史快照失效修复的真实路径回归通过。

### 2026-11-25 123 原生摘要准备

参考 `~/OpenList/drivers/123_open` 的 `download_info` 接口，接入 123 原生安全取链并沿用限量、实时、身份检查的 SHA-256 读取；拒绝非 HTTPS、带用户信息、非成功回执等地址。摘要模块 6 项测试通过（`/tmp/agent-123-hash-tests-20261125.log`），签名包及真实云盘文档取链、同一文件身份的内容变化写前拒绝尚待回归；不能以合成测试替代真实通过。123 回收站完整列表/恢复仍未解决。

`/tmp/agent-123-hash-build-20261125.log` 签名包已启动；对真实 123 目录体检核验 3 个文件、未知 0，文档摘要核验 2 个文档并生成计划 `plan_5ae8427d-94bf-489c-b591-134769d931b3`（hash `2e9fd5a5af…`）。随后同名 850 B 合成文件以 overwrite 上传，任务 `1b98aadd-7e1d-4576-8296-ee5ee206eaa4` completed，回执 fileId `49883158` 与原文件 ID 一致；旧计划仅选该文件执行时返回 `AGENT_PREFLIGHT_STALE`、未改名，证明远端变化安全拦截，不能据此确定具体 SHA 比对层。覆盖后立即新运行文档摘要却仍报告旧 SHA `4a30a2e832…`，而本地上传样本 SHA 为 `7e8428ee2e…`；需独立确认远端字节，不能仅凭上传回执认定内容已变化。源码发现文档读取复用按文件 ID 缓存的媒体链接，已改每次重新取链并禁用 HTTP 缓存；9 项测试和 Vue 类型检查通过，修复包真实回归待完成。后一次旧摘要计划未执行。

文档新鲜度修复包 `/tmp/agent-document-fresh-build-20261125.log` 签名并启动后，真实 123 文档摘要读取首次覆盖版本，SHA-256 前缀 `7e8428ee2e74` 与上传样本一致。随后在同一 App 进程内再次以 overwrite 上传同一 850 B 文件，任务 `2ddfd4e0-9e63-484f-9bfa-aeb81c252503` completed，fileId 仍为 `49883158`；无需重启重新执行文档摘要，计划 hash `1cb18f8523…` 报告 SHA-256 前缀 `eb3b94c060de`，与第二版本地样本一致。真实同进程覆盖后的新鲜读取通过。此前旧计划被 `AGENT_PREFLIGHT_STALE` 拦截的证据只能证明元数据写前保护，不能单独证明 SHA 比对层触发。

在同一进程对第一次覆盖后生成的计划 `06bcb29ea3…` 仅选择 `a.txt` 执行，第二次覆盖后 App 返回 `stale`，提示远端文件已被外部修改或移除；另一文档未选中。此回归再次证明同 ID、同长度变更后的元数据写前拦截，不能据此声称独立触发 SHA 比对。对照 OpenList 的 123 和 123_open 驱动，仅发现回收接口及列表过滤说明，未发现回收站恢复实现；不能把它当作完整恢复方案。

进一步对照 OpenList：`drivers/123` 使用网页端 `/file/list/new`（携带 `parentFileId`、`trashed`、分页等参数），`drivers/123_open` 使用 OpenAPI v2 且明确注释 `trashed` 筛选失效。另有第三方客户端将网页端 `trashed=true` 用于回收站列表（参考 https://github.com/Bao-qing/123pan/blob/master/pan123_core.py）；这只是待验证线索，不能证明当前 OpenAPI 账号凭据可用于网页端或结果覆盖所有目录。当前未扩展凭据用途、未修改严格检查，列表/恢复仍未通过。

123 文档正向写入补充：在真实 123 目录对 `1cb18f8523…` 计划仅勾选 `a.txt`，App 显示该项已落地，另一文档未选；随后一次安全 Undo 显示 `undone`、该动作已撤销。另发只读 `source_list_directory` 鲜读 5 项，确认 `a.txt` 原名及 850 B 恢复、未选文档仍为原名 74 B，改名目标不存在。该结果证明 123 实时摘要对应的单项审批、改名和 Undo 正向路径；不替代内容变化时 SHA 比对层的独立拒绝证据。

A1 关联预览接线审查：`doc_insight_analyze` 已产生含文件名、位置、标题和片段的 `rankedSnippets`，但目前仅放入模型工具载荷；会话消息持久化的是摘要与 Markdown 报告，`AgentWorkspace.vue` 仅有 Diff、获取与证据三个标签。要支持切换会话后仍可核对的真实关联预览，需要将受限结构化引用持久化并接入右栏；不能从模型生成文本臆造页码或把已有 Markdown 报告误称为 Tab D 已完成。该项仍待实现、构建和真实网盘验证。

A1 关联预览实现中：文档分析返回的结构化引用已写入会话消息，并增加工作区只读标签；同会话切换隔离与不执行片段 HTML 的界面测试通过，Vue 类型检查通过。签名包 `/tmp/agent-document-reference-build-20261125.log` 正在构建，尚未实际启动或验证真实网盘引用；TMDB 海报/季集关联预览及 Fork 仍未实现，不能将 A1 判定全部通过。

关联文档预览包 `/tmp/agent-document-reference-build-20261125.log` 构建退出 0，已通过原生 Quit 和精确路径启动。真实 123 隔离目录中只读调用 `doc_insight_analyze`，分析 2/2 文档、0 条改名建议；工作区“关联预览”实际显示 `a.txt` 的两段 `document:body / 正文` 命中片段，内容与已知测试文档一致。新建会话显示无引用，切回原会话后两段引用恢复，证明真实来源引用及会话隔离/恢复；本次无文件写入。此结果仅覆盖文档引用，TMDB 海报/季集预览与 Fork 仍待完成。

A1 影视关联预览接线：TMDB 搜索候选及媒体自愈匹配（包括原文件名到 SxxExx 目标名）写入会话消息并显示于关联预览，海报仅接受受限 TMDB 图片路径；Vue 类型检查和 11 项工作区/自愈定向测试通过。签名包 `/tmp/agent-media-reference-build-20261125.log` 构建中，真实网盘影视匹配及海报实屏尚未验证，不能据此标记该项通过。

影视关联预览签名包构建退出 0（`/tmp/agent-media-reference-build-20261125.log`，344.30 MiB）。当前运行中的 App 仍是上一版；电脑操作接口返回 `cgWindowNotFound`，尚未 Quit、启动新包或做真实影视匹配复验。会话分支核对：账本已有同一父消息的分叉记录和单测，但当前工作区消息展示仍按列表读取，尚无节点选择/分支操作；不以底层单测冒充 UI 完成。

会话分支准备：新增纯函数按选定叶节点回溯父链，拒绝缺失父节点及循环，避免把兄弟分支混入模型上下文；2 项定向测试通过。该函数尚未接入 store、节点选择 UI 或持久化选择，尚无真实网盘实机验收，不计 Fork 通过。

Fork 接线审查发现当前 `activeMessages` 将同会话所有节点按时间平铺，而发送时取最后节点作为父节点并将整个列表传入模型；若直接暴露分支按钮，会混入兄弟分支历史，且右侧最新计划可能属于另一分支。父链解析额外增加重复消息 ID 拒绝并通过 2 项测试；在消息路径、流式完成后的叶节点选择及审批面板作用域一起接入前，Fork 仍未完成。窗口再次返回 `cgWindowNotFound`，影视预览新包尚未启动实测。

Fork 审批隔离准备：新增从所选消息路径提取 plan-preview ID 的函数，定向测试验证兄弟分支方案不会进入该路径的候选集合；3 项分支测试通过。该函数仍未接入现有审批面板或运行器，不能视为分支功能完成。

Fork 初步接线：可从消息选择分支起点、在工作区切换叶节点；消息流与发给模型的历史仅使用所选父链，分支模式下审批计划与只读预览限定于该路径。流式运行期间禁止切换，结束后转向最新分支。Vue 类型检查、运行器/审批/分支 31 项及界面 9 项定向测试通过；尚需针对真实 store 的分支发送、切换及审批隔离专项回归，随后签名构建并在真实网盘实机验证，当前不计 Fork 通过。

附注：原生执行证据快照按整个会话读取，可能包含兄弟分支的实际写操作；为避免把其他分支操作归因给当前对话，已明确标注快照覆盖所有分支。此前“模型历史仅使用所选父链”仅指对话消息；账本证据仍为会话全局且未做分支级关联。分支功能仍待专项验证。

Fork 真实 store 集成测试补充：覆盖选择兄弟分支时消息/审批方案隔离，选父节点时不显示子分支方案，以及切换会话加载间隙不暴露旧会话消息和方案；由此修正了异步切换归属检查。相关 27 项测试和 Vue 类型检查通过；`/tmp/agent-branch-build-20261125.log` 签名包构建中，发送分支后的实际历史、账本证据与真实网盘实机仍待验证。

Fork 包 `/tmp/agent-branch-build-20261125.log` 构建退出 0；应用窗口仍返回 `cgWindowNotFound`，尚未加载或实测。构建后补充抽屉中的分支起点提示及返回最新分支按钮，7 项抽屉/工作区测试通过；该补丁尚未包含在已构建包中，实测前需重新构建。此前请求用户恢复主窗口仍待回应。

包含抽屉分支提示的签名包 `/tmp/agent-branch-drawer-build-20261125.log` 构建退出 0；补充消息节点“从此处分支”事件及运行中禁用的组件测试，分支与消息状态 6 项通过。再次尝试绑定开发包仍返回 `cgWindowNotFound`，尚未退出旧进程或启动新包，真实网盘实机回归未完成。

Fork 发送专项：真实 store 与受控原生/模型夹具验证从历史节点发送时，新用户消息 parentId 指向所选节点，请求对话历史包含所选分支、不含兄弟分支；另为显式目标会话不等于当前详情时增加切换和归属检查。25 项运行器/工作区测试与 Vue 类型检查通过。此为合成集成证据；代码晚于已构建包，需重新签名构建及真实网盘实机回归，账本证据仍明确为全会话范围。

分支发送修复包 `/tmp/agent-branch-send-build-20261125.log` 签名构建退出 0。补充跨会话发送集成测试：先加载 A 会话，再明确向 B 发送，实际新消息关联 B 的父节点，模型请求仅含 B 的对话历史；运行器 22 项通过。电脑操作接口仍返回 `cgWindowNotFound`，未启动新包，真实网盘分支与影视预览仍未实测。

分支发送异步竞态修正：发送时在保存目录上下文之前冻结父消息、历史和目录快照；测试在保存等待期间切换会话和网盘目录，确认新 run 仍使用原会话父节点与来源。运行器 23 项及 Vue 类型检查通过；此修改晚于上一签名包，仍需重新构建并真实网盘实机验证。

分支发送并发边界：增加每会话启动中互斥，防止控制器尚未创建时重复提交；停止发生在异步启动期间时记录取消，在创建 run 前中止或控制器就绪后取消。运行器与工作区 29 项及 Vue 类型检查通过。上述代码晚于 `/tmp/agent-branch-snapshot-build-20261125.log`，尚未重新签名和实机验证。

`/tmp/agent-branch-start-build-20261125.log` 签名构建退出 0。新增启动失败释放测试：模拟 `agent_run_begin` 失败后，启动中状态解除，随后允许再次发送；运行器 26 项通过。该测试仅验证状态释放，不证明首次追加的用户消息已回滚，也不替代真实网盘实测；应用窗口恢复仍待用户回应。

启动失败回执：若用户消息已写入但 `agent_run_begin` 失败，尝试在该消息下追加“任务未能启动”错误并刷新当前会话，保留原始异常；不删除历史。受控失败路径验证错误消息与父节点关联及重试，运行器/工作区 30 项、Vue 类型检查通过；错误回执本身写入失败时仍只传播原异常。该修改尚需签名构建与真实 App 回归。

启动取消进一步核对：任务创建期间收到停止时，原先仅确认随后发出 cancel，不能证明工具没有先启动；现于运行器执行工具前检查取消标记。测试在 `agent_run_begin` 等待期间停止，并确认取消请求存在且直接工具未执行；运行器 27 项及类型检查通过。修复未包含于 `/tmp/agent-start-error-build-20261125.log` 已构建包，需重新构建及实机验证。

最新启动取消包 `/tmp/agent-start-cancel-gate-build-20261125.log` 签名构建退出 0，但电脑操作接口仍 `cgWindowNotFound`，未加载该包。123 网页端替代方案认证核对：当前 App 的 123 OAuth token API 和授权 origin 为 `open-api.123pan.com`（`src-tauri/src/oauth.rs`），OpenList 网页驱动使用单独网页登录和 `yun.123pan.com/b/api`（`~/OpenList/drivers/123/util.go`）；当前无证据证明两类令牌可互换，因此未将既有 OAuth 凭据发送至新 origin，回收站仍未通过。

分支发送快照再补模型路由：在异步保存目录前冻结供应商覆盖；测试在等待时切换供应商，确认发出的请求仍使用开始时的选择，运行器 28 项及 Vue 类型检查通过。当前代码晚于上一签名包；应用窗口仍 `cgWindowNotFound`，真实网盘回归尚未执行。

`/tmp/agent-branch-model-snapshot-build-20261125.log` 签名构建退出 0；电脑操作接口再次返回 `cgWindowNotFound`，进程仍在但无法确认窗口或安全重启，最新包尚未实机加载。先前恢复窗口的请求仍待回应，真实网盘分支与影视预览状态不变。

Agent 前端完整定向回归：`pnpm exec vitest run tests/netdisk-agent` 共 25 文件、286 项通过。构建器仍提示既有 `PageGlobalSearch.vue` 有 button 嵌套 warning；该回归不是 App 或真实网盘实测，分支和影视预览状态不变。

只读进程和账本核对：开发 App 与 boxplayer-host 仍运行，账本存在 1 项 `reconciling`（`AGENT_POSTFLIGHT_UNVERIFIED`），其计划无法仅凭名称确认属于隔离测试，未操作或强制重启。电脑操作接口仍返回 `cgWindowNotFound`；新包和真实网盘回归继续待窗口可见后核对。

对前述待核销计划只读核对：2 个动作中 `mkdir` 为 succeeded，`move` 为 reconciling。计划是否属于当前测试仍未确认，未重试、撤销或更改它；窗口依然 `cgWindowNotFound`。该状态不能推断移动未发生，须在 App 恢复后按原核销路径核对。

窗口恢复后定位到待核销计划 `plan_01897c6a-25a8-4aae-a305-68f80667075e`：属于 MCP 验收会话，光鸭测试视频 `boxplayer-e2e.mkv` 的 mkdir 已成功、move 待核销。通过 App 点击“回读目录并核销状态”后，计划由 reconciling 变为 completed，两项显示已落地；未重复发送移动请求。此为应用回读核销证据，未另行执行 Undo。

最新签名包已通过原生 Quit 后按精确路径启动。真实 123 测试目录实时列出 5 项，助手调用 TMDB 搜索并在关联预览展示实际电影候选及图片节点；Fallout 电视剧未出现，不能算剧集匹配通过。定位 `tmdb_search` 把电影和电视剧拼接后直接截取前 8 项，电影占满导致剧集被丢弃；改为各保留最多 5 项，TMDB 22 项测试及 Vue 类型检查通过，修复包和真实剧集候选/海报视觉复验待完成。

TMDB 平衡截断修复包 `/tmp/agent-tmdb-balanced-build-20261125.log` 签名构建退出 0，并通过原生 Quit 后按精确路径启动。进入 123 来源时电脑操作接口返回 `cgWindowNotFound`，尚未执行真实 Fallout 搜索，不能将修复或电视剧预览标为实机通过。

TMDB 平衡截断修复包已签名并实际启动；真实 123 隔离目录 `source_list_directory` 列出 5 项，`tmdb_search Fallout` 返回 10 项，包括《辐射》(2024) `tv#106379`；关联预览的无障碍树显示该电视剧和图片节点，实屏已确认其他电影海报加载。《辐射》海报实际视觉及媒体自愈季集映射仍待核验；未修改网盘文件。

真实 123 会话分支回归：从原用户消息创建分支后发送只读视频查询，实际列出同一测试目录 5 项，识别视频 `AgentUndo.Show.S02E01.mkv`；切换回原助手回复分支后，界面显示原回答而不显示新分支消息。新分支返回原始 Fallout 上下文并额外调用 TMDB；账本父节点、切回新分支及分支审批隔离仍需核验，不将全会话执行证据视作分支级隔离。

继续在 App 点击“返回最新分支”，新分支的真实 123 目录查询与视频结果重新显示，原助手回复未混入；往返切换的展示通过。账本父节点及分支审批隔离仍待核验。

真实 123 分支审批预览：在新分支点击“批量命名”，根据真实目录生成一项待审批 L2 改名方案 `b8a34a4641`，未批准或执行；点击共同祖先消息“从此处分支”后，消息路径截断且方案面板显示“尚未生成整理 Diff 计划”，审批按钮消失。只读账本核对新查询用户消息的 parent_id 正确指向原始用户消息，原助手回复与新查询是兄弟节点；该测试证明历史起点的方案面板隔离，不声称所有后端证据已按分支隔离。计划仍待审批，网盘文件未变。

真实 123 分支方案执行与 Undo：在最新分支批准 `b8a34a4641` 的单项 L2 改名，App 显示 completed/已落地；随后执行安全撤销，App 显示 undone/已撤销。独立重新调用 `source_list_directory` 回读同目录，原文件 `AgentUndo.Show.S02E01.mkv` 存在，大小 1,914,409 B，改名目标不在该次 5 项列表中。该测试验证此方案的执行和恢复，不代表异常重启核销及所有分支后台隔离均已通过。

影视关联预览视觉复验：在真实 123 会话的 Fallout 搜索结果中，滚动右侧关联预览，实屏确认《辐射》(2024) `TMDB tv #106379` 的对应海报图片实际加载；这补足候选海报视觉证据。媒体自愈季集映射的关联预览仍需独立真实验证。

真实阿里云盘影视关联预览：限定已有未匹配 Fallout 第一季目录，实际调用 `recipe_media_repair` 检查 2 条，关联预览显示 `S01E01`、`S01E02` 分别映射到《辐射》(2024) `tv#106379` 及对应规范文件名；仅预览，未写盘。发现模型回复却说工具没有逐条明细：界面有映射但模型回执仅含计数。现已补充逐项原名、建议名、TMDB、可写性与能力说明；定向 42 项和 Vue 类型检查通过，签名构建 `/tmp/agent-media-receipt-build-20261125.log` 运行中，修复后的真实模型回归尚未通过。首次宽范围尝试曾调用不适用的阿里搜索和错误目录参数，均只读失败；随后使用已知目录精准限定。

修复包 `/tmp/agent-media-receipt-build-20261125.log` 签名构建退出 0，原生 Quit 后按精确路径启动。新建独立会话，对同一真实阿里未匹配目录执行 `recipe_media_repair`（limit=2）；助手实际逐项报告原名、《辐射》(2024) `tv#106379`、S01E01/S01E02、建议名，并准确说明 `writable=false`、仅预览及无可批准计划。没有执行或改动文件。工具回执缺项的真实回归通过；该证据不证明阿里来源写盘已接入。


最新签名包真实 139 容量复核：在独立会话仅调用该来源的 `source_space_overview`，实际返回总 48,318,382,080 B、已用 52,428,800 B、剩余 48,265,953,280 B，未查询其他来源或修改文件。与本表 2026-11-24 后续通过记录一致；先前“139 身份适配未完成”为较早状态，不应当作当前结果。该实测不证明任意 139 账户均可省略身份字段。

最新包天翼容量单次真实复查：独立会话仅查询天翼，返回 HTTP 429、无容量数据，未重试或改动文件，仍未通过。助手将 429 说成“临时限流、无需重新登录”及估计解除时间，这些推断无法仅凭一次状态码确认；这里只记录实际 HTTP 状态。OpenList 189 不同驱动分别使用 `cloud.189.cn/api/portal/getUserSizeInfo.action` 与 PC/TV API 路由，当前实现使用 `api.cloud.189.cn/portal/getUserSizeInfo.action`；接口和会话认证是否能安全互通仍需核实，未转发凭据至其他 origin。

天翼与本机 OpenList PC 驱动进一步对照：两者容量使用相同 `api.cloud.189.cn/portal/getUserSizeInfo.action`；均带 PC 客户端查询参数，以会话密钥、请求方法、路径和 GMT 时间计算 HMAC-SHA1 签名。另一 `cloud.189.cn/api/...` 路径属于 OpenList 不同登录/请求驱动，不能据此直接复用现有 PC 会话。对照没有确认 HTTP 429 的根因，未更换 origin 或反复请求。

123 回收站实现复核：本机 OpenList `drivers/123_open` 明确将 `trashed` 视作失效并逐目录分页过滤正常文件；该驱动没有提供可证明完整回收站列表的实现。BoxPlayer 现有 `recover` 写入接口可按 ID 提交，但当前回收站列表不能可信列全，不能仅依据根目录混合页伪称全盘完整，也不能通过猜测 ID 构造 UI 结果。保持严格拒绝，已回收测试目录仍待可信列表或其他已验证恢复路径；未改动账号或文件。

A13/A15 待验前置核对：当前实际索引记录此前实测为数百条，现有万级性能证据仅为 Rust 合成测试，不能计为真实万级网盘结果；未向用户网盘批量制造文件充数。环境中 Claude Code CLI 可用，Cursor 与 Goose 的命令行入口当前未发现；外部宿主的真实 MCP 验收仍待准备临时客户端配置、按当次权限规则启用服务并实测，当前未启用或扩展服务权限。

针对最近真实天翼 HTTP 429 回答超出证据的问题，助手系统约束新增：不得仅凭该状态断言具体原因、持续时间或鉴权状态，也不得编造容量；运行器 28 项测试与 Vue 类型检查通过。签名包 `/tmp/agent-capacity-429-build-20261125.log` 构建中；尚未实机复验，提示词约束不能保证每次模型输出正确。

天翼 429 回答约束包 `/tmp/agent-capacity-429-build-20261125.log` 签名构建退出 0；尝试连接当前运行中的开发 App 返回 `cgWindowNotFound`，没有退出旧进程、没有重启新包，也没有重复查询天翼。真实助手回复复验仍待窗口可用。Claude Code 本地 MCP 当次授权仍待回复，服务未开启。

补充运行器发送路径断言：实际构造的模型请求包含 HTTP 429 不确定性约束，`tests/netdisk-agent/runtime.test.ts` 28 项通过；这是受控请求证据，不能代替新签名包与真实天翼会话复验。再次检查应用进程仍运行，电脑操作接口仍 `cgWindowNotFound`；已请求恢复窗口，未重复重启或发送网盘操作。

媒体自愈工具回执补充自动化契约测试：验证模型可见原名、建议名、TMDB、不可写提示，且不暴露内部项目 ID 或目录路径，也不创建可执行计划；运行器 29 项通过。此前该回执修复已在真实阿里目录实机通过。本轮开发 App 仍运行但窗口接口 `cgWindowNotFound`，天翼新包尚未加载；MCP 当次授权仍待回复，未开启。

天翼错误说明修复包已原生退出旧进程并从签名路径启动。沿用此前真实天翼容量 HTTP 429 会话、不再次请求网盘，要求解释已有回执：助手明确纠正此前“无需重新登录/几分钟到数十分钟恢复”的推断，表示容量、429 原因与持续时间、鉴权状态和重试结果均未知。本次验证是实际模型对真实历史回执的解释，未证明天翼服务已恢复，也未验证新 429 请求的输出稳定性。

真实 123 待审批方案重启恢复：在隔离目录生成单项改名计划 hash `e8d0831164`（awaiting_approval），正常退出并重新启动 App；进入 123 后从 Staging Diff 提示恢复同一 hash 和原动作。点击批准后经历 Pre-flight，App 回执 completed/已落地；安全 Undo 显示 undone/已撤销，重新导航至真实父目录见原名 `AgentUndo.Show.S02E01.mkv`。此项证明正常重启前待审批状态恢复及后续执行/撤销，不等同执行中异常退出或超时后的核销。

真实 123 重启后 stale 写前校验：隔离视频生成待审批计划 hash `023212b9dd`，正常退出并重启应用后，通过 Sources 将同一测试文件临时改名 `AgentUndo.Stale.S02E01.mkv`；恢复旧方案并批准，App 返回 `stale`、`Pre-flight 检查发现远端文件已被外部修改或移除`，未执行原计划。随后 Sources 独立确认临时名称仍存在，并将其改回 `AgentUndo.Show.S02E01.mkv`，显示重命名成功及原名。此为重启后外部改名 stale 拦截，不代表执行中断或超时核销通过。

异常中断状态审查发现真实执行器在派发前写入 `running` 回执，而启动恢复仅将 `pending` 转为 `reconciling`，可能误将执行中的写操作标为 partial。已修正恢复同时处理 `running` 和 `pending`，使用真实运行状态的启动恢复单测通过；签名包 `/tmp/agent-running-recovery-build-20261125.log` 构建中，真实网盘执行中断与回读核销尚未验证。

异常恢复修复包 `/tmp/agent-running-recovery-build-20261125.log` 签名构建退出 0（344.30 MiB），通过原生 Quit 和精确开发包路径重启成功；尚未触发真实执行中断，不能计异常恢复通过。

中断核销审查发现第二处缺陷：已选后续动作若尚无回执，核销原先直接跳过，可能误报整个 run completed。已修正为已选动作缺失成功回执时返回 partial，并新增无回执回归（`/tmp/agent-reconcile-missing-test.log` 1 项通过）；未选动作不纳入完成判定。该修改晚于上一签名包，真实多步中断与核销仍未通过。

多步核销修复回归：执行器相关 8 项 Rust 测试通过（`/tmp/agent-executor-recovery-regression.log`），签名构建 `/tmp/agent-reconcile-selected-build-20261125.log` 退出 0（344.30 MiB）。该包尚未启动，真实执行中断回读仍待验证；测试不能替代真实云盘验收。

最新多步核销签名包已原生 Quit 后启动。真实 123 隔离目录生成三步计划 hash `2409f4ad19`，点击执行后界面出现 Pre-flight 时发送正常退出快捷键并重启；重启后 App 显示三步 completed，真实目录出现 `Season 02`。随后执行一次安全 Undo，三项显示 undone，目录重新显示原名视频且 `Season 02` 消失。由于退出命令处理时三步可能已完成，未捕获 `running/reconciling` 回执，本次只证明执行期间发出正常退出后结果可恢复与撤销，**不能计异常中断核销通过**。

#### 2026-11-25：中断期间重新审批保护

- 源码检查发现，动作回执处于 `running` 或 `reconciling` 时，重新审批可能先覆盖原选择，影响后续核销判断。已在审批事务中先检查未结算回执并拒绝更改选择。
- 执行器针对性回归 9 项通过，包含保留原审批选择；这属于本地自动化验证，真实网盘中断、重启和核销仍待实际验收。
- 新包签名构建进行中：`/tmp/agent-approval-guard-build-retry-20261125.log`。此前一次因工作目录错误未生成包，已记录在工作区 `LESSONS.md`。
- 新签名包已实际启动；真实 123 方案 `3a05d8dd90` 执行后尝试退出重启，账本显示三项均已 succeeded、run completed，重启时未捕获未结算回执，因此不计作真实中断核销通过。重启后实际 Undo 三项均显示已撤销，目录恢复原视频名、Season 02 消失。

#### 2026-11-25：核销结果不确定时阻止重复写入

- 源码核查发现，回读未看到预期结果时直接标记失败，可能把尚未可见的云端写入误当成未发生。现保留 `reconciling`，并通过审批守卫阻止重复写入；明确提示稍后重新核销。
- `agent::executor::tests` 10 项通过，覆盖不确定目录创建仍待核销及不能重新审批。这是模拟故障验证；真实网盘不确定写入和恢复仍待实测。新签名包构建日志：`/tmp/agent-uncertain-reconcile-build-20261125.log`。
- `/tmp/agent-uncertain-reconcile-build-20261125.log` 构建成功且已从签名包实际重启。真实 123 单文件改名计划 `9429a99277` 在批准后立即退出 App：启动后账本及界面为 reconciling；点击回读后 completed，独立目录看到目标名，安全 Undo 后原名恢复。该项证明真实单步中断、回读确认和撤销。
- 真实 123 三步计划 `01e7bae3b0` 在执行后立即退出：重启后账本显示 mkdir succeeded、rename reconciling、move 无回执。App 回读后改名仍 reconciling，提示尚不能确认、不会重复写入；独立查看真实目录见 Season 02 与原名视频。再次回读未改变状态；未重复写入或撤销，保留现场。证明本次实际未知结果未被误标失败/完成，后续终态与安全清理尚待确认，不能算多步完整恢复通过。
- 复查该真实计划：目录仍显示原名和 Season 02，再次回读仍待核销。发现旧包仍允许点击 Undo，源码会跳过未定态动作而撤销其他步骤；已新增后端先检查 pending/running/reconciling 回执，并禁用界面 Undo。Rust 执行器 10 项、相关 UI 8 项及 Vue 类型检查通过；新包 `/tmp/agent-unsettled-undo-build-20261125.log` 构建中，实机验证待完成。
- 撤销保护包 `/tmp/agent-unsettled-undo-build-20261125.log` 签名成功并实际启动；真实 123 待核销方案 `01e7bae3b0` 的 Undo 现为禁用，帮助文字要求先核销。当前目录与计划仍保留，未声称全部恢复完成。
- 新包独立会话对天翼容量单次查询，实际回执仍为 HTTP 429、无容量；模型没有编造数值，但答复同时称鉴权未知和“无需重新登录”，后者仍超出证据。后续需修正表达，不能判天翼容量通过。
- 容量工具契约修复：已接入来源的请求失败改为 `supported: true, status: query_failed`，尚未接入才为 `unsupported`，不返回虚构容量；工具描述明确失败不能推断鉴权。定向测试和 Vue 类型检查通过；签名包 `/tmp/agent-capacity-status-build-20261125.log` 构建中，模型真实复验待进行，429 原因未确认。
- 容量状态修复包 `/tmp/agent-capacity-status-build-20261125.log` 签名成功并启动。真实 139 单来源查询返回 `available`、总 48,318,382,080 B、已用 52,428,800 B、剩余 48,265,953,280 B；真实天翼单次查询仍 HTTP 429，助手显示 `supported: true / query_failed`、容量未知，并说明无法判断账号状态或是否需重新登录。成功和失败状态语义的本次实机回归通过；天翼容量获取本身仍未通过，429 原因未知。

#### 2026-11-25：A13 真实万级索引样本准备

- 123 网盘现有“电影”目录实查只有 5 项；本地生成独立合成小文件用于万级性能验证。首次选择 10,000 文件加目录触发原生 10,000 条目上限，账本确认 0 个任务；调整为 9,999 文件加目录后，通过 App 的 Agent 增量上传、ignore 策略提交 10,000 任务到 123 `BoxPlayer-E2E/BoxPlayer-AgentIndexScaleQA-20261125`。
- 只读任务账本首次观察：目录任务 `1ddece7e-5752-4d49-837b-f4af4cdba5e9` completed、远端目录 ID `49657805`；文件 11 completed、3 running、9,985 queued。**当前尚未完成上传、索引或性能验收**；需继续核对完成及失败数，再读取真实目录并测 FTS 耗时。
- 后续只读统计：24 个文件 completed、3 running、9,972 queued，尚无失败；速度较慢，继续运行，不以排队或目录创建当作万级通过。发现上限错误混合三种原因，已在 `transfer/upload.rs` 分别说明数量（含文件夹）、层级和重复选择；上传模块 10 项测试通过。此文案改动尚未构建或实机验证，为避免中断大批上传暂不重启 App。
- 上传卡片维持 running 0.3%，账本从 24 增至 26 completed、3 running、9,970 queued；主进程占约一个 CPU 核，3 个传输子进程等待数分钟。源码发现按 ID 查询反复扫描全部上传记录及调度反复线性查找父任务；已改为按 ID 查询、预建父任务查找表，传输相关回归在允许回环端口后 40 项通过，单独上传回归亦通过。此前沙箱限制回环造成 16 项失败，不是产品故障。
- 为加载优化，使用原生菜单正常退出并确认进程退出；退出后账本仍显示 26 completed、3 running、9,970 queued，3 个在途结果未核实。签名构建 `/tmp/agent-upload-scale-build-20261125.log` 进行中；重启前后需独立核对这 3 个文件，不能直接重复提交或声称性能已改善。
- 调度优化包已签名并启动。重启后本地账本显示 26 completed、3 paused、9,970 queued；实际 123 `49657805` 目录经 Agent 鲜读有 29 项，原先在途的 `00026`–`00028` 均存在且 36 B，未重复提交。排队任务没有自动开始；检查启动路径发现未调用调度器，已补启动时仅调度 queued、保留 paused，相关传输调度测试通过。新包 `/tmp/agent-startup-queued-build-20261125.log` 构建中，真实恢复、三项内容和万级索引仍待核验。
- 启动队列修复包签名并运行后，真实账本显示 queued 减 3、3 个新文件 running，原 3 个 paused 未自动重传，验证已排队任务启动恢复。实际 CPU 仍约一核；2 秒调用栈采样显示主要热点是每秒 `refresh_system → Uploads::list` 全量反序列化。已增加按传输序号缓存系统汇总，6 项调度测试通过；`/tmp/agent-system-summary-cache-build-20261125.log` 构建中，实际性能仍待比较。
- 本次正常退出后保留 27 completed、3 paused、3 running、9,966 queued；后 3 个在途样本为 00030–00032，重启后应继续暂停并先在 123 云端只读核对，勿重复上传。
- 系统汇总缓存包已签名启动；真实 queued 自动恢复，原中断 6 项保持 paused。但主进程仍约 88% CPU；采样发现上传 checkpoint 在系统凭据库清理中等待。为避免继续产生大量凭据库写入，App 中仅暂停隔离上传组，账本 27 completed、9,972 paused，未影响其他任务。
- 修正同一旧 checkpoint 分片被直接清理及 GC 重复清理：旧版未登记分片先登记，根指针交换后统一清理一次；旧状态兼容、故障清理和上传模块共 11 项回归通过。尚未签名或真实负载复验，仍不能判万级上传或索引通过；系统凭据库本身串行开销是否仍构成瓶颈尚待验证。

#### 2026-11-25 万级上传页面续验

123 网盘的 10,000 项测试组保持暂停。针对四个传输页面并发读取完整快照和自动刷新覆盖手动目录切换的问题，前端合并并发快照请求，并在上传列表加载期间跳过定时刷新。`pnpm typecheck` 及两个传输定向测试文件共 13 项通过；签名构建 `/tmp/agent-transfer-singleflight-build-20261125.log` 成功。实际启动新包后，从“上传中”进入 `BoxPlayer-AgentIndexScaleQA-20261125` 成功，页面显示 10,000 项，恢复了此前无法进入的操作。单项恢复、吞吐及真实万级索引耗时仍待验证，本项未标通过。

- 新包实机对尚未派发的 `AgentScaleFixture-00036.txt` 单项点击开始：传输页由暂停变为 running，再变为 success 100%；原生账本为 completed、36/36 B，远端文件 ID `50050153`。随后重新进入 123 网盘真实目录、筛选该名称，独立看到文件 36 B，单项恢复与实际落盘通过。云端还看到此前中断的 `00031`、`00032`、`00033` 已存在，故这些 paused 任务不得盲目重传；筛选结果未显示 `00030`、`00034`、`00035`，但仅凭一次列表仍不能确认旧操作不会迟到。其余任务仍暂停，万级索引和吞吐未通过。

- 对从未派发的 `00037`–`00045` 九项通过 App 单独区间选择并开始，初查 1 completed、3 running、5 queued；不确定的旧任务未启动。运行时主进程约 94% CPU，采样 `/tmp/agent-upload-nine-sample-20261125.txt` 指向完整 `Snapshot` 的 JSON 序列化；离开传输页仍高。源码发现主窗口音乐下载状态每秒调用完整传输快照，已改为专门读取下载任务的原生命令；类型检查通过，Rust 回归及签名构建、实际负载对照待完成。九项尚未全部完成，不能据此判断吞吐通过。
- 下载专用快照改动的 Rust 传输调度回归在允许本机回环后 6 项通过（沙箱运行时一项因回环权限失败）；类型检查通过。当前九项仍为 1 completed、3 running、5 queued，尚未重启或验证新改动的实机性能。
- 为下载专用快照补充实际组件状态映射回归，`tests/m7/music-download-polling.test.ts` 与现有状态测试共 6 项通过。九项隔离上传后续观察为 2 completed、3 running、4 queued，任务仍在运行，尚未重启新包。
- 对照本机 OpenList：115 驱动使用 Cookie/扫码模式的 `GetInfo`，不能直接证明现有 OpenAPI 刷新令牌失效可用另一认证方式修复；天翼 `drivers/189/util.go` 使用 `cloud.189.cn/api/portal/getUserSizeInfo.action`，当前实现使用 `api.cloud.189.cn/portal/getUserSizeInfo.action`。当前实测是 HTTP 429，不能据此判定接口不存在或通过切换地址绕开限流；仍待有证据的回归。
- 补充并发快照共享、读取失败后可再次请求的回归；`tests/native-transfers.test.ts` 和音乐轮询测试共 8 项通过，`pnpm typecheck` 通过。九项测试目前 2 completed、3 running、4 queued；子进程仍存在，暂不重启或重复提交。主进程约 104% CPU，单个上传子进程采样处于事件循环等待，不能仅凭采样断言网盘或网络故障。
- 离开传输页后进一步采样 `/tmp/agent-upload-background-sample-20261125.txt`：在途上传的 checkpoint 有线程等待 SessionVault 互斥锁，另有钥匙串读取/写入调用；采样不能单独证明所有耗时都由钥匙串造成。针对完全相同的 `info`/`file` 检查点，增加跳过重复加密写入的优化，变化时仍走原有持久化及校验；新增回归覆盖相同数据保持 generation、变化数据仍持久化，上传模块 12 项测试通过。尚未签名或实际验证性能；九项队列仍 2 completed、3 running、4 queued。
- 对运行中的九项再独立鲜读 123 目录，文件总数由 34 增至 38；已看到 `00037`、`00038`、`00039`、`00041`，均为 36 B，其中 `00039`/`00041` 当时本地账本仍为 running，因此不得重复派发或直接伪造完成回执。`00040` 本次筛选未命中，并不证明远端操作已终结。对上传子进程继续保持观察。
- 当前真实索引总计 347 条（按来源 111、111、42、39、22、16、3、3），距离真实万级查询前提仍有差距；总表 A11/A13 已同步当前状态。九项队列再次只读核对仍为 2 completed、3 running、4 queued；进程存在，未终止或重复提交。
- 为加载性能修复，通过 App 仅暂停该隔离上传组并只读确认：`00037`/`00038` completed，`00039`–`00041` paused（`TRANSFER_PAUSED`；其中 `00039`/`00041` 云端已见，禁止盲目重传），`00042`–`00045` paused 且此前未派发。原生正常退出旧包，进程已退出；签名构建 `/tmp/agent-snapshot-checkpoint-build-20261125.log` 进行中，尚未重启或验证性能。
- 性能修复包 `/tmp/agent-snapshot-checkpoint-build-20261125.log` 签名成功（344.48 MiB）并实际启动；暂停任务未自动重传，空闲主进程一次采样为 0% CPU。通过 App 只选择未派发的 `00042`–`00045` 开始，四项均显示 success 100%，随后独立打开 123 目标目录鲜读到四个文件各 36 B，落盘通过。此次文件时间 15:45:44–15:45:54；传输页打开时主进程一次采样 92.4% CPU，万级页面性能仍未通过；旧 `00039`–`00041` 保持暂停未重复提交。
- 万级明细页尝试从 `00046` 到末尾进行范围选择，但键盘组合未可靠选中范围；已清空选择，没有启动任何额外任务。为消除静止状态每秒全量 JSON 序列化，新增按任务序号、配置 revision 和关机倒计时判断的条件快照，变化时仍完整读取。前端定向 17 项、Rust 调度 6 项及类型检查通过；签名构建 `/tmp/agent-conditional-snapshot-build-20261125.log` 进行中，实际 CPU 和变化刷新仍待验证。
- 条件快照包 `/tmp/agent-conditional-snapshot-build-20261125.log` 签名成功（344.49 MiB）并实际启动。打开 10,000 项上传明细且任务暂停时，主进程一次采样 0.1% CPU；仅选择 `00046` 启动后，页面自动由暂停变为 success 100%，账本 completed、36/36 B、远端 ID `49994878`，状态更新后一次采样 2.0% CPU。此为静态及单任务采样，不代表高并发或万级索引已通过；`00046` 需独立云端鲜读。
- 条件快照新包中的 `AgentScaleFixture-00046.txt` 随后独立进入 123 目标目录筛选确认存在、大小 36 B；单项实际落盘及界面自动刷新通过。此前结果不确定的任务保持暂停，真实万级规模仍未达到。
- 万级选择代码检查发现上传命令对请求 ID 的匹配和完整性校验重复线性扫描；改为集合匹配，保留重复 ID、缺失 ID 和分组范围拒绝逻辑，Rust 传输调度 6 项回归通过。该改动尚未签名或真实批量复测，不标万级上传通过。
- 批量选择优化包 `/tmp/agent-batch-selection-build-20261125.log` 签名成功并启动。真实 App 中对 10,000 项全选后，逐一取消 `00026`–`00028`、`00030`–`00035`、`00039`–`00041` 共 12 个未核清任务，界面确认选择 9,988 项，再点击“开始”。只读账本确认 12 项均保持 paused；首次统计合成文件 45 completed、2 running、9,940 queued，其余为上述 12 paused。已切回文件页让任务后台运行；排队不等于落盘或万级索引通过。
- 真实批量队列继续运行：只读账本为 143 completed、3 running、9,841 queued，12 个原中断项仍 paused。后台主进程采样 `/tmp/agent-bulk-background-sample-20261125.txt` 显示状态变化时系统进度汇总仍反序列化完整队列。已改为只读取数据库中的任务类型、状态、大小、进度，未知类型/状态或无效数值仍报错而非假完成；补充暂停、取消与完成状态断言，Rust 调度 6 项通过。改动尚未打包或实机性能对比；为避免中断真实上传，当前包继续运行。
- 后续在真实天翼上下文发起一次单来源 `source_space_overview`，仍返回 HTTP 429；App 明确 `supported:true / query_failed`、容量未知，不推断账号失效。无其他来源请求和文件修改；天翼容量实际获取仍未通过，停止连续重试。
- 上传并行期间，以真实 123 目录 ID `49657805` 执行只读目录读取和 `source_local_index_search`：实时页命中 `AgentScaleFixture-00100.txt`（36 B），本地 FTS 同名、同父目录、同大小命中 1 项，`fileId=49658861`，总索引 523、2 ms，需实时写前预检。工具只显示 60 项且未给出分页信息，无法证明完整目录或万级覆盖；本次没有写操作。
- 更正上一条工具说明：源码 `readCompleteDirectory` 实际读取所有分页并完整替换目录索引，模型只收到前 60 项；只读账本确认本次测试目录索引 205 条。模型将 `totalIndexed=523` 误称为单来源数量，实际该字段是全来源总数。已在目录工具增加 `totalEntries`/`truncated`，并明确索引工具 `totalIndexedScope=all_sources`；相关 64 项测试和类型检查通过。改动尚未构建或实机复验，正在进行的真实批量上传未中断；不代表万级索引通过。
- 修复 Agent 大目录工具的可访问性：`source_list_directory` 增加校验过的 `offset`、`nextOffset` 与实际读取总数，可逐页取得后续 60 项及对应只读句柄；每次仍完整遍历并更新索引，提示并发目录变化可能改变页次。多页样本覆盖偏移 60 后仍索引完整 135 项、无效偏移拒绝；相关 65 项测试和类型检查通过。此改动尚未加载 App、未做真实分页回归。后台队列当前 310 completed、3 running、9,674 queued、12 paused；万级仍未完成。
- 为实机验证目录分页及汇总优化，App 正常退出并确认旧进程终止。退出时只读账本为 331 completed、3 running、9,653 queued、12 paused；原观察中的 `00333`–`00335` 已完成，实际退出时在途是 `00343`（36 B）、`00344`/`00345`（0 B），重启后必须保留暂停并先鲜读核对，禁止直接重复提交。签名构建 `/tmp/agent-index-pagination-summary-build-20261125.log` 正在进行。
- 目录分页与统计优化包 `/tmp/agent-index-pagination-summary-build-20261125.log` 签名成功并实际启动；重启后原 `00343`–`00345` 均 paused，未重传，后续 queued 任务自动恢复。真实 123 目录通过 Agent 分别读取 offset=0 与 60：两次 totalEntries=364/365、totalShown=60、nextOffset=60/120，目录正在上传，条数变化且页面中出现同名交叠；本次只读，分页入口和截断信息实机通过，但不能将动态 offset 翻页拼接视作稳定完整快照。
- 分页验收中模型建议按每次重新签发的 handleId 去重，这是错误建议。已新增由来源/盘/文件身份计算的稳定 `entryKey`，明确 handleId 不可跨次去重、去重不能弥补动态页次遗漏；源码测试 43 项及类型检查通过，稳定 key 改动尚未打包或实机验证。后台上传当次 388 completed、3 running、9,593 queued、15 paused（含原 12 项及重启时 3 项）；真实万级索引仍未达到。

- 123 万级测试上传出现连续 `UPLOAD_PROTOCOL`：只读采样为 420 completed、至少 9 failed、15 paused、9552 queued、3 running；由于失败持续，使用 App 在隔离组中暂停全部。操作后为 420 completed、9579 paused，失败状态也被转为 paused，故无法从当前状态区分全部原失败项；未批量重传。失败原因尚不明，万级索引验收仍未通过，需先查明失败并核对可能已落盘的任务。
- 排查发现上传“暂停全部”会把 failed 也转为 paused；已修正为保留失败状态与错误码，并扩展 Rust 目录任务测试，1 项通过。此修复尚未签名打包或实机复测，无法恢复已经被覆盖的历史状态。上传底层对 123 create 的非成功响应返回空值，现有信息不足以判断此次失败原因。
- 日志只读核对：123 失败发生在分片上传，13 条 `分片上传失败`；此前没有响应状态码，尚不能判断根因。对照本机 OpenList `drivers/123_open/upload.go`，使用同一分片路径和表单字段。已为非成功响应增加仅含 HTTP 状态和数字服务码的脱敏诊断，并与暂停状态修复一起签名构建；真实复测待新包启动。
- 修正诊断插入作用域后的 `/tmp/agent-123-slice-diagnostics-build2-20261125.log` 已签名成功（344.51 MiB），通过 App 正常退出旧包并启动新包；隔离组显示已暂停。仅选择从未派发的 `AgentScaleFixture-09998.txt` 单项开始，账本初查 running、36/36 B，尚待服务端回执及独立云端鲜读；其余任务未批量恢复。首次构建因诊断代码错误插入作用域失败，已修正并记入 LESSONS。
- 新包单项 `09998` 实际上传分片至 36/36 B，最终 `UPLOAD_PROTOCOL`；脱敏日志显示 `上传完成确认失败(20103)`。实时完整目录遍历 431 项及本地索引未见该文件，不能证明迟到落盘不可能，故不重试该文件。对照 OpenList 发现完成接口须轮询，而原生 journal 缓存了首次 20103 或 completed=false 响应；已修改这两类明确响应不复用缓存，请求中断的未知回执仍保护，修复待测试、重建和真实回归。
- 新包通过助手实际读取 123 目录多页，每次完整遍历 431 条；全来源索引 749 条、样本查询 1 ms，仍不足万级。助手为查找 `09998` 调用多页后达到工具轮次上限，没有完成两次 entryKey 比较，不能记为实机通过。完成确认修复新增针对性 Rust 测试通过（含 20103、未完成、缺少 ID 与成功 ID），签名构建 `/tmp/agent-123-completion-poll-build-20261125.log` 进行中。
- 完成确认轮询修复包 `/tmp/agent-123-completion-poll-build-20261125.log` 已签名（344.51 MiB）并实际重启。隔离组内只选择从未派发的 `AgentScaleFixture-09997.txt`：初查 running、36/36 B，等待真实完成回执；`09998` 失败现场未重试。
- 修复包中选择真实 123 测试失败任务 `09998` 单独点击暂停，界面和账本仍保留 failed / UPLOAD_PROTOCOL，实机确认失败状态不再被覆盖；没有重新启动该任务。`09997` 仍 running、36/36 B，尚无文件 ID 或成功回执，继续等待。
- `09997` 修复包真实单项上传最终仍 failed / UPLOAD_PROTOCOL，日志为完成确认失败 20103；修复未通过真实回归，不推断 20103 的含义。OpenList 亦注明该码含义未知。保持现场、不重试；下一步需确认轮询是否实际发往服务端及服务端响应变化。
- 增加仅状态码的观测包 `/tmp/agent-123-poll-observation-build-20261125.log` 已签名启动；对从未派发的 `09996` 单项实际发起上传。新日志已观察到至少 5 次独立完成请求的服务端响应，HTTP 200 / code 20103，证明修复后并非重复读取第一次缓存；任务仍在运行，服务端返回码含义未知。未批量恢复队列。
- 真实 123 目录两次 offset=0 各完整读取 431 项、展示 60 项：`AgentScaleFixture-00007.txt` 的 entryKey 相同、handleId 不同，实机验证稳定对象标识和临时句柄区分。助手却将 entryKey 误称内容哈希去重和写入幂等依据；已在同一会话纠正并补强工具说明，新的提示尚待构建与实机复验，动态分页仍不能保证无遗漏。
- `09996` 最终 failed / UPLOAD_PROTOCOL。脱敏日志实见 17 次实际完成接口响应，均为 HTTP 200、provider code 20103；表明修复后仍有服务端完成异常，不能判通过或确定该码含义。该文件和前两份失败样本均保留，不盲目重试；待进一步核查分片与完成回执。entryKey 补强工具说明的两项定向测试文件通过，尚未构建实机复验。
- 排查发现 123 完成确认超时/失败原会记录普通 `UPLOAD_PROTOCOL`，可能允许重复启动结果未确认的上传。源码现将新任务标为 `UPLOAD_UNKNOWN` 并禁止重启；旧任务若加密检查点保留对应完成确认错误，也在开始前拒绝，其他来源与分片明确失败不套用此规则。定向测试及实机验证仍待完成；未修改现有任务账本。
- 未确认保护包 `/tmp/agent-123-unconfirmed-guard-build-20261125.log` 签名并实际启动。对旧 `09998` 点击开始，界面显示“任务操作失败”，账本仍 failed 且未入队；由于 UI 丢弃结构化原生错误信息，尚不能确认拒绝具体原因。已修复上传任务页显示原生错误并通过页面定向测试，提示修复包正在构建，待实机核实。
- 上传错误提示修复包 `/tmp/agent-upload-guard-message-build-20261125.log` 已签名启动。App 中对旧 `09998` 点开始，明确提示“123 上传完成结果未确认，请先检查网盘，未重复提交”，任务未入队；旧检查点保护及结构化错误显示真实通过。此前 20103 的服务端原因与实际上传正向回归仍未解决，其他测试任务保持暂停。
- 新签名包独立新会话中只读列举真实 123 测试目录一次（完整读取 431、展示 60），助手正确解释 entryKey 是来源/盘/文件对象标识，不能用于内容去重、写入幂等或替代实时预检，并提示分页可能重漏；补强工具说明实机回归通过。回复“全部条目均为文件”等仅基于模型可见的 60 项，不作为其余未展示项的证据。
- 为寻找真实万级索引替代样本，通过 App Agent 只读盘点 123 根目录及三个现有子目录一层：分别 14、11、5、8 项，无写入；这些目录不能作为万级单层样本，未把字节总量或嵌套层数当作文件数量。
- 因新会话把 60 个可见条目的特征误报为全部 431 条，已补充 truncated 时禁止外推未展示条目的工具说明，三份前端定向测试通过，尚待签名包及新会话复验。
- 只读盘点百度、Google Drive、OneDrive 根目录时，百度返回 15 项，后两者均 HTTP 404；工具参数均为空根 ID。追踪发现 Agent 把空 ID 改成 `0`，而两家驱动分别以空 ID 映射到 root。已保留其空根语义并增加真实驱动路径的两项定向测试，相关前端测试通过；签名包 `/tmp/agent-google-onedrive-root-build-20261125.log` 构建中，修复尚待真实账号复验。
- 根目录修复包 `/tmp/agent-google-onedrive-root-build2-20261125.log` 签名成功并实际重启：助手对 Google Drive 与 OneDrive 使用空根 ID 只读列举，分别真实返回 51、11 项，均未截断；此前 404 的两家根目录修复实机通过。助手错误地将先前 404 推断为瞬时失败；已向用户更正，已知中间变更为 Agent 根 ID 映射修复。首次构建因测试字面量类型失败，修正后通过并记录 LESSONS。
- 交叉检查发现目录工具 entryKey 原按 JSON 数组哈希，本地索引 entryKey 按 NUL 分隔的来源/盘/文件 ID 哈希，虽各自稳定却跨层不一致。已统一到索引算法并新增基于实际签发句柄身份的跨层计算断言，相关前端测试通过；签名构建 `/tmp/agent-entrykey-aligned-build-20261125.log` 进行中，真实跨工具比较待回归。
- 标识统一包 `/tmp/agent-entrykey-aligned-build-20261125.log` 签名启动；独立会话对真实 123 `AgentScaleFixture-00007.txt` 先列目录再搜本地索引，两个工具返回相同 entryKey（`9aaa422f…add4cda1`），索引命中 1 项、全来源 810 项、1 ms；新提示下助手明确只描述已展示 60/431 项，未推断其余条目。跨层标识和截断说明实机通过，真实万级性能仍未验证。
- 新包实际 Google 盘点时，跨来源省略 folderId 的首次查询返回 404，展开参数确认仅传 Google sourceId：原因是沿用锁定的 123 目录 ID，显式 Google root 后读取成功。已修复跨来源只读列目录默认各自根目录；并检查整理、文档、体检、上传与 Scout：跨来源且未明确目标目录时拒绝，选择项不再继承其他来源。定向测试通过，修复仍待签名和真实回归。Google 根及七个子目录本层最大 51 项，不满足万级前提。
- 跨来源范围修复包 `/tmp/agent-cross-source-scope-build-20261125.log` 已签名并实际启动。在锁定真实 123 测试目录时，分别对 Google Drive 和 OneDrive 调用 `source_list_directory`；展开实际参数确认均仅有 sourceId、没有 folderId，分别完整读取各自根目录 51 和 11 项。继续调用 `organize_generate_diff`，实际参数仅含 Google sourceId 和 recipe，省略目标目录；工具明确拒绝并要求指定目标目录，未产生计划或写入。以上两种真实路径通过；其他四种跨来源写入守卫目前仅有定向测试，不能记作真实实机通过。万级索引仍待验证。
- 继续通过 App 对真实 OneDrive 只读盘点：根目录 11 项，5 个一级文件夹分别 3、1、3、6、0 项；其中“文档”子树继续下探两层，所读目录最多 13 项，均未截断。这些范围不满足万级样本前提，不能证明全盘没有更大目录。123 上传对照本机 OpenList 的分片及完成轮询实现后，仍无证据解释 provider code 20103；此前未确认任务保持暂停，不重复派发。
- 继续在真实 App 锁定 123 测试目录、指定 Google Drive 且省略目标目录，逐项调用 `doc_insight_analyze`、`recipe_hygiene_scan`、`transfer_plan_upload`、`scout_create_run`，四项均返回“目标来源与当前目录不同，请明确指定目标目录后再继续”。展开工具调用核实确实未传目标目录；上传未打开选择器，未生成计划，Scout 未创建任务。Scout 调用同时缺少影片必填参数，因此仅证明目标保护先于创建动作生效，不替代完整参数与实际获取验收。加上上一轮整理计划，五种跨来源省略目标目录的保护均已实机验证。
- 锁定 123 测试目录不变，通过 App 鲜读 Google Drive 根目录及 `BoxPlayer-E2E`，再以该 Google 目录真实 folderId 显式调用 `recipe_hygiene_scan`；实际扫描 3 个文件并返回 3 个未核验哈希、`duplicateCheckComplete=false`、无写入计划，前后上下文仍为 123。跨来源明确目录正向路径通过；Google 内容哈希及可恢复删除未接入 Agent，本次不推断服务商无相应 API，也不声称已完成重复检测。
- Google 内容摘要已接入原生固定 Drive 媒体地址，文件 ID 严格校验，沿用账号身份、跨域凭据剥离、完整长度及字节上限检查。地址定向 Rust 测试通过，签名包 `/tmp/agent-google-hash-build-20261125.log` 已实际重启；同一 Google 测试目录真实体检由 0/3 已核验变为 3/3、`duplicateCheckComplete=true`，无清理计划。体检工具只返回汇总，不暴露逐文件摘要；独立 SHA 数值比对和真实重复组仍待验证，Google 可恢复删除仍未接入。
- 为独立核对 Google SHA，准备两个内容相同的 98 B 合成文档，本地 SHA-256 为 `9770c54016bde56c1f2ae69b235b3b6d756a7e06b81c11b50b1dcb549d6ed998`。App 的文件及文件夹选择器均可定位并选中样本，但 Open 按钮持续禁用，已取消；文件夹流程回执 `queuedJobIds:[]`，未产生云端上传。此尝试不构成摘要数值或重复组验证，需继续排查选择器或利用已有真实测试文档。
- 发现体检提示把内部回收站能力缺口表述为提供商“不支持”；已改为“Agent 尚未接入……或该来源为只读”，保持清理拦截和禁止 L4。两份 Agent 前端定向测试通过（`/tmp/agent-trash-capability-wording-20261125.log`），签名包 `/tmp/agent-trash-wording-build-20261125.log` 已实际重启；Google 测试目录真实体检显示新提示原文、3/3 哈希核验、无清理计划。选择器源码确认经插件按发起窗口打开；截图及 AX 显示目标文件已选中但 Open 仍禁用，Raise 未改变，根因未确认。
- 继续核对原生选择器插件实现：文件模式确实设置允许选择文件，文件夹模式分别设置允许目录，尚不能把实屏 Open 禁用归因于配置或自动化。重新计算此前从真实 Google 下载的两份字幕及同源本地测试视频 SHA，与先前验收记录一致；但 Agent 体检不回传各文件摘要值，故这只能验证已有下载副本，仍不能冒充新原生哈希结果的逐值对照。
- 复查新 Google 哈希路径发现直接准备媒体头会绕过常规 OAuth 过期刷新；已在流式读取前使用 Backend 常规请求刷新并核对服务端文件 ID，不匹配或非 200 拒绝。哈希模块定向测试通过（`/tmp/agent-google-hash-refresh-final-20261125.log`），签名构建 `/tmp/agent-google-hash-refresh-build-20261125.log` 成功。当前电脑操作接口 `cgWindowNotFound`，尚未实际启动此包或验证真实 Google 与过期令牌回归，之前 3/3 结果属于上一个包。
- 补跑原生远程流回归 7 项通过（`/tmp/agent-google-hash-remote-regression-20261125.log`），覆盖跨域剥离凭据、等长内容变化、部分或中断正文拒绝、取消与账号代际变化；另有本地/地址验证 7 项通过。这些为回环合成回归，不替代新包真实 Google 回归。再次检查 App 时电脑操作接口仍返回 `cgWindowNotFound`，未触发退出或重启。
- 对照 OpenList 再核查 123 分片读取：Tauri 上传端最终经原生 `upload.rs` 的 `read_exact` 读取既定长度并在读取前后检查本地文件，不能据 TypeScript 单次 `read` 就断定本次 20103 由短读造成；已知测试为 36 B 文件，尚无证据解释供应商响应。新包实机仍受 `cgWindowNotFound` 阻挡，未重试未确认文件。
- 窗口恢复后通过原生菜单退出旧进程，实际启动 `/tmp/agent-google-hash-refresh-build-20261125.log` 签名包。新会话对真实 Google `BoxPlayer-E2E` 执行资产体检，3/3 文件已核验、`duplicateCheckComplete=true`、0 组重复、无写入计划；确认加入身份检查后的正常账号路径可用。未人为使 OAuth 令牌过期，故刷新触发边界尚未实机证明；逐文件摘要对照仍待完成。
- 新包通过 Agent 只读列举 Google 根目录及 `test`、`tets123`、`BoxPlayer-E2E` 各一层，分别 51、1、1、3 项，均无 `.txt`/`.md` 文件；范围之外未检查，不能推断全盘没有。现有 SRT/MKV 不在文档摘要格式内，逐文件 SHA 对照仍待真实样本。
- 2026-11-25 文档句柄修复签名包已在真实 App 启动并回归：Google Drive 根目录只读搜索 `123云盘 公共API.docx`，展开工具参数确认将同一运行搜索签发的 `hdl_7a291f5c-a8c7-4025-82d7-97a769451ed7` 放入 `selectedFileIds`，`generateRenameDiff=false`；解析 1/1、55,064 B，返回 SHA-256 `cfc09b67e61e6ce447ae7a99272c90bba4b4aeff42508f2e827201ebd7b4eafd`，0 条重命名建议、无计划。修复前相同场景为空结果；本次真实句柄路径通过。此摘要尚未与独立下载的同一文件计算值对照，不代表独立哈希比对已通过。
- 2026-11-25 在新包中通过 Agent 对已连接天翼来源再次单独执行一次 `source_space_overview`：`supported=true`、`query_failed`、HTTP 429，无容量数值；无其他来源查询和写操作。天翼容量仍未通过，不能将 429 归因于失效或要求重登。
- 2026-11-25 新包真实 Agent 单独复查 115 容量，展开参数确认仅该来源；返回 `supported=true / query_failed`、`115 刷新令牌失败`，未取得容量。天翼容量 OpenList `189pc` 对照为同一 `api.cloud.189.cn/portal/getUserSizeInfo.action` 及会话签名流程；本次 429 原因仍未确认，不能视为已通过。
- 2026-11-25 修复 115 刷新失败缺少可诊断服务码：仅提取非零数字 `code`/`errno`，不展示上游原文或凭据；定向 Rust 测试 `/tmp/agent-115-refresh-code-test-20261125.log` 通过，签名包 `/tmp/agent-115-refresh-code-build-20261125.log` 构建成功并通过 App 原生菜单退出旧进程、启动新包。真实 Agent 单来源容量复测返回 `query_failed`、服务码 `40140137`，无容量结果；该码具体含义尚未确认，115 容量仍未通过。
- 2026-11-25 进一步对照 OpenList 115 SDK：其刷新请求体仅包含 `refresh_token`，Tauri 旧实现另发 `client_id`；源码已收窄该提供商的请求体，其他来源参数保留。服务码 `40140137` 是否由多余参数导致尚无证据，改动尚未实机回归。另发现轮换令牌恢复缺口：成功刷新后、身份核验及账号保存之前若进程中断或身份查询失败，新令牌可能未持久化；与 OpenList 单次刷新令牌说明相冲突。需要先设计账号身份绑定、并发/重新登录隔离及重启恢复，再做成功刷新实测，当前不认定此缺口已发生在该账号。
- 2026-11-25 115 令牌恢复实现：刷新成功后的候选凭据先存原生保险库，绑定原账号元数据和凭据槽位；身份核验通过后原子切换，失败或重启后重用候选，普通保存受阻，重新登录/退出清理候选；115 刷新入口额外串行化。账号测试 8 项通过（1 项原有忽略）、OAuth 测试 11 项通过（`/tmp/agent-115-accounts-final-20261125.log`、`/tmp/agent-115-oauth-final-20261125.log`）。服务端成功应答到候选持久化间仍存在不可消除窗口；签名包构建中，真实账号刷新及容量结果尚待回归。
- 2026-11-25 115 候选令牌恢复与只传 `refresh_token` 的签名包 `/tmp/agent-115-staged-refresh-build-20261125.log` 构建成功，已通过 App 退出旧进程并实际启动；展开助手调用确认仅查询 115，真实结果仍 `query_failed` / `40140137`，无容量。更改参数未解决此账号当前错误，不能认定该码含义或要求重新授权；因为服务端没有返回成功令牌，候选恢复路径尚无真实成功轮换证据。其他待验收项继续。

- 2026-11-25 使用用户授权的 `Downloads/testVideo/Test Jellyfin 1080p AVC 3M.mp4` 在真实 App 中通过 Agent 增量上传到 123 `BoxPlayer-E2E`（父 ID `46104303`）：系统文件选择器选中文件后 Open 可用；任务 `294d88a1-f169-48f4-a3c4-a2193237f2fb` 为 completed，11,302,222 B，`rapid=false`，文件 ID `49918468`。随后新 Agent 会话只读实时列举 18 项并签发目标句柄，账本核对该句柄对应相同父目录、文件 ID、大小和普通文件类型；本地 SHA-256 为 `30f19d65b19f606f5352deb956843692cb6cee9a5bcfb43fce549f94e3bd29ce`，此次未下载云端副本做摘要对照。此新视频非秒传正向通过，不代表此前 36 B 20103 或万级批量上传已恢复，未重发那些未知状态任务。

- 同一 123 视频通过 Agent 重新实时列举后选中单文件、选择独立本地目录下载；任务 `ba07c66f-ee57-44b4-b68c-4e604a1bf18f` 为 completed，fileId `49918468`，offset/size 均 11,302,222 B。云端下载副本与 `Downloads/testVideo` 原件独立计算 SHA-256 均为 `30f19d65b19f606f5352deb956843692cb6cee9a5bcfb43fce549f94e3bd29ce`，完成 123 非秒传上传→鲜读→Agent 下载→内容比对闭环。目录选择器在定位后再次点击目标目录使 Open 可用；先前选择器障碍在本次路径未复现。旧 36 B 样本和万级上传仍未解决。
- 随后以全新合成 37 B `AgentTinyFresh-20261125.txt` 在相同 123 目录独立增量上传：任务 `cdc26d4a-13c7-4595-b667-93a956045c51` completed、`rapid=false`、fileId `49975035`；另起 Agent 会话实时列出 19 项，目标句柄的 fileId、父目录、大小与回执一致。该次非秒传小文件与前述视频均成功，说明不能把旧的 20103 泛化为所有小文件失败；未重发旧三个结果不明样本，批量失败原因及万级吞吐仍待确认。
- 对该新 123 小文件执行 Agent 只读 `doc_insight_analyze`，同轮列举句柄、`generateRenameDiff=false`，1/1 解析成功且无写入计划；工具返回 SHA-256 `64fca813be6d035e03137f60beb33e9091f748b36c239968b6d49b2f6eb6de17`，与本地原件独立 `shasum -a 256` 一致，fileId `49975035`。这是正常内容摘要正向对照；真实同 ID 同长度内容变化时的 SHA 层独立拒绝仍待验证。
- 2026-11-25 新建隔离目录 `AgentScaleProbe-20261125`，经真实 App Agent 选择文件夹并按 ignore 增量上传 20 个不同的 44 B 合成文件；21 项任务（目录 + 文件）全部 completed。第一次实时列举发生在上传中，仅见 000–011；待任务全部完成后再次鲜读，真实 123 目录 ID `49997533` 完整返回 20 项，000–019 全存在、各 44 B。旧万级队列和三份结果不明任务未恢复；这仅证明隔离小批次，万级及 20103 根因仍未通过。
- 继续在相同本地探针文件夹追加 200 项并以 ignore 提交到同一 123 父目录：父任务 `94fcd38c-f443-463a-9d50-e19b84cec033` 立即 failed / UPLOAD_PROTOCOL，220 子任务均 paused；脱敏日志明确服务码 505“该目录下已经有同名文件夹,无法进行创建”。这是 123 同名目录复用缺陷，区别于此前 20103，未重新开始该批次。源码 `native/transfers/folders.ts` 对 123 直接 mkdir，现有 Quark ignore 实现会先完整鲜读并复用目录；修复及真实回归待完成。
- 2026-11-25 同名目录复用修复包签名启动后，以独立本地目录中原 20 文件及新增 020 在真实 123 目录重测：父任务 `0694565b-42c0-4c56-9ccb-3ab2c36027c5` failed / UPLOAD_PROTOCOL，21 个子任务均 paused，未确认新增文件落盘。当前宿主把异常折叠为通用协议错误，确切失败条件尚待诊断；不得将预览和入队计为通过。OpenList 的 123 Open 驱动提示服务端 `trashed` 查询过滤可能失效，依赖响应项再过滤，后续修复需保留回收项保护。

- 2026-11-25 诊断包实际启动后重复受控 21 文件测试，父任务 `fd41d379-02e7-4e82-9c3c-945b448e3bdf` 日志显示“123 目录文件标识无效”；任务未通过。该分类包含标识缺失、类型或重复，尚不能确定具体原因；已进一步细分固定诊断类别，待新包实测。

- 2026-11-25 细分诊断包真实测试父任务 `93a8b557-9d25-402b-ac34-370f72758b3a` 返回固定分类“123 目录文件标识为字符串”。实现已兼容安全范围内规范十进制字符串、保留重复与父目录校验；9 项定向测试和类型检查通过，修复包构建中，真实回归尚未通过。

- 2026-11-25 字符串 ID 修复包 `/tmp/agent-123-id-fix-build-20261125.log` 已签名并在 App 启动；真实 123 同名目录 ignore 回归父任务 `cd087373-0f3a-4bb4-b4db-387e1d91205f` 复用原目录 ID `49997533`，目录和 21 个文件任务均 completed。对比先前 20 个任务与本次回执，20 个原文件 ID 全部相同；新增 `AgentScaleProbe-020.txt` ID `50022831`。任务完成后 Agent 实时列举该目录，完整 21 项、000–020 全部存在且各 44 B。该小批量真实目录复用与增量正向回归通过；万级吞吐和此前 20103 仍未验证。

- 2026-11-25 为检查更大批次，在 App 通过 Agent 将隔离本地 220 文件目录按 ignore 提交至真实 123 `BoxPlayer-E2E`；父任务 `623923a8-d21b-46a3-96e1-f857dbc4556b` completed、复用目录 `49997533`。最近一次账本观测 32 completed、3 running、185 queued，尚未终态；旧 20103 未确认任务保持不动。此批尚不能计作 220 文件或万级通过，需持续跟踪任务并终态鲜读。

- 同一 220 文件批次运行过程中，子任务 `6641bacf-66cc-4bd0-bc85-0b5dc27911c5`（`AgentScaleProbe-152.txt`，44 B）最终 `failed / UPLOAD_UNKNOWN`，offset 44、无 fileId；脱敏日志完成接口 HTTP 200 / provider code `20101`，含义未确认。该样本未重发，不能据此断言云端不存在。最近账本为 183 completed、1 unknown、3 running、33 queued；批次仍在执行，最终鲜读及恢复验证未完成。

- 220 文件批次父任务 `623923a8-d21b-46a3-96e1-f857dbc4556b` 及子任务已到终态：219 completed、1 failed / UPLOAD_UNKNOWN（`AgentScaleProbe-152.txt`，服务码 20101），没有排队或运行项。窗口此时 `cgWindowNotFound`，尚未通过 App 鲜读确认异常文件或完整数量；未重发未知项，整批及万级验收均未通过。

- 对照 OpenList `drivers/123_open/driver.go` 发现其完成确认对非成功回执继续查询；原生请求日志原仅对 20103 排除缓存，本次真实 20101 可能被重复读缓存。已改为只缓存 `code=0`、`completed=true` 且有效 `fileID` 的终态；20101、其他错误和无效响应均不缓存，保留结果未确认时禁止盲目重试的保护。Rust 定向测试通过，修复包构建中；新真实批次和原未知文件落盘状态尚待验证，不能据此声称 20101 已解决。

- 完成回执修复包 `/tmp/agent-123-completion-20101-build-20261125.log` 签名构建成功（344.62 MiB）；当前应用仍是旧进程，新包尚未启动，等待窗口恢复后先鲜读 152 样本并安全重启。源码、测试及构建均不能代替真实复测。

- 进一步运行 Rust 上传模块回归 14 项全通过（`/tmp/agent-123-completion-upload-regression-20261125.log`），覆盖检查点、未知回执防重启及上传状态保护；该结果仍为代码级验证。应用窗口目前仍不可捕获，真实 152 鲜读及修复包复测未完成。

- 新增宿主协议模拟：123 完成接口先返回 20101、下一次返回有效完成回执时，上游上传流程确实继续请求并完成；整个 `native/transfers/tests/protocols.test.ts` 共 32 项通过（`/tmp/agent-123-completion-protocol-20261125.log`）。此验证不包含真实 123 服务端，也不代表 `AgentScaleProbe-152.txt` 已落盘。

- 窗口不可捕获时只读核对：开发应用与原生 host 进程均仍运行，上传启动路径对 `UPLOAD_UNKNOWN` 和旧完成失败检查点仍拒绝重启；未强杀、未重传。回执轮询修复包尚未加载，等待 App 窗口恢复进行真实鲜读及复测。

- 窗口恢复后 App Agent 对 123 目录 `49997533` 完整四页鲜读 220 项，`AgentScaleProbe-152.txt` 确实存在、44 B、同名一次；本次句柄账本对应 fileId `50023012` 和该父目录。未重发旧未知任务，不能据名称及大小证明内容一致或修改其失败回执。尝试摘要发现后页句柄被错误拒绝：文档分析仅在首 120 条中校验选择。已改为解析当前 run 句柄后对完整实时目录筛选所选文件，48 项前端测试和 Vue 类型检查通过，签名包构建中，真实摘要复测尚待完成。

- 修复包 `/tmp/agent-doc-selected-page-build-20261125.log` 已签名并在 App 重启。对真实 123 目录 offset 120 获取 `AgentScaleProbe-152.txt` 当前 run 句柄，`doc_insight_analyze` 只读解析 1/1、无计划，SHA-256 `19097e8fc3d4f1ffdd1a36b8cb228625d19d93174cd3913a4a1abd9ec745321a` 与本地原件独立计算一致；后页句柄摘要真实回归通过。该文件 `50023012` 实际存在且内容一致，但原 `UPLOAD_UNKNOWN` 回执仍保留，完成轮询修复本身尚待新任务验证。

- 对后页问题做同类源码审查：资产体检与整理仅处理 120 项句柄，原体检可能遗漏后页时仍显示完整，已选后页目录也不会优先检查；整理预览未披露剩余范围。现明确返回 `unexaminedEntries`，有未处理条目时重复/目录检查完整性为 false，已选目录优先纳入预算；整理的计划、摘要及预览披露未处理数。55 项定向测试、额外 7 项范围测试及 Vue 类型检查通过；新签名包构建中，真实 220 项目录复测待窗口恢复。

- 后续补充：文档分析无选择时披露 120 项预算外条目；有选择时虽然只读取选中文件，仍用完整目录名称检查重命名冲突，防止缩小候选范围带来新碰撞。6 文件 90 项相关回归、额外无选择范围测试及 Vue 类型检查通过；最新签名包 `/tmp/agent-scope-collision-build-20261125.log` 已构建。真实 123 回执测试的新独立样本仍停在系统文件夹选择器，Open 禁用，未提交；应用窗口恢复后应先处理选择器、再安全重启加载最新包。

- 窗口短暂恢复后，独立 30 文件完成回执样本 `AgentCompletionProbe-20261125` 在 App 预检完成；正式上传的原生文件夹选择器中 Open 禁用，随后 `cgWindowNotFound`，未点击 Open、未提交该批。继续等待窗口恢复；不将预检视为真实通过，也不重发旧结果未确认样本。

- 窗口恢复后，原选择器的 Open 启用并提交真实 30 文件批次，父任务 `413ae697-6fe9-4fb5-ba33-6a6a133c197a` 已完成并获 123 目录 ID `50081822`；最近观测 9 子任务完成、3 运行、18 排队。此批尚未终态，继续核对完成接口日志及云端鲜读；先前 152 未知回执不重发。

- 新包真实 30 文件批次父任务 `413ae697-6fe9-4fb5-ba33-6a6a133c197a` 及 30 子任务均 completed，子项均有 fileId；完成接口 30 次均 code 0，未复现 20101。App Agent 随后实时列举目录 `50081822`，30 项、000–029 均在且各 51 B；未逐文件比对内容，20101 真实重试路径仍未通过。
- 最新大目录范围包 `/tmp/agent-scope-collision-build-20261125.log` 已在 App 实际重启。对真实 123 的 220 项目录调用 `recipe_hygiene_scan`，run `run_a8c615fa-cc6d-46cc-9ab8-555a6835e55c` completed，工具摘要明确 88 个已纳入文件未校验、另有 100 项未纳入体检；会话结果报告重复与目录完整性均 false、无计划。此为大目录范围提示正向证据；选中后页目录优先及整理/文档范围提示仍待实机验证。窗口在任务提交后不可捕获，结果由本次会话账本读取。

- 大目录体检的真实助手文本虽准确标记未完成，却建议重新体检以覆盖剩余项；当前工具无自动分页，该建议缺乏依据。已补充体检、整理、无选择文档工具的固定处理范围描述，明确体检重跑不自动覆盖后页；定向测试通过，签名包 `/tmp/agent-scope-prompt-build-20261125.log` 已构建，真实模型复测尚待窗口恢复。

- 2026-11-26 最新范围提示包已在 App 退出并重启；真实 123 目录 `AgentScaleProbe-20261125`（220 项）只读体检返回 100 项未纳入、88 个文件未取得摘要、两项完整性均为 false、无计划。助手明确指出重复调用不会自动推进后页；相同目录 `organize_generate_diff` 返回 `unexaminedEntries=100`、0 项、无计划，并说明不可推断整个目录。上述提示和整理范围真实回归通过；选中后页目录优先、无选择文档分析、万级索引与断网恢复仍待验证。

- 2026-11-26 同一真实 123 目录无选择 `doc_insight_analyze`、`generateRenameDiff=false` 实际解析 10/10 个测试 TXT、报告 `unexaminedEntries=100`、0 项操作及无计划；助手明确说明重复调用不会自动分页。文档分析范围提示真实回归通过；对助手推荐的后页参数语义继续核查。

- 2026-11-26 最新包对真实 123 目录 offset=120 分页签发句柄，定向读取 `AgentScaleProbe-152.txt` 的 SHA-256 与此前本地原件一致；随后本地索引命中同一文件、entryKey 与实时目录一致，全来源 1153 条、2 ms、写前预检 true。此为真实小规模回归，不代表万级或离线通过。

- 2026-11-26 复核 123 回收站：OpenList 的 123 Open 驱动记录 `trashed` 参数失效，并在普通目录列表客户端过滤；其旧版 123 驱动所检视的 `getFiles` 同样只展示普通目录查询，未提供可证明全盘回收站完整列表的实现。当前 Tauri 回收站传输层遇到混合状态条目仍严格拒绝，未放宽安全检查、未恢复或删除测试目录；该项仍待可靠列表范围的真实证据。

- 2026-11-26 在 App 对真实 123 `BoxPlayer-AgentIndexScaleQA-20261125`（431 项）只读分别读取 offset 120、180、240、300、360、420，助手对每次即时工具结果报告这些已展示页无目录条目；未将其外推到未检查的前两页。该样本的后页不能用于“选中后页目录优先”验证，该项仍待构造合适真实目录样本。

- 2026-11-26 在真实 123 `BoxPlayer-AgentIndexScaleQA-20261125` 新建隔离空目录 `AgentPriorityFolderQA-20261126`；Agent 鲜读 432 项时该目录位于 offset 360。文件管理器加载全部分页后选中该目录，交接主窗上下文（已选 1 项），调用 `recipe_hygiene_scan`：识别该目录为空并生成默认未勾选的 L3 预览 `plan_0e149c67-1abc-49c8-8d7d-65db288c8116`，报告另有 312 项未纳入，审批选中 0/1、未执行。真实后页选中目录优先体检通过；测试目录保留，计划仍待审批。

- 2026-11-26 App Agent 各执行一次真实单来源容量查询，并展开调用参数核实范围：115 仍为 `query_failed` / 刷新令牌服务码 `40140137`；天翼仍为 `query_failed` / HTTP 429。均无容量数据，具体原因尚未确认，不标通过、不推断必须重新授权；未反复请求、未修改账号。助手对 115 的“很可能失效、需要重新授权”属于推测，不作为诊断结论。

- 2026-11-26 针对真实 115 未解释服务码被助手推断为必须重新授权，收紧 `runPlanner.ts` 系统提示；49 项定向测试通过，签名包 `/tmp/agent-115-error-guidance-build-20261126.log` 已实际重启。独立新会话仅查询 115，仍返回 `40140137`、无容量；助手明确表示仅证明本次刷新失败，不能断言令牌过期或需重新登录。错误说明实机回归通过，115 容量与刷新成功路径仍未通过。

- 2026-11-26 通过 App Agent 只读盘点 123 另外三个根目录分支，本层分别 2、1、2 项；进一步读取其中两个子目录，本层为 21 项和 0 项（run `run_3098cf2f-7270-4fa3-9d28-66e585f28f80` completed，结果由本会话账本读取）。这些样本不满足万级条件，未递归或写盘；万级实测仍待完成。

- 2026-11-26 为尝试通过服务端复制准备更大真实索引样本，在 123 `BoxPlayer-E2E` 创建空目录 `AgentIndexCopyQA-20261126`，文件管理界面确认创建成功。已选择隔离源目录，但整理菜单仅显示移动等选项；窗口坐标操作返回 `noWindowsAvailable`，未提交复制或移动，目标仍为空。万级样本未建立，继续前须确认复制入口及其结果。

- 2026-11-26 在 App Sources 对隔离源目录向 `AgentIndexCopyQA-20261126` 提交一次复制，界面提示“123 复制未返回新文件标识，请刷新确认，勿重复提交”；进入目标并刷新后仍显示空目录。该回执不能区分服务端拒绝和未返回标识，结果仍未确认；未重复提交。源码 `cloud123Copy.ts` 保留待确认收据，`apiCloud123CopySingle` 将非零服务码及缺失 targetFileId 均折叠为空数组，后续需补充安全诊断并鲜读核销。

- 2026-11-26 123 单项复制诊断改为只展示非零数字服务码，不暴露服务端消息；未知提交结果仍保留防重复保护。20 项定向测试及 Vue 类型检查通过，`/tmp/agent-123-copy-diagnostic-build-20261126.log` 已签名并实际重启。准备新独立样本时工具返回 `cgWindowNotFound`，尚未确认打开创建对话框或创建新样本；旧未知复制未重发，真实服务码及复制落盘仍待验证。注意现有防重提收据只在进程内保留，重启后不能依赖它保护旧未知请求。

- 2026-11-26 复制诊断新包实机回归：在真实 123 `BoxPlayer-E2E` 新建独立空目录 `AgentCopySourceQA-20261126`，向隔离目标 `AgentIndexCopyQA-20261126` 提交一次复制。App 显示“123 复制请求未成功（服务码 2），请核对目标，勿重复提交”；进入目标实时列表显示空文件夹。数字服务码诊断真实通过，服务码含义和原 432 项目录的未知回执仍未确认，未重发原请求；不能声称目录复制或万级样本通过。

- 2026-11-26 在真实 123 `AgentCompletionProbe-20261125` 选取 `CompletionProbe-000.txt` 与 `001.txt`，向 `AgentIndexCopyQA-20261126` 提交一次批量复制。App 首次返回“新副本尚未唯一确认，勿重复提交”；随后目标目录鲜读到两文件，各 51B。Agent 只读摘要 run `run_13438aea-f3ab-4826-9698-f4fc10275981` 的目标 fileId 分别 `49889169` / `49889170`，父 `50023249`，与源 IDs `49975467` / `49975468` 不同；两份 SHA-256 均与本地原件独立计算一致。真实复制落盘已确认，但应用首次核销为假阴性，仍需修复并在独立批次实机复测；旧单项目录复制未知请求未重发，万级索引仍未通过。

- 核查批量复制实现：受理后只进行一次目标列表读取；本次随后看到副本，时间顺序与可见性延迟一致，但尚未排除列表映射或其他原因，不能确定根因。仍需定向回归及新批次验证，不能据此直接增加重发。

- 2026-11-26 批量复制核销修复包签名启动后，以独立的 123 测试文件 `CompletionProbe-002.txt` 和 `003.txt` 向隔离目录 `50023249` 各提交一次批量复制；目标鲜读到 fileId `49889171` / `49889172`，只读摘要 SHA-256 分别为 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd` / `a542f7eae8f887994400bd52b13348c07b28adf8faab307511f7a725583d9176`，与本地原件独立计算一致。界面未再显示核销失败，但未观察到明确成功提示，也无法确认延迟重查是否触发；因此只确认真实副本落盘和内容一致，不将应用核销结果标为通过。定向 22 项测试及类型检查通过，构建日志 `/tmp/agent-123-batch-confirm-build-20261126.log`。

- 2026-11-26 在已启动 App 对真实 123 网盘只读检索 `CompletionProbe-002`，本地索引命中源文件 `49837652` 和已核实副本 `49889171`，分别位于不同目录；全部来源索引 1179 条、耗时 6 ms，requiresLivePreflight=true，未生成计划或写入。这是小规模真实检索回归，不代表万级或离线通过。

- 2026-11-26 对照本机 OpenList `drivers/115_open/driver.go`：其注释指出 115 刷新令牌单次使用，轮换后持久化，并在响应缺少刷新令牌时保留旧值。Tauri `oauth.rs` 当前对 115 刷新串行化、先暂存新凭据、核对账号身份后提升持久化，并在重启后优先处理暂存凭据；这些是源码对照，不能证明当前账号服务码 `40140137` 的原因或容量查询已恢复。未再请求服务、未修改账号。

- 2026-11-26 App「运行证据」直接本地快照入口限定真实 123 来源，搜索 `CompletionProbe-003`，命中源对象 `49889043`（父 `50081822`）和已校验副本 `49889172`（父 `50023249`），耗时 2 ms，全来源索引 1179 项；筛选已恢复所有来源。此为在线环境直接入口回归，未测试系统断网及万级规模。另源码核对 `SourceDriveManager.vue` 仅在失败时设置错误，成功返回 ID 列表，未见明确成功 toast；上轮未看到错误仍不能独立证明核销结果。

- 2026-11-26 复核本机 OpenList 的 `123_open` 和旧 `123` 驱动：所检索到的回收相关实现为移入回收站及普通列表过滤，未找到可证明完整回收站列表或恢复范围的实现。Tauri 当前对回收列表的每项要求 `trashed=1` 并检查标识、父目录、类型和重复项；因此混合正常项响应继续拒绝，未改变云端测试目录 `49992173`。此为源码对照，不是恢复实测通过。

- 2026-11-26 对先前因 `UPLOAD_PROTOCOL` 暂停的 Google Drive→光鸭接力 `rly_0eca7289-bfc7-4842-a160-d47c48df09c5` 在 App 点击一次断点续传，状态变为 completed；只读账本显示大小 1,914,409 B、已验证 SHA-256 `c3ec533ed0643ef849add3b0161a3646676317b2ddccbd4f9eb5cb31ebde1044`，上传任务 `47f156fd-487c-49dd-b91d-4f07b3a4bb90` completed、fileId `1972104826001772632`。通过 Agent 实时列举光鸭 QA 下 `boxplayer-e2e` 子目录，独立账本对应同一 fileId、大小及名称 `boxplayer-e2e.mkv`；该文件当前父目录为 `1972133308672987187`，与任务记录的原目标 `1971806295223246932` 不同，不能证明续传时落点与原目标一致或本次发生新上传。另有先前任务副本 `1972137603480883227`。此为旧中断任务恢复状态与当前文件存在证据，真实断网恢复仍未验证。

- 2026-11-26 续传目录差异补充核对：只读 Agent 回执显示同一视频 `1972104826001772632` 曾在 `plan_01897c6a-25a8-4aae-a305-68f80667075e` 从原父目录 `1971806295223246932` 执行 move，回执 succeeded；后续 `plan_8633b3db-6c28-4198-87d1-88b927a2be9c` 的 move 已 reverted，句柄父目录为当前 `1972133308672987187`。这与该文件早先由整理测试移入子目录的历史一致，说明当前父目录差异有实际移动回执，不能单凭差异判定续传错误；也不能仅凭当前存在证明本次续传新上传或真实断网恢复。

- 2026-11-26 为继续 A8 写前摘要边界，在真实 123 `AgentIndexCopyQA-20261126` 读取 `CompletionProbe-002.txt`（fileId `49889171`，51 B，SHA-256 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd`），生成一条 L2 改名预览 `plan_b346b08c-37d3-4832-a863-b6e6a3a477ab`，hash `a8b278d18ec1bcbc639a429baffa4209a7203472497cf8c9ff8ee46e0ca5f69d`；已清空勾选，0/1，未执行。当前源码 `agent/hashing.rs` 已包含 123 原生取链；待证明 123 可在保持对象标识及元数据的前提下改变内容，并验证旧计划由 SHA 层拦截，当前仅为测试准备。

- 2026-11-26 为 `plan_b346b08c-37d3-4832-a863-b6e6a3a477ab` 准备同名 51 B、内容不同的本地合成文件 `/tmp/AgentShaStale20261126/CompletionProbe-002.txt`，已通过 Sources 实际进入 123 目标 `AgentIndexCopyQA-20261126` 并看见原文件；上传菜单未稳定打开，未选择文件或提交覆盖，旧计划保持 0/1 未执行。真实 SHA 变更拦截仍待验证。

- 2026-11-26 通过 App Agent 对真实 123 目标 `50023249` 提交同名 51 B 合成文件 overwrite，上传任务 `48379a73-e779-4684-bc03-8767f9464042` completed，fileId 保持 `49889171`。覆盖后 Agent 只读文档摘要 `28f55b838fb2d93035ab071b40cc39b0ac159a438405c615eda170633331794f` 与本地变更样本独立 SHA 一致，区别于旧摘要 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd`。随后恢复原会话并仅勾选旧计划 `plan_b346b08c-37d3-4832-a863-b6e6a3a477ab` 的一条 L2 改名，App 显示 stale、动作 failed / Pre-flight 远端文件变化，未改名。回执未区分 stat 不匹配与 SHA 不匹配，且 123 独立 stat 能力此前未通过，故本次确认真实同 ID 同大小变更被旧计划阻止，不能单独声称 SHA 比对层已触发；继续保留该细项待验证。

- 2026-11-26 对同一真实 123 文件 `49889171` 的覆盖后内容 `28f55b83…` 新建正向文档改名计划 `plan_146b9f60-5af2-45e0-983d-9431292a878e`，App 显示 completed / 已落地；执行 Undo 后显示 undone / 已撤销。随后独立实时列举和文档读取确认原名 `CompletionProbe-002.txt`、相同 fileId、51 B、新内容 SHA `28f55b838fb2d93035ab071b40cc39b0ac159a438405c615eda170633331794f`，目录仍 4 项。该正向对照证明当前文件可通过状态与内容预检并完成改名撤销；旧 stale 发生时回执仍未区分 stat 与 SHA，因此不单独声称已直接观测 SHA 不匹配分支。

- 2026-11-26 为区分真实 stale 的来源，执行器回执将文件状态不匹配与内容摘要不匹配分别提示，保留 `AGENT_PREFLIGHT_STALE` 与原有阻止写入行为。执行器回归初次 36 通过、1 失败：旧用例仍断言未知写入核销失败时为 partial/failed；当前恢复合同为 reconciling，保持未知不误判失败和重复写入，更新测试断言后 37 项通过（`/tmp/agent-preflight-reason-retest-20261126.log`）。新签名包构建进行中（`/tmp/agent-preflight-reason-build-20261126.log`），未实际加载或验证，SHA 分支仍待真实复测。

- 2026-11-26 预检原因修复包 `/tmp/agent-preflight-reason-build-20261126.log` 签名构建成功（344.62 MiB）并经原生退出、精确路径实际重启。真实 123 文件 `49889171`、51 B 在内容为 sample 902 / SHA `28f55b838fb2d93035ab071b40cc39b0ac159a438405c615eda170633331794f` 时生成计划 `plan_8ce1b8c3-14b2-4adf-bd0e-1084ea3f416d`；另会话以原始 sample 002 等长文件 overwrite，任务 `39ed0bfd-e38c-42a5-83e7-db4d960b2774` completed 且同 ID。远端只读摘要变为 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd`，与本地原件一致。回到原计划审批一条 L2 动作，App 明确回执“Pre-flight 检查发现远端文件内容摘要已变化”，运行 stale；随后鲜读确认原名、ID、51 B、新摘要及目录四项，未发生改名。**真实云端 SHA 不匹配分支拦截通过**。

- 2026-11-26 发现 123 操作器的 `stat` 回退到宿主目录列表，而 `cloud123ListDir` 只读取首 100 项，可能把后页文件误判不存在。对照 `~/OpenList/drivers/123_open/driver.go` 与 `util.go` 的 `lastFileId` 分页，现按游标读至 `-1`，过滤回收项，拒绝重复 ID、游标不推进及无效/过量分页，失败时不当作文件不存在；搜索保留原单页语义。定向 7 项、宿主类型检查通过，签名包 `/tmp/agent-123-operator-pagination-build-20261126.log` 构建并实际重启。真实 123 目录 `49997533` 共 220 项，在 offset 120 找到 `AgentScaleProbe-152.txt`（ID `50023012`，44 B），方案 `plan_3b05cf31-797f-4b1d-baca-4d143416cae4` 实际改名 completed，随后 Undo 为 undone/reverted；独立后页鲜读确认原名、相同 ID、44 B、SHA-256 `19097e8fc3d4f1ffdd1a36b8cb228625d19d93174cd3913a4a1abd9ec745321a` 恢复。真实后页状态预检、改名与撤销回归通过；不代表万级索引或断网恢复通过。

### 2026-11-26：A6 批准后快速退出的恢复核对

真实 123 网盘测试目录 `49997533` 的单文件改名计划 `plan_00a4334f-2bfc-4e92-8efd-9aa531f7971e` 获批准后立即退出 App，重启显示 `reconciling`；点击回读后显示 `partial`，账本中该动作没有回执。随后通过 App 助手只读重新列举完整 220 项（四页，末页无后续页）并读取文件：`50023012` 仍为 `AgentScaleProbe-152.txt`，44 字节，SHA-256 `19097e8fc3d4f1ffdd1a36b8cb228625d19d93174cd3913a4a1abd9ec745321a`；目标名称在此目录不存在。本次没有重发旧计划。由于无法证明退出时远端写入请求是否已发出，此结果仅验证批准后快速退出的恢复及鲜读，**不能计作远端写入已发出后的超时或重启核销通过**；该边界仍待验收。

### 2026-11-26：A11 同名自动重命名真实回归

在真实 123 测试目录 `50023249`，先鲜读确认原文件 `CompletionProbe-002.txt`（ID `49889171`，51 B），通过 App 助手选择本地合成文件 `/tmp/AgentCompletionProbe-20261125/CompletionProbe-002.txt`，以 `auto_rename` 提交一次上传。任务 `c314d17a-41f1-4494-ba45-cd1aec6d015c` 的持久化状态为 `completed`，目标目录正确，新文件 ID `50054958`；App 再次实时列举目录由 4 项变为 5 项，新文件名 `CompletionProbe-002(1).txt`，原文件仍在且 ID 不变。对两个云端文件分别只读计算 SHA-256 均为 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd`，与本地文件独立计算一致。**123 网盘同名自动重命名上传通过**；新测试文件保留，未永久删除。

- 2026-11-26 在真实 123 目录 `50023249`，通过 App Agent 选择本地合成文件 `CompletionProbe-002.txt`，以 `ignore`、`dryRun=false` 实际执行增量对比。回执 `skippedExisting=1`、`toUpload=[]`、`queuedJobIds=[]`；前后实时列举均完整返回 5 项，五个 entryKey 均一致，未产生新文件。回执给出的跳过依据是同名，本次不据此宣称策略进行了哈希或大小比较；内容相同由上一条独立 SHA 核验支持。
- 2026-11-26 App 会话临时模型菜单实际仅列出默认、BoxPlayer 内置 AI、DeepSeek 外部配置；未修改选择。第二个外部 BYOK 的真实路由与故障回退仍缺少现成的第二外部供应商配置，不能将内置 AI 计作第二外部供应商通过。
- 2026-11-26 针对上述 A6 空回执场景复查执行路径：`agent/executor.rs` 在最终状态复查与远端写入派发前持久化 `running` 回执；`agent/ledger.rs` 恢复时将遗留 `pending`/`running` 回执转换为 `reconciling`。因此下一次真实中断试验应先观测当前动作 `running` 回执再退出，并另行确认远端写入已派发；仅有 `running` 本身也不足以证明派发。该项仍未实测通过。
- 2026-11-26 以真实 123 文件 `50054958` 新建文档智能改名方案 `plan_54a3f30e-30c9-41f5-bf05-62a528388c83`（hash `7ccdfd67ce9626205c6e1fc9208ac5ceba3da6eae5e90594354dc48538fa001a`）；审批后 App 很快显示 completed/已落地，未能在请求期间中断。随后 Undo 显示 undone/已撤销，App 鲜读确认 `CompletionProbe-002(1).txt`、ID `50054958`、51 B、SHA-256 `e44b47428a18447c435494d4bfc1249a0f6cc43ac54d57938571790269595bfd`，目录 5 项。此为正向执行及撤销对照，**不计作写入中断恢复通过**。助手后续将已撤销方案称为 draft 是会话文本误述，以实际 App 状态及账本为准。
- 2026-11-26 再次经实际 App 单次仅查询已连接 115 的容量，`source_space_overview` 返回 `supported=true`、`query_failed`、刷新服务码 `40140137`，没有总量或剩余量。未修改账号；目前不能从该服务码确定原因，115 容量成功路径仍未通过。
- 2026-11-26 修复真实会话撤销状态误述：账本中 `plan_54a3f30e-30c9-41f5-bf05-62a528388c83` 保留计划 `approved`、运行 `undone`、动作 `reverted`，助手此前把历史草案文本误称为仍待审批。控制面快照新增明确的当前执行状态，并要求运行状态和动作回执优先于历史审批/对话；`planner-history.test.ts` 6 项通过。签名包 `/tmp/agent-history-undo-build-20261126.log` 构建中，真实会话重启复测尚未完成，不计修复实机通过。

- 2026-11-26 用户重新登录 115 后，App 主窗可实时读取新来源根目录；在新会话对当前来源 `cfbfb9da-fc75-4a3d-91dd-cc17c42099b9` 调用 `source_space_overview`，返回 `available`，总量 16,106,127,360 B、已用 11,924,217,207 B、剩余 4,181,910,153 B。新来源的真实容量查询通过；其来源 ID 与先前报 `40140137` 的 `6637abfa-d9c4-401c-a502-b7f702d5c5fd` 不同，不能单凭此证明旧来源或刷新轮换路径成功。
- 2026-11-26 撤销状态修复包 `/tmp/agent-history-undo-build-20261126.log` 签名构建成功（344.62 MiB），已实际退出旧进程并启动新包。恢复此前真实 123 测试会话，询问 `plan_54a3f30e-30c9-41f5-bf05-62a528388c83` 当前状态；助手明确区分历史 `approved` 与当前 `undone`、动作 `reverted`，回答不再待审批，未调用写入工具。与原生账本和此前云端鲜读一致，**本次已撤销计划的状态回答实机回归通过**；不代表所有历史状态模型回答均已验证。
- 2026-11-26 用户重新登录的真实 115 来源 `cfbfb9da-fc75-4a3d-91dd-cc17c42099b9`：主窗进入 `BoxPlayer-E2E`，Agent 实时列举 3 项并搜索 `boxplayer-e2e` 命中视频，视频大小 1,914,409 B。只读 `recipe_hygiene_scan` 报告 1 个文件已核验、两个 SRT 未核验（错误码 `DRIVE115`），`duplicateCheckComplete=false`，没有生成计划或修改文件；回执未公开视频 SHA，不以此声称摘要一致或体检完整通过。源码对照 OpenList `drivers/115_open/driver.go::Link` 使用对象提取码与 SDK DownURL；Tauri 的 `drive115::resolve` 先按文件 ID 查询提取码再调用 downurl。仅凭统一错误码无法确定两个字幕失败环节，需进一步诊断并实盘复测。
- 2026-11-26 115 摘要失败诊断：`agent/hashing.rs` 当前只返回原生错误码，而 `drive115::resolve` 多个不同失败阶段共用 `DRIVE115`。已为文件信息、提取码缺失、下载地址接口 HTTP/响应/拒绝/缺字段分别提供不含凭据及上游原文的阶段码；不会将失败当作已核验。原生摘要测试 `/tmp/agent-115-digest-diagnostic-test-20261126.log` 编译中，尚未签名重建或实盘复测，根因和修复均未确认。
- 2026-11-26 115 分阶段诊断的原生摘要测试 7 项通过（`/tmp/agent-115-digest-diagnostic-test-20261126.log`）；签名包 `/tmp/agent-115-digest-diagnostic-build-20261126.log` 正在编译。该测试未调用真实 115，仍需新包实机重跑。
- 2026-11-26 115 分阶段诊断包 `/tmp/agent-115-digest-diagnostic-build-20261126.log` 签名成功并实际重启；对同一真实目录只读重新体检，中文字幕 `3524517321672492979` 返回 `DRIVE115_DOWNURL_REJECTED`，英文字幕 `3524517317159421589` 返回 `DRIVE115_FILE_INFO_FAILED`；目录 3 项、1 文件核验、2 文件未核验，重复检查仍不完整，无计划或写入。为进一步识别服务端原因，新增仅记录 HTTP 状态及数字 code/errno 的原生日志，不记录服务端原文、URL 或凭据；定向测试 `/tmp/agent-115-numeric-diagnostic-test-20261126.log` 进行中，尚需新包实机复测，根因和修复未确认。

### 2026-11-26：115 重新登录后摘要状态码复测

- 第二诊断包定向测试通过、签名构建成功，并已实际启动。115 新来源的 BoxPlayer-E2E 目录执行只读资产体检：3 个文件中 1 个核验、2 个未核验，重复检测不完整；本次未核验为中文字幕与测试视频，失败对象与上次不同。
- 本次新增脱敏日志显示取链和文件信息接口均返回数字码 406；数字码含义尚未确认，不能据此断言账号失效或限流。OpenList 的 115 Open 实现提供可配置请求速率限制，值得进一步验证，但不能仅凭此认定原因。真实摘要验收仍未通过。
- 对照 OpenList `drivers/115_open/meta.go` 的默认每秒一次请求配置，Tauri 已为 115 文件信息及取链请求加入共享间隔；`drive115::diagnostic_tests` 编译并通过，签名构建进行中。该改动是否解决 406 仍须实际网盘复测，当前不计通过。
- 115 请求间隔包 `/tmp/agent-115-paced-build-20261126.log` 签名构建成功（344.65 MiB），退出旧进程并实际启动新包。真实 115 `BoxPlayer-E2E` 再次执行资产体检，App 回执显示已核验 3 个、未核验 0 个，确认 0 组重复；此前同目录两次均有 2 个未核验。此结果验证该三文件样本的实时摘要链路，未单独暴露各文件 SHA 值，也不能证明全部账号或服务码 406 的普遍原因。
- 115 请求间隔并发回归：两个同时开始的请求实际放行时间间隔至少 950ms，相关 Rust 测试 2/2 通过（`/tmp/agent-115-spacing-concurrency-20261126.log`）。此为源码保护补充，真实 3/3 结果见上一条。

### 2026-11-26：A6 已派发写入诊断准备

- 源码确认 `running` 在最终预检前记录，不能证明云端请求已发送。为可区分实际时机，执行器在后端返回成功后、回读及持久化成功回执前记录仅含动作 ID 与类型的确认标记；该标记不代表后置核验已成功。执行器定向测试 10/10 通过（`/tmp/agent-ack-reconcile-test-20261126.log`），签名构建进行中；真实中断恢复尚未通过。
- 诊断包 `/tmp/agent-ack-reconcile-build-20261126.log` 签名成功并实际启动。在真实 123 测试目录对 `CompletionProbe-002(1).txt` 创建单条 L2 文档改名计划 `plan_c2bc7b7c-3e12-43d4-88ab-ee27e48ec14f`，批准后观察到后端确认标记 `act_74afb299-f6fa-4973-8a17-126241925f39`，随即退出并重启。账本及 App 显示动作已 `succeeded`、计划 `completed`，退出前已完成回读和成功回执，因此**没有命中写入确认后、持久化回执前的中断窗口**，不能将恢复边界记为通过。随后实际点击安全 Undo，App 显示 `undone` / 已撤销；本次未重发原写入。
- 进入真实 123 `BoxPlayer-E2E` 时 App 曾短暂显示 `123 请求失败（5113）`，同时列表仍可显示，后续进入测试目录及真实改名、Undo 均可用。日志中未找到对应码；对照 OpenList `drivers/123_open` 与 `drivers/123` 未找到该码说明。当前无法确定触发调用或服务码含义，未把它归因于登录、目录列表或限流，后续需带调用阶段的脱敏诊断。
- 撤销后通过 App Agent 对真实 123 目录 `50023249` 再次只读鲜列，完整 5 项中 `CompletionProbe-002(1).txt` 存在、51 B，改名目标不存在；控制面状态 `undone` / `reverted`。该验证确认样本名已恢复，不扩大为写入中断核销通过。
- 定位 5113 共用文案来源 `src/features/sources/cloud.ts`：123 的目录列表与下载地址解析共用 `unwrap123`，原提示不能区分请求阶段。现分别标记“目录列表”与“下载地址”，仅显示数字服务码、不显示服务端原文；相关前端 31 项及类型检查通过（`/tmp/agent-123-request-stage-{tests,types}-20261126.log`）。签名构建进行中，实际 5113 环节仍未确认。
- `/tmp/agent-123-request-stage-build-20261126.log` 签名构建成功并实际重启；按原路径进入真实 123 `BoxPlayer-E2E`，目录列表正常显示，短通知明确为 `123 下载地址请求失败（5113）`。对照 OpenList `drivers/123_open/driver.go::Link`，其非直链路径也调用下载信息接口；服务码具体含义和页面自动触发来源仍待查，不能认为目录列表失败或断言服务商限流。
- 调用链核查：`source_thumbnail` 经网关请求 `media:refresh-request`，主窗口取链失败此前由全局 `run` 弹通知，而缩略图调用方已有失败降级。该链能够解释浏览时出现的取链通知，但本次尚未用调用关联证据排除其他地址刷新来源。现主窗口将取链失败返回给原请求者而不额外弹全局通知；后续 `media_refresh_complete` 仍执行。文件缩略图与云协议 16 项测试及类型检查通过（`/tmp/agent-123-thumbnail-notice-{tests,types}-20261126.log`），签名构建中，实机复测待完成；5113 取链本身仍未修复。
- `/tmp/agent-123-thumbnail-notice-build-20261126.log` 签名成功，退出旧版并实际重启；再次打开真实 123 `BoxPlayer-E2E`，目录和视频列表显示，观察期间没有再见全局 5113 提示。没有独立证据证明该次后台请求仍返回 5113，故仅记为页面观察，不认定服务码消失或通知修复在错误条件下已通过。点击测试视频的下载按钮可打开系统保存对话框，随后取消；未创建下载任务，也未验证主动失败提示。

### 2026-11-26：真实 123 写入确认后中断恢复通过（调试故障注入）

- 使用仅本次调试构建对指定合成文件启用的 20 秒确认后暂停（`/tmp/agent-ack-fault-injection-build-20261126.log`）；真实 123 计划 `plan_55b65356-0b71-42f8-8c54-7dea9a7d41ec` 单条改名经服务端确认后，日志出现暂停标记 `act_61d97121-7d3a-4c7d-a756-b689c33dc6a7`，在暂停期间通过 App 退出并重启。
- 重启后真实账本动作及 App 均为 `reconciling`；点击“回读目录并核销状态”后 App 为 `completed` / 已落地，随后执行安全 Undo 为 `undone`，账本动作 `reverted`。再从 App 实时完整列举真实目录 `50023249` 共 5 项，`CompletionProbe-002(1).txt` 恢复、51 B，改名目标不存在；该次鲜读未重新校验内容 SHA。整个过程未重发原改名。
- 此证据覆盖真实云盘写入已确认、成功回执未持久化时的受控进程退出和回读核销；不等同真实网络断开或服务端响应丢失。临时故障注入已从源码移除，普通包 `/tmp/agent-ack-normal-build-20261126.log` 构建中，需实际重启恢复。
- 已退出故障注入包并启动移除注入后的普通签名包；`/tmp/agent-ack-normal-build-20261126.log` 构建成功。真实网络断开、响应丢失与其他动作类型仍单独待验证。
- 2026-11-26 普通签名包实机打开运行证据的本地 FTS5 索引：9 个来源、123 快照 793 条。尝试检查系统网络控制入口时电脑操作工具返回 continuation 失效，未更改网络、未进行离线检索；此项仍待验证。
- 普通包运行证据中限定真实 123 快照，查询 `CompletionProbe-003`：在线状态命中 2 项、3 ms、全来源 1185 项，对象 `49889043` / `49889172` 均 51 B；这仅为离线对照基线，不代表系统已断网或万级性能通过。

- 2026-11-26 对照 OpenList：当前天翼容量 URL 与 `drivers/189pc` 一致；`drivers/189` 的另一主机使用不同鉴权，不直接替换。普通 App 新会话只查询真实天翼 source `0c92db2d-6aae-41e9-ada6-1f4b57857cd7` 一次，展开工具参数确认仅该来源；`available` 总量 64,424,509,440 B、已用 117,067,482 B、剩余 64,307,441,958 B。此前 HTTP 429 的原因仍未确定，本次成功不能倒推原因。
- 2026-11-26 普通 App 新会话对真实 123 目录 `49657805` 只读分页检查 20103 未确认样本：8 页 offset 0–420 共 432 项，末页 `truncated=false` / `nextOffset=null`；`AgentScaleFixture-09996.txt`、`09997.txt`、`09998.txt` 均未在本层展示。期间未重试或写入；分页是动态读取，当前未见不证明服务端不会迟到或未知请求已失效，旧任务继续隔离，万级索引仍待验证。
- 同次只读核对传输账本，09996/09997/09998 三任务仍为 `failed / UPLOAD_PROTOCOL` 且无 fileId；这是旧状态，不能据此确认远端未落盘或安全重试。
- 2026-11-26 外部 MCP 宿主准备：本机 `claude --version` 为 2.1.312，`claude mcp add --help` 确认支持 HTTP 与认证头；`cursor`、`goose` 命令行入口未发现。计划用隔离临时配置读取测试索引并提议夸克测试目录的可撤销新建，须 App 审批、回读与 Undo，结束轮换令牌并关闭服务；本次开启权限确认待回复，服务尚未开启，不能计为客户端通过。
- 2026-11-26 使用重新登录的真实 115 目录 `3524495958287058558`，Agent 鲜读 3 项后按目标 `boxplayer-e2e.mkv` 发起批量下载，系统选择器定位至空目录 `/tmp/BoxPlayer-115-Agent-Download-QA-20261126`，目录已选中但 Open 按钮仍禁用；Raise、Return 与重新选择均未改变状态。随后 CUA 返回 `cgWindowNotFound`，取消操作未确认；没有证据表明选择器已提交或产生下载任务，115 Agent 下载仍未验收通过。
- 下载选择器源码核对：`transfer_entry.rs` 对 Destination 调用 Tauri `blocking_pick_folder()`，本地 rfd 0.17.2 的 macOS `build_pick_folder` 显式允许目录、禁止普通文件；这些配置本身未解释选中测试目录后 Open 禁用。未修改原生依赖或绕过授权；待窗口恢复后继续观察实际选择行为。
- 2026-11-26 对照 OpenList `drivers/123_open/util.go::Request` 发现 123 Open 请求统一携带 `Platform: open_platform`；Tauri `cloud123.resolve` 原漏传该头，而目录列表及原生摘要取链已有。已补齐请求头并增加协议断言，相关前端 31 项和类型检查通过（`/tmp/agent-123-resolve-platform-{tests,types}-20261126.log`），签名构建中。此为确定的请求差异，尚未证明其导致 5113，真实回归待窗口恢复。
- 只读核查 `/tmp/BoxPlayer-115-Agent-Download-QA-20261126` 与传输账本，均未见本次目标目录下的文件或下载任务；系统选择器窗口再次 `cgWindowNotFound`。
- `/tmp/agent-123-resolve-platform-build-20261126.log` 签名构建成功；旧进程仍处于 115 选择器状态，因 `cgWindowNotFound` 尚未能安全退出或加载新包。源码核对 `media_refresh_complete` 在解析失败时向原调用方返回 `PROVIDER_PENDING`，但主动播放/下载的实际错误提示仍需实机验证。
- 115 下载选择器通过 Raise 和 Return 完成；实际任务 `98caedf8-2eba-46c8-95f4-05d32b34d2f0` 在传输页显示下载失败 `TRANSFER_LINK_EXPIRED`，目标目录无文件，故未通过。源码中此错误对应下载响应 401/403；OpenList 115 Open 取链和访问携带同一 User-Agent，而当前下载跳转跨源后丢弃所有自定义头，包括 User-Agent。该差异是待验证线索，尚不能断言为本次失败原因，需修复或诊断后重新真实回归。
- 为区分上述线索，下载 401/403 诊断仅记录状态码、跳转次数与请求头是否保留，不记录地址或凭据；跨源凭据剥离定向测试通过（`/tmp/agent-115-redirect-diagnostic-test.log`）。签名诊断包构建中，尚未实际复现或证明根因。
- 诊断包已签名启动，重试任务 `98caedf8-2eba-46c8-95f4-05d32b34d2f0` 实测为 HTTP 403、跳转 0 次、请求头保留，目标仍无文件；本次排除跨源重定向丢头作为该失败的直接原因。对照 OpenList 下载仅携带取链 User-Agent，现去除下载请求中额外携带的 OAuth 授权头；115 定向 Rust 测试通过，修复包构建中，尚未证明 403 已解决。
- 更正上条：下载器通过本机媒体网关访问上游，诊断的零次跳转仅涵盖下载器至本机网关，不能排除网关内部上游重定向丢头。移除 OAuth 头的签名包已实际启动并重试同一任务，仍返回 403，目标无文件；该变更没有解决此次失败。调用层级误判已记入根 `LESSONS.md`，真实原因仍待定位。
- 增加网关上游脱敏诊断后签名启动，重试同一真实 115 任务：网关直接上游响应 403、上游跳转次数 0，刷新取链后仍返回 403；下载目录无文件。此前跳转层级疑问现已通过该层日志排除，但 403 原因和下载仍未解决。日志仅记录状态和跳转次数，不含链接或凭据。
- 比较摘要读取路径，在 115 网关请求临时补齐 no-cache、Pragma 与 identity 编码请求头，签名包真实重试仍为上游 403、0 次跳转且没有落盘；该试验性改动已从源码撤回，当前运行包仍含该试验，下一次构建需重新加载。不能据此确认所有请求差异或服务状态。
- 同一运行包通过 App 在真实 115 `BoxPlayer-E2E` 再次执行资产体检，工具回执显示全部 3 个文件已核验、0 未核验，重复检测完整，包含下载失败的 `boxplayer-e2e.mkv`；说明当时原生摘要路径可读取同一文件，但体检未展示该视频的独立摘要值，不能算下载落盘通过。
- 只读比对下载账本与 Agent 句柄：失败任务 `98caedf8-2eba-46c8-95f4-05d32b34d2f0` 与体检视频的 115 文件 ID 均为 `3524517311580996983`，句柄大小 1,914,409 B，排除两者为不同文件；网关兼容 User-Agent 判断的脱敏诊断包正在构建，尚无运行结果。
- 网关兼容诊断包签名启动后，在 App 对同一 115 任务执行单项重试：日志先有一次上游 403（0 次跳转，`emby_compat=false`），随后任务从下载中移至已下载；只读账本为 `completed`，大小及已下载均 1,914,409 B。本机实际落盘文件独立 SHA-256 `c3ec533ed0643ef849add3b0161a3646676317b2ddccbd4f9eb5cb31ebde1044`，与此前该合成样本的独立记录一致。115 Agent 下载实际通过；一次 403 后成功的具体原因未确认，不能归因于某项改动或证明其他 115 文件均正常。
- 123 请求头修复已包含在当前签名包。App Agent 实际列举 123 `BoxPlayer-E2E`，通过系统选择器仅下载 `boxplayer-e2e.mkv` 至独立测试目录；任务 `f13197ec-c597-4842-8818-14609ec7c653` 持久状态 `completed`，大小及已下载均 1,914,409 B，实际文件 SHA-256 `c3ec533ed0643ef849add3b0161a3646676317b2ddccbd4f9eb5cb31ebde1044` 与合成样本记录一致。该真实下载通过，不足以证明此前服务码 5113 由请求头缺失造成或所有文件取链已恢复。
- 在真实 123 目录 `49997533`（220 项）无选择执行只读文档分析：实际解析 10 份、工具报告 100 条窗口外条目，无计划或写入；模型错误地把 100 当成窗口内未纳入数并推导出约 110 条窗口外，范围解释不通过。源码现分别返回目录窗口大小、窗口内符合格式的文档数与超过 10 份限额的数量，并澄清 `unexaminedEntries` 仅为窗口外条目；定向测试及类型检查通过（`/tmp/agent-doc-scope-final-{tests,types}.log`），签名包构建中，真实复测待完成。
- 范围修复包 `/tmp/agent-doc-scope-fix-build.log` 已签名构建成功（344.62 MiB），定向 21 项及 Vue 类型检查通过；连接运行中的 App 返回 `cgWindowNotFound`，新包尚未确认重启，真实复测仍待完成。
- 窗口恢复后已原生退出并启动范围修复包，使用新会话对同一真实 123 目录 `49997533` 无选择只读复测：工具返回窗口 120 项、窗口内符合格式文档 120 份、分析 10 份、窗口内因限额遗漏 110 份、窗口外 100 项；助手准确区分并说明范围不完整，`planId=null`、动作数 0。此范围说明的真实网盘回归通过，不等于全目录文档内容已分析。
- 实际设置页复核：此前为字幕验收暂开的“自动中文字幕”现为关闭，恢复为原状态；本地 MCP 服务亦显示关闭、未监听端口。本次仅只读确认，未改变设置。
- 123 批量复制独立复测准备：在真实 `AgentCompletionProbe-20261125` 选择 004/005 两个 51 B 样本，右键菜单的复制入口未能通过可访问树或坐标可靠操作；方向键一度改变选择，已检查并清空选择。未提交复制、未产生写入；该次误操作与预防已记录根 `LESSONS.md`，核销边界仍待实际复测。
- 后续查到文件管理器支持 Ctrl+C，重新确认只选 004/005，并在目标选择器指定隔离目录 `AgentIndexCopyQA-20261126`，提交一次批量复制。目标目录实时显示两份新文件，各 51 B，目录由 5 项增至 7 项；未观察到明确核销成功提示，尚未核验本次副本 SHA，不能将应用核销边界判为通过。检查副本时电脑工具提示用户切换应用，仅一项处于选中状态，未再次提交复制。
- 对该次两个真实 123 副本发起独立只读文档分析：`CompletionProbe-004.txt` fileId `49952421` SHA-256 `92fac53ff33ecc30f072e9ba63de3228c023d83b30e07ff06dee7f82fb9c9030`，`CompletionProbe-005.txt` fileId `49952422` SHA-256 `95cf55c5692652c4168186af45e8b9589511341d096c997a66295e7e07c1e513`，各 51 B；分别与本地合成原件的独立 `shasum` 一致。云端副本内容验证通过；首次操作内部核销是否完成仍无直接证据，不能等同于应用核销通过。
- 文件管理器对全部选中复制项确认成功后新增明确成功提示，未全部确认时不显示该提示。123 批量核销定向测试及 Vue 类型检查通过（`/tmp/agent-123-copy-confirm-toast-{tests,types}.log`）；签名包构建中，独立新批次实机回归待完成。
- 确认提示包 `/tmp/agent-123-copy-confirm-toast-build.log` 构建并实际重启；在真实 123 对独立样本 006/007 仅提交一次批量复制，目标目录由 7 项增至 9 项。只读摘要分别为 fileId `49954212`、SHA-256 `8b7face3f78e1547e52179608c6259bca139fbccc0544329546b051260ede9aa` 和 fileId `49954213`、SHA-256 `8da1247fbca76afeaef09b62b85a4ef4f7335af5623aeb0a7286d77799a5273e`，各 51 B，与本地原件独立哈希一致。观察期间未捕获新增成功提示；不能判断提示未出现还是短暂显示后消失，应用核销提示仍待可观测回归，不重发该批次。
- 2026-11-26 用户重新登录 115 后，在实际 App 的新 Agent 会话只读调用 `source_space_overview`，115 状态为 available，总容量 16,106,127,360 B、已用 11,924,217,207 B、剩余 4,181,910,153 B；本次真实容量查询通过。先前刷新失败仅为历史记录，不代表当前登录状态。
- 同次登录后切换到真实 115 `BoxPlayer-E2E`，执行 Agent 资产体检（run `run_55d598bf-eb60-4f83-86f8-3e7a7c55f25c`），回执显示 3 个文件摘要已核验、0 个未核验、0 组重复；未执行写入。该样本验证当前账号可读取摘要，不代表所有文件或此前 403 原因已得到解释。
- 2026-11-26 对 123 独立样本 008/009 一次批量复制后，目标目录从 9 项增至 11 项；Agent 实际只读摘要显示 008 的 fileId `49954407`、SHA-256 `1525dd376b172374c45f2498c67d4f581a25b941eb68ed3bea99a91606e84ec8`，009 的 fileId `49954406`、SHA-256 `60806e1de0e8a92e1c7bf9d8d99ff152a4f9f2acb8ebc542c8cd9b76c8700c22`，两项均 51 B 且分别与本地原件独立哈希一致。提交后现场未捕获成功提示，无法据此断言核销成功或提示缺失原因；不得重复提交这批。
- 2026-11-26 使用独立样本 010/011 单次提交后持续观察，实际捕获 App 提示“已确认复制 2 项”；目标目录由 11 项增至 13 项。Agent 鲜读 010 的 fileId `49954474`、SHA-256 `f856fbb84e4c9029efbcac0829f39f0f751f36e0a35d52cb4055e28eb3594c17`，011 的 fileId `49954475`、SHA-256 `64493498e5cdcb80e32f93fa9afd5617ba9ecde3cc20928612de1112241f056b`，均为 51 B，与本地原件独立哈希一致。本批复制落盘、内容及完成提示实测通过；不能据此推断前批提示何时出现。
- 2026-11-26 Agent 对真实 123 某候选目录及 5 个直属子目录执行六次只读完整列举（run `run_9b3f482c-a863-4ff5-be1f-1a07b6507104`），各层仅 1–5 项，无法提供万级样本；没有云端写入。随后 App 运行证据限定真实 123 本地索引搜索 `CompletionProbe-011`，在全来源 1,204 条时 1 ms 命中源文件 `49748960` 和新核验副本 `49954475`，来源筛选已恢复全部。此为在线小规模增量快照检索证据，不代表万级性能或断网验证。
- 2026-11-26 追踪 NA-P4.1 计划与当前调用链：`agent_index_replace_folder` 的前端调用仅见 `tools/readTools.ts` 的 `listAndIssueHandles`，尚未发现授权收藏目录的后台遍历或增量调度入口；运行证据面板对“浏览时建立索引”的说明亦需以实际行为核实。本次真实浏览 123 已有目录后索引数量仍为 812，所查文件已在快照中，不能据此判断其何时入索引。上述属于待修复/验证的计划缺口，A13 不再标记核心通过。
- 后台索引实现进行中：目录读取新增无句柄模式及读取后授权检查，复用完整分页和原子替换；相关三份测试共 42 项和 `pnpm typecheck` 通过。此时尚未接入后台调度、未构建或实际网盘验证，不计通过。
- 后续接入主窗口收藏目录串行后台队列，分页间隔 1 秒、目录间隔 2 秒；收藏/账号变更时取消旧范围，清除来源索引前等待该来源进行中读取并暂停至重启。队列与索引定向测试、主窗口回归及类型检查通过；签名包 `/tmp/agent-background-index-build-20261126.log` 成功并实际重启。真实 123 隔离目录 `AgentCopySourceQA-20261126`（父 ID `50023274`）预先通过文件界面一次复制 012/013 后，在主窗口添加临时收藏；未通过 Agent 列出该目录。后台更新后 123 快照由 812 增至 814，限定 123 搜索 `CompletionProbe-012` 1 ms 命中原文件 `49889046` 及目标副本 `49954869`。临时收藏已通过主屏幕移除，未删除原始文件。该次验证单目录自动索引；多层递归、清除并发、长时间增量更新、万级及离线仍需真实回归。
- 2026-11-26 修复同目录旧读取覆盖新快照的并发顺序，并让多个收藏轮转避免宽目录饿死其他收藏；26 项定向测试及类型检查通过，签名包 `/tmp/agent-background-index-fair-build-20261126.log` 成功并启动。真实 123 父目录 `50023274` 下新建子目录 `50064512`，两份 51 B 测试文件经文件界面复制并收到“已确认复制 2 项”；仅收藏父目录，未让 Agent 列举子目录。新包后台索引后，限定 123 搜索 `CompletionProbe-012` 在总计 2,334 条中 2 ms 命中源文件、父目录副本和子目录副本 `49955093`（父 `50064512`）。实测多层索引通过；临时收藏已移除，原始文件保留。长时间增量、清除并发、万级和真实离线仍未通过。
- 2026-11-26 只读检查 Claude Code 本机认证状态，CLI 返回 authenticated=true（未记录账号身份）；已准备仅含环境变量占位符的 `/tmp/boxplayer-claude-mcp-template-20261126.json`，目标为本地 `/mcp`、文件权限 0600，未写入令牌或启用服务。真实 MCP 客户端验证仍待本次授权与可用窗口。
- 2026-11-26 在真实 139 的 `BoxPlayer-E2E` 添加临时收藏，未用 Agent 列目录；后台索引自动产生该来源 3 条，限定该来源搜索 `boxplayer-e2e` 命中 1,914,409 B 测试视频。仅清除 139 索引后该来源结果为 0，其他来源的 123 `CompletionProbe-012` 三个结果仍存在（123 索引 817 条）；再次全来源搜索短时间内未见 139 结果。临时收藏已在 App 中移除，未删除原始文件。此实测覆盖单来源隔离及短时间暂停，不证明清除与正在写入的请求发生真实并发，也不代表离线或万级性能通过。
- 2026-11-26 17:06：重新收藏真实 123 `AgentCopySourceQA-20261126`，通过文件管理器创建子目录 `AgentIncrementalCycle-20261126`，App 显示创建成功；17:06 只读本地索引尚无该名称。保留临时收藏及样本，等待实际后台下一轮后检索；现阶段不计增量通过，结束时须移除临时收藏。
- 2026-11-26：源码检查发现单源清除等待后台队列，但同主窗口内 Agent 主动目录读取的旧快照可能在清除后提交。已加入来源级清除屏障，清除前开始的读取不能在清除后回填，进行中提交先结束再清除；新读取排在清除后。相关 4 份测试 28 项与 Vue 类型检查通过；签名包构建中，真实并发复测尚未完成，不计通过。增量周期样本仍由运行中的旧包观察，尚未到下一轮。
- 索引来源屏障签名包 `/tmp/agent-index-source-barrier-build-20261126.log` 构建成功（344.62 MiB）；尚未重启。当前运行进程保留以观察 17:06 真实 123 增量样本的自然调度，17:10 只读索引仍未命中；不能将新包构建或该空结果计为并发回归通过。
- 来源屏障补充集成回归：使用真实目录读取调用链、延迟分页响应与清除交错，断言旧读取完成后不会再调用原生快照替换；相关 24 项测试通过。该项为自动化回归，不代替真实网盘并发验收。
- 17:13 只读核对真实 123 测试父目录 `50023274` 的上一快照时间为 17:05:24，包含原有子目录及 012/013 两文件；新增 `AgentIncrementalCycle-20261126` 于 17:06:08 创建后仍未索引。这确认了创建发生在该父目录上一快照之后；周期结果仍待观察。
- 17:14 为寻找真实万级样本，在 123 文件界面只读查看 `行尸走肉` 顶层：显示 11 个季目录；未添加收藏或写入，不足以作为万级索引证据。
- 17:16 在运行中的 App 运行证据面板仅选择真实阿里云盘，搜索已有目录名称，命中 73 项、3 ms，全库当时 6,818 项；命中记录 sourceId `32d59053-2db5-4300-b9fc-8dd6948300d0` 与面板中当时 5,580 条来源一致，确认此持续增长的来源是实际阿里云盘而非本地目录。已恢复“所有已索引来源”及空搜索输入；尚未达到真实网盘万级，不能计性能门槛通过。
- 2026-11-26 真实夸克 CloudQA 同次多格式摘要与命名：App 新会话仅指定 `CloudQA-Budget.pdf`、`CloudQA-Checklist.docx`、`CloudQA-Operations.epub`，完整读取目录后解析 3/3，分别核验 SHA-256 并返回内容摘要，生成 3 条 L2 待审批方案 `plan_fbec4be8-3409-4578-9ae1-31135eb61106`，hash `0f78bed2f0b25170366f83dd909c5f45f6531b307112af3b2d280700d0c79ba4`。App 已清空 3 项勾选，未批准执行；命名建议有截断、多余标点等质量限制，模型予以说明。此实测覆盖 PDF/DOCX/EPUB 同次摘要及命名 Diff；MD 同次四格式尚未测试。
- 2026-11-26 真实夸克四格式同次验收：PDF `CloudQA-Budget.pdf`、DOCX `CloudQA-Checklist.docx`、EPUB `CloudQA-Operations.epub`、MD `DocInsight001.md` 实际读取并摘要 4/4，均核验 SHA，生成四条 L2 待审批方案 `plan_6d73d95a-2b04-4b2c-8a80-332203fa4406`，hash `0404154835dafeb19f6aa46de54d4b7e773d8e7a135e74d68288f49c98d23fb0`；已清空全部勾选，没有执行写入。建议名仍有截断及多余标点，作为质量限制记录。
- 四格式实测暴露命名规则会在解析器将段落压成一行时机械截断，产生残句和尾随标点。现仅对非标题首行优先取完整首句，并清理长度边界及末尾标点；文档及 Recipe 回归 22 项与类型检查通过，签名包 `/tmp/agent-doc-title-fix-build-20261126.log` 构建中，真实网盘新包回归未完成。
- 文档命名修复包 `/tmp/agent-doc-title-fix-build-20261126.log` 构建成功并通过原生退出/重新启动加载；实际夸克同一 PDF/DOCX 在新会话读取 2/2、核验 SHA，生成 `plan_e942d8e7-a457-46d1-96bb-c2391101c16e`，建议名分别为 `CloudQA Maritime Project.pdf` 和 `CloudQA Maritime Project checklist.docx`，不再出现先前残句与尾随标点。方案已清空选择、未执行。该真实回归覆盖所见两种样本，不保证语义命名质量普遍正确。
- 重启前四格式方案 `plan_6d73d95a-2b04-4b2c-8a80-332203fa4406` 已清空勾选，但重启恢复后 App 显示 4/4 勾选；未执行任何写入，重新清空后新建会话。是否有意仅将选择保存在当前界面尚待检查，但恢复默认全选可能违背用户此前选择，需按安全边界排查。
- 为尽快加载修复包，123 自然周期测试在到期前停止：临时收藏已通过 App 移除、云端样本保留；该次增量周期未通过也未判失败。阿里真实索引最高观察到 6,538 条，仍未满足万级性能门槛。
- 重启后审批选择恢复问题已定位：未批准时勾选仅存在前端内存，账本 `selected_by_user` 仍为方案生成时默认值。现重新加载待审批方案时安全默认无选中，并提示重新确认；同一进程内的选择不受影响。执行/MCP 两份测试 40 项与类型检查通过；签名包 `/tmp/agent-restored-selection-build-20261126.log` 构建中，真实方案重启回归待完成。此修复不声称跨重启保留用户上次逐项选择。
- 审批恢复修复包 `/tmp/agent-restored-selection-build-20261126.log` 签名构建成功并原生重启；真实夸克方案 `plan_e942d8e7-a457-46d1-96bb-c2391101c16e` 恢复后显示 0/2、执行按钮禁用并提示重新确认。只选 PDF 一项后实际执行 `completed`/已落地，DOCX 未选；随后 Undo 显示 `undone`/已撤销。独立新会话实时完整列举 15 项，原 `CloudQA-Budget.pdf` 665 B 和 `CloudQA-Checklist.docx` 860 B 均存在，临时建议名不存在。真实重启安全默认、单项执行及 Undo 通过；选择仍不跨重启持久化。
- 17:39 只读核对阿里来源 6,538 条、所有来源合计 7,710 条，尚不足真实网盘万级性能门槛。再次核对 OpenList 123 驱动与本机列表入口：OpenList 仍仅能证实普通列表对 `trashed` 过滤的兼容，未提供可信全盘回收站列表；继续保留严格拦截，未修改或恢复任何对象。
- 真实 123 清除并发尝试：App 对 `49657805` 发起多页只读读取时点击仅该来源清除，之后界面显示来源移除；但下一次状态显示该轮读取也已完成，缺少单次读取与清除确实重叠的时序证据，不能判并发通过。随后 App 只读读取 7 个已知测试目录并重建 724 条；清除前为 817 条，其余旧快照未完全恢复，云文件未修改，阿里索引仍为 6,538 条。清除前未保存完整范围是操作失误，已记入根 LESSONS。

- 2026-11-26 索引恢复补充：App Agent 对 123 的历史目录 13980690、13980692、14046616、2100183、49627865 各只读列举一次，均成功且每目录 1 项、无分页截断；未修改云端文件。清除前缺少完整目录清单，因此不能认定重建内容与原快照完全一致。

- 2026-11-26 17:58 自然增量重新开始：主窗口收藏真实 123 目录 `AgentCopySourceQA-20261126`（50023274）；首次后台索引基线包含原 4 项。随后 Sources 实际新建 `AgentNaturalCycle-20261126-B`，界面显示成功及 5 项；17:58:29 只读账本核对该新目录在本地索引中为 0 条。保留临时收藏与运行中的 App，等待自然下一周期；尚未验收通过，结束后移除收藏。

- 2026-11-26 自然增量测试纠正：本进程此前清除 123 索引，来源后台暂停至重启；17:58 B 样本不作为自然周期证据。正常退出并启动签名包后，后台扫描已索引 B；随后 Sources 实际创建 C 样本 `AgentNaturalCycle-20261126-C`，界面显示成功和 6 项。18:01:29 只读索引 B=1、C=0。保留收藏及进程等待自然下一周期，尚未通过。

- 2026-11-26 副窗口收藏观察：Sources 中对真实 123 测试目录点收藏并保存时显示“仅主窗口允许管理扫描提交”，收藏未建立；改由主窗口同目录菜单收藏成功。源码中 `catalog_scan_begin` 有主窗口限制，副窗口收藏触发了扫描路径；尚未修复或回归，不影响主窗口后台索引测试。

- 2026-11-26 18:06:40：启动只读索引观察进程，初次检查 C 样本仍为 0；每 30 秒检查一次、最多两小时。运行句柄 25306，仅观察本地索引，不访问凭据或修改网盘；需要样本命中并排除手动读取后才能计自然增量通过。

- 2026-11-26 18:12 只读统计真实阿里来源现有 6,538 条索引，单个父目录直接子项前四分别为 665、600、582、541；另 31 个已索引目录没有子项快照，可能为空或尚未索引，不能推断存在足够条目。未读取内容、修改收藏或标记万级通过。

- 2026-11-26 阿里规模样本探索：误将索引 file_id 单独传入 App Agent，出现 JSON 解析失败及不可靠空结果，阿里索引仍 6,538 条；`alipan.ts` 要求完整 `{driveId,fileId}`，该次结果不计空目录或验收。错误已记录根 LESSONS，需用完整位置重试。

- 2026-11-26 副窗口收藏修复源码：新增带请求 ID 的主窗交接和结果回传，主窗核对来源与原始收藏状态、拒绝同目录并发；副窗超时提示状态未确认。失败回滚及交接回执定向 3 项测试、Vue 类型检查通过。当前运行包仍为旧版，未构建或实机验证；待自然周期结束后签名重建并以真实网盘复测。

- 收藏交接补充回归：通过请求处理链模拟副窗口收藏状态过期，主窗返回状态已变化且未执行切换；连同并发、失败回传和扫描失败回滚共 4 项通过，类型检查通过。尚未构建或真实 App 回归。

- 副窗口收藏修复更正：此前通用事件实现经权限复核发现其他窗口也可发送请求，无法证明来源；该实现及其测试已在打包前撤回，前述 4 项测试不再代表当前源码。原生主窗限制未变，副窗口真实问题仍待修复；误判已记录根 LESSONS。

- 2026-11-26 安全收藏交接重新实现：原生仅允许 Sources 创建请求，按随机一次性 ID 保存原始参数并通知主窗；仅主窗可领取一次及完成请求，拒绝相同目录并发，领取后超时保留范围防止重复切换。主窗核对来源和预期收藏状态再操作；Rust 编译与 2 项票据/窗口测试、前端 2 项交接测试及类型检查通过。尚未签名重建或真实 App 验证，不计修复通过。

- 收藏交接取消保护补充：原生请求等待被取消或超时时，未领取票据清理；已领取请求继续保留同目录占用直至主窗完成，避免结果未知时重复切换。Rust 定向 3 项通过，前端交接 2 项及类型检查通过；仅覆盖已有来源收藏切换，新建本地来源的后续扫描不在本次回归结论内。尚未打包、实机未通过。

- 2026-11-26 19:06：持续观察句柄 25306 仍在运行，真实 123 自然增量样本 C 本地索引匹配数仍为 0。队列源码仅在所有收藏目录遍历完成后等待一小时再重建整轮；目前不能证明已开始第二轮，存在大目录拖延其他收藏的周期更新风险。未手动读取该目录，增量验收继续待定。

- 2026-11-26 19:08：自然增量样本仍未命中。源码确认小收藏的下一轮依赖所有收藏完成整轮，已调整为每个收藏独立安排下轮，并防止重复子目录入队；新增大目录未完成时小目录再次扫描的定向测试，队列 5 项和 Vue 类型检查通过。当前运行包仍是旧版，真实自然周期尚未完成；新代码未打包和真实复测。

- 2026-11-26 19:09：旧包自然增量观察句柄仍运行，样本 C 仍为 0；包含按收藏独立周期调度及副窗口收藏交接修复的签名包开始构建，日志 `/tmp/agent-index-cycle-build-20261126.log`，进程句柄 53046。构建完成和实际重启、真实回归尚待确认。

- 2026-11-26：`/tmp/agent-index-cycle-build-20261126.log` 签名构建退出 0，已通过原生 Quit 退出旧进程并按开发包路径启动新包；真实 123 自然周期和副窗口收藏修复尚待实测。重启前旧包 C 样本截至 19:10 仍未命中，此次重启结束了旧包观察，不能将其记为通过。

- 2026-11-26 19:13：新包中从 Sources 对真实 123 的 `AgentCompletionProbe-20261125` 添加收藏，按钮切换为取消收藏；随后移除临时收藏，按钮恢复收藏，副窗口交接正向及恢复实测通过。新包首次扫描后原 C 样本已在索引，不能作为自然周期证据；19:13:13 在已有收藏目录实际新建 `AgentNaturalCycle-20261126-D`，创建成功，随后只读索引 D=0、C=1。保持现有临时收藏，等待新包自然更新，未通过 Agent 列举测试目录。

- 2026-11-26：用户确认 123 增量样本数量满足本次要求，不再为扩充规模新增测试文件。当前只读统计全来源 7,714 条，其中 123 为 821 条；已有真实检索证据保留，计划原文万级 <50ms 尚无对应证据，不将小规模结果冒充万级。自然增量 D 只读观察进程 56765 运行中，19:16 样本仍为 0。OpenList 123 Open 驱动也明确标注 `trashed` 筛选失效；未据此推断全盘回收站可安全列出。

- 2026-11-26：按用户明确要求，从计划完成标志及当前验收总表移除“一万条、低于 50 毫秒”性能门槛；历史记录保留当时事实。真实网盘索引、自然增量与检索仍继续验收。

- 2026-11-26：用户明确要求停止自然增量测试并标记通过，A13 按用户确认标记通过；此前真实网盘首次索引、递归与检索有实测证据，自然周期本身未完成实测，不将用户确认写成实测成功。观察进程已停止；测试用 `AgentCopySourceQA-20261126` 收藏已通过 Sources 移除，云端测试文件保留。

- 2026-11-26：用户决定将 123 回收站及实际断网恢复从阻塞项移除并标记可用；保留证据边界：123 回收站列表/恢复和实际断网恢复未通过真实实测，不能声称已实测成功。用户另授权本次临时开启本地 MCP 验证 Claude Code；完成后需轮换令牌并关闭服务。

- 2026-11-26：用户本次授权临时开启 MCP；Claude Code 通过本机 MCP 检索真实 123 索引 `CompletionProbe-011`，返回两项、4ms；随后向夸克 CloudQA 提交 L2 mkdir 方案 `plan_e79f32e7-89d5-4aec-89d0-5bf59b008ed4`，App 审批后 completed，回执 createdId `d5634a18930e43888cc3f1c03b3660fe`。立即 Undo 返回 AGENT_UNDO_STALE，未完成撤销；该测试目录可能仍在，需独立鲜读后排查，不能重复执行或计完整闭环通过。App 已轮换令牌并关闭 MCP、显示未监听，端口设置恢复 0，临时客户端配置已删除。

- 2026-11-26：通过 Sources 实际确认 `AgentClaudeMCPQA-20261126` 出现在夸克根目录，进入显示空文件夹；审批指定的 CloudQA 不包含该目录。原因是无句柄 mkdir 云端执行器忽略 targetScopeJson.parentId 并回退根目录。已修正范围回退并拒绝 MCP 参数与范围冲突，Agent 定向回归 100 项及 MCP 新增范围拒绝 1 项通过；签名包 `/tmp/agent-mcp-parent-build-20261126.log` 构建中，真实新包回归未完成。尝试通过文件页回收误落空目录时未获得确认结果，目录保留待鲜读，未重复提交。

- MCP 目标父目录修复包 `/tmp/agent-mcp-parent-build-20261126.log` 签名构建退出 0，已正常退出旧进程并实际启动；MCP 当前关闭。待当次授权重新开启后复测 Claude Code 提案、实际目标落盘及 Undo。

- 2026-11-26：用户授权开启修复包 MCP 后，Claude Code 提交 `plan_0747ab30-32b3-464a-8923-e5e6e61aa77a`，App 审批完成后实际在指定夸克 CloudQA 出现 `AgentClaudeMCPRetest-20261126`；安全 Undo 返回 undone，账本动作 reverted（夸克 trash ID `f1721ed55bcd477498742f0ee131bc5e`），重新进入同一目标目录确认名称消失。Claude Code 真实 MCP 查询、提案、正确落盘及 Undo 闭环通过。临时令牌已轮换，服务关闭，端口连接返回 61，端口设置恢复 0，临时配置已删除；旧包误建的根目录样本仍保留，先前回收结果未确认。

- 2026-11-26：用户明确决定第二家外部 BYOK 与失败回退不再测试并直接放行；保留该项未实测事实。Claude Code MCP 真实网盘闭环已通过；123 回收站恢复、实际断网恢复及 A13 自然周期按用户决定放行或确认通过。
