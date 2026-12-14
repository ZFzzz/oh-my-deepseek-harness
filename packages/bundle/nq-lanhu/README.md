---
description: "NQ built-in Lanhu design-to-code context over the vendored lanhu-context-mcp server."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-lanhu

English | [中文](README.zh.md)

## Summary

This bundle registers the vendored `lanhu-context-mcp` server through the Host MCP manager. The agent gets one tool, `get_design_context`: pass a Lanhu design URL and receive the page HTML, CSS, design tokens, and slice mappings needed to recreate the page as code.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Add `@deepseek-ai/dsh-nq-lanhu` to the profile bundle list (the `nq-web` template already does). Then configure a token, either in the bundle row config:

```yaml
- id: nq-lanhu
  config:
    token: <your LANHU_TOKEN>
    tailwindcss: true
```

or by exporting `LANHU_TOKEN` in the host environment. The token may also use a `${credential:…}` template, which the MCP manager expands at spawn time. Without a token the server stays inert and logs one line; nothing else in the composition changes.

Useful config fields: `tailwindcss` + `twVersion` (3 or 4) convert CSS to Tailwind utilities, `skipSlices` keeps remote image URLs instead of downloading slice mappings, `unitScale` rescales px values for 1x designs, `mode` (`inline` or `files`) and `outDir` set the default output shape, `promptLang` defaults to `zh-CN`.

<a id="understand-the-implementation"></a>
## Understand the implementation

The wrapper resolves `lanhu-context-mcp/dist/run.mjs` from the vendored workspace package and registers a stdio entry named `lanhu` with `command: process.execPath`. The token travels through the child environment, never the argument list. Registration is reactive: compositions without the MCP manager load the bundle without failing, and a later manager mount arms the server. Plugin disposal withdraws the registration, and a duplicate server name degrades to a warning.

The vendored payload keeps its upstream MIT license and byte-for-byte runtime files; `upstream/integrity.json` records the hashes and `upstream/provenance.json` the npm pack identity.

<a id="model-experience"></a>
## Model Experience

Indirectly, through the Host MCP manager, which mounts the vendored server whose `get_design_context` tool owns every model-facing schema and result.

#### KV Cache effect

The wrapper adds no prompt section; without a token the server stays inert and request prefixes are unchanged, while a configured token adds the single fixed tool schema once at registration and keeps it stable across turns.

## Known Limitations and Deferred Work

- The upstream server needs network access to Lanhu APIs; design URLs must carry `tid`, `pid`, and `image_id` parameters.
- Slice downloads write into the server working directory; set `cwd` to the project root when the host starts elsewhere.
- Interactive verification against a real Lanhu design requires a personal token and is not part of the offline test suite.

<a id="dev-note"></a>
### Dev Note

The wrapper test mounts the bundle patch once and verifies the vendored runtime byte-for-byte against `upstream/integrity.json`; `upstream/provenance.json` records the source and license.
