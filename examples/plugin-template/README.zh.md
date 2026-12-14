---
description: "Nous·Quest 插件模板：一个可配置问候工具，复制即可开始新插件。"
kind: "package-reference"
---

# @nq-plugins/hello

[English](README.md) | 中文

## 概述

本包是 Nous·Quest 的插件起点。它注册一个模型可见的 `hello` 工具（问候前缀可配置），并演示新插件所需的包结构、配置 schema、工具契约与测试骨架。在仓库根目录用 `pnpm run nq:plugin:new <slug>` 脚手架复制。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用此包

脚手架到工作区（默认目标 `packages/experimental/<slug>`）：

```bash
pnpm run nq:plugin:new my-plugin --name @nq-plugins/my-plugin
pnpm install
```

按 `cordis.patch.example.yml` 在 profile 覆盖层挂载新行：

```yaml
- insert:
    - id: my-plugin
      name: '@nq-plugins/my-plugin'
      config:
        greeting: '你好'
```

开发时用 `pnpm run dev:web` 热重载，源码变更会重建 client bundle。包测试：`pnpm exec vitest run packages/experimental/my-plugin/tests`。

<a id="understand-the-implementation"></a>
## 了解实现

`src/index.ts` 导出 cordis 函数式插件面：`name`、`inject`、schemastery `Config` 与 `apply`。注册基于 effect，插件 fiber 释放即注销工具。工具遵循[工具编写参考](../../docs/cookbook/adding-a-tool.zh.md)：参数已校验、返回唯一规范 JSON 值、模型可见渲染器、通用展示卡片。

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

一个固定工具 `hello`：必填字符串参数 `who`，对象输出 `{ greeting: string }`；描述告知模型在用户要求问候时使用。

#### Token 影响

一份短工具 schema；渲染结果只有一行问候文本。

#### KV Cache 影响

工具在挂载时注册一次，描述与会话状态无关，请求前缀跨轮次保持稳定。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与后续工作

- 模板面向仓库内开发，依赖为 `workspace:*`；发布到仓库外需替换为已发布版本。
- 技能（提示词层能力）经 ClawHub 技能商店分发；本包这类编译型插件经插件市场索引或 Git 仓库分发。
