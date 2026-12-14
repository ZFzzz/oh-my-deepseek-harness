---
description: "NQ managed bundle for the vendored dsh-context insight panel."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-context

English | [中文](README.zh.md)

## Summary

This bundle mounts the vendored `dsh-context` plugin into the NQ Web composition. It adds the context dashboard, browser, and command so the person can inspect how a session context is composed and how it evolves.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

The `web` and `nq-web` profile templates mount this bundle after the NQ Web layer. Do not add the upstream package to the bundle list separately; doing so would create a duplicate loader id.

<a id="understand-the-implementation"></a>
## Understand the implementation

The patch inserts one loader row named `dsh-context`. The host half registers read-only session projections over the session event feed; the browser half is picked up through the package's `dsh.client` declaration. The vendored package keeps its upstream Apache-2.0 license.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- The plugin analyzes recorded session events only; it does not call remote services.
- Large sessions may take noticeable time to fold on first open.
- Interactive visual QA of the panel inside the cockpit skin is still pending.

<a id="dev-note"></a>
### Dev Note

`upstream/integrity.json` records the upstream 0.83.1 file hashes, and `upstream/provenance.json` records the source revision and pack digest. Upstream README marketing content is omitted from the vendored payload.
