---
description: "Package map for the plan group: the plan-mode feature that guides the agent to explore and design before executing, for users and maintainers navigating the group."
kind: "package-group"
---

# plan/ — plan collaboration state

English | [中文](README.zh.md)

## Summary

The `plan/` group provides the logged collaboration modes. Plan mode asks the agent to explore and design before executing, guided by instructions the deployment writes, and presents the finished plan for your approval before carrying it out; you enter and leave it with `/plan` and approve the plan or send the agent back to keep planning. Spec mode is a per-Session switch that admits a project's GitHub Spec Kit `/speckit-*` skills only while it is on. Both fold their state from the Session log, so resume, fork, and restart restore them. Plan mode guides rather than restricts: every tool stays available, and limits such as sandbox mode and approval prompts are configured separately. The group contains two packages, `plan-mode` and `spec-mode`.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Each package provides one complete mode; the subsystem reference owns the plan-mode contracts and each package README owns its own.

| Package | Role | ctx key |
|---|---|---|
| [`plan-mode/`](plan-mode/README.md) | Provides plan mode: `/plan` enters and leaves it, deployment guidance steers the agent while planning, and `exit_plan_mode` presents the finished plan for your review | `ctx.planMode` |
| [`spec-mode/`](spec-mode/README.md) | Provides Spec mode: a logged per-Session switch that admits the project's GitHub Spec Kit `/speckit-*` skills and reports the official setup steps when they are absent | `ctx.specMode` |

-----

<a id="related-documentation"></a>
## Related documentation

Start with the subsystem reference for the shared vocabulary, then read the design note for the decisions.

- [Plan mode subsystem reference](../../docs/subsystems/plan.md) — how plan mode works, its configuration, and the exit tool's behavior.
- [Plan-specific collaboration state](plan-mode/README.md) — the design decision behind plan mode.
- [Spec mode](spec-mode/README.md) — the per-Session switch and the admission gate it installs.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
