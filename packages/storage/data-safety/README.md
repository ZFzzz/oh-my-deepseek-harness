---
description: "Host data-safety capability for users and maintainers configuring layered ~/.dsh backup, confirmed restore, layered clear, privacy mode, and credential-storage reporting."
kind: "package-reference"
---

# @deepseek-ai/dsh-data-safety

English | [中文](README.zh.md)

## Summary

This package protects the data under the harness home (`~/.dsh` by default). It archives selected layers into a verified `tar.gz` with a SHA-256 manifest, restores an uploaded archive only after inspection and a one-time confirmation token, clears sessions, memory, or cache one layer at a time with independent confirmation, persists a privacy toggle that withholds telemetry fail-closed, and reports how credentials are stored today. Every browser entry point is owner-only: the `nqDataSafety` Remote plus two exact Fetch routes. It contributes no prompt, tool, or schema.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin after `storageDomain`. The client panel `@deepseek-ai/dsh-ui-data-safety` consumes the Remote; headless deployments can call `ctx.nqDataSafety` directly.

### Minimal configuration

| Field | Default | Meaning |
|---|---|---|
| `home` | `$DSH_HOME` or `~/.dsh` | Harness home whose layers are protected |
| `defaultOwner` | `local` | Memory partition removed by the memory clear |
| `tokenTtlMs` | `300000` | Lifetime of one restore/clear confirmation token |
| `maxUploadBytes` | `268435456` | Maximum accepted restore-upload size |

### Backup layers

Layers follow the backup strategy in the [user guide](../../../docs/user/guide/nous-quest.md): `sessions` (`sessions/`), `memory` (`storages/nq_memory/`), `ledger` (`storages/schedule.json`, `storages/cost-meter/`), `profiles` (`profiles/`), and `skills` (`skills/`, `skill-store/`). Clear layers are `sessions`, `memory` (through the nq-memory capability), and `cache` (regenerable `logs/` only). Workspace deliverables are never touched.

### Safety model

Restore and clear are two-step: `prepareRestore`/`prepareClear` issue a single-use token after guards pass, and `executeRestore`/`executeClear` require that token. Restore refuses while sessions are live, validates the manifest, every member path, size, and SHA-256 before touching the home, then moves each affected layer root aside to `<root>.pre-restore-<timestamp>-<random>` and reverses completed moves on failure. Clear success is irreversible; the panel must warn before confirming. Backups warn when sessions are live and flush them best-effort first.

### API types

`ctx.nqDataSafety` speaks in request/result pairs: `backup(BackupRequest)` resolves a `BackupResult`; `stageUpload` resolves an `InspectUploadResult`; `prepareRestore(PrepareRestoreRequest)` and `executeRestore(ExecuteRestoreRequest)` resolve `PrepareRestoreResult` and `ExecuteRestoreResult`; `prepareClear(PrepareClearRequest)` and `executeClear(ExecuteClearRequest)` resolve `PrepareClearResult` and `ExecuteClearResult`; `setPrivacy(SetPrivacyRequest)` resolves a `SetPrivacyResult`; and `status()` resolves a `DataSafetyStatus` snapshot (layer sizes, privacy state, credential report, staging counts). Every result is a discriminated union of success and typed rejections, so the panel renders failures without parsing error strings.

<a id="understand-the-implementation"></a>
## Understand the implementation

Archives use a dependency-free USTAR writer/reader that rejects symlinks, PAX/GNU extensions, absolute paths, and traversal segments. The manifest (`manifest.json`, format `nq-data-safety-backup`, version 1) is validated with zod at the upload boundary. Staging lives under `<home>/data-safety-staging/`; archive ids are process-local and served by `GET/HEAD /api/data-safety.download?archiveId=…`, while `POST /api/data-safety.upload` stages and inspects one archive without applying it. The privacy toggle is the only durable state (storage domain `nq_data_safety`); while enabled, a `session-telemetry/record` waterfall listener throws, withholding exactly that record fail-closed.

<a id="model-experience"></a>
## Model Experience

None. The package registers no tools, prompt context, or schema; the model cannot invoke backup, restore, clear, or the privacy toggle.

<a id="known-limitations-and-deferred-work"></a>
## Known Limitations and Deferred Work

- Privacy mode withholds telemetry only; nq-memory has no runtime write-suppression switch yet, so memory writes continue while privacy mode is on (`memoryWriteSuppression: "unsupported"`).
- Credentials remain plaintext YAML at `<home>/.credentials.yaml` (mode `0600`); the status report lists the encryption-at-rest and OS-keychain gaps, and this package does not implement encryption.
- Clearing `sessions` requires a stopped or idle host; the guard refuses while the session store reports live sessions.
- Staged archives and uploads are not garbage-collected across restarts; tokens never survive a restart.

<a id="dev-note"></a>
### Dev Note

Tests boot real storage JSON plus storage-domain against temporary homes and cover tar round-trips and rejections, backup selection, restore rollback, forged/expired/reused/wrong-kind tokens, live-session guards, layered clear refusals, telemetry withholding, and the Remote face.
