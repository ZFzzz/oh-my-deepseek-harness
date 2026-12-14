# Agent Note: Desktop LibreOffice engine on demand

Status: implemented

[English](2026-11-17-desktop-office-engine-on-demand.md) | 中文

## Problem

Desktop 安装包必须控制在 300 MB 以内，而捆绑的原生 `@deepseek-ai/libreoffice-kit-<target>` 引擎安装后 Windows 约占 184 MB、macOS 约占 149 MB。多数用户已安装 LibreOffice，或可以一次性安装引擎；在每个安装包里附带引擎让所有用户都承担这一成本。该策略先对 Windows 交付；macOS dmg 实测同样超出预算，因此扩展到全部 Desktop 目标。

## Decision

Desktop 发行包不再附带任何 `@deepseek-ai/libreoffice-kit-<target>` 引擎包。`scripts/libreoffice-packages.mjs` 提供 `officeEngineOnDemand(target)`（win32 与 darwin 为真）和 `officePackageDirectories` 的 `engineOnDemand` 选项；`prepare-dsh.ts` 在 materialize 过滤中组合引擎目录排除并跳过 prebuilds 断言，electron-builder 的 `beforePack` 钩子在引擎缺失时跳过 office unpack 闭包。Linux 等其他平台在已声明引擎缺失时仍拒绝打包。

唯一的解析器 `resolveOfficeEngine`（位于 `packages/document/office-to-pdf/src/engine.ts`）为转换和 Office 技能共同拥有运行时顺序：安装在 kit 旁的引擎包；`<托管根目录>/node_modules` 下的匹配包（默认 `<harness home>/office-engine`，可通过 `dsh-office-to-pdf` 与 `dsh-skill-office` 新增的 `engineDirectory` 键配置）；PATH 或标准安装目录中的系统 `soffice`；否则给出结构化安装引导，指明引擎 tarball、通过 registry `dist.integrity` 的 SHA-512 校验、解包目录和 LibreOffice 官方安装包替代方案。缺少 `prebuilds.json` 的包视为不存在，未完成的下载会继续向后回落。

kit 模块在首次转换时动态导入，加载提供方不要求引擎存在。托管引擎通过线程级 `registerHooks` 解析暴露给 kit，拒绝 `..` 逃逸并在卸载时注销；技能说明把同一目录作为 `NODE_PATH` 暴露给独立 CLI 进程。系统 soffice 仅执行 PDF 转换，每次调用必须使用全新的私有 `-env:UserInstallation` profile，绝不触碰用户正在运行的 LibreOffice，缺失字体列表为空。完全没有引擎时，转换以类型化的 `engine-needs-install` 码拒绝，操作技能输出引导并附带先征得用户同意的指令，而非 kit CLI 路径。

## Alternatives considered

**继续捆绑，或在 Desktop 上回落到 WASM 引擎。** 捆绑直接超出体积目标。WASM 包本身体积庞大，且只有 CPU 图像过滤器、保真度更低，替换只是转移成本而非消除成本；按需原生引擎让选择安装的用户保留完整质量。

**只自动下载，不提供系统 soffice 分支。** 首次转换将依赖网络与 registry 访问，在离线和受管控的企业机器上会失败。系统分支让已装 LibreOffice 的机器立即可转 PDF；托管引擎自动下载仍可作为同一解析顺序之上的后续增强。

**只用系统 soffice，不提供托管引擎目录。** kit CLI 没有引擎包就无法渲染图像或重算公式，系统转换也无法报告缺失字体。托管目录通过一次经校验、经用户同意的下载恢复完整 kit 能力，而不是让 Desktop 上的 Office 技能永久降级。

## Consequences

安装后体积 Windows 减少约 184 MB、macOS 减少约 149 MB。干净的机器需要已安装的 LibreOffice（仅 PDF 转换）或一次性的引擎放置，才能使用完整 Office 操作；失败是可操作的消息，而非文件缺失崩溃。Harness 拥有解析顺序、profile 隔离和钩子生命周期，kit 仓库仍拥有引擎构建与发布。系统分支的转换保真度和字体报告低于原生 kit 引擎，提供方仍绝不自行下载任何内容。
