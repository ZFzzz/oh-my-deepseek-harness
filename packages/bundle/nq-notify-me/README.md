---
description: "NQ managed bundle for the vendored dsh-notify-me completion alerts."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-notify-me

English | [中文](README.zh.md)

## Summary

This bundle mounts the vendored `dsh-notify-me` plugin into the NQ Web composition. It turns turn completion and approval requests into browser notifications, with optional native macOS and Windows helpers.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `web` and `nq-web` profile templates mount this bundle. The inserted row pins the safe defaults: no gateway target, host fallback off, relay off. Enable a gateway explicitly in a profile patch before using remote push.

<a id="understand-the-implementation"></a>
## Understand the implementation

The patch inserts one loader row named `dsh-notify-me` with the notification gateway, host fallback, and relay disabled. The browser half is picked up through the package's `dsh.client` declaration. The vendored package keeps its upstream MIT license.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Remote push requires a user-configured gateway and a mode-0600 credentials file; nothing leaves the machine by default.
- The macOS helper app must be built from the vendored Swift source before native notifications work.
- Interactive notification QA is still pending.

<a id="dev-note"></a>
### Dev Note

`upstream/integrity.json` records the upstream 1.19.0 file hashes, and `upstream/provenance.json` records the source revision and pack digest. Upstream README, changelog, and smoke scripts are omitted from the vendored payload; the macOS helper source is retained.
