---
description: "Spec mode for users and maintainers choosing, configuring, or debugging the per-Session switch that admits a project's GitHub Spec Kit skills."
kind: "package-reference"
---

# @deepseek-ai/dsh-spec-mode

English | [中文](README.zh.md)

## Summary

Spec mode is a per-Session switch for [GitHub Spec Kit](https://github.com/github/spec-kit)'s DeepSeek Harness integration. While it is on, the project's `/speckit-*` skills — the `.dsh/skills` trees that `specify init --integration dsh` writes — join the skill catalog, load through the `skill` tool, and answer an explicit `/speckit-*` line. While it is off, the default for every Session, those three paths reject the same names, other skills and ordinary chat are untouched, and project files are never modified. The switch is logged, so resume, fork, and restart restore it; enabling without Spec Kit reports the official setup commands instead of running them.

### Grill-me workflow

The adjacent **Grill-me** switch is independently logged per Session. `/grill on` enables task-driven clarification; it does not present a canned questionnaire. The model asks one task-specific question at a time with 2–4 options through `ask_user_question`, then calls `grill_propose_consensus` with goal, users, constraints, acceptance criteria, and exclusions. The Host displays that structured summary and records confirmation only when the user explicitly chooses **Confirm consensus**. Revision, cancellation, or a changed proposal remains unconfirmed. A tool execution guard holds tool calls (except clarification and consensus review) until confirmation. A new user task clears the prior summary and confirmation; question replies do not. If Spec mode is also on, its Spec Kit skills remain hidden until Grill-me is confirmed.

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

Mount the plugin beside `dsh-skill`, a skill provider such as `dsh-skill-filesystem`, and the model-facing consumer `dsh-tool-skill`. Collaborators then drive `ctx.specMode` or the `/spec` command; a capable UI shows the switch in the composer.

### When to choose it

Choose it when a project already uses Spec Kit and its `/speckit-*` skills should stay out of the catalog until a person asks for them. It changes only the skill family: it does not install Spec Kit, does not edit the project, and does not restrict any other tool.

### Mount and configure

The plugin takes no configuration. It needs `ctx.skills` and `ctx.sessionProjections`; the `/spec` command appears only when a command registry is composed, and the project check uses `ctx.workingDirectory` when present, otherwise the Session header directory.

```yaml
- name: '@deepseek-ai/dsh-spec-mode'
```

### The switch

`/spec on` enables Spec mode for the current Session and `/spec off` disables it; a bare `/spec` enables it. The command reports the state it settled on, so repeating it is safe. The same two transitions are available programmatically through `ctx.specMode.set(agent, active)`, and `ctx.specMode.get(agent)` reads the logged state.

### An uninitialized project

Enabling in a project without `.dsh/skills/speckit-*` reports the official setup, and nothing is executed for you:

```text
Install the Spec Kit CLI: `uv tool install specify-cli`.
Initialize the project: `specify init <project> --integration dsh` — or, in an existing project, `specify integration install dsh`.
Spec Kit then writes `.dsh/skills/speckit-<command>/SKILL.md` in the project; Spec mode picks those skills up without a restart.
```

After the installer writes the skill trees, the next request's catalog includes them; the provider's own watch invalidates the discovery cache.

### What is blocked while the switch is off

| Path | Off | On |
|---|---|---|
| Session skill catalog | the `speckit-*` entries are absent | entries render with the other skills |
| `skill` tool | the name reports unknown or no longer available | the body loads |
| Explicit `/speckit-*` line | the line stays ordinary prose | the rendered body is injected for that step |

The block sits in the skill registry's read path, so it applies to every consumer of the catalog — the model-facing catalog and loader, a user-invocable skill command, and a client listing — rather than to one surface's rendering.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

This section explains the design decisions behind the package and points at the code that realizes them; the observable behavior is fully covered in [Use this package](#use-this-package).

### Durable state

The package persists one log-only whole-value event, `spec/mode`, and the last logged value is the state; a Session that has none folds to inactive, which is what an older Session is. The switch appends immediately, including during an open turn: the next step's catalog assembly reads the new state through the projection, and a change cannot block that turn.

### The `/spec` command

The command child activates only when a command registry is composed, mirroring `dsh-plan-mode`. It rejects any argument other than `on` or `off` before touching the log, appends the transition, and then reads the catalog for the current project to report one of three outcomes: the available `speckit-*` names, the official setup steps for a project without them, or the setup steps with a note that no project directory is known. The mode is logged before that read, so the admission gate this package installs already admits the names the check is about to read.

### The admission gate

`ctx.skills.registerGate` (in `dsh-skill`) receives one rule named `spec-mode` during activation. The registry applies registered rules to every listed, snapshotted, and loaded skill after layer merging and after its catalog cache, so a rule whose decision changes with a Session's log needs no cache invalidation and a denied name never reaches the provider's body read. The rule admits every name outside `speckit-*`, and for that family requires a Session whose logged state is active: a lookup with no viewing scope, or with a scope that is not a live agent, cannot resolve a mode and therefore keeps the default of off.

### Session projection unit

The package awaits registration of the `spec` unit during activation. `init` is inactive; `apply` replaces the state on `spec/mode`; `view` serves `{ active }`. The fork and restart paths need nothing beyond that fold, so a resumed or forked Session reads its own logged value. Reading through `ctx.specMode` before activation settles fails explicitly instead of reporting inactive.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry: the `spec/mode` event, the `spec` projection, the `ctx.specMode` service, the `/spec` command, and the admission gate |
| [`src/types.ts`](src/types.ts) | The `spec` projection-key declaration and its wire value |
| [`src/client.ts`](src/client.ts) | Client-namespace re-export of the types outlet |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Plan mode](../plan-mode/README.md) — the logged collaboration mode whose event and projection pattern this package follows.
- [Skill registry](../../skill/skill/README.md) — the admission-gate extension point and its read-path contract.
- [tool-skill](../../skill/tool-skill/README.md) — the session catalog, the `skill` tool, and the explicit-invocation path that this package gates.
- [GitHub Spec Kit](https://github.com/github/spec-kit) — the upstream tool, its `dsh` integration, and the `/speckit-*` command family.

-----

<a id="model-experience"></a>
## Model Experience

### The session skill catalog while the switch is off

#### What the model sees

The `dsh-tool-skill` catalog omits every `speckit-*` skill of the project, exactly as if those skill trees did not exist; the `skill` tool answers the name as unknown, and an explicit `/speckit-*` line reaches the model as ordinary user prose. Other catalog entries are unchanged.

#### Token effect

Zero direct effect: omitted entries and absent bodies cost no tokens. Enabling the switch adds the project's catalog lines and pays for any body the model then loads.

#### KV Cache effect

The catalog message is published outside the reusable request prefix, so a switch never invalidates cached history; each transition appends the replacement catalog instead of rewriting earlier tokens.

### The session skill catalog while the switch is on

#### What the model sees

The catalog lists the project's `speckit-*` skills beside the other skills, and a loaded body arrives through the standard `<skill_content>` wrapper. An explicit `/speckit-<command>` line injects that body as instructions for the step.

#### Token effect

Each listed entry costs its description length; each loaded or explicitly invoked skill adds its body to the conversation.

#### KV Cache effect

Append-only growth: the replacement catalog and injected bodies are appended after the reusable prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Name-based family, not source-based** — the gate owns every `speckit-*` name regardless of the provider or directory that supplied it, so a user-level or bundled skill with that prefix is hidden too. A deployment that wants a different family needs its own gate.
- **Cold Sessions read as off** — a catalog read that resolves a preset scope instead of a live agent cannot see a logged mode, so a `speckit-*` name stays hidden there; a live Session always reads its own value.
- **Displaying the switch is the client's work** — this package exposes the `spec` projection and the `/spec` command; the composer control, its locale copy, and any pending indication belong to the client plugin that renders it.
- **The project check runs on enable only** — skill trees added while the switch is already on appear through the provider's watch or the next discovery; the banner text is not re-rendered.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The package follows `dsh-plan-mode`'s durable-state pattern but not its pending machinery: Spec mode changes no prompt section, so there is no request assembly to defer, and the switch can append from the command handler. The shared-seam question raised in plan mode's Dev Note stays open; this package adds one concrete second collaboration mode without extracting a generic registry.

</details>
