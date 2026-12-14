# Agent Note: Desktop Python on demand

Status: implemented

[English](2026-11-17-desktop-python-on-demand.md) | 中文

## Problem

Desktop 安装包必须控制在 300 MB 以内，而 primary runtime 捆绑的完整 Python 发行版及 Office wheels 安装后 Windows 约占 158 MB、macOS 约占 185 MB。多数需要 Office 技能的用户已有合适的 Python，或可以一次性安装；在每个安装包里附带解释器让所有用户都承担这一成本。该策略先对 Windows 交付；macOS dmg 实测 320 MB（arm64）与 340 MB（x64），同样超出预算，因此扩展到全部 Desktop 目标。

## Decision

`scripts/primary-runtime/prepare.ts` 接受与 `pythonOnly` 互斥的 `skipPython` 选项，CLI 暴露为 `--skip-python`。跳过时不下载、不解压 Python 归档和 wheels，manifest 省略 `python` 并报告 `pythonPackages: {}`，载荷摘要升级为格式 9 并排除全部 Python 输入，Python 锁定变化不再使无 Python 载荷失效。`apps/desktop/scripts/prepare-primary-runtime.ts` 对全部 Desktop 目标传入 `skipPython`；其 smoke 断言与共享 smoke 检查的所有 Python 检查都以 `manifest.python` 存在为前提。非 Desktop 载体未传该标志时仍要求解释器。

`dsh-tool-workspace-dependencies` 中 `PrimaryRuntimeManifest.python` 变为可选。解析拒绝声明了库版本却没有解释器的 manifest；缺少 `pythonPackages` 的旧 manifest 仍要求 `python`。载荷没有 Python 时，`src/system-python.ts` 的 `resolveSystemPython` 按序探测候选：新增的可选绝对路径配置 `systemPython`、`PYTHON` 环境变量、Windows `py -3` 启动器、PATH 条目、常见安装目录。每次探测运行一个 `-B -c` JSON 脚本，报告身份、位数以及 numpy、pandas、python-docx、python-pptx、openpyxl、Pillow、lxml、XlsxWriter 的可导入性；合格者为 64 位 Python 3.13 或 3.12 且全部库可导入。工具输出 schema 为三分支 `oneOf`：与原来逐字节一致的捆绑形式、增加 `pythonSource: "system"` 与 `pythonVersion` 的系统形式、携带各候选诊断、版本/位数/库要求及指向 python.org 的有序用户操作的 `needs-install` 形式。ready 结果在插件生命周期内记忆化；`needs-install` 每次调用重新探测，新装的解释器无需重启即可被发现。工具绝不安装任何内容、绝不运行 pip。现有 Desktop `{source, root}` 接线无需改动。

## Alternatives considered

**Desktop 继续捆绑 Python。** 158–185 MB 载荷直接超出 300 MB 安装包目标，且从不使用 Office 技能的用户让解释器完全闲置。

**托管下载锁定的 Python。** lock.json 的锁定与 speech-to-text-sensevoice 的 SHA-256 校验下载模式使其可行，但会新增下载解压面并让首次使用依赖网络。它仍可作为同一解析顺序之上的后续增强；本次只交付必须的引导路径。

**用 pip 自动安装缺失的库。** 拒绝：未经同意修改用户的解释器环境违反绝不安装原则，且可能破坏共享该解释器的其他项目。引导给出确切的 pip 命令由用户自行运行。

**静默回落到 PATH 上的任意 `python`。** 未校验的解释器会在 Office 脚本深处以晦涩的导入错误失败。显式的版本、位数与库检查把这转化为可操作的 `needs-install` 报告，且每个模型可见结果都可从已记录的工具结果重建。

## Consequences

安装后体积 Windows 减少约 158 MB、macOS 减少约 185 MB。干净的机器需要一次性安装 Python 3.13/3.12 及八个库才能使用 Office 技能；失败是结构化引导，而非导入崩溃。探测尊重用户 site-packages 与虚拟环境，不写入字节码。已录制的工具 schema sidecar 反映新描述；快照回放验证归发布打包流程所有。托管下载仍为延后项，skill-office 的说明文案由其他工作流拥有。
