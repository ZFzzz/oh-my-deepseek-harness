---
kind: upgrade-guide
description: Desktop resets interface and plugin overrides once per release while retaining model settings and user data.
---

# Desktop configuration reset

English | [中文](guide.zh.md)

## Change

Desktop profiles created by older releases may omit built-in bundles. Desktop restores the current built-in bundle list and resets interface/plugin overrides on the first launch of each release version. Existing model settings and user data remain. See [installation ownership](../../../../apps/desktop/README.md#installation-ownership) for retained settings, shared Web preferences and backup behavior.

## Migration

1. Quit Desktop before replacing the application. Start the updated application and confirm Settings includes startup animation and pet configuration, and Skills & Plugins lists the bundled skills and installed plugins.
2. Reapply desired interface/plugin preferences after the first launch. Confirm model selection and existing conversations remain available. Subsequent launches of the same release preserve these preferences.
3. To recover a previous override, quit Desktop, find its original in `$DSH_HOME/profiles/desktop/upgrade-backups/<version>-<id>/profile/cordis.patch.yml`, and copy the needed row into the active profile patch. Restore a pet/startup preference file from the same backup when needed. Keep `desktop-configuration-version.json` so the completed release does not reset the restored preference again.
