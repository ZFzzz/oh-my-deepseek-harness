---
kind: upgrade-guide
description: "The nqMemory/save Remote replaces its optional pinned field with a required recallScope and an optional projectKey."
---
# Assign memory recall scope explicitly on nqMemory/save

English | [中文](guide.zh.md)

## Change

The `nqMemory/save` Remote, served by `@deepseek-ai/dsh-nq-memory`'s `nqMemoryRemote` Host service, replaces the optional `pinned?: boolean` request field with a required `recallScope: 'cross-project' | 'project' | 'manual'` plus `projectKey?: string`. `cross-project` pins a long-term preference recalled in every chat and rejects the `short` layer with `invalid-input`; `project` stores the record under the given 64-hex workspace digest and requires `projectKey`; `manual` stores a record that is never injected automatically. The scope applies on both create and update, replacing the record's previous pinned flag and project association. Client plugins that still send `pinned` get an `invalid-input` rejection because `recallScope` is missing. Stored records are unchanged: project identity now resolves through the workspace registry, and records keyed by an earlier raw-directory digest stay recallable as project aliases.

## Migration

1. Replace `pinned: true` with `recallScope: 'cross-project'`; replace an unpinned save with `recallScope: 'manual'`, or `recallScope: 'project'` plus a `projectKey` read from the new `nqMemory/projects` Remote, which lists each registered workspace's digest, path, and title.
2. On updates, pass the intended scope explicitly; omitting it is a rejection, and sending a different scope reassigns the record.
3. Confirm by saving one project convention and one cross-project preference: a new chat in the owning workspace (including a worktree inside it) recalls the convention on a matching question, any project recalls the preference, and the memory center shows both scopes.
