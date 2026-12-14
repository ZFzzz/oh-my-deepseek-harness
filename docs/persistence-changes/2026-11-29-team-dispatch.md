---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-29-team-dispatch

English | [中文](2026-11-29-team-dispatch.zh.md)

## Summary

Records approval and dispatch transitions for a team role.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Sessions without dispatch events remain readable. Older readers reject the new required event instead of silently omitting dispatch state. A starting state remains visible on recovery and is not retried automatically.

<a id="verification"></a>
## Verification

Focused team projection and role tool tests exercise transition replay, approval, rejection, and repeated call identifiers.

<a id="dev-note"></a>
## Dev Note

None.
