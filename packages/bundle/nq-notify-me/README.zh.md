---
description: "NQ managed bundle for the vendored dsh-notify-me completion alerts."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-notify-me

[English](README.md) | 中文

## 概述

本 bundle 将内置的 `dsh-notify-me` 插件挂载进 NQ Web 组合，把回合结束与审批请求变成浏览器通知，并可选启用 macOS 与 Windows 原生通知助手。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

`web` 与 `nq-web` profile 模板挂载本 bundle。插入行固定了安全默认值：无网关目标、宿主兜底关闭、中继关闭。使用远程推送前，请在 profile 补丁中显式启用网关。

<a id="understand-the-implementation"></a>
## 理解实现

补丁插入一条名为 `dsh-notify-me` 的 loader 行，通知网关、宿主兜底与中继均关闭。浏览器半部分通过包的 `dsh.client` 声明加载。内置包保留上游 MIT 许可证。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 远程推送需要用户自行配置网关与权限 0600 的凭据文件；默认没有任何数据离开本机。
- macOS 助手应用需先从内置 Swift 源码构建，原生通知才可用。
- 通知交互验收仍待完成。

<a id="dev-note"></a>
### 开发备注

`upstream/integrity.json` 记录上游 1.19.0 的文件哈希，`upstream/provenance.json` 记录源码修订与打包摘要。内置载荷省略上游 README、变更日志与冒烟脚本，保留 macOS 助手源码。
