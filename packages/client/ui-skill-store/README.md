---
description: "Skill store main panel in the Web UI: search ClawHub, review static vetting reports, confirm installs, and manage store-installed skills."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-skill-store

English | [中文](README.zh.md)

## Summary

The Skill store is a global main panel, opened from the sidebar, that searches the ClawHub registry, reads one skill's published detail, runs the Host's static vetting report, and installs only after the reader confirms that report in a dialog. A second tab lists the skills the store manages and uninstalls them one by one with a confirmation. Every call goes through the Host `nqSkillStore` Remote; downloads, scans, and filesystem writes all happen Host-side, and the panel mounts only while the current Peer may read `nqSkillStore/list`.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` composition mounts this plugin beside `nq-skill-store`; the sidebar shows a Skill store entry right after the Memory center. The store tab auto-loads up to 20 registry hits when it opens — an empty query lists the registry's popular skills — and the manual search form stays available. Results render as cards with a category tag, publisher, version, and download/install/star counters; a chip row above the cards filters the current results by category, each chip showing its hit count, and the selected category survives a new search while it still has hits. Selecting a card loads its full SKILL.md detail in the companion pane. Vet & install downloads the archive and shows the static report — verdict, findings with file paths, and the file inventory; a danger verdict is never installable, and clean or caution reports open a confirmation dialog that names the skill and verdict before the Host installs it into the managed skill root. The Installed tab lists store-managed skills with their recorded version, size, and accepted verdict, shows the managed root path, and removes one skill per confirmed dialog.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The entry registers one `main` keyed occupant and one `sidebar.panellist` row inside `remoteAccess.whenAccess('nqSkillStore/list', ...)`, so both appear and retire together with the access answer. `createSkillStoreSource` owns the observable installed catalog — it reads on the first framework subscriber, refreshes after every acknowledged install or uninstall, invalidates on `connection/reset`, and retires outstanding reads with an epoch when the last subscriber leaves. Registry queries stay caller-owned: search and detail replies carry a request epoch so a stale reply never paints a newer selection, and in-flight vetting and install replies are invalidated by any selection change.

The Host capability returns typed prepare and install failure codes (`disabled`, `not-found`, `network`, `too-large`, `invalid-archive`, `bad-response`, `token-mismatch`, `vetting-danger`, `io-error`) that the page renders as localized inline errors; a token the Host no longer holds reads as expired, and the confirmation dialog is the only path that supplies one.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Access-gated panel and sidebar registration |
| [`src/client/skill-store-source.ts`](src/client/skill-store-source.ts) | Installed catalog and Remote action callbacks |
| [`src/client/SkillStorePage.tsx`](src/client/SkillStorePage.tsx) | Search, detail, report, confirm, and management flows |
| [`src/client/categories.ts`](src/client/categories.ts) | Keyword category classifier for search hits |
| [`src/client/locales.ts`](src/client/locales.ts) | `skill.store` dictionaries in eight languages |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [NQ skill store](../../skill/nq-skill-store/README.md) — the registry client, static vetting, and managed installer behind this panel.
- [NQ Web bundle](../../bundle/nq-web/README.md) — the composition that mounts this panel.
- [Slots](../../../docs/subsystems/slots.md) — framework readers and panel contributions.

<a id="model-experience"></a>
## Model Experience

None, as this browser package registers no model tools or automatic messages; installs reach model context only through the Host skill store and skill-filesystem discovery in later Sessions.

#### KV Cache effect

None directly. An install changes future Sessions' skill set; the current Session's frozen tool and skill snapshot and cached prompt prefix stay unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Search shows one page of at most 20 hits; there is no pagination or cursor follow-up yet.
- The report lists findings and the file inventory, but archived file bodies are shown only through the published SKILL.md detail.
- Version pinning records the label the registry served; choosing an older registry version is not exposed.

<a id="dev-note"></a>
### Dev Note

Focused tests cover the access-gated registration, the source's refresh and failure paths, the category classifier, and the page's auto-load, category filtering, search, vet, confirmed-install, and uninstall flows.

<details>
<summary>Maintainer context — click to expand</summary>

The managed skill root and every write decision live on the Host; the browser never supplies a filesystem path, so a panel caller cannot install outside the managed root.

</details>
