---
kind: upgrade-guide
description: The inspector optional bundle leaves the installation and enabled profiles drop it automatically.
---

# Inspector bundle retired

English | [中文](guide.zh.md)

## Change

The installation previously offered `@deepseek-ai/dsh-experimental-inspector-profile` as an optional bundle in the plugin manager's More list; enabling it appended the bundle to `dsh.profile.bundles` and inserted the `experimental-inspector`, `session-inspector`, and `client-ui-stats` rows. The next release removes the bundle from the installation dependency chain and the optional-bundle lists, so the Plugins page no longer offers it. Loading a profile now removes `@deepseek-ai/dsh-experimental-inspector-profile` from `dsh.profile.bundles` and rewrites `package.json`; other manifest fields are kept. The inspector source packages stay in the repository.

## Migration

1. Start `dsh` once with each affected profile; no manual edit is needed. A profile directory that another tool writes must drop the entry from `dsh.profile.bundles` itself.
2. Delete overrides that target the row ids `experimental-inspector` or `session-inspector` from `cordis.patch.yml` or a `--patch` overlay; those rows no longer exist. The NQ Web stats page is unaffected: its `ui-stats` row belongs to `nq-web`, not to this bundle.
3. Confirm: `dsh.profile.bundles` no longer lists the bundle, boot reports no unresolved profile bundle, and the Plugins page shows no Inspector Profile entry.
