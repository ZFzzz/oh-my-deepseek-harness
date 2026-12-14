---
description: "Memory center main panel in the Web UI: review, search, create, correct, and forget the deployment's durable layered memory."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-memory-center

English | [中文](README.zh.md)

## Summary

The Memory center is a global main panel, opened from the sidebar, that lists the deployment's durable short-term and long-term memory and lets the reader search, filter, create, correct, archive, and delete records. Every call goes through the Host `nqMemory` Remote, which stamps the deployment's owner partition; the browser never supplies an identity. The panel, its sidebar entry, and the chat save-as-memory entry mount only while the current Peer may read `nqMemory/list`. Every record carries one explicit recall scope: cross-project, its workspace including worktrees, or manual.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` composition mounts this plugin beside `nq-memory`; the sidebar then shows a Memory center entry between the Tasks page and the later utility entries. Opening it lists the owner partition's active records, best match first, without selecting or activating a Session.

The Host searches titles, content, and tags across the owner partition and returns a bounded page of matches. Layer and archive filters apply to the whole catalog. Open a record to edit its contents, retention, archive state, or recall scope; a save is confirmed only after the Host acknowledges the write. Archived, expired, and deleted records leave future recall.

The same access window mounts the chat save-as-memory entry: an icon button in the finalized assistant message's action row opens a per-session dialog prefilled with the message text. The dialog assigns the same explicit recall scopes, starting at manual, and confirms only after the Host acknowledges the write — success closes the draft and toasts over the composer, while a rejection keeps the draft open with the typed failure. The button renders only while the Peer may call `nqMemory/save`.

Select a record to see its source chat, recall scope, workspace title, and last recorded automatic recall. A cross-project preference injects into every chat, a project convention recalls only in its workspace, including worktrees inside it, and a manual record stays reviewable without automatic injection. The editor assigns the scope and, for a project convention, picks the workspace from the Host's registered projects. A per-record verification renders the exact snapshot a fresh session of the record's project would receive for a simulated message, using the Host's real recall pipeline. Pause a project from any of its records to stop new automatic recall and model memory tools in that project; the paused projects list can resume a project even after its last record is deleted, and pausing does not remove memories already present in conversation history.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The entry registers one `main` keyed occupant and one `sidebar.panellist` row inside `remoteAccess.whenAccess('nqMemory/list', ...)`, so both appear and retire together with the access answer. `createMemorySource` owns one observable catalog: it reads on the first framework subscriber, refreshes after every acknowledged mutation, invalidates on `connection/reset`, and retires outstanding reads with an epoch when the last subscriber leaves. Mutations retain visible rows until an authoritative list read succeeds; a deletion in flight marks its row instead of removing it early.

The Host service clamps the list limit to 1–200 (default 50), reads the owner and channel from deployment config, and maps save rejections to typed codes (`sensitive-content`, `owner-mismatch`, `invalid-input`) that the page renders as localized inline errors. Each catalog read also fetches `nqMemory/projects`; a failed project read keeps the previous picker list while the record listing owns the visible error state. `nqMemory/verifyRecall` answers the per-record verification without touching the catalog or any live session snapshot. The page keeps drafts local: opening a record or the create form resets the draft and the verification result, and a refresh that removed the selected record returns the editor to its resting state.

### Source map

| File | Role |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | Access-gated panel and sidebar registration |
| [`src/client/memory-source.ts`](src/client/memory-source.ts) | Observable catalog and mutation callbacks |
| [`src/client/MemoryCenterPage.tsx`](src/client/MemoryCenterPage.tsx) | List, filters, editor, and confirmed deletion |
| [`src/client/save-memory.ts`](src/client/save-memory.ts) | Per-session save-as-memory draft and acknowledged-write confirmation |
| [`src/client/SaveMemoryActions.tsx`](src/client/SaveMemoryActions.tsx) | Assistant-action entry opening the dialog with the message text |
| [`src/client/SaveMemoryDialog.tsx`](src/client/SaveMemoryDialog.tsx) | Composer-overlay dialog and success toast |
| [`src/client/locales.ts`](src/client/locales.ts) | `memory.center` dictionaries in eight languages |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [NQ memory](../../memory/nq-memory/README.md) — the layered store, retrieval, and Host Remote this panel reads and corrects.
- [NQ Web bundle](../../bundle/nq-web/README.md) — the composition that mounts this panel.
- [Slots](../../../docs/subsystems/slots.md) — framework readers and panel contributions.

<a id="model-experience"></a>
## Model Experience

None, as this browser package registers no model tools or automatic messages; corrections reach model context only through the Host memory store's own session-scoped contribution.

#### KV Cache effect

None directly. A correction takes effect when the next model request refreshes the memory snapshot.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Editing is per record; there is no bulk archive or merge.
- The panel shows the deployment's single owner partition; the catalog has no project filter.

<a id="dev-note"></a>
### Dev Note

Focused tests cover the access-gated registration, the catalog source's refresh and failure paths, the page's search, edit, and confirmed deletion flows, the explicit recall-scope assignment with the workspace picker, the fresh-session verification's included, excluded, paused, and failed outcomes, and the save-as-memory surface's acknowledged-write confirmation, typed rejections, and chat-entry registration lifecycle.

<details>
<summary>Maintainer context — click to expand</summary>

The owner partition comes from the Host service's deployment config, never from a request field, so a browser caller cannot read or write another partition through this panel.

</details>
