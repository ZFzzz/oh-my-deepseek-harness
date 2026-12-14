---
kind: upgrade-guide
description: Desktop unifies shared SDK versions and rewrites generated profile pnpm settings, removing duplicate and source-only files from the runtime tree.
---

# Desktop runtime dependency dedup

English | [中文](guide.zh.md)

## Change

The Desktop runtime now installs one copy of `zod` (4.6.7), `openai` (7.39.0), and `@anthropic-ai/sdk` (0.135.0) through pnpm overrides, replacing the previous duplicate copies (zod 4.4.3/4.6.7, openai 7.19.0/7.39.0, @anthropic-ai/sdk 0.129.0/0.135.0). Plugins that resolved a nested older copy now resolve the unified version. On launch, Desktop also rewrites a profile `pnpm-workspace.yaml` that exactly matches the previously generated defaults, adding the same `overrides` and the runtime `allowBuilds` list; edited files stay untouched. The runtime tree no longer ships source-only and browser-only files: `src/` of zod, openai, and @anthropic-ai/sdk, `node-pty/third_party`, `pdfjs-dist/legacy/web`, `exceljs/dist`, the browser bundles in `xlsx/dist` (keeping `cpexcel.js`, `cpexcel.full.mjs`, and `LICENSE`), and `@google/genai/dist/web` plus `dist/index.cjs`/`dist/index.mjs`. Deep imports into these paths fail; package entry points are unchanged.

## Migration

1. No action is required for plugins that import package entry points such as `zod`, `openai`, `@anthropic-ai/sdk`, `exceljs`, `xlsx`, `@google/genai`, or `pdfjs-dist/legacy/build/pdf.mjs`.
2. If a plugin deep-imports a removed path, switch it to the package entry point or a retained file, then reinstall the plugin in the Desktop profile.
3. Customized profile `pnpm-workspace.yaml` files are not rewritten. To adopt the dedup there, add the three `overrides` entries listed above and reinstall profile plugins.
4. Confirm after launch: the profile `pnpm-workspace.yaml` contains the `overrides` block, and the runtime `node_modules` holds a single copy of each unified package.
