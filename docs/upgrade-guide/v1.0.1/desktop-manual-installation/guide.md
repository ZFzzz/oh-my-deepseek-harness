---
kind: upgrade-guide
description: Desktop releases use the nousquest installer name and no longer expose update controls in ordinary launches.
---

# Install desktop releases manually

English | [中文](guide.zh.md)

## Change

The installer name begins with `nousquest-`. Desktop builds omit the updater and channel selector. The `updates.channel` setting and `DSH_DESKTOP_QUALIFY_UPDATER` environment variable have no effect in these builds.

## Migration

1. Update local installer scripts to look for `nousquest-` instead of `nous-quest-`.
2. Close the app and run the new installer. Open it and check that the application displays `nousquest` and that your sessions are available.
3. Update the unpacked Chrome extension to 0.1.3 from the kit supplied with this desktop release. Open the side panel, confirm it connects, and send a message to check that it shows a desktop Session ID.
