---
description: "基于 dsh-base 和 dsh-web-app 的 NQ Web 组合层，带分层持久记忆、记忆中心面板、提示缓存诊断、全局会话搜索、跟随对话的自动标题与用量统计视图。"
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nq-web`

[English](README.md) | 中文

## 概述

`nq-web` 在随附 Web 组合上扩展 NQ 分层持久记忆、记忆中心面板与提示缓存诊断。它保留浏览器界面、基础工具、会话、权限和模型选择，同时通过 DSH 存储域提供短期、长期和跨渠道召回，提供一个用于查看和修正这些记录的侧边栏页面，并按会话统计缓存命中。它还挂载全局会话搜索、跟随对话的自动标题、用量统计视图，以及带日程失败告警的每日心跳。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

运行 `dsh --profile nq-web` 即可打开带 NQ 能力层的 Web 界面。该 profile 依次叠加 `dsh-base`、`dsh-web-app`、本组合包，以及 NQ 上下文、通知、回退与启动系列组合包；默认 `web` profile 挂载同样的层，因此桌面应用同样获得。后续 profile patch 可以按 id 覆盖已插入的行。

浏览器打开后直接进入工作台。供应商凭据可在模型设置中配置。

### 已挂载的能力

| 行 id | 能力 | 说明 |
|---|---|---|
| `optional-session-search` | 全局会话搜索 | 五个只读工具，惰性内存全文索引在首次搜索时打开 |
| `optional-session-title-all-prompts` | 自动标题 | 每条新的人类消息后刷新标题；继承当前会话的模型路由 |
| `ui-stats` | 用量统计 | 会话侧栏「统计」页，数据来自 `dsh-web-app` 的 `session-stats` 投影与 `dsh-base` 的 `token-meter` |
| `nq-heartbeat` | 日程失败告警 | 默认每日巡检已停用，`failureAlerts` 监视超时未确认的投递 |
| `nq-bundled-skills` | 随包技能 | 在默认和无限模式中加载 agent-preset 技能目录，包括 diagram-design |

在「标准模式」可以直接询问念启如何配置模型、连接 Chrome 或排查压缩失败。当前会话选择的模型使用内置 `nousquest-help` 技能回答。也可以在输入框以 `/nousquest-help` 开头，接着输入问题。

要绘图，选择「标准模式」，在对话输入框以 `/diagram-design` 开头，接着输入绘图任务。该技能由对话输入框触发，没有对应的终端可执行程序。

搜索与标题行复用可选 bundle 的行 id，因此在插件管理器启用同名可选 bundle 时按 id 合并而不会重复挂载。要关闭某个默认挂载，在 profile patch 中用 `disabled: true` 覆盖对应行 id。心跳失败告警在 `failureAlerts.gateway.target` 填入通知网关之前只写宿主日志；网关与凭证约定见[心跳参考](../../schedule/nq-heartbeat/README.zh.md)。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

组合包 patch 以 `defaultChannel: web` 插入 `@deepseek-ai/dsh-nq-memory`，插入 `@deepseek-ai/dsh-nq-cache-guard`、文档工作台与技能商店及其浏览器面板、会话搜索分组、all-prompts 标题提供者、用量统计面板，以及带失败告警的每日心跳；`session-title-llm` 条目被停用，由 all-prompts 提供者接管标题。记忆中心只在当前 Peer 有权读取 `nqMemory/list` Remote 时挂载主面板与侧边栏入口；每次调用的属主分区都由 Host 盖章。默认采用项目召回，优先注入置顶偏好，再按本轮问题召回同项目的相关记录。缓存守卫只观察组装与用量而不修改它们，并提供只读的 `cache_report` 工具。

### 源码索引

| 文件 | 作用 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | NQ Web 能力插入层与 NQ 默认值 |
| [`src/index.ts`](src/index.ts) | 组合包入口 |
| [`tests/nq-web.spec.ts`](tests/nq-web.spec.ts) | 插入 patch、组合树、档位与模板顺序检查 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Web 应用组合包](../web-app/README.zh.md)——本 profile 继承的浏览器界面、传输层和客户端清单。
- [基础组合包](../base/README.zh.md)——共享工具、模型访问、持久化与安全默认值。
- [NQ 记忆](../../memory/nq-memory/README.zh.md)——此处挂载的分层记忆存储。
- [NQ 缓存守卫](../../session/nq-cache-guard/README.zh.md)——此处挂载的按会话缓存诊断。
- [记忆中心](../../client/ui-memory-center/README.zh.md)——用于查看和修正持久记忆的浏览器面板。
- [会话搜索](../../experimental/session-search/README.zh.md)——本 profile 挂载其行 id 的全局搜索 bundle。
- [All-prompts 标题](../../experimental/session-title-all-prompts-llm/README.zh.md)——跟随对话的标题提供者。
- [用量统计](../../experimental/client-ui-stats/README.zh.md)——此处挂载的「统计」页。
- [NQ 心跳](../../schedule/nq-heartbeat/README.zh.md)——每日巡检任务与失败告警看门狗。

-----

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- 工作台、任务中心和产物面板尚未包含在本组合包中。
- 尚未实现按工作区分区的记忆；记录按所有者和作用域分区。
- 快照冻结只覆盖一个会话。恢复的会话会重新渲染快照，而不是复用上一次的渲染结果。
- 未挂载 Live share：分享服务器是外部部署，其属主身份必须与该部署匹配；且共享的 PTC `run_code` 程序仍按属主的常设文件策略运行，不受分享工作区上限约束，因此可选 bundle 仍只在插件管理器中面向可信部署提供。

-----

<a id="dev-note"></a>
## 开发备注

聚焦测试断言 patch 内容、在 base 与 web-app 层之上应用 patch 后的组合条目树、nq-standard 档位声明与注册表解析，以及 profile 模板顺序。更广的组合检查属于 Web 应用测试套件。

<details>
<summary>维护者上下文——点击展开</summary>

记忆行采用插入而不是覆盖，因为 `dsh-base` 不挂载 NQ 记忆。渠道来源是写入时的标签；检索按所有者限定，与 headless profile 保持一致。

</details>
