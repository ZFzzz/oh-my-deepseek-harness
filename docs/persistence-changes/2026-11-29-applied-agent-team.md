---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-29-applied-agent-team

English | [中文](2026-11-29-applied-agent-team.zh.md)

## Summary

Records the team and role definitions selected for a root Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing Sessions contain no team selection and retain existing role behavior. Older readers reject the unknown required event rather than misinterpret the selected roles.

<a id="verification"></a>
## Verification

Focused Team projection, persistence, and subagent role tests passed.

<a id="dev-note"></a>
## Dev Note

None.
