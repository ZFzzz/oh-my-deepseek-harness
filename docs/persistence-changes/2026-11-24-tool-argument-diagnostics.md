---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-11-24-tool-argument-diagnostics

English | [中文](2026-11-24-tool-argument-diagnostics.zh.md)

## Summary

Adds optional transport and size diagnostics to rejected Chat Completions tool calls.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-11-24-tool-argument-diagnostics
baseline: false
changes:
  - root: "event:assistant/attempt"
    previous: "2026-09-16-session-format-v4"
    after: "4e4cf3014809259b8dc154cb85c5bf39889d92c21035c0337722fee17260fbeb"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-09-16-session-format-v4"
    after: "484e0be03ee9829651a301c9b16d12a7916a138e1069738fb7836b2780578da6"
    decision: same-version
  - root: "event:llm/retry"
    previous: "2026-09-14-image-offload"
    after: "ee2acd5765478482bf57a806acf52d93e28008454a196913ee8431e3ff5331c8"
    decision: same-version
  - root: "event:turn/end"
    previous: "2026-09-16-session-format-v4"
    after: "e36dcd2e78edb02862d8789b20ee2d853f817247b2f051419495473404dae359"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Earlier failures remain readable without diagnostics. Readers use the existing failure code and message. The new fields only describe the rejected response and do not affect replay or dispatch.

<a id="verification"></a>
## Verification

The completed-tool-arguments, request-log.client, and llm service tests passed (132 tests). They check that failed attempts carry diagnostics and that exports omit argument contents.

<a id="dev-note"></a>
## Dev Note

None.
