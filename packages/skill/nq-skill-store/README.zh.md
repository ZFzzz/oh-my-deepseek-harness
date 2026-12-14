---
description: "NQ 技能商店：搜索 ClawHub，静态审查技能压缩包，确认后将技能安装进受管技能目录。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-skill-store

[English](README.md) | 中文

## 概述

本宿主插件用两个固定工具把 agent 接入公开的 ClawHub 注册表：`skill_store_search` 与 `skill_store_install`。每个压缩包都通过受限的只读客户端下载，先做静态红旗扫描（管道进 shell 的安装脚本、编码载荷、凭据路径、越界的 zip 条目、异常二进制），只有在携带审查报告内容绑定令牌的显式确认之后才会写入受管技能目录。商店从不执行下载内容；安装的技能在下次会话通过现有 skill-filesystem 发现机制生效。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 与 `nq-headless` bundle 已挂载本插件；Web 形态额外提供 `ui-skill-store` 面板。默认配置无需任何设置。在 loader 行设置 `enabled: false` 可让商店空转挂载（不注册工具、不挂 Remote）；`baseUrl`、`maxArchiveBytes`、`maxFiles`、`maxFileBytes`、`requestTimeoutMs`、`installRoot` 分别调整注册表地址、大小上限、超时与受管目录。

| 工具 | 作用 |
| --- | --- |
| `skill_store_search` | 查询 ClawHub（`GET /skills?q=`），返回 slug、摘要、版本与热度，并带来源和获取时间。 |
| `skill_store_install` | 两阶段：不带 `confirm` 时下载并审查指定 slug，返回报告与 `reportToken`；带 `confirm: true` 和匹配令牌时安装进受管技能目录。 |

<a id="understand-the-implementation"></a>
## 实现说明

ClawHub 客户端是 `fetch` 的薄封装：`AbortSignal.timeout`、下载前 `content-length` 预检、下载后字节上限；响应字段一律强制转换，绝不盲信。压缩包经 fflate 解压，受条目数与单文件字节限制，单一顶层目录会被剥壳；静态审查（`vetEntries`）对规范化文本逐行匹配固定的高危/注意规则，并检查二进制魔数与 zip-slip 路径，始终要求根目录存在 `SKILL.md`。预演报告以 slug、版本、内容摘要的 sha256 作为令牌缓存在进程内（TTL 10 分钟，最多 16 条）；`install` 拒绝 danger 判定与不匹配令牌。写入经暂存目录改名进入 `<dshHome>/skills/<slug>`，并记录在 `<dshHome>/skill-store/installed.json`，`list` 与 `uninstall` 只作用于商店托管的技能。浏览器面板经由生成的 `nqSkillStore` Remote 访问以上能力；所有路径决策都由 Host 持有。

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

两个固定工具 schema，详见 [NQ 技能商店目录小节](../../../docs/tool-catalog.zh.md#deepseek-aidsh-nq-skill-store)：`skill_store_search`（可选 query 与 limit）和 `skill_store_install`（slug、可选 version、`confirm`、`reportToken`），各自带类型化输出 schema 与限长的文本渲染。

#### Token 影响

搜索每条命中渲染一行短文本，安装渲染最多 20 条审查发现，注册表文本无法淹没上下文；结果始终携带注册表来源与获取时间。

#### KV Cache 影响

两个工具在挂载时注册一次，描述与会话状态无关，请求前缀跨轮次保持稳定；待审报告缓存与安装动作都不改变对外公布的 schema。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 注册表只提供最新版本；记录的 `version` 只是清单标签，无法强制拉取旧版压缩包。
- 审查是静态扫描而非沙箱：它标记管道安装、凭据路径等模式，确认前阅读已审查的 `SKILL.md` 仍是流程的一部分。
- 待审令牌仅存于进程内存；Host 重启后需要重新预演。
- 安装只写入单一受管目录；按工作区区分技能目录不在本期范围。

<a id="dev-note"></a>
### 开发备注

测试基于桩注册表覆盖 ClawHub 客户端、预演审查、暂存安装/列表/卸载流程与插件挂载。
