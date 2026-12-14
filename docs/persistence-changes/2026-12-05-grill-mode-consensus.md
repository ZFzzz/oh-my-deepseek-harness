---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-05-grill-mode-consensus

English | [中文](2026-12-05-grill-mode-consensus.zh.md)

## Summary

Adds durable per-Session Grill-me mode and Host-confirmed consensus state.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

This adds the grill/state event root without changing existing event schemas. Projection defaults preserve the existing off and no-consensus behavior when older Sessions do not contain this event. The event records only the current mode and explicit confirmation state; it does not rewrite earlier Session events.

<a id="verification"></a>
## Verification

Focused Spec/Grill projection and interaction tests plus automatic team activation-gate tests passed: 24 tests across 3 files.

<a id="dev-note"></a>
## Dev Note

None.
