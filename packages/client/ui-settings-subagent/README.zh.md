---
description: "dsh Web 客户端插件页上的子智能体设置页：subagent 命名空间的委派深度与并行容量，以及 subagent-model-selection-settings 里 Agent 可选的模型，同一页一次保存。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-subagent

[English](README.md) | 中文

## 概述

在侧栏打开 **Agent 团队**，或在插件页选择**子智能体**后打开 **Agent 团队**，即可设置委派可以多深、多宽，Agent 可以为子智能体选择哪些模型，以及可复用的团队角色和团队模板。页面把 Host 的两个命名空间 `subagent` 与 `subagent-model-selection-settings` 收在一次保存之下；Host 服务其中任一命名空间时页面就存在，并只显示被服务的部分。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

**运行限制**把**最大递归深度**和**子智能体并行数量上限**并排放置，窄屏时上下堆叠；每个标签旁的信息按钮展开它的规则——深度是一张两行示例表，容量是计数口径——填了不在范围内的整数会阻止保存并在字段下说明。深度让位于工具自己的上限；容量统计同一主 Agent 下所有层级存活的子智能体，主 Agent 不计入。

**模型选择**把权限开关和精确的适配器路由一起暂存。开启时至少要选一条路由；关闭会保留已选路由以备后用。Host 已存储但没有适配器公布的路由留在**已保存但当前不可用**分组里并且仍可移除；加载失败的提供方会被报告而不隐藏其他提供方，加载失败时提供**重试**。

**团队模板**将已有角色编入具备唯一名称的团队。可以手动创建，也可以添加开发与审查、规划/审核/执行，或主模型规划→单个子 Agent 执行→主模型验收示例。只有目录中恰好一条 Luna 6.0 路线公布 `low` 时才会自动预选；否则模板会保留待配置的 `low`，并阻止保存，直到选中公布 `low` 的模型。它不会改变主模型路线。角色改名会更新团队成员，删除角色会将其从各团队移除，每个团队保存时至少保留一个角色。

**团队角色**为每个角色设置唯一名称、职责提示词、可选模型及该模型支持的可选推理强度。模型选择器下方标明该角色的实际生效模型——它自己选定的路由，或继承父 Agent 模型的子智能体默认值；推理强度选择器下方标明实际生效强度，未指定角色强度时显示模型公布的默认强度。强度选择器只列出模型公布的强度 ID；模型一个强度都没公布时该控件置灰并说明原因。模型已不再支持的已保存强度仍会显示，但置灰并给出解释，替换或清除该强度之前无法保存。目录不再公布的路由同样保留显示、置灰并说明原因：提供方未加载或模型已移除；子 Agent 仍会按该路由启动并在失败时报错，该路由重新公布之前该角色不能选择推理强度。角色模型独立于任意的模型选择开关；不指定模型时使用子智能体默认值。角色编辑对下一次委派生效，选中的职责会写入子任务。

一次**保存**通过各自所属的两个命名空间写入所有部分，每次写入都以其草稿读取时的修订号作栅栏。两次写入相互独立：Host 拒绝的部分保留草稿并报告失败，另一部分照常落地；被更新的 Host 修订号超越的模型草稿会以冲突形式报告并要求放弃，而不是覆盖较新的路由。离开页面即丢弃所有草稿。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

宿主半侧是一个空的 `apply`，只为让本包占一条 Loader 行，客户端模块系统据此送出浏览器半侧。浏览器半侧通过 `ctx.configForms.get` 分别绑定两个命名空间：`SubagentLimitsCardController` 用 `ui-primitives` 的共享 `SettingsFormModel` 暂存运行限制，字段规格只接受不低于各自下限的安全整数；`SubagentModelSelectionCardController` 自己维护草稿，因为它的权限、路由、角色和团队要作为一次带修订栅栏的 `mutate` 保存，它把已存储的路由与 `remote.session.modelCatalog()` 合并，在 `llm/adapters-updated` 与 `settings/document-updated` 时重读目录，连接重置时丢弃草稿。`subagentCardFace` 把两者合成 `SubagentCard` 在共享 `SettingsForm` 里渲染的一个 face，保存时校验两部分并写入有改动的那些。页面通过 `ctx.configForms.whileServed` 监视两个命名空间，注册进 `main`、侧栏面板列表和插件页的 `plugins.item` slot。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-plugin-manager](../ui-plugin-manager/README.zh.md)——插件页以及本页注册进去的 `plugins.item` slot。
- [ui-settings](../ui-settings/README.zh.md)——本页依赖的设置 scope 与"命名空间被服务期间"的监视。
- [ui-primitives](../ui-primitives/README.zh.md)——运行限制部分渲染的设置表单模型与字段。
- [tool-subagent](../../subagent/tool-subagent/README.zh.md)——注册这两个命名空间的委派工具。

-----

<a id="model-experience"></a>
## 模型体验

无，本包是浏览器侧的设置界面，不注册任何模型面。

#### KV 缓存影响

无；本包既不组装也不发送提供方请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **目录只在三种信号下重读**——适配器变化、文档提交和重连；在这三者之外开始公布模型的提供方，要等下一次信号或点击**重试**才会出现。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

无。

</details>
