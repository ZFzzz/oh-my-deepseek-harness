---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-04-team-automation-and-review-report

English | [中文](2026-12-04-team-automation-and-review-report.zh.md)

## Summary

Adds durable Team activity deletion and automatic-dispatch lifecycle states, and records sandbox code-review reports.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

New readers treat previously written Team dispatch states as before; queued and uncertain are not replayed as active work. Older readers that do not recognize the new dispatch statuses reject the affected strict event/projection rather than silently interpreting an in-progress or uncertain dispatch as complete. The added error text is optional and old records remain valid. Activity deletion and code-review reports use new event kinds; readers that do not recognize those kinds reject or skip the affected projection according to its strict event policy, never treating them as successful task results. Session format version is unchanged because no old payload is reinterpreted as a new state.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/subagent/tool-subagent/tests/team-gate.spec.ts packages/client/ui-agent-team/tests/team-room.client.spec.tsx packages/team/agent-team/tests/projection-events.spec.ts packages/api/session-controller/tests/session-deletion.host.spec.ts packages/client/ui-code-review/tests/review.client.spec.tsx packages/sandbox/sandbox-policy/tests/policy.spec.ts; focused suites passed. pnpm run verify-client-ui-i18n passed.

<a id="dev-note"></a>
## Dev Note

None.
