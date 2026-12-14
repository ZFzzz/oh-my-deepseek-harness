---
kind: upgrade-guide
description: Nous·Quest Desktop moves its default data directory from .dsh to .nqh on first launch.
---
# Use the new Desktop data directory

English | [中文](guide.zh.md)

## Change

Nous·Quest Desktop uses `~/.nqh` (`%USERPROFILE%\.nqh` on Windows) for its profile, conversations, settings, credentials, attachments, skills, and cache. On first launch after upgrading, it moves the old `.dsh` directory as a whole if the new directory is absent. Both directories are preserved when they already exist. An explicit `DSH_HOME` still takes priority.

## Migration

1. Close the previous desktop app and any CLI or Web process using its data before opening the new desktop app.
2. Open the upgraded app. Check that your existing conversations and provider settings appear, and update any absolute paths in scripts or custom settings that point to the old directory.
3. If both directories already existed, Desktop uses `.nqh`. To open the old data, launch with `DSH_HOME` set to the absolute path of the preserved `.dsh` directory.
4. Set `DSH_HOME` to the absolute path of `.nqh` when running a separate dsh installation against the same data. The dsh launcher bundled with Desktop uses the new directory once it exists.
