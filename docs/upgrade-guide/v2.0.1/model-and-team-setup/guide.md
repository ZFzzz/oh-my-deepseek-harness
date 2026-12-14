---
kind: upgrade-guide
description: "Configure a provider API key and enable team collaboration after upgrading."
---

# Configure models and team collaboration

English | [中文](guide.zh.md)

## Change

The shipped profiles start without a default model. The DeepSeek API provider is available in Models settings. Its model route becomes available when you configure an API key. The DeepSeek account model, login, and account quota controls are removed. DeepSeek web search also requires an API key.

On profiles with Agent Teams installed, turning off team collaboration removes the `subagent` tool from the session.

## Migration

1. In **Settings → Models**, add a provider, enter its API key, and select an available model in the composer. Confirm that you can send a message with that model.
2. To use DeepSeek web search, store a key as `DEEPSEEK_API_KEY` or use the credential reference specified by your search provider configuration. Existing account sign-in credentials do not authorize model or search requests.
3. Enable Team collaboration for each session where you want to delegate. Confirm that the collaboration room is available before asking the agent to delegate.
