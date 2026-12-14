---
description: "Web GUI 的规格模式开关：输入区的控件，显示当前会话的 Spec Kit 技能是否放行，并负责开启或关闭；面向规格模式的用户与维护者。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-spec-mode

[English](README.md) | 中文

## 摘要

规格模式只在开启时放行项目的 GitHub Spec Kit `/speckit-*` 技能。本包把这个开关放进输入区工具行：一个始终可见的控件，显示该会话已记录的模式，按下时发送 `/spec on` 或 `/spec off`。在未挂载规格模式宿主插件的组合中它什么都不渲染；它也从不自行决定状态——宿主记录变更，会话投影再把状态报回来。在未安装 Spec Kit 的项目里开启，会通过命令结果显示官方安装步骤。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

把浏览器行与宿主插件 `@deepseek-ai/dsh-spec-mode` 一并挂载。开关随后出现在每个会话的输入区，默认关闭。

### 开关

控件是一个切换钮：按下状态表示该会话的规格模式已记录为开启。按下它会发送相反的 `/spec` 命令；标签、无障碍名称与提示都说明当前模式以及按下后会做什么。命令执行期间控件处于忙碌且禁用状态；失败时（宿主不可达，或该配置的宿主没有挂载 `/spec` 命令）会在开关下方显示一条本地化失败提示，而不会隐藏开关。

### 它不做什么

它不安装 Spec Kit、不改动项目文件，也不自行过滤任何技能：`speckit-*` 家族的隐藏与放行发生在技能注册表的读取路径，因此这个控件是该判定的开关，而不是判定的实现。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

本段说明开关从哪里取得状态、按下如何到达宿主；可观察行为已在[使用本包](#use-this-package)完整覆盖。

### 座位与注册

插件占用 `dsh-client-ui-conversation` 声明的 `conversation.input.right` 列表座位，位于紧凑工具行中、其他会话控件旁边，顺序为 30。注册通过 `ctx.slots.inject` 完成，因此只有在会话包声明该座位之后才出现，并在任一方拆卸时消失。

### 状态

组件从标准会话属性读取 `useProjection('spec')`。该值是宿主对会话日志折叠出的投影，因此重载、分叉或第二个标签页看到的都是同一个模式，组件不保存副本。值为缺失表示该组合未挂载规格模式宿主插件，组件此时不渲染任何内容。

### 转换

按下开关会用相反的斜杠命令调用注入的 `dispatch`。`dispatch` 通过客户端会话自身的命令通道执行它，因此这次按下会产生与手动输入相同的 `command/run`／`command/done` 事件对，状态变更由宿主上的 `/spec` 处理器负责。注入面把结果折叠为 `null`（已受理）或一条失败文本；组件把它显示为本地化失败状态，并把原始文本放进 title。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 注册、注入的 `dispatch`、`spec` 字典命名空间与节点半边空实现 |
| [`src/client/SpecModeControl.tsx`](src/client/SpecModeControl.tsx) | 基于投影视图的开关组件 |
| [`src/client/locales.ts`](src/client/locales.ts) | 全部产品语言的随附文案 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [规格模式宿主包](../../plan/spec-mode/README.zh.md)——本开关所驱动的已记录模式、`/spec` 命令与准入闸门。
- [计划模式](../../client/ui-plan/README.zh.md)——相邻的输入区模式控件，本包沿用其座位与文案约定。
- [技能注册表](../../skill/skill/README.zh.md)——隐藏与放行 `speckit-*` 家族的读取路径。

-----

<a id="model-experience"></a>
## 模型体验

None, as 这个开关只发送与手动输入相同的 `/spec` 命令，该模式对技能目录的影响由 `@deepseek-ai/dsh-spec-mode` 负责。

#### KV 缓存影响

按下开关不改变系统提示词，也不改变工具声明，因此不会使可复用前缀失效；下一次请求的目录消息是追加而非改写。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **缺少宿主插件时不显示**——挂了本浏览器行却没有挂 `@deepseek-ai/dsh-spec-mode` 的配置完全不显示该控件，而不是显示一个无法工作的开关。
- **没有待生效指示**——开关只报告已记录状态；按下后一直显示忙碌直到宿主命令落定，没有单独的「从下一步开始生效」提示。
- **没有自己的安装指引**——官方 Spec Kit 步骤以 `/spec on` 命令结果的形式出现在对话记录里；本控件不在输入区重复这些步骤。

### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

这个开关本可以像常见的乐观控件那样先翻转本地状态再等待投影。它没有这样做：投影是唯一权威，代价是每次按下多一次往返，换来的是两个标签页与回放会话不会互相矛盾。

</details>
