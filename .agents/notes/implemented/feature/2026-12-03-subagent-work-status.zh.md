# Agent Note: 子 Agent 工作状态与统一页头入口

Status: implemented

[English](2026-12-03-subagent-work-status.md) | 中文

## Problem

根会话的子智能体目录入口只在出现子会话后显示，Team 模式使用独立的页头按钮，成员状态是运行/未运行二值加一个完成标记。用户看不到显示实际运行数与配置上限的固定入口，排队、等待用户、失败、取消的成员也与空闲成员无法区分。

## Decision

- 普通委派与 Team 模式共用一个固定入口：`SubagentCatalogAction` 在根会话始终渲染，[ui-agent-team](../../../../packages/client/ui-agent-team/README.zh.md) 将协作室导航贡献到同一下拉的 `conversation.session.header.actions.subagent.footer` 插槽，不再使用独立页头操作。
- Host 提供 `subagent` 设置段时，触发器显示 `运行数/上限`；上限是经 `configForms` 读取的生效 `maxActiveSubagents`，该服务可选，没有设置段的部署保留总数文案。
- `subagentTiming` 投影以 `lastTurnOutcome`（state 版本 4）原文保留最近已结束轮次的 `turn/end` 原因类型，取代完成布尔值。原因映射可扩展，折叠保留无法识别的类型，由客户端映射：`error`/`blocked`/`max-tokens` → 失败，`aborted`/`interrupted` → 已取消，`completed` → 已完成，其余 → 未运行。
- 工作状态在 [ui-subagent](../../../../packages/client/ui-subagent/README.zh.md) 客户端由既有事实派生：实时待处理交互事实与持久 `userQuestions` 给出等待，无运行轮次时的 `inbox` 待处理输入给出排队，运行位仅优先于已结算状态。未新增宿主状态字段或会话事件；已配置但未启动的团队角色没有目录条目，绝不计为成员。

## Alternatives considered

**全局壳层入口。** 会话页头之外的固定入口需要跨会话聚合每个根的目录并新增壳层插槽；验收范围是会话页头，目录成员关系是按会话的投影数据，切回会话即可恢复状态，因此由既有页头位置承载固定入口。

**新增宿主状态字段或会话事件。** 排队、问题与轮次结果事实已经经 `inbox`、`userQuestions`、`subagentTiming` 投影和实时待处理交互事实到达客户端；专门的状态字段会重复这些事实，并为纯展示派生新增持久事件。

## Consequences

投影 wire 字段重命名对外部客户端插件可见；[升级指南](../../../../docs/upgrade-guide/v2.0.0/subagent-timing-outcome/guide.zh.md)给出替代读法。固定入口改变了所有根会话 Web 录制的页头 ARIA 输出，协作室按钮移入目录 footer，该 footer 保留 `dismissCatalog`，使需要导航离开的 footer 操作关闭所在菜单；受影响的驱动以 `Subagents: N total` 无障碍名称前缀选择入口。空白会话仍隐藏页头操作区，因此固定入口随首条对话内容出现。外部任务仍无工作状态，没有设置段时上限未知。
