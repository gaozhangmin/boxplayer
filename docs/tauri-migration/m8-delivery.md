# M8 开发交付记录

日期：2026-11-15。checkout：boxplayer-tauri，分支：codex/dev-tauri。完成本轮实现、自动回归及macOS开发包检查，停在M9前；不表示真实模型、真实转存或各平台发布验收通过。

## 最终范围

- 普通全局搜索保留原Vue页面，补Google/Dropbox/OneDrive搜索、阿里搜索排序与分页；部分失败在结果区显示状态/重试，保留成功结果，取消后不接收迟到结果或错误。
- CC Switch供应商目录和Rust网关适配，Vue重写添加/模型管理页面；显示内置、已添加、当前模型，用户显式切换，凭据保存在原生隔离存储。删除账号登录分类。
- 文档AI、本地解析、内容版本索引、原文引用、深读事务，以及Reedy章节CFI、SQLite/FTS/向量混合检索、已读范围、技能/记忆/指标与取消链路。
- PDF工具使用原双栏Vue界面和受限OpenDataLoader程序调用；缺少系统程序时明确提示，不提供CLI安装入口或任意执行器。
- 指定 `/Users/yunqi/mediary-scout/packages/workflow/src` 的当前104份生产源码为获取引擎权威源；宿主绑定原生账号、模型、存储、巡检、通知、恢复和完成后扫描。
- 遵从用户后续修正：旧Electron网盘Agent不迁移，后续新版重设计；媒体获取不恢复主侧栏独立入口。不新增AI工作台。

## 自动验证

| 检查 | 结果与证据 |
| --- | --- |
| 全量前端 | 313文件通过、2文件跳过；2694项通过、7项跳过。`/tmp/m8-final-clean-ui-tests.log`。跳过的是M7真实图书6项、真实播客1项，不计通过 |
| 当前原生模块 | Reedy DB6、Reedy桥2、深读2、PDF9、获取通知3、模型网关11、Cloud4、Vercel5、vault7、官方PDF转换1，共50项通过。首次Vercel原始HTTP头大小写断言2失败已修正，仅改测试解析，不改业务请求头转发 |
| 原生详细日志 | `/tmp/m8-final-native-contract-tests.log`（含首次失败）、`/tmp/m8-final-vercel-contract-tests.log`（5项复验通过）、`/tmp/m8-final-native-remaining-tests.log`（vault7+官方PDF1通过） |
| 指定引擎 | live104份来源校验通过；指定原测试243项、宿主35项既有日志已核对。新增engine巡检/重开回归所在文件3项通过，宿主类型检查通过。日志见逐项审计，数量不相加冒充无重复测试数 |
| 来源保真 | mediary-scout104、CC Switch174、文档14/3原template/原SQL、Reedy15/原SQL来源校验通过 |

## macOS开发包

构建记录：`/tmp/m8-search-feedback-final-native-build.log`。325.25MiB开发签名包；系统证书环境下 `codesign --verify --deep --strict` 返回0。包路径：`tauri-app/src-tauri/target/debug/bundle/macos/BoxPlayer Dev.app`。

已观察旧实例菜单正常退出且isRunning=false，再从上述明确路径启动；主进程和boxplayer-host均在该bundle内运行。原关键词gg真实搜索返回26条阿里结果，无400/顶部长条错误/假无结果。侧栏无媒体获取分组，搜索页无旧网盘Agent标签。

模型配置实屏确认独立导航、当前/内置/已添加分区、未登录Pro门槛、104预设且无账号登录类；供应商浅/深色页面均检查，最终恢复原浅色。文档/PDF原生菜单、Pro边界、画布及缺程序提示的实屏记录见逐项审计。未改变账号、保存虚构模型或密钥、创建实际获取任务。

本轮末尾只修改原生HTTP测试的头名匹配及新增巡检测试，没有改变包中业务实现；不为纯测试/文档变更重复替换用户运行实例。

开发包可执行文件SHA256：

- 主程序：`f224d260c86a903ce0664bb136a78b8f91c6e8ac3c987d2914d6e0f004bfe817`
- 获取宿主：`1c8536de0604db0dd33d4aa74c43e1b61664f2a498ce1d1c1e03260f64c10a45`

## 保留的延期验收与限制

- 按原授权后置：真实供应商保存/切换/模型调用；文档及书籍真实模型问答/引用跳转/停止；真实转存、字幕落盘和账号端到端。这些未标通过。
- 普通搜索只实测原关键词成功路径，不称所有提供商、跨盘分页和错误路径均已真实验证。部分失败/重试/取消由实际Vue与协议回归覆盖，未人为破坏用户网络/账号制造失败。
- 官方OpenDataLoader使用已核验的本地官方JAR通过同一Rust runner/collector转换公共fixture；用户系统未安装程序，WebView到系统程序的成功实屏未做。系统缺依赖分支已实屏核验。
- 巡检时点/数据库重开由合成时钟和临时SQLite验证；未使用户Mac实际睡眠/唤醒，不宣称应用退出、关机后仍能自动运行。系统通知实际投递未人为触发。
- 全媒体来源校验仍有并行音乐工作导致的source/target漂移，保持原样、不批量刷新哈希；M8自身来源校验通过，不把全媒体校验写成通过。
- 未提交、推送、发布；Electron只读，未构建Apple/Android，Windows/Linux运行验收留M9，不自动开始。

逐项实现/自动/实屏/延期矩阵见 [验收审计](m8-acceptance-audit.md)，历史过程见 [当前状态](m8-current-status.md)。
