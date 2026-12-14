---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-24-tool-argument-diagnostics

[English](2026-11-24-tool-argument-diagnostics.md) | 中文

## 概述

为返回无效工具参数的 Chat Completions 响应加入可选的传输方式和大小诊断。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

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
## 兼容性

早期错误记录没有诊断字段，仍可读取。读端继续使用原有错误码和消息。新增字段仅描述被拒绝的响应，不改变回放或工具分派。

<a id="verification"></a>
## 验证

completed-tool-arguments、request-log.client 和 llm service 测试共 132 项通过，覆盖失败尝试记录诊断字段以及导出省略参数正文。

<a id="dev-note"></a>
## 开发备注

无。
