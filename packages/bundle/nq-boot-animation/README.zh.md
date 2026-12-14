---
description: "内置 dsh-boot-animation 片头动画插件的 NQ 托管包装（默认关闭）。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-boot-animation

[English](README.md) | 中文

## 概述

本包装层把内置的 `dsh-boot-animation` 插件挂载进 NQ Web 组合，只负责加载行；运行时行为由插件自身负责。

## 目录

- [使用方式](#use-this-package)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`web` 与 `nq-web` 两个 profile 模板会自动挂载本包，不要再把上游插件单独加入 bundle 列表。

<a id="dev-note"></a>
## 开发备注

`upstream/provenance.json` 记录了来源与许可证。内置载荷省略了上游文档。
