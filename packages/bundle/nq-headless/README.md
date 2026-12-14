---
description: "NQ headless customization layer over dsh-base and dsh-headless with layered durable memory, prompt-cache diagnostics, global session search, conversation-following titles, and the session-stats host projection."
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nq-headless`

English | [中文](README.zh.md)

## Summary

`nq-headless` extends the shipped headless composition with NQ layered durable memory and prompt-cache diagnostics. It preserves the model connection, base tools, sessions, permissions, and one-shot runner behavior while adding short-term, long-term, and cross-channel recall over DSH storage domains plus per-session cache-hit accounting. It also mounts the host side of global session search, conversation-following automatic titles, and the session-stats projection; browser-only surfaces such as voice input and the Stats page stay in `nq-web`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Run `dsh --profile nq-headless "<task>"` to use the shipped headless runtime plus NQ memory and cache diagnostics. To adjust local behavior later, edit this bundle patch or add a profile patch that overrides an inserted row by its id.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The profile template stacks `dsh-base`, `dsh-headless`, and this bundle in that order. The bundle patch inserts `@deepseek-ai/dsh-nq-memory` with local defaults, `@deepseek-ai/dsh-nq-cache-guard`, the document workbench and skill store, the `optional-session-search` group with its lazy in-memory content index and five read-only query tools, the `optional-session-title-all-prompts` provider that inherits the current Session's model route, and the `session-stats` projection for API/SDK readers; the `session-title-llm` entry is disabled so the all-prompts provider owns titling. The search and title rows reuse the optional bundles' ids, so enabling the same optional bundle merges by id instead of mounting twice. This keeps the insertion explicit and lets focused tests inspect the profile composition.

### Source map

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | NQ memory, cache-guard, and host capability insert layer |
| [`src/index.ts`](src/index.ts) | Bundle package entry |
| [`tests/nq-headless.spec.ts`](tests/nq-headless.spec.ts) | Insert-patch, composed-tree, and template checks |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Headless bundle](../headless/README.md) — the one-shot runner and startup options inherited by this profile.
- [Base bundle](../base/README.md) — the shared tools, model access, persistence, and safety defaults.
- [NQ memory](../../memory/nq-memory/README.md) — the layered memory store mounted here.
- [NQ cache guard](../../session/nq-cache-guard/README.md) — the per-session cache diagnostics mounted here.
- [Session search](../../experimental/session-search/README.md) — the global search bundle whose row ids this profile mounts.
- [All-prompts titles](../../experimental/session-title-all-prompts-llm/README.md) — the conversation-following title provider.
- [Session stats](../../session/session-stats/README.md) — the host projection mounted here.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- **Memory identity is deployment-local** — the current default owner is `local`; authenticated multi-user and channel ACL mapping is deferred.
- **No persona or editing policy yet** — LSP, patch-specific policy, and persona changes remain deferred until they have a concrete workflow benefit.
- **No browser surface** — voice input, the Stats page, and other UI rows mount only in `nq-web`; this profile keeps the host-side capabilities.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Maintainer working context — click to expand</summary>

Focused tests assert the insert patch, the composed entry tree over the base and headless layers, and the profile template order.

</details>
