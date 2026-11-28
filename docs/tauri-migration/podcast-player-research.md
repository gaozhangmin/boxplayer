# 播客播放界面开源调研

2026-11-14；调研结论，尚未接入专属播客播放器。

当前真实 NPR RSS 的节目列表和 enclosure 播放已通过本机验证。但复用音乐粒子舞台会弱化节目标题、节目简介与章节信息，并把节目误标为网盘音乐。因此建议为播客提供内容优先的默认视图，音乐粒子舞台继续保留为音乐播放体验。

| 项目 | 技术和许可 | 复用判断 |
| --- | --- | --- |
| [Podlove UI](https://github.com/podlove/podlove-ui) | Vue、Vite、Redux；MIT | 优先评估组件复用。player 提供状态绑定和默认模板，components 提供无状态组件，page 为 RSS 提供常驻播放器与搜索。需要适配已有 Tauri 音频桥，不应启用第二套音频引擎。 |
| [Podverse Web](https://github.com/podverse/podverse-web) | React、Next.js；AGPL-3.0 | 适合作为节目、章节、文字稿与队列的交互参考。整体移植会引入另一套前端框架和服务依赖。 |
| [AntennaPod](https://github.com/AntennaPod/AntennaPod) | Android 原生；GPL-3.0 | 作为成熟播客产品的播放逻辑参考，不作为 Vue UI 的直接组件来源。 |

建议的 BoxPlayer 默认播客界面：封面、节目标题/频道、简介、章节或文字稿；底部常驻进度、播放/暂停、后退15秒/前进30秒、倍速、睡眠定时和待播队列；按单集保存续播进度。粒子效果可作为可选视图，不作为播客默认页。

本次仅调研，没有复制上述项目代码，没有更换现有播放引擎或修改 Electron main。
