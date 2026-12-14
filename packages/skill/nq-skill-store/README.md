---
description: "NQ skill store: search ClawHub, statically vet skill archives, and install confirmed skills into the managed skill root."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-skill-store

English | [中文](README.zh.md)

## Summary

This host plugin connects the agent to the public ClawHub registry with two fixed tools: `skill_store_search` and `skill_store_install`. Every archive is downloaded through a bounded, read-only client, scanned statically for red flags (piped shell installers, encoded payloads, credential paths, escaping zip entries, unexpected binaries), and only written to the managed skill root after an explicit confirmation that carries the vetting report's content-bound token. The store never executes downloaded content; installed skills surface through the existing skill-filesystem discovery in the next session.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` and `nq-headless` bundles mount this plugin; the Web build additionally shows the `ui-skill-store` panel. No config is required for the defaults. Set `enabled: false` on the loader row to mount the store inert (no tools, no Remote); tune `baseUrl`, `maxArchiveBytes`, `maxFiles`, `maxFileBytes`, `requestTimeoutMs`, or `installRoot` to change registry, size caps, timeout, or the managed root.

| Tool | What it does |
| --- | --- |
| `skill_store_search` | Queries ClawHub (`GET /skills?q=`) and returns slugs, summaries, versions, and popularity with source and fetch time. |
| `skill_store_install` | Two-phase: without `confirm` it downloads and vets one slug and returns the report plus a `reportToken`; with `confirm: true` and the matching token it installs into the managed skill root. |

<a id="understand-the-implementation"></a>
## Understand the implementation

The ClawHub client is a plain `fetch` wrapper with an `AbortSignal.timeout`, a `content-length` pre-check, and a post-download byte cap; every response field is coerced, never trusted. Archives decompress through fflate under entry-count and per-file size limits, single top-level directories are unwrapped, and vetting (`vetEntries`) scans normalized text per line against fixed danger/caution rules plus binary magic numbers and zip-slip paths, always requiring a root `SKILL.md`. A prepared report is cached under a sha256 token of slug, version, and content digest (10-minute TTL, at most 16 pending); `install` refuses danger verdicts and mismatched tokens. Writes go through a staging directory renamed into `<dshHome>/skills/<slug>` and are recorded in `<dshHome>/skill-store/installed.json`, which scopes `list` and `uninstall` to store-managed skills only. The browser panel reaches all of this through the generated `nqSkillStore` Remote; the Host owns every path decision.

<a id="model-experience"></a>
## Model Experience

### Tool schemas

#### What the model sees

The two fixed tool schemas documented in the [NQ skill-store catalog section](../../../docs/tool-catalog.md#deepseek-aidsh-nq-skill-store): `skill_store_search` (optional query and limit) and `skill_store_install` (slug, optional version, `confirm`, `reportToken`), each with a typed output schema and a bounded text render of report lines.

#### Token effect

Search renders one short line per hit and install renders the vetting report capped at 20 findings, so registry text cannot flood the context; results always carry the registry source and fetch time.

#### KV Cache effect

Both tools register once at mount with constant descriptions independent of session state, so request prefixes stay stable across turns; the pending-report cache and installs change no advertised schema.

## Known Limitations and Deferred Work

- The registry serves the latest version; a recorded `version` pins the manifest label but cannot force an older archive.
- Vetting is a static scan, not a sandbox: it flags patterns like piped installers and credential paths, and reading the vetted `SKILL.md` before confirming stays part of the flow.
- Pending report tokens live in process memory only; a Host restart requires a fresh prepare.
- Installs land in the one managed root; per-workspace skill roots are out of scope.

<a id="dev-note"></a>
### Dev Note

Tests cover the ClawHub client, prepare-time vetting, the staged install/list/uninstall flow, and the plugin mount against a stub registry.
