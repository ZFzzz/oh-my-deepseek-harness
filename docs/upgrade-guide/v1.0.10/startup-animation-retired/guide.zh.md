---
kind: upgrade-guide
description: 桌面与 Web 退役内置启动动画和片头视频。
---

# 启动动画退役

[English](guide.md) | 中文

## 变更

桌面和 Web 直接进入正常的加载及应用界面。加载 profile 时会自动退役 `@deepseek-ai/dsh-nq-startup`、`@deepseek-ai/dsh-nq-startup-screen` 和 `@deepseek-ai/dsh-nq-boot-animation` bundle 声明。安装内容不再包含启动动画包及其设置页。现有动画偏好与自定义片头保留在磁盘上。

## 迁移

1. 使用每个受影响的 profile 启动一次桌面或 Web，让启动动画 bundle 声明自动退役。
2. 若启动日志提示配置覆盖目标不存在，请移除 `$DSH_HOME/profiles/<name>/cordis.patch.yml` 以及 `--patch` 覆盖中的 `dsh-startup-screen` 和 `dsh-boot-animation` 配置行。桌面会在按版本重置前备份 profile 配置覆盖文件。
3. 确认应用直接进入正常界面。旧版偏好文件 `$DSH_HOME/dsh-startup.json` 和 `$DSH_HOME/boot-animation/selection.json` 以及自定义片头仍可供旧版安装使用。
