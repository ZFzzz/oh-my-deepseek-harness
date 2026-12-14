# agent-desktop native provider

English | [中文](README.zh.md)

This provider launches the pinned `agent-desktop@1.4.0` MCP CLI from the packaged npm dependency and reserves the shared `computerUse` seam for its lifetime. MCP calls use the shared timeout, cancellation, and teardown path. The CLI exposes `desktop_status` and `desktop_permissions` so the model can inspect support and authorization before acting.

On macOS, Accessibility permission must be granted to the packaged Nous Quest host in System Settings. The OS remains the authorization boundary; a missing grant is reported by the CLI and does not trigger an alternate input path. Linux and Windows support varies by platform API and surface.

Upstream source: [vercel-labs/agent-desktop](https://github.com/vercel-labs/agent-desktop), Apache-2.0. Pinned CLI version: 1.4.0. Its npm package contains the supported macOS arm64/x64, Linux arm64/x64 and Windows arm64/x64 binaries. Its postinstall fallback is blocked by workspace install policy.
