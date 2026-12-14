# Agent Note: Memory project identity follows workspace association

Status: implemented

English | [中文](2026-12-03-memory-project-workspace-association.zh.md)

## Problem

NQ memory keyed a project by `sha256` of the session header's raw `cwd`. A git worktree, a subdirectory, or a symlinked spelling of the same project produced a different key, so project conventions never recalled there, while the memory center's manual saves carried no project association at all and stayed invisible to every chat unless pinned. The pinned switch was the only scope control, so a reader could not tell where a record would inject, and a rejected write had no explicit confirmation contract on the chat surface.

## Decision

`nq-memory` resolves project identity through the workspace registry. A serial `agent/created` listener caches `realpath(header.cwd)` before the loop releases the first turn's queued work; `identityOf` then picks the deepest registered workspace whose canonical path equals or contains that canonical cwd, and the project key is `sha256(workspace.path)` (`projectKeyOf`). Without a registry or a containing workspace, the raw-cwd digest stands. The raw-cwd digest rides along as `MemoryIdentity.projectKeyAliases`: visibility and the pause policy accept it, new records carry only the primary key, and pausing any alias pauses the whole project. Session-level `working-directory` changes still never move project identity, because the header cwd is immutable.

Memory-center saves carry an explicit `recallScope` — `cross-project` (pinned long-term preference), `project` (a workspace digest chosen from the new `nqMemory/projects` Remote), or `manual` (stored, never injected). The Host applies it through a trusted `assignment` on both create and update; model `memory_write` calls never assign scope. `nqMemory/verifyRecall` renders the exact snapshot a fresh sentinel session of one project would receive through the same visibility, pause, and ranking pipeline, without freezing or mutating any live snapshot.

The chat surface confirms writes explicitly: the memory center registers a save-as-memory button in `conversation.chat.assistant-actions` (the seat now carries the finalized message text) and a per-session dialog in `conversation.input.overlay`; only an acknowledged Host write closes the draft with a success toast. The ui-chat turn tail shows a "Used N memories this turn" disclosure only when the turn's logged runtime-context snapshots carried a nonempty `nq:durable-memory` section, listing title, channel, and id deduplicated across steps.

## Alternatives considered

**Git worktree detection.** Reading `.git` files or `git worktree list` would associate checkouts implicitly, require git at recall time, and still miss plain copies or symlinked paths. Workspace containment uses the registry the product already maintains and keeps other workspaces isolated by construction.

**Workspace-id-based project keys.** A digest of the stable workspace id would survive T11's directory rebind for free, but it re-keys every existing record. The path digest keeps the common case (raw cwd equals canonical workspace path) byte-identical, and the alias mechanism covers the rest; T11's rebind owns re-keying or aliasing when a workspace path changes.

**An explicit per-directory link table.** A user-managed alias registry would add UI and durable state for the first version. Containment inside a registered workspace is already an explicit association the user created; a link table remains possible later without changing the key shape.

## Consequences

Worktrees and subdirectories inside a workspace share its project memory; a nested workspace keeps its own because the deepest match wins. Sessions outside every workspace keep raw-path identity, so isolated ad-hoc directories do not merge. Existing records keyed by raw cwd stay recallable through aliases, and a pause on either spelling blocks the project. The recall evidence path is unchanged: everything the model receives remains reconstructable from the logged runtime-context snapshot, which the new disclosure and verification surfaces read rather than re-derive from answers.

T03 ships no keyless recorded-session scenario. The snapshot harness records against the real API, so a new fixture needs `DEEPSEEK_API_KEY`, which was unset when this landed; no committed snapshot carries an `nq:durable-memory` section either, so there was no golden to refresh. Recall evidence is instead `packages/memory/nq-memory/tests/workspace-association.spec.ts`, which reads the actual model request's runtime-context section through real storage, session persistence, the workspace registry, and the loop with only the LLM adapter mocked, plus `apps/web/tests/nq-memory-center.e2e.ts`, which drives the shipped `nq-web` profile in a browser without a model turn. A recorded scenario for cross-project recall, workspace recall, and paused-project suppression stays the open coverage gap until a key is available.
