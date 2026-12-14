---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-29-applied-agent-team

[English](2026-11-29-applied-agent-team.md) | 中文

## 概述

记录根会话选择的团队和角色定义。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-29-applied-agent-team
baseline: false
changes:
  - root: "event:team/applied"
    previous: null
    after: "936ffed9c9b68b13e4639bfe8830af5783b710b3e07525d4c5f083d4925f5fe2"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有会话没有团队选择，保留现有角色行为。旧版本读取器拒绝未知必需事件，避免错误解释所选角色。

<a id="verification"></a>
## 验证

团队投影、持久化和子 Agent 角色定向测试通过。

<a id="dev-note"></a>
## 开发备注

无。
