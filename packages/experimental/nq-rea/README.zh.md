---
description: "NQ REA 集成：按需注册 rea-agents MCP 服务器，并内置 reverse-engineer-anything 技能。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-rea

[English](README.md) | 中文

## 概述

本宿主插件把 [REA](https://github.com/morluto/rea)（reverse-engineer-anything）以可选能力的方式接入 NQ。启用后，它通过技能注册表注册内置的上游技能，并向 MCP 管理器贡献一个 stdio 条目，用 `npx` 运行锁定版本的 `rea-agents` npm 发行版。插件默认关闭：在部署显式开启之前，没有技能、没有服务器、也没有下载。REA 属于双用途工具，仅用于对你拥有或已获授权检查的制品进行合法分析。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 与 `nq-headless` 束以 `enabled: false` 挂载本插件。把配置行改为启用即可：

```yaml
- insert:
    - id: nq-rea
      name: '@deepseek-ai/dsh-nq-rea'
      config:
        enabled: true
```

启用后，`reverse-engineer-anything` 技能出现在会话技能目录中，MCP 管理器注册 `rea` 服务器，agent 可以像调用其他 MCP 工具一样调用它的工具。首次启用使用时会通过 `npx -y rea-agents@<packageVersion> mcp` 下载锁定版本的发行版；静态 JavaScript/Electron 分析不需要原生引擎，更深入的 provider（例如 Ghidra 或 Hopper 桥接）由 REA 自身按需安装。

| 配置字段 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `false` | 注册技能与 MCP 服务器；false 时插件保持惰性。 |
| `packageVersion` | `6.9.0` | 命令启动的锁定 `rea-agents` npm 发行版。 |
| `command` | `npx` | 运行锁定发行版的可执行文件；也可以填绝对路径的包装脚本。 |
| `cwd` | 未设置 | 服务器子进程的工作目录。 |

请仅出于合法目的启用 REA：安全研究、事件分析、互操作、软件保存，以及调试你拥有或已获授权检查的软件。上游免责声明禁止绕过 DRM、制作外挂、未授权访问和复制受保护代码；获取授权并遵守当地法律始终是操作者的责任。

<a id="understand-the-implementation"></a>
## 实现说明

`src/index.ts` 用 `enabled` 同时门控两处注册。技能 provider 提供内置的 `assets/reverse-engineer-anything/` 副本（SKILL.md 正文加八份参考文档），并带目录型 `resourceBase`，因此相对参考链接在包内解析；上游 frontmatter 已移除，因为名称、描述、调用策略与技能版本元数据由 provider 自身供给。MCP 注册以响应式方式等待 `mcpManager`，因此没有它的组合仍能加载技能；服务器重名或条目非法会被记录并包容，不会让组合失败。`upstream/source.json` 记录上游发行版与 `verify-concrete-terms` 要求的六处已记录术语替换；`upstream/integrity.json` 用 sha256 锁定每个交付字节，测试会校验两者。

<a id="model-experience"></a>
## 模型体验

间接生效：`dsh-tool-skill` 渲染内置技能的目录条目与加载正文，MCP 管理器拥有 `rea` 服务器全部工具的 schema 与结果。

#### KV Cache 影响

关闭的插件不增加任何请求内容。启用后，技能目录条目与任何已加载正文会在其插入点改变 provider KV 前缀，注册服务器的工具 schema 会加入对外公布的工具列表。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 首次启用使用需要网络让 `npx` 下载锁定发行版；离线部署必须预装 `rea-agents` 并把 `command` 指向本地包装脚本。
- 技能文本锁定在上游 6.9.0 发行版（技能版本 62）；更新的上游能力需要有意识地刷新资产并更新完整性摘要。
- 不捆绑原生分析引擎；REA 按需下载或定位它们，部分 provider 与平台绑定。
- 包装器只注册一个固定服务器名（`rea`）；同名配置条目优先，包装器记录日志并退回到仅提供技能。

<a id="dev-note"></a>
### 开发备注

测试覆盖默认关闭、启用后的技能/MCP 注册往返、自定义 command/version/cwd 透传、管理器延迟挂载、处置、重名包容，以及内置资产的完整性清单。
