---
description: "Code review main panel in the Web UI: review a registered workspace change set and inspect the evidence-checked report with verdict, findings, checks, gaps, and Markdown/JSON export."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-code-review

English | [中文](README.zh.md)

## Summary

The Code review page is a global main panel, opened from the sidebar, that runs the Host's evidence-checked review over a registered workspace's change set and presents the frozen report with verdict, findings, checks, coverage gaps, and Markdown/JSON export. Every call goes through the Host `nqCodeReview` Remote, which validates the workspace path against its own registry; the browser only picks among registered workspaces. The panel and its sidebar entry mount only while the current Peer may read `nqCodeReview/workspaces`.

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

A development Web profile can mount this experimental panel alongside `nq-code-review`. When the peer has access, the sidebar shows a Code review entry. Opening it loads the registered workspaces without selecting or activating a Session. The form picks a workspace, a change range (working tree against HEAD, one commit, or a from/to ref range), and optional reviewer background text; Run starts a background review and the pane shows progress while the Host run is running, with a Cancel button that asks the Host to stop it.

A running review shows its phase (resolving target, reviewing, verifying evidence, writing report) and a Cancel button. A finished run shows the verdict banner (block, needs changes, no confirmed issue, or insufficient evidence) with the report summary, the frozen `base..head` short SHAs, the changed-file count, a stale warning when the target moved during the run, and Markdown/JSON export buttons that download the Host-serialized report. Findings carry severity, category, verification badge, confidence, location, problem, impact, trigger, an evidence code block, and an optional suggested-fix block; severity and category filters narrow the list. The checks table reports each command's status, exit code, duration, and collapsible output summary, and the coverage-gap list names rejected or unexamined areas. A failed run shows its typed failure message, including the CLI install instruction when `ocr` is missing. The recent-runs list reloads past results with each run's verdict and finding count; an evicted run reports that it no longer exists. Failed catalog reads show a retry notice, and a connection reset reloads the catalog.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The entry first mounts the generated `nqCodeReview` Remote contribution through `ctx.remote.$mount`, then registers one `main` keyed occupant and one `sidebar.panellist` row (order 16) inside `remoteAccess.whenAccess('nqCodeReview/workspaces', ...)`, so both appear and retire together with the access answer; disposal withdraws the page before the Remote. `createCodeReviewSource` owns one observable snapshot: it reads the workspace catalog and run list on the first framework subscriber, polls the viewed run's status every 2000 ms only while that run is running, invalidates on `connection/reset`, and retires outstanding reads with an epoch when the last subscriber leaves. Start is single-flight and maps the Host's typed rejections (`unknown-workspace`, `invalid-range`, `invalid-target`, `provider-unavailable`, `busy`) plus transport failures onto the snapshot; the page renders them as localized inline errors. `onExport` forwards the requested format to `nqCodeReview/report` and hands the serialized text and suggested file name to the page, which downloads it with a Blob.

The page derives everything from the `hooks.review` share through framework hooks and keeps only draft form state and the two filters locally; it subscribes to nothing itself. All copy lives in the typed `code.review` dictionaries in eight languages: zh is the key-set source of truth, en is fully translated, and ja/es/fr/de/ru/pt currently mirror en. Styling is a CSS Module over `--dsw-*` semantic tokens only, and the sidebar glyph is the primitives inspect icon.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Remote mount plus access-gated panel and sidebar registration |
| [`src/client/code-review-source.ts`](src/client/code-review-source.ts) | Observable catalog, run registry, viewed-run polling, and report export |
| [`src/client/CodeReviewPage.tsx`](src/client/CodeReviewPage.tsx) | Run form, phase progress, verdict report, filters, checks, gaps, and export |
| [`src/client/locales.ts`](src/client/locales.ts) | `code.review` dictionaries in eight languages |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [NQ code review](../nq-code-review/README.md) — the Host capability, CLI integration, and Remote this panel drives.
- [NQ Web bundle](../../bundle/nq-web/README.md) — the composition that mounts this panel.
- [Slots](../../../docs/subsystems/slots.md) — framework readers and panel contributions.

<a id="model-experience"></a>
## Model Experience

None, as this browser package registers no model tools or automatic messages; reviews reach model context only through the Host plugin's own `code_review_start` and `code_review_status` tools.

#### KV Cache effect

None directly. Panel activity changes no Session's prompt prefix.

## Known Limitations and Deferred Work

- Six locales (ja, es, fr, de, ru, pt) mirror the English copy until translated.
- Run history is the Host's in-memory registry: at most 20 finished runs survive, and a Host restart clears the list.
- Report export reads Host-serialized text and downloads it in the browser; the panel never writes report files itself.
- The form has no code-host URL input yet; every run reviews a registered local workspace.
- Progress is poll-based at a fixed 2000 ms interval; there is no streaming progress or log view.

<a id="dev-note"></a>
### Dev Note

Focused tests cover the access-gated registration and Remote routing including export, the source layer's polling, reset, validation, and failure paths, and the page's run form, phase progress, verdict and stale banners, filters, checks, gaps, export, and empty states.
