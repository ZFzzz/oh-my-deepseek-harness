---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-04-spec-mode-and-team-role-reasoning-effort

English | [中文](2026-12-04-spec-mode-and-team-role-reasoning-effort.zh.md)

## Summary

Acknowledges the existing Spec mode event and adds an optional reasoning effort to captured Agent Team roles.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

The Spec mode event was already emitted by the Spec mode feature but absent from the persisted-type acknowledgement inventory. Current readers fold logs without it to inactive; older readers reject the unknown required event during restoration, preventing an older Session from silently ignoring capability mode. Earlier team/applied records omit the new optional role field and keep their existing model-default or inherited-effort behavior. Older strict team/applied readers reject records containing the optional field and refuse that captured team rather than silently ignoring the selected effort. New dispatches preflight an explicit effort against the exact model before starting a child. The main-model plan → one subagent → main-model review template leaves its worker effort set to low and blocks save until a route advertising low is selected when the catalog has no unique Luna 6.0 match. The Agent Team projection state version advances so old checkpoints rebuild from the retained log.

<a id="verification"></a>
## Verification

Focused UI settings, subagent role/dispatch, Team projection, and persistence tests passed, including old applied-team records with no effort, exact-route low dispatch, unsupported role effort refusal, and the template unique/zero/multiple Luna candidate cases.

<a id="dev-note"></a>
## Dev Note

None.
