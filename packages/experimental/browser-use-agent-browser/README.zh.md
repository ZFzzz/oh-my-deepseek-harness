# agent-browser 原生 Provider

[English](README.md) | 中文

此 Provider 通过现有 `browserUse` Session 接口，将固定版本 `agent-browser@0.45.0` CLI 作为 MCP 进程挂载。平台可执行文件来自固定的可选原生依赖。Provider 会将已安装浏览器路径传给 CLI：可通过 `executablePath` 或 `DSH_BROWSER_EXECUTABLE_PATH` 指定 Chrome、Chromium 或 Edge，也可自动检测稳定版系统 Chrome。若找不到浏览器，Provider 会保持不可用并记录所需配置，不会下载 Chrome for Testing。

此 Provider 已加入 Web/Desktop Host profile。每个活动 Session 管理一个 Chrome 实例，并独占浏览器接口。MCP 操作由 Session 资源管理，Session 释放时停止。工具取消信号沿用现有 MCP client 处理。包生命周期脚本被禁止；缺少原生 CLI 文件时会在启动校验失败，不会尝试未经审查的网络回退。

上游：[vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser)，Apache-2.0。固定 CLI 版本：0.45.0。
