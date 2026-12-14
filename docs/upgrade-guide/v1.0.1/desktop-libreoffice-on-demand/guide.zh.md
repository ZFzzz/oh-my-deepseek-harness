---
kind: upgrade-guide
description: Desktop 各目标不再捆绑 LibreOffice 原生引擎；Office 转换在运行时解析托管或系统引擎，否则给出安装引导。
---

# Desktop LibreOffice 引擎按需化

[English](guide.md) | 中文

## 变更

Desktop 运行时此前在每个目标上捆绑原生 `@deepseek-ai/libreoffice-kit-<target>` 引擎（安装后 Windows 约 184 MB、macOS 约 149 MB），现在不再附带任何引擎包。转换或加载操作技能时，运行时按顺序解析引擎：安装在 kit 旁的引擎；`<engineDirectory>/node_modules` 下的匹配引擎包（默认 `<harness home>/office-engine`，未设置 `DSH_HOME` 时即 `~/.dsh/office-engine`）；PATH 或标准安装目录中的系统 `soffice`，仅以隔离的 `-env:UserInstallation` profile 调用，且仅用于 PDF 转换。完全没有引擎时，转换以 `OfficeToPdfError` 的 `engine-needs-install` 码拒绝，Office 操作技能改为输出结构化安装引导而非 kit CLI 路径。Linux 打包不变。`dsh-office-to-pdf` 与 `dsh-skill-office` 新增可选 `engineDirectory` 键，值为托管根目录的绝对路径。

## 迁移

1. 已安装 LibreOffice 的机器无需任何操作；PDF 转换自动使用系统 soffice。
2. 要恢复完整的 Office 渲染与重算，请下载 `engine-needs-install` 消息中给出的引擎 tarball，按 registry 元数据 URL 的 `dist.integrity` 校验 SHA-512，并把 tarball 内 `package/` 的内容解包到本机平台对应的 `<harness home>/office-engine/node_modules/@deepseek-ai/libreoffice-kit-<target>`，例如 `libreoffice-kit-darwin-arm64` 或 `libreoffice-kit-win32-x64`。改为从官方下载页安装 LibreOffice 只恢复 PDF 转换。
3. 挂载 `dsh-office-to-pdf` 或 `dsh-skill-office` 的组合可将 `engineDirectory` 设为自定义绝对目录；两处应设同一值，使技能与转换共用一个托管根目录。
4. 升级后确认：Office 转 PDF 成功，或失败消息给出引擎包名、校验 URL 和放置目录，而不是文件缺失错误。
