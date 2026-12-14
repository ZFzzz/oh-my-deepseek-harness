---
description: "Package map for the NQ durable memory plane: layered short-term and long-term records over the shared storage-domain seam."
kind: "package-group"
---

# memory/ — NQ durable memory plane

English | [中文](README.zh.md)

## Summary

The memory group adds durable recall above the session log. The current conversation stays authoritative in the session data plane; this group stores explicit short-term and long-term records, selects bounded prompt snapshots, and keeps retained records reviewable and removable. Records live in the shared storage-domain seam, so persistence, backup, and cleanup follow the same deployment rules as other durable tables.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

| Package | Role | ctx key |
|---|---|---|
| [`nq-memory/`](nq-memory/README.md) | Layered short-term and long-term memory with owner/channel provenance, bounded prompt snapshots frozen per Session, and write/search/refresh/forget tools | `ctx.nqMemory` |

-----

<a id="related-documentation"></a>
## Related documentation

- [Storage subsystem](../../docs/subsystems/storage.md) — the storage-domain seam this group persists through.
- [Session subsystem](../../docs/subsystems/session.md) — the zeroth-layer conversation log that memory never copies.

<a id="dev-note"></a>
## Dev Note

None.
