---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-05-grill-mode-consensus

[English](2026-12-05-grill-mode-consensus.md) | 中文

## 概述

新增按 Session 持久化的 Grill-me 模式与 Host 确认共识状态。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-05-grill-mode-consensus
baseline: false
changes:
  - root: "event:grill/state"
    previous: null
    after: "32a3c9c18cfd91053a76afcedf24350321395578b0466b2426e479a0cbcfc359"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

此次新增 grill/state 事件根，不改变已有事件结构。旧 Session 不含此事件时，投影仍默认为关闭模式且没有共识。该事件只记录当前模式和用户明确确认状态，不改写之前的 Session 事件。

<a id="verification"></a>
## 验证

Spec/Grill 投影与交互测试、自动团队激活门控测试均通过：3 个测试文件共 24 项。

<a id="dev-note"></a>
## 开发备注

无。
