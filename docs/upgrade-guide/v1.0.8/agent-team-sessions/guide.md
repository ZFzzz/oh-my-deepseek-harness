---
kind: upgrade-guide
description: "Older versions cannot reopen Sessions containing saved team selections or reviewed dispatch records."
---
# Open Sessions with saved teams

English | [中文](guide.zh.md)

## Change

The upgraded app saves team selections and reviewed dispatches in the Session log. Readers from before this upgrade reject logs containing those records. See the persistence acknowledgements for [saved teams](../../../persistence-changes/2026-11-29-applied-agent-team.md) and [reviewed dispatches](../../../persistence-changes/2026-11-29-team-dispatch.md).

## Migration

1. Open existing Sessions directly after installing the upgraded app.
2. Keep using the upgraded app for a Session after applying a saved team or submitting a dispatch for review. Reopen the Session and check the team and its dispatch records in Team room.
