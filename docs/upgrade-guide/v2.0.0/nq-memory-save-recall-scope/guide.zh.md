---
kind: upgrade-guide
description: "nqMemory/save Remote 以必填的 recallScope 和可选 projectKey 取代可选的 pinned 字段。"
---
# 在 nqMemory/save 上显式指派记忆召回范围

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-nq-memory` 的 `nqMemoryRemote` Host 服务所提供的 `nqMemory/save` Remote，以必填的 `recallScope: 'cross-project' | 'project' | 'manual'` 和 `projectKey?: string` 取代可选的 `pinned?: boolean` 请求字段。`cross-project` 置顶一条在每次对话召回的长期偏好，`short` 层会以 `invalid-input` 拒绝；`project` 把记录存到给定的 64 位十六进制工作区摘要下，必须携带 `projectKey`；`manual` 仅存档、永不自动注入。范围在新建和更新时都生效，替换记录原有的置顶标记与项目关联。仍发送 `pinned` 的客户端插件会因缺少 `recallScope` 收到 `invalid-input` 拒绝。已存储的记录不变：项目身份现在经工作区注册表解析，按早期原始目录摘要写入的记录仍作为项目别名可召回。

## 迁移

1. 把 `pinned: true` 改为 `recallScope: 'cross-project'`；未置顶的保存改为 `recallScope: 'manual'`，或 `recallScope: 'project'` 加从新 `nqMemory/projects` Remote 读取的 `projectKey`——该 Remote 列出每个注册工作区的摘要、路径和标题。
2. 更新时显式传入目标范围；省略会被拒绝，传入不同范围会重新指派记录。
3. 验证：保存一条项目约定和一条跨项目偏好；所属工作区（含其中的工作树）的新对话在匹配问题上召回约定，任何项目都召回偏好，记忆中心展示两者的范围。
