---
description: "基于 dsh-base 和 dsh-headless 的 NQ headless 定制层，带分层持久记忆、提示缓存诊断、全局会话搜索、跟随对话的自动标题与 session-stats 宿主投影。"
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nq-headless`

[English](README.md) | 中文

## 概述

`nq-headless` 在随附 headless 组合上扩展 NQ 分层持久记忆与提示缓存诊断。它保留模型连接、基础工具、会话、权限和一次性 runner 行为，同时通过 DSH 存储域添加短期、长期和跨渠道召回，并按会话统计缓存命中。它还挂载全局会话搜索、跟随对话的自动标题与 session-stats 投影的宿主部分；语音输入、「统计」页等纯浏览器界面只进 `nq-web`。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

运行 `dsh --profile nq-headless "<task>"`，即可使用现有 headless 运行时、NQ 记忆和缓存诊断。后续需要调整本地行为时，可修改本 bundle patch，或添加按 id 覆盖已插入行的 profile patch。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

profile 模板按顺序叠加 `dsh-base`、`dsh-headless` 和本 bundle。bundle patch 使用本地默认值插入 `@deepseek-ai/dsh-nq-memory`，插入 `@deepseek-ai/dsh-nq-cache-guard`、文档工作台与技能商店、带惰性内存全文索引和五个只读查询工具的 `optional-session-search` 分组、继承当前会话模型路由的 `optional-session-title-all-prompts` 提供者，以及供 API/SDK 读取的 `session-stats` 投影；`session-title-llm` 条目被停用，由 all-prompts 提供者接管标题。搜索与标题行复用可选 bundle 的行 id，启用同名可选 bundle 时按 id 合并而不会重复挂载。这使插入点保持明确，聚焦测试也能检查 profile 组合。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | NQ 记忆、缓存守卫与宿主能力插入层 |
| [`src/index.ts`](src/index.ts) | Bundle 包入口 |
| [`tests/nq-headless.spec.ts`](tests/nq-headless.spec.ts) | 插入 patch、组合树与模板检查 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Headless 组合包](../headless/README.zh.md)——本 profile 继承的一次性 runner 和启动选项。
- [Base 组合包](../base/README.zh.md)——共享工具、模型访问、持久化与安全默认值。
- [NQ 记忆](../../memory/nq-memory/README.zh.md)——此处挂载的分层记忆存储。
- [NQ 缓存守卫](../../session/nq-cache-guard/README.zh.md)——此处挂载的按会话缓存诊断。
- [会话搜索](../../experimental/session-search/README.zh.md)——本 profile 挂载其行 id 的全局搜索 bundle。
- [All-prompts 标题](../../experimental/session-title-all-prompts-llm/README.zh.md)——跟随对话的标题提供者。
- [Session stats](../../session/session-stats/README.zh.md)——此处挂载的宿主投影。

-----

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延期工作

- **记忆身份当前是部署本地身份**——默认所有者是 `local`；认证多用户和渠道 ACL 映射仍需延期实现。
- **尚无人设或编辑策略**——LSP、补丁专用策略和 persona 变更继续推迟，直到有明确工作流收益。
- **没有浏览器界面**——语音输入、「统计」页等 UI 行只挂载在 `nq-web`；本 profile 只保留宿主侧能力。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

聚焦测试断言插入 patch、在 base 与 headless 层之上的组合条目树，以及 profile 模板顺序。

</details>
