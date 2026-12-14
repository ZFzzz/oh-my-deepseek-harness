---
kind: upgrade-guide
description: 模型测速以首次内容计时，并拒绝没有文本或推理内容的响应。
---

# 模型测速内容

[English](guide.md) | 中文

## 变更

`LlmRuntime.probeModel` 及其 Remote 之前以第一个流事件计时，包括内容块标记，并接受没有内容的成功响应。现在它们以首次非空文本或推理内容计时；没有这两种内容时报告 `EMPTY_RESPONSE`。

## 迁移

1. 在调用 `probeModel` 或其 Remote 的代码中，将 `EMPTY_RESPONSE` 作为测速失败处理。
2. 确认提供方对测速请求返回文本或推理内容，并按新定义比较测速结果。
