---
kind: upgrade-guide
description: Desktop archives Lulu and Lumei user asset overrides when their bundled assets change.
---
# Upgrade bundled pet assets

English | [中文](guide.zh.md)

## Change

Older Desktop releases kept user copies of Lulu and Lumei assets indefinitely, allowing old artwork to override a newer installer. Desktop now archives those overrides whenever the bundled pet content changes. It updates their animation and meme lists and resets their outfit, while retaining names, size, position, display state, other instance preferences and custom text. Other pets are unaffected. Custom artwork under the Lulu and Lumei identifiers is also archived. The pet plugin and artwork remain included in the main installer.

## Migration

1. Close any other Desktop or Web process using the same `DSH_HOME`, install the new app and open it. Lulu and Lumei use the bundled artwork; existing conversations and provider settings remain.
2. Find previous artwork in `$DSH_HOME/dsh-pet/pet-upgrade-backups/<id>/resources/` and original configurations in its `original/` directory. The profile's `desktop-pet-assets.json` records the backup identifier and completion state. A failed or interrupted migration stops Host startup and resumes on the next launch; keep its backup intact.
3. To restore custom artwork after a completed migration, quit the app, copy the desired resources and configurations back into `$DSH_HOME/dsh-pet/pet/`, then reopen it. Restarts with unchanged bundled content preserve those edits; a later pet-content upgrade archives them again.
4. To keep custom artwork across future upgrades, save pending settings and use Settings → Pet config → Import pet ZIP. A valid ZIP up to 64 MiB creates separate pet identifiers and refreshes the list. Reimporting the same ZIP retains the existing copies, without overwriting the original pets.
