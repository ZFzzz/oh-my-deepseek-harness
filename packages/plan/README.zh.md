---
description: "plan 组的包映射：引导 agent（智能体）先探索和设计再执行的计划模式功能，供用户和维护者浏览该组。"
kind: "package-group"
---

# plan/：plan 协作状态

[English](README.md) | 中文

## 概述

`plan/` 组提供已记录的协作模式。计划模式让 agent 先探索和设计再执行，遵循部署写入的指令，并在执行前提交完成的计划供你批准；你用 `/plan` 进入和离开，批准计划，或让 agent 回去继续规划。规格模式是会话级开关，只在开启时放行项目的 GitHub Spec Kit `/speckit-*` 技能。两者都从会话日志折叠状态，因此恢复、分叉与重启都会保留。计划模式是引导而非限制：每个工具仍然可用，沙箱模式与审批提示等限制需另行配置。该组包含两个包：`plan-mode` 与 `spec-mode`。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

每个包提供一种完整的模式；计划模式的完整约定以子系统参考为准，各包自己的约定在其 README。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`plan-mode/`](plan-mode/README.zh.md) | 提供计划模式：`/plan` 进入和离开，部署写入的指令在规划期间引导 agent，`exit_plan_mode` 把完成的计划呈交你评审 | `ctx.planMode` |
| [`spec-mode/`](spec-mode/README.zh.md) | 提供规格模式：会话级开关，开启时放行项目的 GitHub Spec Kit `/speckit-*` 技能，缺失时报告官方安装步骤 | `ctx.specMode` |

-----

<a id="related-documentation"></a>
## 相关文档

先从子系统参考了解共享词汇，再阅读设计说明了解决策。

- [计划模式子系统参考](../../docs/subsystems/plan.zh.md)——计划模式如何工作、其配置与退出工具的行为。
- [plan 专用协作状态](plan-mode/README.zh.md)——计划模式背后的设计决策。
- [规格模式](spec-mode/README.zh.md)——会话级开关与准入闸门。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
