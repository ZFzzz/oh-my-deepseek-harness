---
kind: upgrade-guide
description: Desktop no longer bundles Python on any target; the workspace-dependencies tool finds an installed Python or guides installation.
---

# Desktop Python on demand

English | [中文](guide.zh.md)

## Change

The Desktop payload no longer includes Python and its Office libraries on any target (Windows x64, macOS arm64, macOS x64), reducing the installed footprint by about 158 MB on Windows and about 185 MB on macOS. When the payload has no Python, `load_workspace_dependencies` probes installed interpreters in order: the `systemPython` plugin configuration path, the `PYTHON` environment variable, the Windows `py -3` launcher, PATH, then common installation directories. A qualifying interpreter is Python 3.12 or 3.13, 64-bit, with numpy, pandas, python-docx, python-pptx, openpyxl, Pillow, lxml, and XlsxWriter importable; the tool returns its paths with `pythonSource: "system"`. Otherwise it returns `status: "needs-install"` with per-candidate diagnostics and installation guidance. It never installs or modifies anything. Existing `{source, root}` plugin configuration continues to work unchanged.

## Migration

1. If no interpreter qualifies, install 64-bit Python 3.13 or 3.12 from [python.org/downloads](https://www.python.org/downloads/): the Windows x64 installer on Windows, the macOS universal2 installer on macOS.
2. In your own terminal, run `<python> -m pip install numpy pandas python-docx python-pptx openpyxl Pillow lxml XlsxWriter`. The tool never runs pip for you.
3. If the interpreter is not discoverable through the launcher or PATH, set `systemPython` to its absolute executable path in the `dsh-tool-workspace-dependencies` plugin configuration row, or set the `PYTHON` environment variable.
4. Call `load_workspace_dependencies` again and confirm it returns Python paths instead of `needs-install` before using Office skills.
