---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-04-spec-mode-and-team-role-reasoning-effort

[English](2026-12-04-spec-mode-and-team-role-reasoning-effort.md) | 中文

## 概述

补记现有 Spec 模式事件，并为已捕获的 Agent 团队角色增加可选推理强度。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-04-spec-mode-and-team-role-reasoning-effort
baseline: false
changes:
  - root: "event:spec/mode"
    previous: null
    after: "4951a913235cb02b4bf7496f4b56b0e00b50a144ad4a20b57ddd272a7aab526c"
    decision: same-version
  - root: "event:team/applied"
    previous: "2026-11-29-applied-agent-team"
    after: "080dbfadcc38c5347d8707fcdb8f4c6059226ae661dd5eefdb678a1cbe81c1e4"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

Spec 模式功能已写入该事件，但它此前未进入持久类型确认清单。当前读取器会把没有此事件的日志折叠为未激活；旧版读取器会在恢复时拒绝未知必需事件，避免旧会话静默忽略能力模式。早期 team/applied 记录没有新增的角色可选字段，继续沿用已有模型默认值或继承强度行为。旧版严格 team/applied 读取器会拒绝含此字段的记录并拒绝使用该捕获团队，而不会静默忽略所选强度。新委派会在启动子 Agent 前按确切模型预检显式强度。如果目录没有唯一 Luna 6.0 low 匹配项，主模型规划→单个子 Agent 执行→主模型验收模板会保留 low 待配置状态，并阻止保存，直至选择公布 low 的模型路线。Agent Team 投影状态版本递增，旧检查点会从保留日志重建。

<a id="verification"></a>
## 验证

角色设置、subagent派发、Team投影和持久化聚焦测试通过，覆盖旧team/applied记录无强度、精确路线low派发、不支持强度拒绝，以及Luna候选唯一/零个/多个模板情况。

<a id="dev-note"></a>
## 开发备注

无。
