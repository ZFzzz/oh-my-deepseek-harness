---
description: "NQ picture rope host: an image-only screenshot clipboard with durable storage, hashed dedupe, and a Typert Remote for the browser page."
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-pic-rope

English | [中文](README.zh.md)

## Summary

The picture rope host is an image-only clipboard for the NQ web page. Screenshots captured in the page, pasted images, imported files, and browser drags are stored as files under the dsh home with an atomically written metadata index; listings stay metadata-only. Identical bytes are retained once and reused by content hash. Validated config caps refuse oversized or excess images with typed codes instead of deleting user data, and a corrupt index is quarantined and reported loudly. The package provides the `nqPicRope` capability and Remote and registers no model tools. Feature concepts come from [PicRope](https://github.com/Renly1994/PicRope) (MIT); no upstream code is copied.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` and `nq-headless` bundles mount the host row (`nq-pic-rope`); the storage service runs headless and exposes no model tools. Browser deployments mount the `@deepseek-ai/dsh-client-ui-pic-rope` page row, which mounts the generated Remote contribution itself before registering the page.

All fields are validated Schemastery config, changeable from `cordis.yml`; there are no hidden tunables.

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Mount the capability and Remote at all |
| `dataRoot` | `<dshHome>/pic-rope` | Storage root override; the default resolves through `resolveDshHome` |
| `maxItems` | `300` | Retained image cap |
| `maxImageBytes` | `10485760` (10 MiB) | Per-image decoded byte cap, checked before any write |
| `maxTotalBytes` | `268435456` (256 MiB) | Total stored image byte cap |
| `maxLabelChars` | `120` | Optional image label cap |

Caps refuse with typed codes (`too-many-items`, `image-too-large`, `storage-full`, …); eviction never deletes user data silently. Wire methods on the `nqPicRope` namespace: `list`, `addImage`, `image` (read bytes), `drop` (remove one), `batch` (remove several), and `clear` (remove all). `drop` avoids the gateway-colliding `remove` name, following the nq-skill-store precedent.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

Feature concepts map from upstream PicRope (MIT) as follows; no upstream code is copied.

| Upstream PicRope concept | NQ picture rope |
| --- | --- |
| 截图收集: screenshot-folder watching, clipboard, import | Clipboard paste, page drag-drop, file import, and `getDisplayMedia` capture in the browser page; OS folder watching is out of scope for a web app |
| 挂绳: staged strip, click-copy, drag-out | One image-only clipboard; the page lists, previews, copies, and drags images out |
| 桌面贴图: always-on-top desktop pins | Not included; OS-level always-on-top is impossible in a browser and the rope is a clipboard rather than a pin board |
| 图片篮子: basket with multi-select and batch operations | Multi-select batch removal only; there is no separate staging state |
| 文字信封: text snippets with search | Removed in index version 2; version 1 text envelopes are preserved on migration |
| Rope order, labels, staging | No rope order or staging state; optional labels remain metadata only |
| 本地编辑 / 区域截图 / 全局快捷键 / 开机启动 | Out of scope; see limitations below |

Storage layout: `<dataRoot>/index.json` is the version 2 metadata index, written atomically through a temporary file and rename; `<dataRoot>/images/<id>.<ext>` holds one file per image with the extension following the stored MIME type (`png`, `jpg`, `webp`, `gif`). A missing root or index starts empty. A corrupt index is quarantined as `index.corrupt-<timestamp>.json`, reported through the mount log, and the store starts empty; user bytes are never silently deleted. Ids are `crypto.randomUUID()` and listings are newest first, with the id breaking ties.

Version 1 indexes are migrated on open. Images keep their id, MIME type, byte count, dimensions, label, and creation time; the store computes each SHA-256 from the stored file, marks the item as an `import`, and drops duplicate hashes after the first. Text envelopes are written atomically to `<dataRoot>/text-envelopes.legacy.json` and omitted from the v2 index. A version 1 image whose file is missing or unreadable is dropped and its path is reported at mount. The migration writes the v2 index only after the legacy text file succeeds, so an interrupted migration leaves the original index intact.

`addImage` validates MIME, canonical base64, dimensions, and label at the wire boundary, computes SHA-256, and returns the retained item with `reused: true` when identical bytes already exist; no cap applies to reuse and no second file is written. Otherwise it enforces the item and byte caps, writes the image file, and atomically saves the index. Every refusal is a typed result, and IO faults surface as `PicRopeStorageError`. Mutations run through one serialized queue.

`apply` provides `ctx.nqPicRope` (`PicRopeCapability`) through `ctx.effect` + `ctx.reflect.provide`, and mounts `NqPicRopeRemoteService` (`nqPicRopeRemote`, namespace `nqPicRope`). The `./remote` and `./typert` exports are emitted by the typert generator (`tsx scripts/generate-typert.ts`).

<a id="model-experience"></a>
## Model Experience

None, as the image clipboard serves the browser page and registers no prompt, tool, or session event; chat-input drag-out submission owns any model-visible attachment.

#### KV Cache effect

The package adds no request content. Stored bytes reach a model only when a person drags an image into the chat input, and the attachment pipeline owns that contribution.

## Known Limitations and Deferred Work

- OS screenshot-folder watching, OS-level always-on-top pins, global shortcuts, region capture, the local image editor, and autostart are desktop-app features a web deployment cannot provide.
- The browser page (`@deepseek-ai/dsh-client-ui-pic-rope`) owns all presentation; this package stores and serves image bytes only.
- There are no text envelopes, rope ordering, staging, baskets, or pins; version 1 text is preserved in a legacy file but is not served.
- There are no model tools: this is a human-facing clipboard, and drag-out into the chat input covers agent use.

<a id="dev-note"></a>
### Dev Note

`tests/pic-rope-store.spec.ts` covers the durable store in temporary directories: v2 round-trips, newest-first ordering, hashed dedupe, version 1 migration, dropped legacy files, corrupt-index quarantine, path-escape rejection, and image-file lifecycle. `tests/pic-rope-plugin.spec.ts` covers config defaults, capability refusals, base64 validation, dedupe reuse, batch and clear operations, serialized concurrency, persistence, and mount diagnostics.
