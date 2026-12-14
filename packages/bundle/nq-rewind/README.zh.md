---
description: "NQ managed bundle for the vendored dsh-rewind-plugin conversation rewind."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-rewind

[English](README.md) | 中文

## 概述

本 bundle 将内置的 `dsh-rewind-plugin` 挂载进 NQ Web 组合，在同一窗口内回退对话而不新建会话，并可从轻量备份一并还原工作区文件。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

`web` 与 `nq-web` profile 模板挂载本 bundle。回退是由用户在对话界面发起的操作；文件还原仅在用户选择时执行。

<a id="understand-the-implementation"></a>
## 理解实现

补丁插入一条名为 `dsh-rewind-plugin` 的 loader 行。宿主半部分在选定点截断会话事件日志，并在 harness 主目录下保留工作区备份；浏览器半部分通过包的 `dsh.client` 声明加载。内置包保留上游 MIT 许可证。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 还原文件会覆盖回退点之后的工作区改动；插件会先备份，但用户应确认还原范围。
- 备份保留策略与磁盘占用由插件设置控制。
- 回退流程的交互验收仍待完成。

<a id="dev-note"></a>
### 开发备注

`upstream/integrity.json` 记录上游 0.22.0 的文件哈希，`upstream/provenance.json` 记录源码修订与打包摘要。内置载荷省略上游 README、安全说明与文档预览图。
