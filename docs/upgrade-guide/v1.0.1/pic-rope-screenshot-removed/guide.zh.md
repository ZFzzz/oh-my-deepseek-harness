---
kind: upgrade-guide
description: 图绳面板、其 host 存储服务及桌面截图快捷键与托盘入口从随包安装中移除。
---

# 图绳与截图移除

[English](guide.md) | 中文

## 变更

`nq-web` 组合包此前插入 `nq-pic-rope` host 行与 `ui-pic-rope` 面板行，`nq-headless` 插入同一 host 行。下一版本从这两个组合包移除上述行及 `@deepseek-ai/dsh-nq-pic-rope`、`@deepseek-ai/dsh-client-ui-pic-rope` 依赖，因此 Web、桌面与 NQ headless 界面不再提供图绳侧栏页及其图片剪贴板工具。桌面壳同时移除原生截图桥：托盘「截图」入口、`CommandOrControl+Shift+Y` 全局快捷键与 `dshDesktop.screenshot` 预加载 API 不复存在。源码包保留在仓库中以便日后恢复。图绳已保存的图片原样保留在其存储目录中；聊天图片附件不受影响。

## 迁移

1. 从 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 及任何 `--patch` overlay 中删除以行 id `nq-pic-rope` 或 `ui-pic-rope` 为目标的覆盖；组合流程会对行已不存在的覆盖发出警告。
2. 用每个受影响的 profile 启动一次 `dsh` 或桌面应用。确认侧栏不再显示图绳，且启动日志没有提及 `nq-pic-rope` 或 `ui-pic-rope` 的 patch 警告。
3. 如仍需要已保存的图片，请保留图绳存储目录并手动拷出；随包界面不再读取它们。
