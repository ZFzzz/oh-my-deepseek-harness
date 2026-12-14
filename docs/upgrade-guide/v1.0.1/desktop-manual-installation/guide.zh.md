---
kind: upgrade-guide
description: 桌面版本使用 nousquest 安装包名，常规启动不再提供更新控件。
---

# 手动安装桌面版本

[English](guide.md) | 中文

## 变更

安装包名以 `nousquest-` 开头。桌面构建排除更新服务和渠道选择器。`updates.channel` 设置和 `DSH_DESKTOP_QUALIFY_UPDATER` 环境变量在这些构建中不生效。

## 迁移

1. 将本地安装脚本查找的前缀由 `nous-quest-` 改为 `nousquest-`。
2. 退出应用并运行新的安装包。重新打开应用，确认应用显示名称为 `nousquest`，且会话可用。
3. 用本次桌面版本附带的 0.1.3 连接器更新已解压的 Chrome 扩展。打开侧栏，确认连接成功，发送一条消息并查看侧栏是否显示桌面对话 ID。
