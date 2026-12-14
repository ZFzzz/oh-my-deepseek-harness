---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-29-team-dispatch

[English](2026-11-29-team-dispatch.md) | 中文

## 概述

记录团队角色的审批和派发状态转换。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-29-team-dispatch
baseline: false
changes:
  - root: "event:team/dispatch"
    previous: null
    after: "0c9fb2529a55c1b8f86e755a06da0f82c3e238cb3c07a8a4ec0e946e47fcad3b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

没有派发事件的会话仍可读取。旧读取器会拒绝新的必需事件，避免静默丢失派发状态。恢复时会保留启动中状态，且不会自动重试。

<a id="verification"></a>
## 验证

团队投影与角色工具测试覆盖状态回放、批准、拒绝和重复调用标识。

<a id="dev-note"></a>
## 开发备注

无。
