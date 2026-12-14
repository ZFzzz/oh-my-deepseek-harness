---
kind: upgrade-guide
description: Desktop 各目标不再捆绑 Python；workspace-dependencies 工具查找已安装的 Python 或给出安装引导。
---

# Desktop Python 按需化

[English](guide.md) | 中文

## 变更

Desktop 载荷在所有目标（Windows x64、macOS arm64、macOS x64）上都不再包含 Python 及其 Office 库，安装后体积 Windows 减少约 158 MB、macOS 减少约 185 MB。载荷没有 Python 时，`load_workspace_dependencies` 按序探测已安装的解释器：插件配置的 `systemPython` 路径、`PYTHON` 环境变量、Windows `py -3` 启动器、PATH、常见安装目录。合格的解释器须为 64 位 Python 3.12 或 3.13，且可导入 numpy、pandas、python-docx、python-pptx、openpyxl、Pillow、lxml、XlsxWriter；工具返回其路径并标记 `pythonSource: "system"`。否则返回 `status: "needs-install"`，附各候选的诊断与安装引导。工具绝不安装或修改任何内容。现有 `{source, root}` 插件配置无需改动即可工作。

## 迁移

1. 若无合格解释器，从 [python.org/downloads](https://www.python.org/downloads/) 安装 64 位 Python 3.13 或 3.12：Windows 用 x64 安装器，macOS 用 universal2 安装器。
2. 在自己的终端运行 `<python> -m pip install numpy pandas python-docx python-pptx openpyxl Pillow lxml XlsxWriter`。工具绝不代你运行 pip。
3. 若解释器无法经启动器或 PATH 发现，在 `dsh-tool-workspace-dependencies` 插件配置行中把 `systemPython` 设为其可执行文件的绝对路径，或设置 `PYTHON` 环境变量。
4. 再次调用 `load_workspace_dependencies`，确认返回 Python 路径而非 `needs-install`，然后再使用 Office 技能。
