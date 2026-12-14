# agent-desktop 原生 Provider

[English](README.md) | 中文

此 Provider 从打包的 npm 依赖启动固定版本 `agent-desktop@1.4.0` MCP CLI，并在运行期间独占共享的 `computerUse` 接口。MCP 调用使用共享超时、取消和资源清理路径。CLI 提供 `desktop_status` 和 `desktop_permissions` 工具，可在操作前检查系统支持情况和授权状态。

在 macOS 上，需要在“系统设置”中为打包后的 Nous Quest Host 授予“辅助功能”权限。授权边界由操作系统控制；CLI 会报告缺少的授权，不会切换到其他输入途径。Linux 和 Windows 的支持范围取决于各自的平台 API 和界面。

上游：[vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop)，Apache-2.0。固定 CLI 版本：1.4.0。npm 包包含受支持的 macOS arm64/x64、Linux arm64/x64 及 Windows arm64/x64 二进制。工作区安装策略会阻止其 postinstall 回退脚本。
