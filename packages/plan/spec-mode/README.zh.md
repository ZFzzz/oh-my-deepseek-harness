---
description: "规格模式的用户与维护者参考：每个会话独立的开关，开启后才放行项目里由 GitHub Spec Kit 安装的 /speckit-* 技能。"
kind: "package-reference"
---

# @deepseek-ai/dsh-spec-mode

[English](README.md) | 中文

## 摘要

规格模式是 [GitHub Spec Kit](https://github.com/github/spec-kit) 的 DeepSeek Harness 集成的会话级开关。开启时，项目自有的 `/speckit-*` 技能——也就是 `specify init <project> --integration dsh` 写入的 `.dsh/skills/speckit-<command>/SKILL.md`——进入会话技能目录、可经 `skill` 工具加载，并响应显式的 `/speckit-*` 输入行。关闭时（默认状态，本包出现之前记录的旧会话亦然）这三条路径都会拒绝同名技能，其他技能与普通聊天不受影响，项目文件也不会被改动。开关写入会话日志，因此恢复、分叉与重启都会保留它。项目尚未安装 Spec Kit 技能时，开启只会报告官方安装命令，不会代为执行。

### Grill-me 澄清流程

旁边的 **Grill-me** 开关按会话独立记录。`/grill on` 只启用围绕当前任务的澄清，不会弹出固定问卷。模型通过 `ask_user_question` 一次询问一个任务相关问题，每题给出 2–4 个选项；信息充分后调用 `grill_propose_consensus` 提交目标、用户、约束、验收条件与排除项。Host 会显示结构化摘要，只有用户明确选择“确认共识”才记录确认。修改、取消或改动提案都会保持未确认。执行层工具门控在确认前拦截普通工具，仅允许澄清与提案确认；新用户任务会清除旧摘要和确认状态，问答回复不会触发重置。Spec 与 Grill-me 同时开启时，确认前 Spec Kit 技能仍不可用。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

把插件与 `dsh-skill`、某个技能提供方（例如 `dsh-skill-filesystem`）以及面向模型的消费方 `dsh-tool-skill` 一并挂载。协作方随后可调用 `ctx.specMode` 或 `/spec` 命令；能力完备的界面会在输入区显示该开关。

### 何时选择它

当项目已经在用 Spec Kit，且希望 `/speckit-*` 技能在用户主动要求之前不进入目录时使用。它只调整这一个技能家族：不安装 Spec Kit、不改动项目，也不限制其他工具。

### 挂载与配置

插件不接受配置。它依赖 `ctx.skills` 与 `ctx.sessionProjections`；`/spec` 命令只在组合了命令注册表时出现，项目检查优先使用 `ctx.workingDirectory`，否则使用会话头中的目录。

```yaml
- name: '@deepseek-ai/dsh-spec-mode'
```

### 开关

`/spec on` 为当前会话开启规格模式，`/spec off` 关闭；裸 `/spec` 等同于开启。命令会报告最终落定的状态，因此重复执行是安全的。同样的两个转换也可通过 `ctx.specMode.set(agent, active)` 以编程方式完成，`ctx.specMode.get(agent)` 读取已记录的状态。

### 未初始化的项目

在没有 `.dsh/skills/speckit-*` 的项目里开启会报告官方安装步骤，且不会代为执行任何命令：

```text
Install the Spec Kit CLI: `uv tool install specify-cli`.
Initialize the project: `specify init <project> --integration dsh` — or, in an existing project, `specify integration install dsh`.
Spec Kit then writes `.dsh/skills/speckit-<command>/SKILL.md` in the project; Spec mode picks those skills up without a restart.
```

安装器写入技能目录后，下一次请求的技能目录就会包含它们；提供方自身的监视会让发现缓存失效。

### 关闭时被阻断的路径

| 路径 | 关闭 | 开启 |
|---|---|---|
| 会话技能目录 | 不出现 `speckit-*` 条目 | 与其他技能一起渲染 |
| `skill` 工具 | 报告技能未知或已不可用 | 加载正文 |
| 显式 `/speckit-*` 输入行 | 按普通文本处理 | 该步注入渲染后的正文 |

阻断位于技能注册表的读取路径，因此对技能目录的所有消费方生效——面向模型的目录与加载器、面向用户的技能命令、客户端列表——而不只是某个界面的渲染。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

本段说明本包背后的设计取舍，并指向实现它的代码；可观察行为已在[使用本包](#use-this-package)完整覆盖。

### 持久状态

本包只持久化一个 log-only 的整值事件 `spec/mode`，最后记录的值即为状态；没有该事件的会话折叠为关闭，老会话正是如此。开关立即追加事件，开放回合中亦然：下一步的目录组装会经投影读到新状态，而这次变更不会阻塞该回合。

### `/spec` 命令

命令子面仅在组合了命令注册表时激活，与 `dsh-plan-mode` 一致。它先拒绝 `on`、`off` 之外的参数而不触碰日志，随后追加转换，再读取当前项目的技能目录并报告三种结果之一：可用的 `speckit-*` 名称、未安装项目应执行的官方步骤，或提示无法确定项目目录并给出步骤。模式在该读取之前写入，因此本包安装的准入闸门此时已放行将要读取的名称。

### 准入闸门

激活时通过 `dsh-skill` 的 `ctx.skills.registerGate` 注册一条名为 `spec-mode` 的规则。注册表会在跨层合并之后、目录缓存之后，对每次列出、快照与加载的 skill 应用已注册的规则，因此判定随会话日志变化的规则无需使缓存失效，被拒绝的名称也永远到不了提供方读取正文那一步。规则放行 `speckit-*` 之外的所有名称；对该家族则要求存在一个已记录为开启的会话：没有查看作用域、或作用域不是活动 Agent 的查找无法解析模式，因而保持默认的关闭。

### 会话投影单元

本包在激活期间等待注册 `spec` 单元。`init` 为关闭；`apply` 在 `spec/mode` 上替换状态；`view` 提供 `{ active }`。分叉与重启路径除这次折叠外无需额外处理，因此恢复或分叉的会话读到的就是自己记录的值。激活完成前经 `ctx.specMode` 读取会显式失败，而不是报告为关闭。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口：`spec/mode` 事件、`spec` 投影、`ctx.specMode` 服务、`/spec` 命令与准入闸门 |
| [`src/types.ts`](src/types.ts) | `spec` 投影键声明与其线上值 |
| [`src/client.ts`](src/client.ts) | 客户端命名空间的类型出口再导出 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [计划模式](../plan-mode/README.zh.md)——本包沿用其事件与投影模式的已记录协作模式。
- [技能注册表](../../skill/skill/README.zh.md)——准入闸门扩展点及其读取路径约定。
- [tool-skill](../../skill/tool-skill/README.zh.md)——本包所约束的会话目录、`skill` 工具与显式调用路径。
- [GitHub Spec Kit](https://github.com/github/spec-kit)——上游工具、其 `dsh` 集成与 `/speckit-*` 命令家族。

-----

<a id="model-experience"></a>
## 模型体验

### 开关关闭时的会话技能目录

#### 模型看到什么

`dsh-tool-skill` 目录不出现项目的任何 `speckit-*` 技能，等同于这些技能目录不存在；`skill` 工具对该名称回答为未知，显式的 `/speckit-*` 输入行以普通用户文本到达模型。其他目录条目不变。

#### Token 影响

无直接影响：省略的条目与缺失的正文不耗 token。开启开关会加入项目的目录行，并在模型加载正文时付费。

#### KV 缓存影响

目录消息发布在可复用请求前缀之外，因此开关切换不会使缓存历史失效；每次转换只追加替换用的目录，而不改写既有 token。

### 开关开启时的会话技能目录

#### 模型看到什么

目录把项目的 `speckit-*` 技能与其他技能并列，加载的正文经标准 `<skill_content>` 包装到达；显式的 `/speckit-<command>` 输入行会把该正文作为该步的指令注入。

#### Token 影响

每条目录条目按其描述长度计费；每次加载或显式调用的技能都把正文加入对话。

#### KV 缓存影响

仅追加增长：替换目录与注入的正文都追加在可复用前缀之后。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- **按名称而非来源划定家族**——闸门掌管所有 `speckit-*` 名称，无论由哪个提供方或目录给出，因此带此前缀的用户级或内置技能同样被隐藏。想改用别的家族需要自己的闸门。
- **冷会话读作关闭**——解析到预设作用域而非活动 Agent 的目录读取看不到已记录的模式，因此那里的 `speckit-*` 名称保持隐藏；活动会话总能读到自己的值。
- **开关的展示属于客户端**——本包提供 `spec` 投影与 `/spec` 命令；输入区控件、其本地化文案与任何待生效提示由渲染它的客户端插件负责。
- **项目检查只在开启时执行**——开关已开启时新增的技能目录会经提供方监视或下一次发现出现；提示文本不会重新渲染。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本包沿用 `dsh-plan-mode` 的持久状态模式，但不带其待生效机制：规格模式不改变提示词段落，因此没有需要延后的请求组装，开关可以从命令处理器直接追加。计划模式开发备注中提出的共享接缝问题仍然开放；本包只增添了第二个具体的协作模式，并未抽取通用注册表。

</details>
