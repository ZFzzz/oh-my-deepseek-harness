---
kind: upgrade-guide
description: nq-web 与 nq-headless 组合包不再挂载 NQ 代码评审引擎、面板及 OCR 运行时。
---

# NQ 代码评审移除

[English](guide.md) | 中文

## 变更

`nq-web` 与 `nq-headless` 组合包此前插入 `nq-code-review` host 行，`nq-web` 还插入 `ui-code-review` 面板行。下一版本从这两个组合包移除上述行及 `@deepseek-ai/dsh-nq-code-review`、`@deepseek-ai/dsh-client-ui-code-review` 依赖，因此 Web、桌面界面与 NQ headless profile 不再提供 `code_review_start`、`code_review_status` 工具和代码评审侧栏页。OCR 运行时（`@alibaba-group/ocr-*`）仅作为代码评审依赖存在，随之一并离开随包运行时。源码包保留在仓库中以便日后恢复。此前运行写出的评审报告文件原样保留在磁盘上。

## 迁移

1. 从 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 及任何 `--patch` overlay 中删除以行 id `nq-code-review` 或 `ui-code-review` 为目标的覆盖；组合流程会对行已不存在的覆盖发出警告。
2. 用每个受影响的 profile 启动一次 `dsh` 或桌面应用。确认侧栏不再显示代码评审，且启动日志没有提及 `nq-code-review` 或 `ui-code-review` 的 patch 警告。
3. 如仍需要此前导出的 Markdown/JSON 报告文件，请自行保留；用户数据中没有其他内容被移除。
