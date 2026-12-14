---
kind: upgrade-guide
description: Desktop and Web retire the bundled startup animation and intro clips.
---

# Startup animation retired

English | [中文](guide.zh.md)

## Change

Desktop and Web open directly into their normal loading and application screens. The `@deepseek-ai/dsh-nq-startup`, `@deepseek-ai/dsh-nq-startup-screen` and `@deepseek-ai/dsh-nq-boot-animation` bundle declarations are retired automatically on profile load. The installation no longer includes the startup animation packages or their settings page. Existing animation preferences and custom clips remain on disk.

## Migration

1. Start Desktop or Web with each affected profile to retire its startup animation bundle declarations.
2. If startup logs report absent patch targets, remove the overrides for `dsh-startup-screen` and `dsh-boot-animation` in `$DSH_HOME/profiles/<name>/cordis.patch.yml` and any `--patch` overlays. Desktop backs up its profile patch before applying its versioned reset.
3. Confirm that the normal application opens without an animation. The legacy preference files `$DSH_HOME/dsh-startup.json` and `$DSH_HOME/boot-animation/selection.json`, along with custom clips, remain available for your previous installation.
