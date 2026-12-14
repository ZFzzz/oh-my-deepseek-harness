---
description: "NQ managed bundle for the vendored dsh-context insight panel."
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-context

[English](README.md) | 中文

## 概述

本 bundle 将内置的 `dsh-context` 插件挂载进 NQ Web 组合，提供上下文仪表盘、浏览器与命令，用于查看会话上下文的组成与演进。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

`web` 与 `nq-web` profile 模板在 NQ Web 层之后挂载本 bundle。不要再单独把上游包加入 bundle 列表，否则会产生重复的 loader id。

<a id="understand-the-implementation"></a>
## 理解实现

补丁插入一条名为 `dsh-context` 的 loader 行。宿主半部分基于会话事件流注册只读的会话投影；浏览器半部分通过包的 `dsh.client` 声明加载。内置包保留上游 Apache-2.0 许可证。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

- 插件只分析已记录的会话事件，不调用远程服务。
- 大会话首次打开时的折叠计算可能耗时。
- 驾驶舱皮肤下的面板交互视觉验收仍待完成。

<a id="dev-note"></a>
### 开发备注

`upstream/integrity.json` 记录上游 0.83.1 的文件哈希，`upstream/provenance.json` 记录源码修订与打包摘要。内置载荷省略上游 README 宣传内容。
