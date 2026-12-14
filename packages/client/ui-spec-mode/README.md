---
description: "Spec-mode switch for the Web GUI: the composer control that shows whether the session's Spec Kit skills are admitted and turns them on or off; for users and maintainers of Spec mode."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-spec-mode

English | [中文](README.zh.md)

## Summary

Spec mode admits a project's GitHub Spec Kit `/speckit-*` skills only while it is on. This package puts that switch in the composer tool row: one always-visible control that reports the session's logged mode and sends `/spec on` or `/spec off` when pressed. It renders nothing in a composition that mounts no Spec mode host plugin, and it never decides the state itself — the Host logs the change and the session projection reports it back. Enabling in a project without Spec Kit reports the official setup steps through the command result.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount the browser row beside the host plugin `@deepseek-ai/dsh-spec-mode`. The switch then appears in every session's composer, off by default.

### The switch

The control is a toggle: pressed means the session's Spec mode is logged on. Press it to send the opposite `/spec` command; the label, the accessible name, and the tooltip state the current mode and what a press will do. While the command is in flight the control is busy and disabled, and a failure — an unreachable Host, or a profile whose Host mounts no `/spec` command — shows a localized failure line under the switch without hiding it.

### What it does not do

It does not install Spec Kit, does not edit project files, and does not filter any skill itself: hiding and admitting the `speckit-*` family happens in the skill registry's read path, so this control is a switch over that decision, not its implementation.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains where the switch gets its state and how a press reaches the Host; the observable behavior is fully covered in [Use this package](#use-this-package).

### Seat and registration

The plugin occupies the `conversation.input.right` list seat that `dsh-client-ui-conversation` declares, in the compact tool row beside the other session controls, at order 30. The contribution is registered through `ctx.slots.inject`, so it appears only after the Conversation package declares the seat and disappears with either side's teardown.

### State

The component reads `useProjection('spec')` from the standard session props. The value is the Host-folded projection of the session log, so a reload, a fork, or a second tab shows the same mode, and the component holds no mirror of it. An absent value means the composition mounts no Spec mode host plugin, and the component renders nothing.

### The transition

Pressing the switch calls the injected `dispatch` with the opposite slash command. `dispatch` executes it through the client Session's own command channel, so the press produces the same logged `command/run`/`command/done` pair a typed line would, and the `/spec` handler on the Host owns the state change. The injected face folds the outcome into `null` (admitted) or a failure line that the component shows as the localized failure status with the raw text in its title.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Registration, the injected `dispatch`, the `spec` dictionary namespace, and the node-half no-op |
| [`src/client/SpecModeControl.tsx`](src/client/SpecModeControl.tsx) | The switch component over the projection view |
| [`src/client/locales.ts`](src/client/locales.ts) | Shipped copy for every product language |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Spec mode host package](../../plan/spec-mode/README.md) — the logged mode, the `/spec` command, and the admission gate this switch drives.
- [Plan mode](../../client/ui-plan/README.md) — the neighbouring composer mode control whose seat and copy conventions this one follows.
- [Skill registry](../../skill/skill/README.md) — the read path that hides and admits the `speckit-*` family.

-----

<a id="model-experience"></a>
## Model Experience

None, as the switch only sends the same `/spec` command a typed line would and `@deepseek-ai/dsh-spec-mode` owns the catalog effect that mode has.

#### KV Cache effect

Pressing the switch changes no system prompt and no tool declaration, so it never invalidates a reusable prefix; the next request's catalog message is appended, not rewritten.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Hidden without the host plugin** — a profile that mounts this browser row but not `@deepseek-ai/dsh-spec-mode` shows no control at all, rather than a switch that cannot work.
- **No pending selection** — the switch reports the logged state only; a press shows busy until the Host's command settles, and there is no separate "applies from the next step" indication.
- **No setup guidance of its own** — the official Spec Kit steps arrive as the `/spec on` command result in the transcript; this control does not duplicate them in the composer.

### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The switch could have flipped a local state and awaited the projection, the way an optimistic control usually does. It does not: the projection is the only authority, which keeps two tabs and a replayed session from disagreeing at the cost of one round trip per press.

</details>
