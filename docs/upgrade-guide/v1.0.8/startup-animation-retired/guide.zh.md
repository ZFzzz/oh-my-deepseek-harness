---
kind: upgrade-guide
description: Desktop 不再内置启动动画，直接进入主界面。
---
# 移除启动动画

[English](guide.md) | 中文

## 变更

主程序不包含启动动画 bundle，并会从 profile 的启用列表中移除这些 bundle。Desktop 直接进入主界面。已有动画偏好和自定义片段会保留在磁盘上。

## 迁移

1. 打开 Desktop，确认直接进入主界面且不播放动画。
2. 如需在其他安装中使用，请保留已有动画偏好和自定义片段。模型设置和聊天记录无需迁移。
