---
description: "NQ Web composition layer over dsh-base and dsh-web-app with layered durable memory, the memory center panel, prompt-cache diagnostics, global session search, conversation-following titles, and the usage statistics view."
kind: "package-bundle"
---

# `@deepseek-ai/dsh-nq-web`

English | [中文](README.zh.md)

## Summary

`nq-web` extends the shipped Web composition with NQ layered durable memory, the memory center panel, and prompt-cache diagnostics. It keeps the browser surface, base tools, sessions, permissions, and model selection, and adds short-term, long-term, and cross-channel recall over DSH storage domains, a sidebar page for reviewing and correcting those records, and per-session cache-hit accounting. It also mounts global session search, conversation-following automatic titles, the usage statistics view, and the daily heartbeat with schedule failure alerts.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Run `dsh --profile nq-web` to open the Web surface with the NQ capability layer. The profile stacks `dsh-base`, `dsh-web-app`, and this bundle, followed by the NQ context, notification, rewind, and startup bundles; the default `web` profile mounts the same layer, so the Desktop app gets it too. A later profile patch can override an inserted row by its id.

The browser opens directly to the workspace. Configure provider credentials in Models settings.

### Mounted capabilities

| Row id | Capability | Notes |
|---|---|---|
| `optional-session-search` | Global session search | Five read-only tools over a lazy in-memory content index opened on the first search |
| `optional-session-title-all-prompts` | Automatic titles | Retitles after every new human message; inherits the current Session's model route |
| `ui-stats` | Usage statistics | Session sidebar Stats page fed by the `session-stats` projection from `dsh-web-app` and `token-meter` from `dsh-base` |
| `nq-heartbeat` | Schedule failure alerts | The default daily inspection is retired. `failureAlerts` watches for overdue unacknowledged deliveries |
| `nq-bundled-skills` | Bundled skills | Loads the agent-preset skill directory, including diagram-design, in the default and unrestricted presets |

In Standard mode, ask how to configure a model, connect Chrome, or troubleshoot a failed compaction. The model selected for the conversation uses the bundled `nousquest-help` skill to answer. You can also start the message with `/nousquest-help` followed by your question.

To draw a diagram, select Standard mode and start a chat message with `/diagram-design` followed by the task. This skill runs through the chat composer and has no terminal executable.

The search and title rows reuse the ids of the optional bundles, so enabling the same optional bundle in the plugin manager merges by id instead of mounting twice. To switch a default mount off, override its row id in a profile patch with `disabled: true`. The heartbeat failure alerts stay host-log only until `failureAlerts.gateway.target` names a notification gateway; the [heartbeat reference](../../schedule/nq-heartbeat/README.md) owns the gateway and credentials convention.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The bundle patch inserts `@deepseek-ai/dsh-nq-memory` with `defaultChannel: web`, `@deepseek-ai/dsh-nq-cache-guard`, the document workbench and skill store with their browser panels, the session-search group, the all-prompts title provider, the usage statistics panel, and the daily heartbeat with failure alerts; the `session-title-llm` entry is disabled so the all-prompts provider owns titling. The memory center mounts its main panel and sidebar entry only while the current Peer may read the `nqMemory/list` Remote; the Host stamps the owner partition on every call. The default project recall mode injects pinned preferences followed by relevant records from the current project. The cache guard observes assemblies and usage without changing them, and exposes the read-only `cache_report` tool.

### Source map

| File | Role |
|---|---|
| [`cordis.patch.yml`](cordis.patch.yml) | NQ Web capability insert layer and NQ defaults |
| [`src/index.ts`](src/index.ts) | Bundle package entry |
| [`tests/nq-web.spec.ts`](tests/nq-web.spec.ts) | Insert-patch, composed-tree, preset, and template-order checks |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Web app bundle](../web-app/README.md) — the browser surface, transport, and client roster this profile inherits.
- [Base bundle](../base/README.md) — the shared tools, model access, persistence, and safety defaults.
- [NQ memory](../../memory/nq-memory/README.md) — the layered memory store mounted here.
- [NQ cache guard](../../session/nq-cache-guard/README.md) — the per-session cache diagnostics mounted here.
- [Memory center](../../client/ui-memory-center/README.md) — the browser panel for reviewing and correcting durable memory.
- [Session search](../../experimental/session-search/README.md) — the global search bundle whose row ids this profile mounts.
- [All-prompts titles](../../experimental/session-title-all-prompts-llm/README.md) — the conversation-following title provider.
- [Usage statistics](../../experimental/client-ui-stats/README.md) — the Stats page mounted here.
- [NQ heartbeat](../../schedule/nq-heartbeat/README.md) — the daily inspection task and failure-alert watchdog.

-----

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The workbench, task center, and artifact panels are not part of this bundle yet.
- Workspace-level memory partitioning is not implemented; records are partitioned by owner and scope.
- The snapshot freeze lasts one Session. A resumed Session renders a fresh snapshot instead of reusing the previous rendering.
- Live share is not mounted: the share server is an external deployment whose owner identity must match it, and a shared PTC `run_code` program still runs under the owner's standing file policy rather than the share's workspace ceiling, so the optional bundle stays available in the plugin manager for trusted deployments only.

-----

<a id="dev-note"></a>
## Dev Note

Focused tests assert the patch contents, the composed entry tree after applying the patch over the base and web-app layers, the nq-standard preset declaration and registry resolution, and the profile template order. Broader composition checks belong to the Web app suite.

<details>
<summary>Maintainer context — click to expand</summary>

The memory row is inserted rather than patched because `dsh-base` does not mount NQ memory. Channel provenance is a write-time label; retrieval stays owner-scoped, matching the headless profile.

</details>
