---
description: "NQ 每日心跳：面向希望在 Host Schedule 服务上自动播种一条有界每日巡检提醒、并对超时未确认的日程投递发出有界告警的用户和维护者。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-heartbeat

[English](README.md) | 中文

## 概述

这个 NQ 包通过 Host Schedule 服务播种一条每日巡检任务。任务携带有界的只读中文巡检提示词，每次触发都投递到全新 Session，因此巡检与用户的对话并行运行。开启播种时，如果已存在同标题任务，启动时不会再次创建。包本身不注册任何工具或提示词段落。与播种开关独立的失败看门狗会扫描 Schedule 目录，把超时未确认的投递聚合成一条宿主日志告警，并可选推送到通知网关。

## 目录

- [使用这个包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用这个包

在 Schedule 服务之后挂载插件。NQ web 档位设置 `enabled: false`，并保留失败告警。开启播种后，任务出现在任务面板中，可以在那里暂停、编辑或删除。

### 最小配置

| 字段 | 默认值 | 含义 |
|---|---|---|
| `enabled` | `true` | 播种每日任务。`false` 停用并清理随产品提供的默认巡检 |
| `title` | `nousquest 每日巡检` | 任务标题，也是跨主机重启的幂等标记 |
| `time` | `09:00` | 本地墙钟时间，`HH:mm` 或 `HH:mm:ss` |
| `timeZone` | `Asia/Shanghai` | Schedule 接受的显式 IANA 时区 |
| `prompt` | 有界巡检文本 | 每次触发投递的指令 |
| `agentPreset` | 省略 | 每个巡检 Session 的档位；省略时使用默认档位 |
| `cwd` | 省略 | 每个巡检 Session 的项目目录；省略时使用 Host 目录 |

生成的[配置目录](../../../docs/config-catalog.zh.md)是全部接受字段及其 JSDoc 的详尽来源。

### 失败告警

即使 `enabled: false` 停止播种，看门狗仍然运行。每次扫描报告下一次触发已超时超过宽限期、且没有执行中或投递下限仍在未来的活动任务；一条聚合告警最多列出 `maxTasksPerAlert` 个任务并统计其余数量。每任务冷却限制重复告警，任务恢复后再次失败会立即告警。

| 字段 | 默认值 | 含义 |
|---|---|---|
| `failureAlerts.enabled` | `true` | 运行看门狗；`false` 只关闭失败告警，不影响播种 |
| `failureAlerts.scanIntervalMs` | `60000` | 目录扫描周期（毫秒）；至少 1000 |
| `failureAlerts.graceMs` | `300000` | 一次触发允许保持未确认的时长，超过即视为失败 |
| `failureAlerts.cooldownMs` | `21600000` | 同一持续失败任务两次告警的最小间隔 |
| `failureAlerts.maxTasksPerAlert` | `5` | 单条告警最多列出的任务数，1 到 50 |
| `failureAlerts.gateway.target` | 空 | 每条告警接收一个 JSON 通知的网关 URL；留空则只写宿主日志 |
| `failureAlerts.gateway.credentialsFile` | 空 | 存放 `{user, password}` 或 `{authorization}` 的 0600 JSON 文件路径 |
| `failureAlerts.gateway.headers` | `{}` | 额外请求头；显式 `authorization` 头优先于凭证文件 |

配置网关目标后，每条告警还会按 [nq-notify-me](../../bundle/nq-notify-me/README.zh.md) 的相同约定推送一条 JSON `{title, body, type}` 通知。凭证读取成功后会被缓存，直到网关返回 401 或 403 时重新读取一次并重试一次；裸 `authorization` 令牌按 bearer 令牌处理，自带 scheme 的值原样透传。网关失败只写日志，不会中断看门狗。

### 生命周期

- 日程为空时首次启动会创建一次任务，并等待持久化写入完成。
- 之后的启动找到已存储的标题就不再动作，因此重启不会重复创建。
- 在日程面板删除任务后，下次主机启动会重新播种。
- 重命名已存储的任务会保留改名后的任务，并在旁边播种配置的标题。
- 设置 `enabled: false` 会停止播种并删除仍符合出厂配置的巡检任务。已编辑或自定义的巡检可以在任务详情中删除。已有对话可以继续访问。

<a id="understand-the-implementation"></a>
## 理解实现

插件声明 `inject: ['schedule']`，并在异步 `apply` 中播种，因此激活只有在任务已存在或已创建后才完成。它先读取 `schedule.catalog()` 比较已存储标题，再以 `daily` 定时和 `new` 目标调用 `schedule.create`；持久化、计时器和投递都由 Schedule 服务负责。`HH:mm` 输入会归一化为 Schedule 域要求的 `HH:mm:ss` 写法，配置模式在激活前拒绝非法墙钟时间。

看门狗在 `apply` 中先于播种开关启动，存活于一个持有 unref 定时器的 `ctx.effect`。扫描读取 `schedule.catalog()`，过滤超时条目，清理已恢复或已过冷却的记录，并写一条 `ctx.logger.warn`；可选的网关 POST 沿用 dsh-notify-me 的投递约定，带 15 秒超时和 `redirect: 'error'`。宿主销毁时停止定时器并丢弃进行中的扫描。

-----

<a id="model-experience"></a>
## 模型体验

通过 Schedule 服务间接产生影响；该服务在每次触发时把播种的巡检提示词投递到全新 Session。

#### KV Cache 影响

播种器不在任何既有 Session 中注册工具或提示词段落，因此挂载它不会改变请求前缀；每次投递的巡检都启动自己的 Session，其前缀由所选档位决定。

## 已知限制与延期工作
<a id="known-limitations-and-deferred-work"></a>

- 巡检提示词是固定默认值；按项目定制巡检模板属于延期工作。
- 投递依赖 Schedule 服务和 Session 控制器；没有 Schedule 的纯 headless 组合无法挂载。
- 默认提示词的记忆与任务部分假设存在 NQ 记忆和任务包；缺少它们时这些部分会报告未找到内容。
- Schedule 只记录成功投递，因此看门狗通过持续超时且未确认的触发推断失败；投递失败本身只是 `schedule:` 的一条宿主日志警告。

<a id="dev-note"></a>
### 开发备注

真实组合测试在内存存储上启动 Schedule 测试夹具并使用假时钟；覆盖播种、重启幂等、删除后重播、禁用模式、配置透传、非法时间拒绝和改名任务行为。失败告警测试覆盖聚合、冷却与恢复、网关请求头与凭证轮换、凭证不可读、执行中与投递下限跳过、扫描重叠以及销毁行为。
