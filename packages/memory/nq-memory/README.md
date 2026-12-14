---
description: "NQ layered agent memory for users and maintainers configuring durable short-term, long-term, and cross-channel recall over DSH storage."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-memory

English | [中文](README.zh.md)

## Summary

This NQ package adds durable memory on top of DSH storage domains. The current session remains the zeroth layer through the existing session log; explicit `memory_write` calls add an expiring short-term layer and a durable long-term layer. Deterministic retrieval selects a bounded snapshot for future model turns, `memory_refresh` re-renders it on demand, and `memory_search`, `memory_read`, and `memory_forget` find, expand, and remove retained records. Pattern checks reject obvious credentials before persistence.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin after the storage domain, tools, and system prompt. The base and headless profiles already provide those services; the NQ headless profile mounts this package with local deployment defaults.

### Minimal configuration

| Field | Default | Meaning |
|---|---|---|
| `defaultOwner` | `local` | Memory partition used until a deployment supplies authenticated identity mapping |
| `defaultChannel` | `agent` | Provenance label for records written through this entry point |
| `shortTermTtlDays` | `14` | Default lifetime for `short` records |
| `maxRecords` | `5000` | Oldest-record eviction bound for the memory table |
| `contextRecords` | `12` | Maximum records injected into one prompt snapshot |
| `contextMaxChars` | `6000` | Maximum characters in one prompt snapshot body |
| `snapshotMode` | `session` | `session` freezes the rendered snapshot per Session for cache stability; `turn` re-renders each time, and `project` recalls pinned preferences and relevant project records |

Saving project memory without a record ID reuses an active unpinned record with the same normalized body, owner, project, layer, and scope.

The generated [configuration catalog](../../../docs/config-catalog.md) is the exhaustive source for accepted fields and their JSDoc.

### Memory type tags

Every record should start its tag list with one type tag so review, search, and retention stay predictable. Topic tags follow the type tag, for example `project`, `nqagent`, `build`.

| Type | First tag | Typical layer | Content |
|---|---|---|---|
| User preference | `preference` | `long` | Stable preferences such as language, reply style, and tool choices |
| Project fact | `project` | `long` | Project decisions, conventions, and environment facts |
| Operations lesson | `ops-lesson` | `long` | Incident lessons, runbook steps, and service quirks |
| Finance preference | `finance` | `long` | Data-source preferences, watchlists, and analysis rules |
| Correction | `correction` | `long` | User corrections of earlier behavior or stored facts |
| Temporary task state | `task-state` | `short` | Bounded state of an in-progress task that should expire |

When a correction replaces a stored fact, pass the existing record `id` so the old version is superseded instead of duplicated. Type tags are conventions enforced by prompt guidance, not a schema enum, so existing records remain valid.

<a id="understand-the-implementation"></a>
## Understand the implementation

Records live in the `nq_memory` storage-domain table and use per-record JSON documents so deletion and retention writes stay isolated. Each record carries owner, source channel, scope, timestamps, tags, importance, layer, expiry, and archive state. `scope: "owner"` is the default; `scope: "global"` permits sharing across channels for the same owner and must be used only for facts safe to share.

Records also carry the provenance and history review needs. `extractor` and `sourceRevision` name what produced the text and which source Session revision it was confirmed against, `sourceSeqFrom` and `sourceSeqTo` bound the source events it was derived from, `contentVersion` counts text revisions, `confidence` holds extraction confidence, `lastVerifiedAt` is the last successful write or confirmation, and `useCount` with `accessedAt` counts automatic recalls and names the most recent one. `supersedes` lists the records a write replaced and `supersededBy` names the record that replaced this one. The domain declares version 2 with version 1 compatible, so records written before these optional fields existed stay readable and keep their identity; the next write of a record fills them in.

Retrieval ranks on lexical relevance first, then recency, importance, confidence, and recorded use, so a topical record still outranks a stale popular one. Expired, archived, and replaced records are dropped before selection, the string budget is applied after ranking, and every injected line keeps its record id and source channel. Confirming a candidate first compares it with the project's live records: the same or a contained statement is a `duplicate` and stores no second copy, a different statement about the same subject is a `conflict` that replaces the stored record through `supersededBy` once a human confirms it, and anything else is new. The candidate carries that relation so review can show it, and no path overwrites a record without a confirmation.

Permanently deleting a Session forgets its memory. The Host reconciles the Session store's durable deletion intents at startup and whenever a conversation opens, then forgets every affected source through the same tombstoned removal `forgetSource` performs, so later extraction cannot bring the fact back. Closing a Session is not deletion and keeps its memory.

Backup and import round-trip through the service: `listAll(ownerId)` reads every retained record of one partition in stable creation order regardless of status or expiry, and `importRecords(ownerId, records)` adopts candidate records after schema validation, a credential-material check, and deduplication against the partition and the batch. Each input record resolves to one `MemoryImportOutcome` indexed against the input array — `imported` (with the stored id), `duplicate`, `sensitive`, or `invalid` — so callers report accepted and rejected records individually; accepted records keep their provenance fields and timestamps.

Nous·Quest Web and command-line profiles use `project` mode. The Host identifies the project through the workspace registry: the deepest registered workspace whose canonical directory contains the Session's canonical working directory owns the project, so worktrees and subdirectories inside a workspace share its memory while other workspaces stay isolated. Without a workspace registry the raw Session directory digest stands. A record written under an earlier raw-directory digest stays recallable through that digest as a project alias, and pausing any alias pauses the project. Each request includes pinned long-term preferences before records matching the latest human input in the same project, up to six records and 3,600 characters by default. Memory-center saves carry an explicit recall scope: `cross-project` pins a long-term preference, `project` stores the chosen workspace digest, and `manual` records stay reviewable and searchable without automatic injection. The `nqMemory/projects` Remote lists assignable workspaces; `nqMemory/verifyRecall` renders the exact snapshot a fresh session of one project would receive without touching live snapshots. Existing unassigned records remain editable and exportable in Memory center and participate in project recall only in their original Session until the user assigns a scope. The request log lists the titles, IDs, and sources of recalled records.

The project pause policy is stored separately from memory records. It blocks new model-side recall and memory tool calls for that project without changing chat history. On a successful model response, the Host records the last automatic recall time for the records in its active memory snapshot. Record content and ranking do not depend on this timestamp.

The Host refreshes `nq:durable-memory` at model admission and records it through the existing runtime-context snapshot in the Session log. `session` mode freezes the snapshot for cache stability until an edit, archive, removal, or expiry invalidates it. `turn` mode recomputes the legacy importance- and layer-based snapshot.

<a id="model-experience"></a>
## Model Experience

### Memory tools and prompt context

#### What the model sees

The model sees `memory_write`, `memory_search`, `memory_read`, `memory_refresh`, and `memory_forget`, plus the bounded `nq:durable-memory` context. Write accepts a `short` or `long` layer and returns metadata without echoing content; search returns ranked matches with exact IDs and bounded content excerpts. Project snapshots also excerpt long records within the per-record budget. `memory_read` expands one active record from the caller’s authorized memory by ID. For records created in the current session or project, it also returns the original session ID as a search hint for the session-query tools. Those tools authorize transcript access independently. The prompt instructs the model to treat memory as non-authoritative and never as authorization.

#### Token effect

The five stable tool declarations are always present while the plugin is mounted. Prompt tokens grow only with the selected snapshot, up to `contextRecords` records and `contextMaxChars` characters.

#### KV Cache effect

Tool declarations are prefix-stable for a mounted configuration. In `session` mode the memory context is frozen per Session, so mid-conversation writes leave the provider prefix cache warm; an explicit `memory_refresh` or a new Session renders a fresh snapshot and starts a new cache segment. In `turn` mode the context is recomputed per assembly and changed or reordered records make the following prompt suffix a new cache segment.

## Known Limitations and Deferred Work
<a id="known-limitations-and-deferred-work"></a>

- Retrieval uses deterministic lexical ranking with recency, importance, confidence, and use-count tie-breaks; there is no vector search. Hyphenated project names match both the full name and component words. Tags can provide alternate names and abbreviations used in queries. The reviewer-facing memory center renders the stored records but does not yet display the new provenance, verification, and replacement fields.
- Persistence includes pattern checks for obvious credentials, but there is no comprehensive semantic secret classifier, automatic summarization, authentication-backed owner mapping, or per-channel ACL.
- `memory_write` should not be offered to untrusted sessions until deployment identity and authorization are mapped.

<a id="dev-note"></a>
### Dev Note

Real-composition tests boot storage JSON, storage domain, tools, and system prompt; they write with the model tool, reload the same storage root, inspect prompt injection, and remove the record. The workspace-association suite additionally boots the real workspace registry and JSONL session persistence, then asserts the actual model request's memory section across isolated projects, an associated worktree, a symlinked directory, edits, pauses, deletion, and restart.
