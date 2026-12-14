---
description: "NQ prompt-prefix cache guard for users and maintainers tracking cache-hit rate and prefix-break attribution per session."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-cache-guard

English | [中文](README.zh.md)

## Summary

This NQ package observes prompt assemblies and committed usage events to report per-session prompt-cache health. It fingerprints every assembled prompt contribution, records which contributions changed when the prefix was rebuilt, folds provider usage into token buckets, and exposes the read-only `cache_report` tool plus the `nqCacheGuard` diagnostics service. It never mutates the prompt, tools, or session log, so mounting it cannot itself break caching.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin after tools and system prompt. The NQ headless and NQ Web profiles already mount it; the base profile provides the required services.

### Minimal configuration

| Field | Default | Meaning |
|---|---|---|
| `maxBreaks` | `50` | Maximum prefix breaks retained per session |
| `maxSessions` | `128` | Maximum sessions tracked before the oldest is evicted |

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

<a id="understand-the-implementation"></a>
## Understand the implementation

A prepend listener on the system-prompt assemble waterfall waits for every other contribution, then hashes each final section and context into a per-session fingerprint map. The next assembly diffs the maps and records changed, added, and removed contribution names as one prefix break. A session-event listener folds `assistant/message` usage reports into uncached-input, cache-read, cache-write, and output buckets; retry attempts are not double counted. A warm prefix collapsing to zero cache reads on a substantial prompt is counted as a provider-side cache drop. All state is in-memory and bounded by the configuration; nothing is persisted.

<a id="model-experience"></a>
## Model Experience

### Cache diagnostics tool

#### What the model sees

The model sees one stable `cache_report` tool with no parameters. Calling it returns the owning session's hit rate, token buckets, prefix-break count, the last break's changed/added/removed contribution names, and provider cache-drop count. The tool is read-only and never changes the prompt.

#### Token effect

One fixed tool declaration is present while the plugin is mounted. Tool output is a short bounded report; it adds no prompt context and no recurring token cost.

#### KV Cache effect

The tool declaration is prefix-stable for a mounted configuration. The guard only observes assemblies after other listeners finish, so it never rewrites prompt content and never invalidates the provider prefix cache itself.

## Known Limitations and Deferred Work
<a id="known-limitations-and-deferred-work"></a>

- Hit rates include only responses with a reported cache-read token count. An absent count is unknown, and an explicit zero counts as a miss. Cache drops compare adjacent observations within the same provider and model.
- Diagnostics live in memory only and reset on host restart.
- Break attribution names prompt contributions, not the upstream plugin that changed them.

<a id="dev-note"></a>
### Dev Note

Focused tests cover fingerprint diffing, usage folding, cache-drop detection, session eviction bounds, and the tool fixture against a real tool runtime.
