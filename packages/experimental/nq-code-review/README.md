---
description: "NQ code review: freeze a local change set, run the bundled open-code-review CLI, validate every finding against the head source, execute configured checks, and publish durable Markdown and JSON reports."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-code-review

English | [中文](README.zh.md)

## Summary

This host plugin wraps the Alibaba open-code-review CLI (`ocr`) as the `ctx.nqCodeReview` capability. A run freezes one local change set, asks the CLI for candidate findings, validates every candidate against the head source, executes configured checks, and persists an evidence-checked report. The CLI is Apache-2.0 upstream software that this package invokes as a subprocess; no upstream code is copied. Model credentials reach the child process only, and no credential enters argv, reports, or the durable store.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

This experimental plugin is available for development in the repository. A development profile that mounts the plugin needs an `ocr` executable. The executable receives the selected Agent model endpoint and credential at run time. Native Anthropic routes use Messages. Other configured routes use OpenAI-compatible mode. Set `enabled: false` on the loader row to disable registration.

| Config field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | When false the plugin mounts inert. |
| `executable` | `'ocr'` | CLI executable name or absolute path. |
| `timeoutMs` | `900000` | Wall-clock deadline for one review, 1000–3600000 ms. |
| `graceMs` | `5000` | Termination grace period, 100–60000 ms. |
| `maxOutputBytes` | `33554432` | Captured bytes per output stream, 1–256 MiB. |
| `concurrency` | `8` | Parallel reviewer workers passed to the CLI, 1–64. |
| `taskTimeoutMinutes` | `15` | Per-task CLI timeout (`--timeout`), 1–120 minutes. |
| `maxTokensBudget` | `0` | CLI token budget (`--max-tokens-budget` when > 0); 0 means unlimited. |
| `maxConcurrentReviews` | `1` | Global cap on simultaneously running reviews, 1–8. |
| `dataRoot` | `<dshHome>/code-review/runs` | Durable run directory; reports and diffs live under one child per run. |
| `defaultBackground` | unset | Reviewer background context used when a request carries none. |
| `checks` | `[]` | Checks executed after the reviewer; each item is `{ name, command }` with a literal argv command. |
| `checkTimeoutMs` | `300000` | Wall-clock deadline for one check command, 1000–3600000 ms. |

A review request selects an omitted target (working tree against `HEAD`), one `commit`, or a `from`/`to` range; `to` may be omitted to review from a base through the working tree. Legacy top-level `commit`/`from`/`to` fields map onto the same target. A CODING DevOps merge URL (`/p/<project>/d/<repository>/git/merge/<number>`) is parsed by `src/code-host.ts`, but this build has no internal provider yet, so the request returns `provider-unavailable`; any other URL returns `invalid-target`. The package ships `scripts/probe-coding-merge.mjs` for a read-only intranet probe.

<a id="understand-the-implementation"></a>
## Understand the implementation

Each run moves through four phases: `resolving-target`, `reviewing`, `verifying`, and `reporting`. Target resolution runs literal Git commands through a narrow argv seam: `git rev-parse`, `git diff --no-ext-diff --unified=3`, `git diff --name-status --find-renames`, and `git status --porcelain`. The run freezes `baseCommit`, `headCommit`, the unified diff, a SHA-256 of that diff, and a sorted per-file summary. Working-tree reviews include untracked paths from porcelain output; commit and committed-range reviews read the head source through `git show <head>:<path>`.

The reviewer keeps the existing `ocr review --repo <workspacePath> --format json --audience agent` invocation plus range, background, concurrency, timeout, and token-budget flags. Envelope parsing remains defensive: unknown categories and severities stay raw for validation, text is capped at 20000 characters per field, and at most 500 findings are retained. The parser drops the CLI's `thinking` field entirely.

Evidence validation then enforces the report contract. A finding is dropped when its path is not in the frozen change set, the head source cannot be read, or its line range falls outside `1..lineCount`. When the reviewer supplies `existing_code`, its non-empty normalized lines must appear in the head source inside a ±5 line window around the reported range; a match yields `confirmed`, otherwise the finding is dropped with an `evidence-not-found` gap. Without an excerpt the finding stays `plausible`. Titles come from the first sentence, impact and trigger come from labeled sections (`影响`/`Impact`, `触发`/`Trigger`), and a missing label downgrades a confirmed finding to `plausible` rather than inventing certainty. Findings are fingerprint-deduplicated (`sha256(path|startLine|endLine|category|normalized title)`) and sorted by severity, path, and line.

Configured checks run after the reviewer with a literal argv array, the workspace as cwd, a bounded deadline, and a bounded output tail. An empty `checks` list records a `checks-not-run` gap. The run re-resolves the target after review and verification; a changed `headCommit` or `diffSha256` keeps the report but marks it stale, sets `insufficient-evidence`, and adds a `target-changed` gap. Verdicts follow the fixed ladder: confirmed blocker → `block`; confirmed high or medium → `needs-changes`; failed check → `needs-changes`; plausible-only findings → `no-confirmed-issue`; no findings and no checks → `insufficient-evidence`.

Every settled run is persisted under `resolveDshHome()/code-review/runs/<runId>/` as `meta.json`, `report.json`, `report.md`, and `diff.patch`. Writes stage a temporary file and rename it, and a write failure surfaces as `report-write-failed`. Mounting loads the newest 20 runs by `startedAt` and removes older directories, so history survives a Host restart; a run left `running` by a previous process reloads as `cancelled`. The capability keeps one active run per workspace and enforces `maxConcurrentReviews` globally. `cancel` aborts the reviewer and any running check; disposal aborts every active run and awaits settlement.

<a id="model-experience"></a>
## Model Experience

### Tool schemas

#### What the model sees

The [plugin source](src/index.ts) defines two tools: `code_review_start` (registered workspace path plus working-tree, single-commit, or from/to ref-range selection, or a URL that reports `provider-unavailable`) and `code_review_status` (one `runId`). Status reports state, phase, verdict, up to 50 findings with evidence verification, up to 20 checks, up to 20 gaps, and omitted counts.

#### Token effect

The status render lists at most 50 findings as one line each, clips free text per field, and omits additional checks and gaps with counts, so a reviewer cannot flood the context; the review panel and exported report retain the full list.

#### KV Cache effect

Both tools register once at mount with constant descriptions independent of session state, so request prefixes stay stable across turns.

## Known Limitations and Deferred Work

- There is no internal code-host provider yet: review URLs return `provider-unavailable`, and local workspaces are the only supported source.
- `ocr` remains the only reviewer backend; multi-reviewer planning and an independent verifier are not part of this build.
- Reports are read-only: the plugin does not modify code, publish comments, or request changes.
- Progress is poll-based; the CLI emits no streaming events, so a running review shows only its phase.
- A desktop build must contain the target-platform review executable; a missing optional package is reported as an installation error.
- Findings are bounded per run (500 findings before validation, 20000 characters per field); oversized reviews are truncated, not paged.

<a id="dev-note"></a>
### Dev Note

Focused tests cover working-tree, commit, and range target resolution through a fake Git seam; head-source reads; evidence confirmation and rejection; severity and category mapping; deduplication and verdicts; checks; stale detection; typed failures; cancellation; durable reload and pruning; report export; and the plugin mount with its Remote and tools. No test spawns real git or ocr.
