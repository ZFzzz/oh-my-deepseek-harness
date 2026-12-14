---
description: "The Subagent settings page on the dsh web client's Plugins page: delegation depth and capacity over the subagent namespace, and the models agents may choose over subagent-model-selection-settings, on one page with one save."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-settings-subagent

English | [中文](README.zh.md)

## Summary

Open **Agent teams** in the sidebar, or open **Subagent** in the Plugins page and select **Agent teams**, to set how deep and how wide delegation may go, which models agents may choose for their subagents, and reusable team roles and team templates. The page groups the two Host namespaces, `subagent` and `subagent-model-selection-settings`, under one save; it exists while the Host serves either and shows the sections it serves.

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

**Limits** holds **Maximum recursion depth** and **Subagent parallelism limit** side by side, stacking on narrow screens; the information button beside each label discloses its rule — a two-row depth example, and the count that capacity bounds — and a draft that is not a whole number in range blocks the save and says so under the field. Depth yields to a tool's own maximum; capacity counts every live subagent under one main agent across all levels, the main agent excluded.

**Model selection** stages its permission switch and the exact adapter routes together. Enabling requires at least one selected route; disabling keeps the selected routes for later. Routes the Host stored but no adapter advertises stay listed under **Saved but currently unavailable** and remain removable; a provider that failed to load is reported without hiding the others, and a failed load offers **Retry**.

**Team templates** group existing roles under a unique name. Add a template manually or use the development and review, planning/review/execution, or main-model plan → one subagent execution → main-model review example. The last example selects a unique catalog route for Luna 6.0 with `low` only when exactly one is advertised; otherwise it keeps `low` pending and blocks save until a model advertising `low` is selected. It never changes the main model route. Renaming a role updates team membership. Removing a role removes it from each team, and a team must retain at least one role to save.

**Team roles** gives each role a unique name, responsibility instructions, an optional model, and an optional reasoning effort supported by that exact model. Below the model selector each role states its effective model — its own route, or the child defaults that inherit the parent agent model — and below the effort selector its effective effort, showing the model's advertised default when no role override is set. The effort selector offers only advertised IDs; a model advertising none disables it and the page says why. A saved effort its model dropped stays visible but greyed out and explained, and the save stays blocked until that effort is replaced or cleared. A route the catalog no longer advertises stays listed and greyed out with its reason: the provider did not load, or the model was removed; Subagents still try that route and report the failure, and the role cannot pick an effort until the route is advertised again. Role models work independently of the arbitrary model-selection switch, and an empty model uses child defaults. Role edits apply to the next delegation and include the selected responsibilities in the child task.

One **Save** writes all sections through their two owning namespaces, each fenced by the revision its draft read. The writes are independent: a section the Host refuses keeps its draft with the failure reported while the other lands, and a model draft a newer Host revision superseded is reported as a conflict to discard rather than overwriting the newer routes. Leaving the page drops every draft.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The Host half is an empty `apply`, present only so the package holds a Loader row the client module system serves the browser half for. The browser half binds each namespace through `ctx.configForms.get`: `SubagentLimitsCardController` stages the limits over the shared `SettingsFormModel` of `ui-primitives`, with a field spec that admits safe whole numbers at or above each field's floor; `SubagentModelSelectionCardController` keeps its own draft because its permission, routes, roles, and teams save as one revision-fenced `mutate`, joins the stored routes with `remote.session.modelCatalog()`, and re-reads the catalogue on `llm/adapters-updated` and `settings/document-updated` while a connection reset drops its draft. `subagentCardFace` composes the two into the one face `SubagentCard` renders inside the shared `SettingsForm`, whose save validates both and writes the dirty ones. The shared page registers into `main` and the sidebar panel list as well as the Plugins page's `plugins.item` slot through `ctx.configForms.whileServed` over both namespaces.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [ui-plugin-manager](../ui-plugin-manager/README.md) — the Plugins page and the `plugins.item` slot the page registers into.
- [ui-settings](../ui-settings/README.md) — the settings scope and the served-namespace watch the page rides.
- [ui-primitives](../ui-primitives/README.md) — the settings form model and fields the limits section renders.
- [tool-subagent](../../subagent/tool-subagent/README.md) — the delegation tools that register both namespaces.

-----

<a id="model-experience"></a>
## Model Experience

None, as the package is a browser-side settings surface that registers no model surface.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **The catalogue re-reads on three signals only** — adapter changes, document commits, and reconnects; a provider that starts advertising without any of them shows up on the next of those or on **Retry**.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
