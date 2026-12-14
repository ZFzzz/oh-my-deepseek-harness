---
description: "The load_workspace_dependencies tool: absolute paths into a Python, Node.js, and pnpm payload, with installed-Python discovery when the payload ships no Python."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-workspace-dependencies

English | [中文](README.zh.md)

## Summary

Deployments that ship their own script runtimes (Desktop's primary runtime, or a container image layer) mount this tool so the agent can ask where the workspace Python, Node.js, and pnpm live. The tool returns absolute paths and recorded distribution versions; it changes neither `PATH` nor package-manager settings and never installs anything. The payload is either copied under the Harness home on first use (Desktop) or used where it lies (read-only carriers). A payload may omit Python — Desktop carriers do — and the tool then probes for a suitable installed interpreter, returning its paths or structured `needs-install` guidance.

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

Mount the plugin beside the tool registry with the payload directory. Configuration validation requires a nonempty `source` and rejects empty `root` or `systemPython` values before activation; all configured paths must be absolute. The bundled Office skills (`@deepseek-ai/dsh-skill-office`) reference this tool by name for their default interpreter.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-tool-workspace-dependencies'
  config:
    source: /path/to/primary-runtime
```

| Field | Default | Meaning |
|---|---|---|
| `source` | required | Absolute payload directory carrying `runtime.json` and `dependencies/`. |
| `root` | unset | Absolute installation directory under the Harness home. Set: the payload is copied there on the first call and reused while `runtime.json` is unchanged. Unset: the payload is validated and used in place; nothing is copied. |
| `systemPython` | unset | Absolute path of an installed Python interpreter, tried first when the payload ships no Python. Ignored while the payload bundles its own interpreter. |

### Payload layout

`runtime.json` records `desktopVersion`, `platform` (`win32`, `darwin`, or `linux`), `arch`, optional `payloadDigest`, optional top-level `python`, `node`, and `pnpm` versions, and the `pythonPackages` distribution-version map, empty when the payload ships no Python. A pnpm entry requires Node.js; a manifest without `python` must omit the map or leave it empty. Python libraries, including numpy and pandas, appear only in `pythonPackages`. Entries live under `dependencies/`: `python/bin/python3` (`python/python.exe` on Windows) with `site-packages` beneath it, and, when declared, `node/bin/node` with `node/node_modules` and `pnpm/bin/pnpm.mjs`. A manifest whose platform or architecture differs from the running process is rejected.

On macOS and Linux, the builder retains `python` and `python3` as relative links to the sibling versioned interpreter (for example, `python3.12`). Installation preserves these two aliases and materializes other links. Alias validation requires the exact sibling filename and a regular target file; carriers that cannot preserve links, including Python wheels, retain supported regular command files. Windows keeps its ordinary `python.exe` file.

The packaged `sdk` profile uses its bundled Python and Office skills by default; `DSH_PRIMARY_RUNTIME` overrides the resource location, and an empty value opts out. Source launches without a carrier default remain opt-in. See [runtime configuration](../../../python/sdk-runtime/README.md) for independent skill selection. Missing skill resources produce a startup warning; invalid or incomplete external runtime payloads fail the first tool call. Profile configuration changes require restarting the SDK process.

### Build a carrier payload

From a repository checkout with dependencies installed, `CI=true pnpm run prepare:primary-runtime --target linux-x64 --output /tmp/dsh-office` writes `primary-runtime/` and `office-skills/`. The shared [download lock](../../../scripts/primary-runtime/lock.json) also covers `linux-arm64`, `mac-arm64`, `mac-x64`, and `win-x64`. `--python-only` omits Node.js and pnpm; `--skip-python` omits Python and its libraries for carriers that resolve an installed interpreter, and is incompatible with `--python-only`. Desktop passes `--skip-python` for every Desktop target; other carriers keep bundled Python unless they pass the flag. `--cache` selects the hash-verified archive cache. The entry executes interpreter and Office read/write checks only for a native target. Cross-target builds require those checks on the target host before deployment.

A container can copy both directories into an immutable image layer and set `DSH_PRIMARY_RUNTIME` to the absolute `primary-runtime/` path. The SDK queries that payload in place. Desktop uses the same builder and retains its Harness-home installation and signing checks.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`readPrimaryRuntime` and build smoke checks share `parsePrimaryRuntime`. It validates the flat manifest and rejects duplicate normalized distribution names. Legacy `components` metadata is normalized in memory, retaining its consistency checks; a missing legacy distribution map becomes empty. Mixed flat and legacy version fields are rejected. Reads do not rewrite metadata, and equivalent normalized manifests can reuse an installed payload. `workspaceDependencyPaths` derives the platform-specific entries. `installPrimaryRuntime` copies into a staging directory, requires declared interpreters and scripts to be files and package roots to be directories, and swaps it into place while retaining the previous tree on failure; `resolvePrimaryRuntime` verifies the same entries without copying. The tool memoizes the first successful preparation for the plugin's lifetime. A Python-less manifest with declared distributions is rejected. Without bundled Python the tool probes installed interpreters in a fixed order — configured `systemPython`, the `PYTHON` environment variable, the Windows `py -3` launcher, `PATH`, then common installation directories — and requires Python 3.12 or 3.13, 64-bit, with importable numpy, pandas, python-docx, python-pptx, openpyxl, Pillow, lxml, and XlsxWriter. A suitable interpreter is reused for the plugin lifetime; unmet requirements re-probe on every call.

| File | Responsibility |
|---|---|
| [`src/index.ts`](src/index.ts) | Manifest validation, path derivation, in-place and installed preparation, tool registration. |
| [`src/system-python.ts`](src/system-python.ts) | Installed-interpreter candidates, capability probe, and installation guidance. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Office skills](../skill-office/README.md) — the workflows that call this tool for their interpreter.
- [Tool registry](../../core/tools/README.md) — registration and schemas.

-----

<a id="model-experience"></a>
## Model Experience

### Tool schema

#### What the model sees

The model sees the generated [`load_workspace_dependencies` schema](../../../docs/tool-catalog.md#deepseek-aidsh-tool-workspace-dependencies).

#### Token effect

Fixed schema cost per request where the tool is visible; the description names the bundled Office libraries so the model can choose the interpreter without loading a skill first.

#### KV Cache effect

Prefix-stable while the tool definition and visibility are unchanged.

### Tool result

#### What the model sees

One JSON object in one of three forms: bundled paths (`python`, `pythonPackages`, `pythonDistributions` from `runtime.json`); an installed interpreter with the same fields plus `pythonSource: "system"` and `pythonVersion`; or `status: "needs-install"` with the interpreter requirement, every probed candidate and why it failed, and download/configuration steps. `node`, `nodePackages`, and `pnpm` appear when the payload declares them. Repeated calls return the same object while the resolution stands.

#### Token effect

A few hundred characters per call; paths dominate.

#### KV Cache effect

Append-only tool result in the turn history; no prompt section is added.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Linux targets require glibc; musl payloads are not locked.
- Windows payloads used in place must already be executable from their carrier; the in-place mode performs no permission repair.
- Managed Python download is deferred: without a suitable installed interpreter the tool returns guidance, and the user installs Python and the required libraries themselves.
- Discovery honors user site-packages and virtual environments; the probe writes no bytecode and modifies no installation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

</details>
