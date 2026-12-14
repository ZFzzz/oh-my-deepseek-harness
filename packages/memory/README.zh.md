---
description: "NQ 持久记忆平面的包映射：基于共享 storage-domain seam 的分层短期与长期记录。"
kind: "package-group"
---

# memory/ — NQ 持久记忆平面

[English](README.md) | 中文

## 概述

记忆组在会话日志之上添加持久召回。当前对话的权威来源仍是会话数据平面；本组存储显式的短期与长期记录，选择有边界的提示快照，并让保留记录可审查、可删除。记录保存在共享 storage-domain seam 中，因此持久化、备份和清理遵循与其他持久表相同的部署规则。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

| 包 | 职责 | ctx 键 |
|---|---|---|
| [`nq-memory/`](nq-memory/README.zh.md) | 分层短期与长期记忆，带所有者/渠道来源、按 Session 冻结的有界提示快照，以及写入/搜索/刷新/删除工具 | `ctx.nqMemory` |

-----

<a id="related-documentation"></a>
## 相关文档

- [存储子系统](../../docs/subsystems/storage.zh.md)——本组持久化所经过的 storage-domain seam。
- [会话子系统](../../docs/subsystems/session.zh.md)——记忆绝不复制的第 0 层对话日志。

<a id="dev-note"></a>
## 开发备注

无。
