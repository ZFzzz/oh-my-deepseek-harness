---
description: "Web UI 中的记忆中心主面板：查看、搜索、新建、修改和删除部署的持久分层记忆。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-memory-center

[English](README.md) | 中文

## 概述

记忆中心是一个从侧边栏打开的全局主面板，列出部署的持久短期与长期记忆，允许读者搜索、筛选、新建、修改、归档和删除记录。每次调用都经过 Host 的 `nqMemory` Remote，由它盖章部署的属主分区；浏览器从不提供身份。面板、其侧边栏入口与聊天的「存为记忆」入口只在当前 Peer 有权读取 `nqMemory/list` 时挂载。每条记录都携带一个显式召回范围：跨项目、其工作区（含其中的工作树）或仅存档。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

`nq-web` 组合把本插件与 `nq-memory` 一起挂载；侧边栏随后在任务页与后续工具入口之间显示记忆中心入口。打开后按最佳匹配优先列出属主分区的生效记录，不会选择或激活任何会话。

宿主对属主分区的标题、内容和标签执行检索，分页展示命中结果。层级和归档筛选适用于整个目录。选中记录可编辑正文、保留期限、归档状态和召回范围；保存只在宿主确认写入成功后才确认。已归档、过期或删除的记忆退出后续召回。

同一访问窗口还挂载聊天的「存为记忆」入口：已定稿助手消息操作行中的图标按钮打开按会话独立的对话框，预填该消息文本。对话框指派同样的显式召回范围（初始为仅存档），且只在宿主确认写入成功后才确认——成功关闭草稿并在输入框上方弹出提示；拒绝则保留草稿并显示类型化失败。按钮本身只在 Peer 有权调用 `nqMemory/save` 时渲染。

选中记录可查看来源会话、召回范围、工作区标题和最近一次自动召回。跨项目偏好注入每次对话；项目约定只在其工作区（含其中的工作树）召回；仅存档记录供审阅、不自动注入。编辑器指派范围，项目约定从宿主注册的项目中选择工作区。单条验证用一条模拟消息渲染该记录所属项目的新会话将收到的确切快照，走宿主真实召回管线。可在任一项目记录中暂停该项目的自动召回及模型记忆工具；即使删完记录，也能从「已暂停的项目」恢复，且暂停不会清除已经进入对话历史的记忆。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部——点击展开</summary>

入口在 `remoteAccess.whenAccess('nqMemory/list', ...)` 内注册一个 `main` 键控占位和一个 `sidebar.panellist` 行，因此两者随访问答案一起出现和退役。`createMemorySource` 拥有一个可观察目录：在第一个框架订阅者出现时读取，在每次确认的变更后刷新，在 `connection/reset` 时失效，并在最后一个订阅者离开时用 epoch 退役未完成的读取。变更在权威列表读取成功前保留可见行；进行中的删除标记其行而不是提前移除。

Host 服务把列表上限钳制在 1–200（默认 50），从部署配置读取属主和渠道，并把保存拒绝映射为类型化代码（`sensitive-content`、`owner-mismatch`、`invalid-input`），页面将其渲染为本地化的内联错误。每次目录读取同时拉取 `nqMemory/projects`；项目读取失败时保留上一次的选择列表，可见错误状态只由记录列表承担。`nqMemory/verifyRecall` 回答单条验证，不触碰目录或任何在用会话快照。页面把草稿保留在本地：打开记录或新建表单会重置草稿与验证结果，刷新移除了所选记录时编辑器回到静息状态。

### 源码索引

| 文件 | 作用 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 访问门控的面板与侧边栏注册 |
| [`src/client/memory-source.ts`](src/client/memory-source.ts) | 可观察目录与变更回调 |
| [`src/client/MemoryCenterPage.tsx`](src/client/MemoryCenterPage.tsx) | 列表、筛选、编辑器与确认删除 |
| [`src/client/save-memory.ts`](src/client/save-memory.ts) | 按会话的存为记忆草稿与写入成功确认 |
| [`src/client/SaveMemoryActions.tsx`](src/client/SaveMemoryActions.tsx) | 以消息文本打开对话框的助手操作入口 |
| [`src/client/SaveMemoryDialog.tsx`](src/client/SaveMemoryDialog.tsx) | 输入框覆盖层对话框与成功提示 |
| [`src/client/locales.ts`](src/client/locales.ts) | 八种语言的 `memory.center` 词典 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [NQ 记忆](../../memory/nq-memory/README.zh.md)——本面板读取和修正的分层存储、检索与 Host Remote。
- [NQ Web 组合包](../../bundle/nq-web/README.zh.md)——挂载本面板的组合。
- [Slots](../../../docs/subsystems/slots.zh.md)——框架读取器与面板贡献。

<a id="model-experience"></a>
## 模型体验

无，本浏览器包不注册模型工具或自动消息；修正只通过 Host 记忆存储自身的会话级贡献进入模型上下文。

#### KV 缓存影响

无直接影响。修正在下一次模型请求刷新记忆快照时生效。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 编辑按单条记录进行；没有批量归档或合并。
- 面板显示部署的单一属主分区；暂不提供项目筛选。

<a id="dev-note"></a>
### 开发备注

聚焦测试覆盖访问门控注册、目录源的刷新与失败路径、页面的搜索、编辑和确认删除流程、带工作区选择器的显式召回范围指派、新会话验证的命中、未命中、暂停与失败结果，以及存为记忆面的写入成功确认、类型化拒绝和聊天入口注册生命周期。

<details>
<summary>维护者上下文——点击展开</summary>

属主分区来自 Host 服务的部署配置，而不是请求字段，因此浏览器调用方无法通过本面板读写其他分区。

</details>
