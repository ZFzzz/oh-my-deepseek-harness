---
description: "Web UI 的代码评审主面板：审查已注册工作区的变更集，并查看包含结论、问题、检查、未覆盖范围与 Markdown/JSON 导出的证据化报告。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-code-review

[English](README.md) | 中文

## 概述

代码评审页是从侧边栏打开的全局主面板：在已注册工作区的变更集上运行 Host 的证据化审查，并展示固定的报告，包括结论、问题、检查、未覆盖范围与 Markdown/JSON 导出。所有调用都经过 Host 的 `nqCodeReview` Remote，由 Host 对照自身注册表校验工作区路径；浏览器只能在已注册工作区中选择。面板与侧边栏条目仅在当前 Peer 可读 `nqCodeReview/workspaces` 时一同挂载。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

开发用 Web 配置可同时挂载本实验面板和 `nq-code-review`。当前 Peer 有访问权限时，侧边栏显示代码评审入口。打开即加载已注册工作区，不选择或激活任何会话。表单选择工作区、变更范围（工作区对 HEAD、单个提交、或 from/to 引用区间）与可选的评审背景文本；点击运行即启动后台评审，Host 运行期间结果区显示进度，并提供取消按钮请求 Host 停止。

运行中的评审显示当前阶段（解析目标、专项审查、证据校验、生成报告）与取消按钮。已结束的运行显示结论横幅（阻止合并、需要修改、未发现确认问题或证据不足）与报告摘要、固定的 `base..head` 短 SHA、变更文件数、目标在评审期间变化时的过期警告，以及下载 Host 序列化报告的 Markdown/JSON 导出按钮。每条问题显示严重级别、类别、验证状态徽标、置信度、位置、问题、影响、触发条件、代码证据块与可选的修改建议块；严重级别与类别筛选可缩小列表。检查表列出每条命令的状态、退出码、耗时与可折叠的输出摘要，未覆盖范围列表说明被拒绝或未检查的区域。失败的运行显示类型化失败消息，`ocr` 缺失时包含 CLI 安装指引。最近运行列表可回看历史结果，并显示每次运行的结论与问题数；已被淘汰的运行会提示不存在。目录读取失败显示重试提示，连接重置会重新加载目录。

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现细节 — 点击展开</summary>

入口先经 `ctx.remote.$mount` 挂载生成的 `nqCodeReview` Remote 贡献，再在 `remoteAccess.whenAccess('nqCodeReview/workspaces', ...)` 内注册一个 `main` 键控占位与一条 `sidebar.panellist` 条目（顺序 16），两者随访问判定一同出现与退役；卸载时先撤页面再撤 Remote。`createCodeReviewSource` 持有一个可观察快照：首个框架订阅者触发工作区目录与运行列表读取，仅当被查看运行处于运行中时每 2000 毫秒轮询其状态，`connection/reset` 时失效重载，最后一个订阅者离开时以 epoch 退役未完成读取。启动为单飞调用，把 Host 的类型化拒绝（`unknown-workspace`、`invalid-range`、`invalid-target`、`provider-unavailable`、`busy`）与传输失败映射到快照；页面将其渲染为本地化行内错误。`onExport` 把请求的格式转发给 `nqCodeReview/report`，并把序列化文本与建议文件名交给页面，由页面通过 Blob 下载。

页面完全通过框架 hooks 从 `hooks.review` 共享派生，本地仅保留表单草稿与两个筛选器；组件自身不订阅任何东西。全部文案位于类型化的 `code.review` 字典，共八种语言：zh 为键集事实来源，en 完整翻译，ja/es/fr/de/ru/pt 暂时镜像 en。样式为仅使用 `--dsw-*` 语义 token 的 CSS Module，侧边栏图标使用 primitives 的 inspect 字形。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Remote 挂载与访问门控的面板、侧边栏注册 |
| [`src/client/code-review-source.ts`](src/client/code-review-source.ts) | 可观察目录、运行注册表、被查看运行轮询与报告导出 |
| [`src/client/CodeReviewPage.tsx`](src/client/CodeReviewPage.tsx) | 运行表单、阶段进度、结论报告、筛选、检查、未覆盖范围与导出 |
| [`src/client/locales.ts`](src/client/locales.ts) | 八语言 `code.review` 字典 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [NQ 代码评审](../nq-code-review/README.zh.md) — 本面板驱动的 Host 能力、CLI 集成与 Remote。
- [NQ Web bundle](../../bundle/nq-web/README.zh.md) — 挂载本面板的组合。
- [Slots](../../../docs/subsystems/slots.zh.md) — 框架读取器与面板贡献。

<a id="model-experience"></a>
## 模型体验

无。本浏览器包不注册模型工具或自动消息；评审仅通过 Host 插件自身的 `code_review_start` 与 `code_review_status` 工具进入模型上下文。

#### KV Cache 影响

无直接影响。面板活动不改变任何会话的提示前缀。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 六种语言（ja、es、fr、de、ru、pt）在翻译完成前镜像英文文案。
- 运行历史即 Host 的内存注册表：最多保留 20 条已结束运行，Host 重启会清空列表。
- 报告导出读取 Host 序列化的文本并在浏览器中下载；面板本身不写入报告文件。
- 表单暂不提供代码托管平台 URL 输入；所有运行都审查已注册的本地工作区。
- 进度为固定 2000 毫秒间隔的轮询；无流式进度或日志视图。

<a id="dev-note"></a>
### 开发备注

聚焦测试覆盖访问门控注册与含导出的 Remote 路由、source 层的轮询/重置/校验/失败路径，以及页面的运行表单、阶段进度、结论与过期横幅、筛选、检查、未覆盖范围、导出与空状态。
