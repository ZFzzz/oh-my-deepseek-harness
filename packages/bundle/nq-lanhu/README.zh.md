---
description: "NQ 内置蓝湖设计稿转代码上下文，基于 vendored lanhu-context-mcp 服务。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-nq-lanhu

[English](README.md) | 中文

## 概述

本组合包通过宿主 MCP 管理器注册 vendored 的 `lanhu-context-mcp` 服务。agent 获得一个工具 `get_design_context`：传入蓝湖设计稿链接，即可拿到用于还原页面的 HTML、CSS、设计标注与切图映射。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

把 `@deepseek-ai/dsh-nq-lanhu` 加入 profile 的 bundles 列表（`nq-web` 模板已包含）。然后配置 token，可以直接写在组合行配置里：

```yaml
- id: nq-lanhu
  config:
    token: <your LANHU_TOKEN>
    tailwindcss: true
```

也可以在宿主环境导出 `LANHU_TOKEN`。token 还支持 `${credential:…}` 模板，由 MCP 管理器在启动子进程时展开。没有 token 时服务保持惰性，只记录一行日志，组合中的其他部分不受影响。

常用配置：`tailwindcss` + `twVersion`（3 或 4）把 CSS 转成 Tailwind 工具类；`skipSlices` 保留远程图片地址、不下载切图映射；`unitScale` 为 1x 设计稿换算 px 数值；`mode`（`inline` 或 `files`）与 `outDir` 决定默认输出形态；`promptLang` 默认 `zh-CN`。

<a id="understand-the-implementation"></a>
## 实现说明

包装层从 vendored 工作区包解析 `lanhu-context-mcp/dist/run.mjs`，以 `command: process.execPath` 注册名为 `lanhu` 的 stdio 条目。token 只通过子进程环境变量传递，不会出现在参数列表里。注册是响应式的：没有 MCP 管理器的组合也能正常加载本包，管理器稍后挂载时服务会自动就绪。插件卸载时撤回注册；服务名重复时降级为一条警告。

vendored 载荷保留上游 MIT 许可证与逐字节一致的运行时文件；`upstream/integrity.json` 记录哈希，`upstream/provenance.json` 记录 npm 包身份。

<a id="model-experience"></a>
## 模型体验

通过宿主 MCP 管理器间接产生影响；管理器挂载 vendored 服务，其 `get_design_context` 工具拥有全部面向模型的 schema 与结果。

#### KV Cache 影响

包装层不添加提示词段落；没有 token 时服务保持惰性、请求前缀不变，配置 token 后唯一的固定工具 schema 在注册时加入一次，并在后续轮次保持稳定。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 上游服务需要访问蓝湖 API；设计稿链接必须携带 `tid`、`pid`、`image_id` 参数。
- 切图下载会写入服务工作目录；宿主从其他目录启动时请把 `cwd` 设为项目根。
- 对真实蓝湖设计稿的联调需要个人 token，不包含在离线测试套件中。

<a id="dev-note"></a>
### 开发备注

包装层测试只挂载一次 bundle patch，并按 `upstream/integrity.json` 逐字节校验内置运行时；`upstream/provenance.json` 记录来源与许可证。
