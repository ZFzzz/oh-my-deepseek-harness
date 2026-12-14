---
kind: upgrade-guide
description: Desktop 统一共享 SDK 版本并重写生成的 profile pnpm 设置，从运行时树中移除重复副本和纯源码文件。
---

# Desktop 运行时依赖去重

[English](guide.md) | 中文

## 变更

Desktop 运行时现在通过 pnpm overrides 只安装一份 `zod`（4.6.7）、`openai`（7.39.0）和 `@anthropic-ai/sdk`（0.135.0），取代此前的重复副本（zod 4.4.3/4.6.7、openai 7.19.0/7.39.0、@anthropic-ai/sdk 0.129.0/0.135.0）。原先解析到嵌套旧副本的插件现在解析到统一版本。启动时，Desktop 还会重写与旧版生成默认值完全一致的 profile `pnpm-workspace.yaml`，加入相同的 `overrides` 和运行时 `allowBuilds` 列表；被编辑过的文件保持不变。运行时树不再附带纯源码和纯浏览器文件：zod、openai、@anthropic-ai/sdk 的 `src/`，`node-pty/third_party`，`pdfjs-dist/legacy/web`，`exceljs/dist`，`xlsx/dist` 中的浏览器 bundle（保留 `cpexcel.js`、`cpexcel.full.mjs` 和 `LICENSE`），以及 `@google/genai/dist/web` 和 `dist/index.cjs`/`dist/index.mjs`。深路径 import 这些路径会失败；包入口不变。

## 迁移

1. 通过包入口（如 `zod`、`openai`、`@anthropic-ai/sdk`、`exceljs`、`xlsx`、`@google/genai` 或 `pdfjs-dist/legacy/build/pdf.mjs`）import 的插件无需任何操作。
2. 如果插件深路径 import 了被移除的路径，请改用包入口或保留的文件，然后在 Desktop profile 中重新安装该插件。
3. 自定义过的 profile `pnpm-workspace.yaml` 不会被重写。如需在其中启用去重，请加入上面列出的三条 `overrides`，并重新安装 profile 插件。
4. 启动后确认：profile 的 `pnpm-workspace.yaml` 包含 `overrides` 块，运行时 `node_modules` 中每个统一后的包只有一份副本。
