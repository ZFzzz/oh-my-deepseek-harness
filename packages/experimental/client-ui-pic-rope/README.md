---
description: "NQ picture rope browser page: an image clipboard with built-in screenshot capture and crop, automatic clipboard copy, drag-out, and multi-select deletion over the nqPicRope Remote."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-pic-rope

English | [中文](README.zh.md)

## Summary

The picture rope page is one newest-first image clipboard. Its built-in capture tool grabs a display frame, opens a full-viewport crop overlay, stores the selected region, and best-effort copies the cropped PNG to the system clipboard with a localized toast. Pasted files and imports join the same gallery, where cards preview in a lightbox, copy, drag into the chat composer or other apps, and delete individually or in a confirmed batch. All durable bytes live in the host plugin; the page and its sidebar entry mount only while the Peer may read `nqPicRope/list`. Concepts come from [PicRope](https://github.com/Renly1994/PicRope) (MIT); no upstream code is copied.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `nq-web` composition mounts this plugin beside `nq-pic-rope`; the sidebar then shows the picture rope entry (order 17).

- **Header actions** — Capture, Import, and Clear. Capture uses the desktop screenshot bridge when `globalThis.dshDesktop.screenshot` exists and falls back to `getDisplayMedia` plus one video frame otherwise. Import accepts `image/*` and stores only PNG, JPEG, WebP, and GIF. Clear requires a counted confirmation.
- **Crop overlay** — a dimmed full-viewport layer over the captured frame. Drag a rectangle to see its pixel size, confirm with Enter or the confirm button, and cancel with Escape. A bare click selects nothing and cannot store an empty image. After a crop, the page stores it with source `capture`, then best-effort copies the PNG to the system clipboard and shows the "copied and added" toast.
- **Gallery** — newest first. Each card shows dimensions and a localized relative time (with the exact local time in the title), opens a lightbox preview on click, offers copy and delete, and carries a checkbox for multi-select batch deletion behind a counted confirmation. Dragging a card uses `DraggableImage` with `ctx.fileDrag.actions`, so the chat composer accepts the drop through the shared file-drag token path and other applications receive the original file.
- **Paste and drop** — image files pasted while the page is active are stored with source `paste`; dropped files and the import picker use source `import`.
- **Desktop shortcut frames** — when `globalThis.dshDesktop.screenshot.onRequest` is present, a frame pushed by the host opens the same crop overlay.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

The browser entry first mounts the generated `nqPicRope` Remote contribution through `ctx.remote.$mount`, then registers the `main` panel `pic-rope` and its `sidebar.panellist` entry together inside `ctx.remoteAccess.whenAccess('nqPicRope/list', …)`, so the page appears only while the current Peer may read the deployment's picture rope; disposal withdraws the page before the Remote. The node half is inert. Required services: `slots`, `locale`, `remote`, `remoteAccess`, `fileDrag`.

All Remote traffic goes through `createPicRopeSource`; components never call the Remote directly, and image bytes are cached per id until a connection reset or unsubscribe. Catalog refreshes prune selections and open previews whose items disappeared. Every call targets the `nqPicRope` namespace and returns a typed result; refusals carry codes instead of thrown strings.

| Method | Purpose |
| --- | --- |
| `list` | Metadata for every image, newest first, never image bytes |
| `addImage` | Store one base64 image with its source and optional dimensions |
| `image` | Read one image's base64 bytes and MIME |
| `drop` | Delete one image; the wire name avoids the gateway's `remove` |
| `batch` | Delete many ids at once; unknown and duplicate ids are skipped |
| `clear` | Delete every retained image |

`capture.ts` owns display capture and `cropFrame`, which draws the clamped selection through an offscreen canvas and returns a PNG frame. Wire types come from the host package's generated `./remote` contribution. The page imports `@deepseek-ai/dsh-client-ui-file-drag` for the shared drag-out actions; both are workspace devDependencies of this package. All copy lives in the typed `pic.rope` dictionaries across eight locales (`zh` is the key-set source of truth, `en` fully translated, the rest mirror English with the full key set); `locale/*.json` carries the metadata. Styling uses CSS Modules with `--dsw-*` semantic tokens only.

<a id="model-experience"></a>
## Model Experience

None, as the page captures, stores, and previews bytes without registering anything model-facing; dsh-nq-pic-rope owns storage, and chat-input submission owns any model-visible attachment.

#### KV Cache effect

The page adds no request content; an image reaches a model only through the person's chat-input drop, which the attachment pipeline owns.

## Known Limitations and Deferred Work

- Annotated screenshot editors, autostart, and OS screenshot-folder watching are desktop-app features a browser cannot provide. The desktop shell supplies the global capture shortcut and native region selection; this page starts capture when the bridge delivers a shortcut or tray request.
- Screen capture depends on `getDisplayMedia` support and user permission; clipboard image writes depend on a secure context with `ClipboardItem` support. A failed copy leaves the image stored and reports a localized notice.
- Imports send no label, so the host `maxLabelChars` cap never rejects an import; exported file names fall back to `screenshot-<id8>.<ext>`.

<a id="dev-note"></a>
### Dev Note

`tests/pic-rope-source.client.spec.ts` covers the source layer (reads, refusals, caching, single-flight deletion, batch removal, clear-all, reset invalidation). `tests/browser-plugin.client.spec.ts` mounts the plugin on a real cordis Context with stub Remote/access/file-drag faces. `tests/pic-rope-page.client.spec.tsx` drives the gallery, import/paste sources, crop confirm/cancel, automatic copy, batch deletion, clear, and the desktop bridge in jsdom. `tests/image-codec.client.spec.ts` covers base64, naming, PNG conversion, clipboard payloads, `cropFrame`, and capture teardown.
