---
description: "NQ 图绳宿主：仅图片的截图剪贴板，提供持久存储、哈希去重与面向浏览器页面的 Typert Remote。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-pic-rope

[English](README.md) | 中文

## 概述

图绳宿主是 NQ 网页的纯图片剪贴板。页面内截屏、粘贴图片、导入文件与浏览器拖放都会以文件形式存放在 dsh home 下，元数据索引原子写入；列表只含元数据。相同字节按内容哈希只保留一份并被复用。经过校验的配置上限以类型化代码拒绝超大或超量图片，而不是删除用户数据；损坏的索引被隔离并大声报告。本包提供 `nqPicRope` 能力与 Remote，不注册任何模型工具。功能概念来自 [PicRope](https://github.com/Renly1994/PicRope)（MIT）；未复制任何上游代码。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 与 `nq-headless` bundle 都挂载 host 行（`nq-pic-rope`）；存储服务可无头运行，也不暴露模型工具。浏览器部署挂载 `@deepseek-ai/dsh-client-ui-pic-rope` 页面行；该行在注册页面之前自行挂载生成的 Remote 贡献。

全部字段为经过校验的 Schemastery 配置，可在 `cordis.yml` 中修改；没有隐藏的可调参数。

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `enabled` | `true` | 是否挂载能力与 Remote |
| `dataRoot` | `<dshHome>/pic-rope` | 存储根目录覆盖；默认经 `resolveDshHome` 解析 |
| `maxItems` | `300` | 图片条目上限 |
| `maxImageBytes` | `10485760`（10 MiB） | 单图解码字节上限，写入前检查 |
| `maxTotalBytes` | `268435456`（256 MiB） | 存储图片总字节上限 |
| `maxLabelChars` | `120` | 可选图片标签上限 |

超限以类型化代码拒绝（`too-many-items`、`image-too-large`、`storage-full` 等）；绝不静默删除用户数据。`nqPicRope` 命名空间的 wire 方法：`list`、`addImage`、`image`（读字节）、`drop`（删除单张）、`batch`（删除多张）、`clear`（全部删除）。`drop` 避开与网关冲突的 `remove` 名称，沿用 nq-skill-store 先例。

-----

<a id="understand-the-implementation"></a>
## 实现说明

功能概念与上游 PicRope（MIT）的映射如下；未复制任何上游代码。

| 上游 PicRope 概念 | NQ 图绳 |
| --- | --- |
| 截图收集：截图文件夹监视、剪贴板、导入 | 浏览器页面内的剪贴板粘贴、页面拖放、文件导入与 `getDisplayMedia` 截屏；Web 应用无法监视系统文件夹 |
| 挂绳：暂存横条、单击复制、拖拽取用 | 一个仅图片的剪贴板；页面负责列出、预览、复制与拖出图片 |
| 桌面贴图：置顶桌面贴图 | 不再包含；浏览器无法实现系统级置顶，图绳是剪贴板而不是贴图板 |
| 图片篮子：多选与批量操作 | 仅保留多选批量删除；没有独立的暂存状态 |
| 文字信封：可搜索的文字片段 | 在索引版本 2 中移除；版本 1 的文字信封在迁移时保留 |
| 挂绳顺序、标签、暂存 | 没有挂绳顺序与暂存状态；可选标签只作为元数据 |
| 本地编辑 / 区域截图 / 全局快捷键 / 开机启动 | 不在范围内；见下方限制 |

存储布局：`<dataRoot>/index.json` 是版本 2 元数据索引，经临时文件加 rename 原子写入；`<dataRoot>/images/<id>.<ext>` 每张图片一个文件，扩展名跟随存储 MIME（`png`、`jpg`、`webp`、`gif`）。根目录或索引缺失时从空开始。损坏的索引被隔离为 `index.corrupt-<timestamp>.json`，通过挂载日志报告，并从空仓库开始；绝不静默删除用户字节。id 为 `crypto.randomUUID()`，列表按创建时间倒序、同时间按 id 排序。

版本 1 索引在打开时迁移。图片保留 id、MIME、字节数、尺寸、标签与创建时间；存储从实际文件计算 SHA-256，将来源标记为 `import`，并按哈希只保留第一条。文字信封原子写入 `<dataRoot>/text-envelopes.legacy.json`，不再进入 v2 索引。版本 1 图片若文件缺失或不可读，会被丢弃并在挂载时报告其路径。迁移先写 legacy 文字文件、成功后才写 v2 索引，因此中断不会破坏原索引。

`addImage` 在 wire 边界校验 MIME、规范 base64、尺寸与标签，计算 SHA-256；相同字节已存在时返回保留条目并置 `reused: true`，复用不受上限约束，也不会写第二份文件。否则检查条目与字节上限，写入图片文件并原子保存索引。每次拒绝都是类型化结果，IO 故障以 `PicRopeStorageError` 抛出。所有变更经同一个串行队列执行。

`apply` 通过 `ctx.effect` + `ctx.reflect.provide` 提供 `ctx.nqPicRope`（`PicRopeCapability`），并挂载 `NqPicRopeRemoteService`（`nqPicRopeRemote`，命名空间 `nqPicRope`）。`./remote` 与 `./typert` 导出由 typert 生成器（`tsx scripts/generate-typert.ts`）产出。

<a id="model-experience"></a>
## 模型体验

无，因为图片剪贴板只服务浏览器页面，不注册任何提示词、工具或会话事件；拖入聊天输入框的提交才持有模型可见的附件。

#### KV Cache 影响

本包不增加任何请求内容。只有当用户把图片拖入聊天输入框时，存储字节才会到达模型，而该贡献由附件管线持有。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 系统级置顶贴图、带标注截图、本地图片编辑器、系统截图文件夹监视与开机启动仍是浏览器无法提供的能力。桌面端提供全局截图快捷键与系统区域选择；Web 端退化为 `getDisplayMedia` 抓取一个屏幕或窗口，再在页面内裁剪。
- 浏览器页面（`@deepseek-ai/dsh-client-ui-pic-rope`）持有全部呈现；本包只存储与提供图片字节。
- 没有文字信封、挂绳顺序、暂存、篮子或贴图；版本 1 文字保留在 legacy 文件中，但不再提供读取。
- 没有模型工具：这是面向人的剪贴板，拖入聊天输入框即可覆盖 agent 用法。

<a id="dev-note"></a>
### 开发备注

`tests/pic-rope-store.spec.ts` 在临时目录中覆盖持久存储：v2 往返、最新优先排序、哈希去重、版本 1 迁移、丢弃的 legacy 文件、损坏索引隔离、路径逃逸拒绝与图片文件生命周期。`tests/pic-rope-plugin.spec.ts` 覆盖配置默认值、能力拒绝、base64 校验、去重复用、批量与清空、串行并发、持久化与挂载诊断。
