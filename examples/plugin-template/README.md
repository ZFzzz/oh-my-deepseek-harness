---
description: "Nous·Quest plugin template: one configurable greeting tool to copy for new plugins."
kind: "package-reference"
---

# @nq-plugins/hello

English | [中文](README.zh.md)

## Overview

This package is the Nous·Quest plugin starting point. It registers one model-facing `hello` tool with a configurable greeting prefix, and demonstrates the package layout, configuration schema, tool contract, and test harness a new plugin needs. Scaffold a copy with `pnpm run nq:plugin:new <slug>` from the repository root.

## Table of contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model experience](#model-experience)
- [Known limitations and deferred work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Scaffold into the workspace (default target `packages/experimental/<slug>`):

```bash
pnpm run nq:plugin:new my-plugin --name @nq-plugins/my-plugin
pnpm install
```

Mount the new row in a profile overlay, following `cordis.patch.example.yml`:

```yaml
- insert:
    - id: my-plugin
      name: '@nq-plugins/my-plugin'
      config:
        greeting: '你好'
```

Develop with hot reload through `pnpm run dev:web`; the client bundle rebuilds on source changes. Run the package tests with `pnpm exec vitest run packages/experimental/my-plugin/tests`.

<a id="understand-the-implementation"></a>
## Understand the implementation

`src/index.ts` exports the cordis functional plugin face: `name`, `inject`, a schemastery `Config`, and `apply`. Registration is effect-based, so disposing the plugin fiber unregisters the tool. The tool follows the [tool authoring reference](../../docs/cookbook/adding-a-tool.md): validated arguments, one canonical JSON value, a model-facing renderer, and a generic presentation card.

<a id="model-experience"></a>
## Model experience

### Tool schema

#### What the model sees

One fixed tool `hello` with a required `who` string parameter and an object output `{ greeting: string }`; the description tells the model to use it when the user asks for a greeting.

#### Token impact

One short tool schema; the rendered result is a single greeting line.

#### KV cache impact

The tool registers once at mount with a session-independent description, so the request prefix stays stable across turns.

<a id="known-limitations-and-deferred-work"></a>
## Known limitations and deferred work

- The template targets in-repo development with `workspace:*` dependencies; publishing outside the repository requires replacing them with released versions.
- Skills (prompt-level capabilities) distribute through the ClawHub skill store; compiled plugins like this one distribute through a plugin-market index or a Git repository.
