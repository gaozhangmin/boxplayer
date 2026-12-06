# BoxPlayer Tauri

- 桌面维护入口是 `main` 的 `tauri-app/`。Electron 只供历史追溯。浏览器预览与原生运行分别记录，保留独立开发数据。
- 按[子系统契约](docs/subsystems/README.md)追踪对应实现。保留并行改动、账号和数据，依本轮授权验证与交付。
- 面向用户的改动及纯内部提交均按[发布说明](docs/subsystems/releases.md#跨会话发布说明)写 `Release-Note`。
- 只提交本轮授权改动。按用户指定分支交付，默认在原检出整合、推送并核对远端 main。
- AI 每次犯错（含重复）修正后记入工作区根 `LESSONS.md`，写日期、事实、原因、修正、预防和证据。独立检出先用本仓库。
