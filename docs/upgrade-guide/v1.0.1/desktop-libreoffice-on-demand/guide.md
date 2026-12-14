---
kind: upgrade-guide
description: Desktop no longer bundles the LibreOffice native engine on any target; Office conversion resolves a managed or system engine at runtime or reports install guidance.
---

# Desktop LibreOffice engine on demand

English | [中文](guide.zh.md)

## Change

The Desktop runtime previously bundled a native `@deepseek-ai/libreoffice-kit-<target>` engine on every target (about 184 MB installed on Windows, about 149 MB on macOS). It now ships without any engine package. On conversion or operation-skill load, the runtime resolves an engine in order: an engine installed beside the kit; the matching engine package under `<engineDirectory>/node_modules` (default `<harness home>/office-engine`, that is `~/.dsh/office-engine` without `DSH_HOME`); a system `soffice` on PATH or in standard install directories, invoked only with an isolated `-env:UserInstallation` profile and only for PDF conversion. With no engine, conversion rejects with `OfficeToPdfError` code `engine-needs-install` and Office operation skills print structured install guidance instead of kit CLI paths. Linux packaging is unchanged. `dsh-office-to-pdf` and `dsh-skill-office` accept a new optional `engineDirectory` key holding an absolute managed root.

## Migration

1. No action is required on machines with LibreOffice installed; PDF conversion uses the system soffice automatically.
2. To restore full Office rendering and recalculation, download the engine tarball named in the `engine-needs-install` message, verify its SHA-512 against `dist.integrity` from the registry metadata URL, and extract the tarball's `package/` contents into `<harness home>/office-engine/node_modules/@deepseek-ai/libreoffice-kit-<target>` for your platform, for example `libreoffice-kit-darwin-arm64` or `libreoffice-kit-win32-x64`. Installing LibreOffice from the official download page instead restores PDF conversion only.
3. Compositions that mount `dsh-office-to-pdf` or `dsh-skill-office` may set `engineDirectory` to a custom absolute directory; set the same value on both so skills and conversion share one managed root.
4. Confirm after upgrading: an Office-to-PDF conversion succeeds, or its failure names the engine package, verification URL, and placement directory instead of a missing-file error.
