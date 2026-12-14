---
kind: upgrade-guide
description: Desktop 每个发布版本重置一次界面和插件覆盖配置，同时保留模型设置和用户数据。
---

# Desktop 配置重置

[English](guide.md) | 中文

## 变更

旧版 Desktop 创建的 profile 可能缺少内置 bundle。Desktop 会补齐当前的内置 bundle 清单，并在每个发布版本首次启动时重置界面和插件覆盖配置。已有的模型设置和用户数据会保留。保留范围、与 Web 共用的偏好和备份行为见[安装归属](../../../../apps/desktop/README.zh.md#installation-ownership)。

## 迁移

1. 替换应用前先退出 Desktop。启动更新后的应用，确认设置中有启动动画和桌宠配置，技能与插件中有内置技能及已安装的插件。
2. 首次启动后重新设置所需的界面和插件偏好。确认模型选择和已有聊天记录仍可使用。同版本后续启动会保留这些偏好。
3. 如需恢复旧覆盖项，退出 Desktop，在 `$DSH_HOME/profiles/desktop/upgrade-backups/<version>-<id>/profile/cordis.patch.yml` 中找到原配置，将需要的行复制到当前 profile 补丁中。桌宠或启动偏好文件也可从同一备份恢复。保留 `desktop-configuration-version.json`，避免已完成重置的版本再次重置恢复的偏好。
