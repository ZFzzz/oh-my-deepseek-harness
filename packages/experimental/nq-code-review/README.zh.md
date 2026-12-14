---
description: "NQ 代码评审：冻结本地变更集，运行内置 open-code-review CLI，用 head 源码校验每条问题，执行配置的检查，并生成持久化的 Markdown 与 JSON 报告。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-code-review

[English](README.md) | 中文

## 概述

本 Host 插件把 Alibaba open-code-review CLI（`ocr`）封装为 `ctx.nqCodeReview` 能力。一次运行冻结一个本地变更集，向 CLI 索取候选问题，用 head 源码校验每个候选，执行配置的检查，并持久化一份经过证据校验的报告。CLI 是 Apache-2.0 上游软件，本包仅以子进程方式调用，不复制任何上游代码。模型凭证只传给子进程，不会进入 argv、报告或持久化存储。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

本实验插件可在仓库中用于开发。挂载插件的开发配置需要 `ocr` 可执行文件。程序运行时读取当前 Agent 选中的模型端点和凭证。原生 Anthropic 路由使用 Messages，其余已配置路由使用 OpenAI 兼容模式。在加载行设置 `enabled: false` 可关闭插件注册。

| 配置项 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 为 false 时插件惰性挂载。 |
| `executable` | `'ocr'` | CLI 可执行文件名或绝对路径。 |
| `timeoutMs` | `900000` | 单次评审的墙钟上限，1000–3600000 毫秒。 |
| `graceMs` | `5000` | 终止宽限期，100–60000 毫秒。 |
| `maxOutputBytes` | `33554432` | 每个输出流的捕获字节上限，1–256 MiB。 |
| `concurrency` | `8` | 传给 CLI 的并行评审 worker 数，1–64。 |
| `taskTimeoutMinutes` | `15` | CLI 单任务超时（`--timeout`），1–120 分钟。 |
| `maxTokensBudget` | `0` | CLI token 预算（> 0 时传 `--max-tokens-budget`）；0 表示不限。 |
| `maxConcurrentReviews` | `1` | 同时运行评审的全局上限，1–8。 |
| `dataRoot` | `<dshHome>/code-review/runs` | 持久化运行目录；每次运行一个子目录，保存报告与 diff。 |
| `defaultBackground` | 未设置 | 请求未携带背景时使用的评审背景上下文。 |
| `checks` | `[]` | 评审后执行的检查；每项为 `{ name, command }`，command 是字面 argv 数组。 |
| `checkTimeoutMs` | `300000` | 单条检查命令的墙钟上限，1000–3600000 毫秒。 |

一次评审可选择省略 target（工作区对 `HEAD`）、单个 `commit`，或 `from`/`to` 区间；省略 `to` 时从基线评审到工作区。旧版顶层 `commit`/`from`/`to` 字段会映射到同一个 target。代码托管平台 URL 目前返回 `provider-unavailable`，因为本版本没有内部平台 Provider。

<a id="understand-the-implementation"></a>
## 实现说明

每次运行经过四个阶段：`resolving-target`、`reviewing`、`verifying`、`reporting`。目标解析通过窄 argv 接缝执行字面 Git 命令：`git rev-parse`、`git diff --no-ext-diff --unified=3`、`git diff --name-status --find-renames` 与 `git status --porcelain`。运行会冻结 `baseCommit`、`headCommit`、统一 diff、diff 的 SHA-256，以及排序后的逐文件摘要。工作区评审会从 porcelain 输出合并未跟踪路径；提交与已提交区间评审通过 `git show <head>:<path>` 读取 head 源码。

评审后端保留既有 `ocr review --repo <workspacePath> --format json --audience agent` 调用，并附加范围、背景、并发、超时与 token 预算参数。信封解析仍然防御式处理：未知类别与严重度保留原始值等待校验，每个文本字段限制 20000 字符，最多保留 500 条问题。解析器完全丢弃 CLI 的 `thinking` 字段。

随后进入证据校验。路径不在冻结变更集、head 源码无法读取、或行号超出 `1..lineCount` 的问题会被丢弃并记录 gap。评审给出 `existing_code` 时，其非空规范化行必须出现在 head 源码中报告范围前后 ±5 行的窗口内；匹配则标记为 `confirmed`，否则丢弃并记录 `evidence-not-found`。没有摘录的问题保持 `plausible`。标题取第一句，影响与触发条件取 `影响`/`Impact`、`触发`/`Trigger` 标注段；缺少标注会把已确认问题降为 `plausible`，而不是凭空制造确定性。问题按 `sha256(path|startLine|endLine|category|normalized title)` 去重，并按严重度、路径、行号排序。

配置的检查在评审之后执行，使用字面 argv、工作区作为 cwd、有界死线和有界输出尾部。`checks` 为空时记录 `checks-not-run` gap。评审与校验之后会重新解析目标；`headCommit` 或 `diffSha256` 变化时保留报告但标记 stale，判定为 `insufficient-evidence`，并加入 `target-changed` gap。判定规则固定为：已确认 blocker → `block`；已确认 high 或 medium → `needs-changes`；检查失败 → `needs-changes`；只有 plausible 问题 → `no-confirmed-issue`；既无问题也未执行检查 → `insufficient-evidence`。

每条已结算运行持久化到 `resolveDshHome()/code-review/runs/<runId>/`，包含 `meta.json`、`report.json`、`report.md` 与 `diff.patch`。写入先落临时文件再 rename；写入失败以 `report-write-failed` 暴露。挂载时按 `startedAt` 加载最新 20 条并删除更旧目录，因此 Host 重启后历史仍在；上一个进程遗留的 `running` 运行会以 `cancelled` 载入。能力限制单工作区单活跃运行，并执行全局 `maxConcurrentReviews`。`cancel` 会中止评审与正在运行的检查；卸载会中止所有运行并等待结算。

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

[插件源码](src/index.ts)定义了两个工具：`code_review_start`（已注册工作区路径，加工作区对 HEAD、单提交或 from/to 区间选择；URL 会返回 `provider-unavailable`）和 `code_review_status`（单个 `runId`）。status 返回状态、阶段、判定、最多 50 条带证据校验状态的问题、最多 20 条检查、最多 20 条 gap，以及省略计数。

#### Token 影响

status 渲染最多列出 50 条问题（每条一行），逐字段截断自由文本，并对多余检查与 gap 只给计数，评审输出不会淹没上下文；评审面板与导出报告保留完整列表。

#### KV Cache 影响

两个工具在挂载时一次性注册，描述与会话状态无关，请求前缀跨轮保持稳定。

## 已知限制与后续工作

- 目前没有内部代码托管平台 Provider：评审 URL 返回 `provider-unavailable`，仅支持本地工作区。
- `ocr` 仍是唯一评审后端；多 Reviewer 规划与独立 Verifier 不在本版本范围内。
- 报告是只读的：插件不修改代码、不发布评论、不请求变更。
- 进度基于轮询；CLI 不产生流式事件，运行中的评审只显示阶段。
- 桌面包必须包含目标平台的审查程序；缺失可选平台包时会报告安装错误。
- 每次运行的问题有界（校验前 500 条、每字段 20000 字符）；超大评审被截断而非分页。

<a id="dev-note"></a>
### 开发备注

聚焦测试覆盖：通过假 Git 接缝解析工作区、提交与区间目标；head 源码读取；证据确认与拒绝；严重度与类别映射；去重与判定；检查；stale 检测；类型化失败；取消；持久化重载与淘汰；报告导出；以及插件挂载及其 Remote 与工具。测试不会启动真实 git 或 ocr。
