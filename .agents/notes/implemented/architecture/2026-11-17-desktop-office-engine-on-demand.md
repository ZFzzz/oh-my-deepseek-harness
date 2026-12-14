# Agent Note: Desktop LibreOffice engine on demand

Status: implemented

English | [中文](2026-11-17-desktop-office-engine-on-demand.zh.md)

## Problem

The Desktop installers must stay under 300 MB, but the bundled native `@deepseek-ai/libreoffice-kit-<target>` engine occupies about 184 MB installed on Windows and about 149 MB on macOS. Most users either already run LibreOffice or can install an engine once; shipping the engine inside every installer pays that cost for all of them. The policy first shipped for Windows; the macOS dmgs then exceeded the same budget, so it extends to every Desktop target.

## Decision

Desktop distributions omit every `@deepseek-ai/libreoffice-kit-<target>` engine package. `scripts/libreoffice-packages.mjs` exposes `officeEngineOnDemand(target)` (true for win32 and darwin) and an `engineOnDemand` option on `officePackageDirectories`; `prepare-dsh.ts` composes the engine-directory exclusion into its materialize filter and skips the prebuilds assertion, and the electron-builder `beforePack` hook skips the office unpack closure when the engine is absent. Linux and other platforms keep rejecting a missing declared engine.

One resolver, `resolveOfficeEngine` in `packages/document/office-to-pdf/src/engine.ts`, owns the runtime order for both conversion and Office skills: the engine package installed beside the kit; the matching package under `<managed root>/node_modules` (default `<harness home>/office-engine`, configurable through the new `engineDirectory` key on `dsh-office-to-pdf` and `dsh-skill-office`); a system `soffice` on PATH or in standard installation directories; otherwise structured install guidance naming the engine tarball, its SHA-512 verification through registry `dist.integrity`, the extraction directory, and the official LibreOffice installer alternative. A package without `prebuilds.json` counts as absent so an incomplete download falls through.

The kit module imports dynamically at first conversion, so loading the provider never requires an engine. A managed engine reaches the kit through thread-local `registerHooks` resolution that rejects `..` escapes and is deregistered on disposal; skill instructions expose the same directory as `NODE_PATH` for standalone CLI processes. System soffice runs only PDF conversion, always with a fresh private `-env:UserInstallation` profile per invocation so the user's running LibreOffice is never touched, and reports an empty missing-font list. With no engine, conversion rejects with the typed `engine-needs-install` code and operation skills print the guidance with an ask-the-user-first instruction instead of kit CLI paths.

## Alternatives considered

**Keep bundling, or fall back to the WASM engine on Desktop.** Bundling misses the size target outright. The WASM package is itself a large download with CPU-only image filters and lower fidelity, so substituting it moves the cost rather than removing it; an on-demand native engine keeps full quality for users who opt in.

**Automatic download only, without a system-soffice branch.** First conversion would require network and registry access, which fails on offline and locked-down enterprise machines. The system branch converts PDFs immediately on machines that already have LibreOffice; automatic managed download remains a possible later addition on top of the same resolution order.

**System soffice only, without a managed engine directory.** The kit CLI cannot render images or recalculate formulas without its engine package, and system conversion cannot report missing fonts. The managed directory restores the full kit capability through one verified, user-approved download instead of permanently degrading Office skills on Desktop.

## Consequences

The installed footprint drops by about 184 MB on Windows and about 149 MB on macOS. A clean machine needs either an installed LibreOffice (PDF conversion only) or a one-time engine placement before full Office operations work; failures are actionable messages, not missing-file crashes. The harness owns the resolution order, profile isolation, and hook lifetime, while the kit repository still owns engine builds and publication. Conversion fidelity and font reporting on the system branch are lower than the native kit engine, and the provider still never downloads anything by itself.
