---
kind: upgrade-guide
description: macOS 桌面应用在 Finder 中使用 Nous·Quest.app 作为文件名。
---
# 替换 macOS 桌面应用

[English](guide.md) | 中文

## 变更

macOS 桌面应用文件名为 `Nous·Quest.app`。拖入新应用后，Finder 可能保留另一个名为 `nousquest.app` 的副本。应用标识和 Harness 数据目录路径保持不变。

## 迁移

1. 用 ⌘Q 退出两个桌面应用。在「应用程序」中若能找到 `nousquest.app`，将它移到废纸篓。
2. 打开对应 Mac 芯片的 DMG，将 `Nous·Quest.app` 拖入「应用程序」。Finder 提示存在同名旧版时选择替换。
3. 从「应用程序」打开，检查「关于 Nous·Quest」中的版本是否与安装包一致。用当前应用替换 Dock 上的旧图标。
4. 如果使用 Chrome 扩展，从桌面应用菜单选择「连接 Chrome」，按提示加载随包扩展。
