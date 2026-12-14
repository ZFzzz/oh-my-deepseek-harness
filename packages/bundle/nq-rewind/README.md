---
description: "NQ managed bundle for the vendored dsh-rewind-plugin conversation rewind."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-rewind

English | [中文](README.zh.md)

## Summary

This bundle mounts the vendored `dsh-rewind-plugin` into the NQ Web composition. It rewinds a conversation inside the same window without forking a new session, and can restore workspace files from its lightweight backup.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `web` and `nq-web` profile templates mount this bundle. Rewind is a person-initiated action from the conversation UI; file restore only runs when the person selects it.

<a id="understand-the-implementation"></a>
## Understand the implementation

The patch inserts one loader row named `dsh-rewind-plugin`. The host half truncates the session event log at the chosen point and keeps a workspace backup under the harness home; the browser half is picked up through the package's `dsh.client` declaration. The vendored package keeps its upstream MIT license.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Restoring files overwrites workspace changes made after the rewind point; the plugin backs them up first, but the person should review the restore scope.
- Backup retention and disk usage are controlled by the plugin settings.
- Interactive QA of the rewind flow is still pending.

<a id="dev-note"></a>
### Dev Note

`upstream/integrity.json` records the upstream 0.22.0 file hashes, and `upstream/provenance.json` records the source revision and pack digest. Upstream README, security note, and documentation previews are omitted from the vendored payload.
