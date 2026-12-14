---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-04-team-automation-and-review-report

[English](2026-12-04-team-automation-and-review-report.md) | 中文

## 概述

新增持久化的团队活动删除和自动派发状态，并记录沙箱内代码评审报告。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-04-team-automation-and-review-report
baseline: false
changes:
  - root: "event:sandbox/code-review-report"
    previous: null
    after: "721ba2ea12d163a5ab9b52c5563977f8eb626367bda3c0e2eae7262bb679eca5"
    decision: same-version
  - root: "event:team/activity-deleted"
    previous: null
    after: "bf060689941391b3b23d4c347a03f8006e8916f81a8aa0f2eee96bfaa822755d"
    decision: same-version
  - root: "event:team/dispatch"
    previous: "2026-11-29-team-dispatch"
    after: "ee3837f94d0dfe2db16be186c8aacd7c356fc37558cf2a93459536a01881f11b"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新读取器对既有团队派发状态保持原有解释；queued 和 uncertain 不会回放成正在运行的工作。尚不识别新派发状态的旧读取器会拒绝受影响的严格事件或投影，不会把进行中或结果未知的派发静默解释为已完成。新增的 error 文本为可选字段，旧记录仍有效。活动删除和代码评审报告使用新事件类型；不识别这些事件类型的旧读取器会按对应投影的严格事件策略拒绝或跳过受影响投影，不会将它们当作任务成功结果。未更改 Session 格式版本，因为没有把旧 payload 重新解释为新状态。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/subagent/tool-subagent/tests/team-gate.spec.ts packages/client/ui-agent-team/tests/team-room.client.spec.tsx packages/team/agent-team/tests/projection-events.spec.ts packages/api/session-controller/tests/session-deletion.host.spec.ts packages/client/ui-code-review/tests/review.client.spec.tsx packages/sandbox/sandbox-policy/tests/policy.spec.ts；聚焦测试通过。pnpm run verify-client-ui-i18n 通过。

<a id="dev-note"></a>
## 开发备注

无。
