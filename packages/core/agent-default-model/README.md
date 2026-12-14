---
description: "The deployment default model selection for users and maintainers choosing, configuring, or debugging which model freshly created agents start on."
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-default-model

English | [中文](README.zh.md)

## Summary

Give newly created agents a shared default provider and model when their sessions do not specify one. Provider, model, and reasoning effort are live Config fields. Saved selections update the active profile patch and apply to subsequent reads; per-session selection belongs to the [Agent model API](../agent/README.md). A deployment may also configure no default, which is the first-run state before the user adds a model provider.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount this package wherever agents are created without an explicit model route. The service answers one question — which model should a fresh agent use? — so entry points that create agents consult it instead of re-implementing a default.

### Configure the default

A composition may name a provider and model, or name neither and leave first launch without a default. Consumers read the live references even when no configuration editor is mounted.

```yaml
- name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: deepseek
    model: deepseek-chat
```

| Field | Default | Meaning |
|---|---|---|
| `provider` | none | Registered provider route for fresh agents |
| `model` | none | Provider-owned model id for fresh agents |

Both fields are read together: a composition that names only one of them has no default, and a user who saves a selection later supplies both.

A deployment that ships no default still mounts this service. The first user adds a model provider and chooses a model before the first request, so an entry point that cannot start an Agent reads the absence from `defaultSelection()` and guides that setup instead of failing with an unclassified error.

The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-agent-default-model) lists every accepted field. `reasoningEffort` is optional; saving a selection without it removes that field from the profile’s complete config override.

### Read and change the default

`defaultSelection()` returns a detached `{ provider, model, reasoningEffort? }` for a newly created agent, or `undefined` while the deployment configures no default. `currentSelection()` is the same read for an entry point that cannot proceed without one: it throws `DefaultModelUnconfiguredError` (code `DEFAULT_MODEL_UNCONFIGURED`) instead of returning a selection it does not have. `saveSelection()` stores the complete selection for later agents.

```text
const selection = ctx.agentDefaultModel.defaultSelection()
if (selection === undefined) return // Guide the user to add a model provider.
await ctx.agentDefaultModel.saveSelection({ provider, model, reasoningEffort: 'high' })
```

Without a configuration editor, `saveSelection()` is a no-op. The service does not validate catalog membership; the consumer opening a model request owns availability diagnostics.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains how the service realizes the behavior above; the observable contract is covered in [Use this package](#use-this-package).

### Design concept

The service retains its validated Config references and samples them in `defaultSelection()`, which `currentSelection()` defers to. `saveSelection()` captures the submitted values and serializes profile writes in submission order, including overlapping callers. Each caller observes its own write failure; a rejected write does not prevent later saves. Session-specific selection takes precedence in the consumer.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Live default selection and profile-backed writes |

### Behavior notes

`defaultSelection()` returns a detached selection, or `undefined` while either half of the route is unset; `currentSelection()` throws for that case instead. A captured selection stays stable while later operations read updated Config references.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

The package-level contract is enough for most consumers; read these when you need the surrounding domain.

- [Core subsystem](../../../docs/subsystems/core.md) — the `Agent` handle and `AgentOptions` route selection.
- [agent-loop package](../agent-loop/README.md) — how agents resolve provider and model at request time.
- [Generated configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-agent-default-model) — every accepted config field and its source declaration.
- [Core group map](../README.md) — how the core packages compose.

-----

<a id="model-experience"></a>
## Model Experience

Indirectly, through the `ModelSelection` the service supplies to an entry point; request assembly and the provider adapters own the model-visible request.

#### KV Cache effect

Changing the default affects only agents that subsequently resolve from it. An existing session whose request log already names a selection keeps that selection, so this service does not invalidate its established prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>


These limits define the service's scope. They are current package constraints, not a task backlog.

- **One process-wide default** — the service owns a single default; per-session model selection belongs to the [Agent model API](../agent/README.md).
- **Persistence requires a profile configuration editor** — without it, saving a default does not retain the selection.
- **No default is per deployment, not per user** — the service reports the absence but owns no setup flow; the entry point that reads `undefined` (or catches `DEFAULT_MODEL_UNCONFIGURED`) supplies the guidance and the provider configuration.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
