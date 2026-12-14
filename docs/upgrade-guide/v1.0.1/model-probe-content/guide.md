---
kind: upgrade-guide
description: Model latency probes measure the first content and reject responses without text or reasoning.
---

# Model probe content

English | [中文](guide.zh.md)

## Change

`LlmRuntime.probeModel` and its Remote previously measured the first stream event, including block markers, and accepted successful responses with no content. They now measure the first non-empty text or reasoning content and report `EMPTY_RESPONSE` when neither appears.

## Migration

1. Handle `EMPTY_RESPONSE` as a failed probe in callers of `probeModel` or its Remote.
2. Confirm a provider returns text or reasoning for the probe request and compare latency measurements collected under the new definition.
