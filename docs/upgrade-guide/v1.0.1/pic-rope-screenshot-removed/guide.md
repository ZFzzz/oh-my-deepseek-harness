---
kind: upgrade-guide
description: The picture rope panel, its host storage service, and the desktop screenshot shortcut and tray entry are removed from shipped installations.
---

# Picture rope and screenshot removed

English | [中文](guide.zh.md)

## Change

The `nq-web` bundle previously inserted the `nq-pic-rope` host row and the `ui-pic-rope` panel row, and `nq-headless` inserted the same host row. The next release removes these rows and the `@deepseek-ai/dsh-nq-pic-rope` and `@deepseek-ai/dsh-client-ui-pic-rope` dependencies from both bundles, so the picture rope sidebar page and its image clipboard tools are no longer available in the Web, Desktop, and NQ headless surfaces. The Desktop shell also removes the native screenshot bridge: the tray Capture entry, the `CommandOrControl+Shift+Y` global shortcut, and the `dshDesktop.screenshot` preload API no longer exist. The source packages stay in the repository for a later restoration. Images already saved by the picture rope remain on disk in its storage directory; chat image attachments are unaffected.

## Migration

1. Delete overrides that target the row ids `nq-pic-rope` or `ui-pic-rope` from `$DSH_HOME/profiles/<name>/cordis.patch.yml` and any `--patch` overlay; composition warns about overrides whose row no longer exists.
2. Start `dsh` or Desktop once with each affected profile. Confirm the sidebar no longer shows the picture rope and startup logs contain no patch warning naming `nq-pic-rope` or `ui-pic-rope`.
3. Keep the picture rope storage directory if you still need the saved images; copy them out manually, because no shipped surface reads them anymore.
