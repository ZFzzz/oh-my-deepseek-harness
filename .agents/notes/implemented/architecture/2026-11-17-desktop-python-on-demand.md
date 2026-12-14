# Agent Note: Desktop Python on demand

Status: implemented

English | [中文](2026-11-17-desktop-python-on-demand.zh.md)

## Problem

The Desktop installers must stay under 300 MB, but the primary runtime bundles a full Python distribution with Office wheels that occupies about 158 MB installed on Windows and about 185 MB on macOS. Most users who need Office skills already have a suitable Python or can install one once; shipping the interpreter inside every installer pays that cost for all of them. The policy first shipped for Windows; the macOS dmgs then measured 320 MB (arm64) and 340 MB (x64) against the same budget, so it extends to every Desktop target.

## Decision

`scripts/primary-runtime/prepare.ts` accepts a `skipPython` option, mutually exclusive with `pythonOnly`, exposed as `--skip-python`. A skipped payload downloads and extracts no Python archive or wheels, its manifest omits `python` and reports `pythonPackages: {}`, and the payload digest moves to format 9 with all Python inputs excluded, so Python-lock changes never invalidate a Python-less payload. `apps/desktop/scripts/prepare-primary-runtime.ts` passes `skipPython` for every Desktop target; its smoke assertions and the shared smoke checks guard every Python check behind a present `manifest.python`. Non-Desktop carriers keep requiring the interpreter unless they pass the flag.

`PrimaryRuntimeManifest.python` becomes optional in `dsh-tool-workspace-dependencies`. Parsing rejects a manifest that declares distributions without an interpreter, and legacy manifests without `pythonPackages` still require `python`. When the payload ships no Python, `resolveSystemPython` in `src/system-python.ts` probes candidates in order: the new optional absolute `systemPython` config path, the `PYTHON` environment variable, the Windows `py -3` launcher, PATH entries, then common installation directories. Each probe runs one `-B -c` JSON script reporting identity, bitness, and importability of numpy, pandas, python-docx, python-pptx, openpyxl, Pillow, lxml, and XlsxWriter; a qualifier is 64-bit Python 3.13 or 3.12 with every library importable. The tool output schema is a three-branch `oneOf`: the byte-identical bundled form, a system form adding `pythonSource: "system"` and `pythonVersion`, and a `needs-install` form carrying per-candidate diagnostics, the version/bitness/library requirement, and ordered user actions pointing at python.org. A ready resolution is memoized for the plugin lifetime; `needs-install` re-probes on each call so a fresh install is picked up without restart. The tool never installs anything and never runs pip. Existing `{source, root}` Desktop wiring works unchanged.

## Alternatives considered

**Keep bundling Python on Desktop.** The 158–185 MB payload misses the 300 MB installer target outright, and the interpreter is idle for users who never touch Office skills.

**Managed download of the locked Python.** The lock.json pins and the SHA-256 verified-download pattern from speech-to-text-sensevoice make this feasible, but it adds a download-and-extract surface and first-use network dependence. It remains a possible later addition on top of the same resolution order; this change ships the mandatory guidance path only.

**Install missing libraries automatically with pip.** Rejected: modifying a user's interpreter environment without consent violates the never-install rule and can break other projects sharing that interpreter. The guidance names the exact pip command for the user to run.

**Silently fall back to whatever `python` is on PATH.** An unvalidated interpreter fails deep inside Office scripts with opaque import errors. Explicit version, bitness, and library checks turn that into an actionable `needs-install` report, and every model-visible outcome stays reconstructable from the logged tool result.

## Consequences

The installed footprint drops by about 158 MB on Windows and about 185 MB on macOS. A clean machine needs a one-time Python 3.13/3.12 installation plus the eight libraries before Office skills work; failures are structured guidance, not import crashes. Probes honor user site-packages and virtual environments and write no bytecode. The recorded tool-schema sidecar reflects the new description; snapshot replay validation is owned by the release packaging flow. Managed download stays deferred, and the skill-office instruction copy is owned separately.
