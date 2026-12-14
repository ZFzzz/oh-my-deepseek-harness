# agent-browser native provider

English | [中文](README.zh.md)

This provider mounts the pinned `agent-browser@0.45.0` CLI as an MCP process through the existing `browserUse` session seam. The platform executable comes from the package's pinned optional native dependency. It passes an installed browser executable to the CLI: configure `executablePath` or `DSH_BROWSER_EXECUTABLE_PATH` for Chrome, Chromium, or Edge, or let the provider detect stable system Chrome. If no executable exists, the provider stays unavailable and logs the required setting; it does not download Chrome for Testing.

The provider is included in the Web/Desktop host profile. It owns one managed Chrome per active Session and reserves the browser seam exclusively. MCP operations are owned by the Session resource and are stopped on Session teardown. Tool cancellation is forwarded by the existing MCP client. Package lifecycle scripts are denied; missing native CLI assets fail startup instead of triggering an unreviewed network fallback.

Upstream source: [vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser), Apache-2.0. Pinned CLI version: 0.45.0.
