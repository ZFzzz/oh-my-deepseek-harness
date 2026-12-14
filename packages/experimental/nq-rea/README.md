---
description: "NQ REA integration: opt-in registration of the rea-agents MCP server plus the bundled reverse-engineer-anything skill."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-rea

English | [中文](README.zh.md)

## Summary

This host plugin integrates [REA](https://github.com/morluto/rea) (reverse-engineer-anything) into NQ as an opt-in capability. When enabled, it registers the vendored upstream skill through the skill registry and contributes a stdio MCP entry that runs the pinned `rea-agents` npm release through `npx`. The plugin ships disabled: no skill, no server, no downloads until a deployment explicitly turns it on. REA is dual-use tooling intended for lawful analysis of artifacts you own or are authorized to examine.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` and `nq-headless` bundles mount this plugin with `enabled: false`. Flip the row to enable it:

```yaml
- insert:
    - id: nq-rea
      name: '@deepseek-ai/dsh-nq-rea'
      config:
        enabled: true
```

Once enabled, the `reverse-engineer-anything` skill appears in the session skill catalog and the MCP manager registers the `rea` server, whose tools the agent can call like any other MCP tools. The first enabled use downloads the pinned release through `npx -y rea-agents@<packageVersion> mcp`; static JavaScript/Electron analysis needs no native engine, while deeper providers (for example Ghidra or Hopper bridges) are installed by REA itself on demand.

| Config field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `false` | Registers the skill and the MCP server; false keeps the plugin inert. |
| `packageVersion` | `6.9.0` | Pinned `rea-agents` npm release launched by the command. |
| `command` | `npx` | Executable that runs the pinned release; an absolute wrapper path also works. |
| `cwd` | unset | Working directory for the server child process. |

Enable REA only for lawful purposes: security research, incident analysis, interoperability, preservation, and debugging software you own or are authorized to examine. The upstream disclaimer forbids DRM circumvention, cheats, unauthorized access, and copying protected code; obtaining authorization and complying with local law stays the operator's responsibility.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/index.ts` gates both registrations on `enabled`. The skill provider serves the vendored `assets/reverse-engineer-anything/` copy (SKILL.md body plus eight reference documents) with a directory `resourceBase`, so relative reference links resolve inside the package; the upstream frontmatter was removed because the provider supplies name, description, invocation, and skill-version metadata itself. MCP registration waits for `mcpManager` reactively, so compositions without it still load the skill; a duplicate server name or invalid entry is logged and contained, never failing the composition. `upstream/source.json` records the upstream release and the six documented term substitutions required by `verify-concrete-terms`; `upstream/integrity.json` pins every shipped byte with sha256, and the tests verify both.

<a id="model-experience"></a>
## Model Experience

Indirectly, through `dsh-tool-skill`, which renders the bundled skill catalog entry and loaded body, and through the MCP manager, which owns every `rea` server tool schema and result.

#### KV Cache effect

A disabled plugin adds no request content. When enabled, the skill catalog entry and any loaded body change the provider KV prefix at their insertion points, and the registered server's tool schemas join the advertised tool list.

## Known Limitations and Deferred Work

- The first enabled use needs network access for `npx` to download the pinned release; air-gapped deployments must pre-install `rea-agents` and point `command` at a local wrapper.
- The skill text is pinned to upstream release 6.9.0 (skill version 62); newer upstream capabilities require a deliberate asset refresh with updated integrity digests.
- Native analysis engines are not bundled; REA downloads or locates them on demand, and some providers are platform-specific.
- The wrapper registers one fixed server name (`rea`); a configured entry with the same name wins, and the wrapper logs and stays skill-only.

<a id="dev-note"></a>
### Dev Note

Tests cover the disabled default, the enabled skill/MCP registration round-trip, custom command/version/cwd pass-through, late manager mounting, disposal, duplicate-name containment, and the vendored-asset integrity manifest.
