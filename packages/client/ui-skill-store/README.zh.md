---
description: "Web UI 中的技能商店主面板：搜索 ClawHub、阅读静态审查报告、确认安装并管理商店安装的技能。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-skill-store

[English](README.md) | 中文

## 概述

技能商店是从侧边栏打开的全局主面板：搜索 ClawHub 注册表、阅读某个技能公开发布的详情、触发 Host 的静态审查报告，并在用户于对话框中确认该报告之后才执行安装。第二个标签页列出商店托管的技能，并支持逐个确认后卸载。所有调用都经由 Host 的 `nqSkillStore` Remote；下载、扫描与文件系统写入全部发生在 Host 侧，且只有当前 Peer 可读取 `nqSkillStore/list` 时面板与其侧边栏入口才会挂载。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 组合把本插件与 `nq-skill-store` 并列挂载；侧边栏在记忆中心之后显示技能商店入口。商店标签页打开时自动加载最多 20 条注册表结果（空关键词即列出热门技能），手动搜索表单仍然可用。结果以卡片呈现，含分类标签、发布者、版本与下载/安装/收藏计数；卡片上方的分类胶囊行按分类筛选当前结果，每个胶囊显示其命中数，所选分类在仍有命中结果的新搜索中保持。选中卡片后，配套面板加载其完整 SKILL.md 详情。“安全审查并安装”下载压缩包并展示静态报告——判定、带文件路径的发现项、文件清单；danger 判定永不可安装，clean 或 caution 报告则打开确认对话框，在安装进受管技能目录前点明技能与判定。已安装标签页列出商店托管技能的记录版本、体积与接受的判定，展示受管目录路径，并通过逐个确认的对话框删除技能。

-----

<a id="understand-the-implementation"></a>
## 实现说明

<details>
<summary>实现内部细节 — 点击展开</summary>

入口在 `remoteAccess.whenAccess('nqSkillStore/list', ...)` 内注册一个 `main` keyed 占用项与一个 `sidebar.panellist` 行，两者随访问判定同现同退。`createSkillStoreSource` 持有可观察的已安装目录——首个框架订阅者触发读取，每次被确认的安装或卸载之后刷新，`connection/reset` 触发失效，最后一个订阅者离开时用 epoch 退役未完成读取。注册表查询由调用方持有：搜索与详情回复携带请求 epoch，过期回复永远不会覆盖更新的选中项；审查与安装的在途回复同样被任何选中变化作废。

Host 能力返回类型化的预演与安装失败码（`disabled`、`not-found`、`network`、`too-large`、`invalid-archive`、`bad-response`、`token-mismatch`、`vetting-danger`、`io-error`），页面把它们渲染成本地化的行内错误；Host 不再持有的令牌会读作已过期，而确认对话框是唯一提交令牌的入口。

### 源码地图

| 文件 | 职责 |
|---|---|
| [`src/client/index.ts`](src/client/index.ts) | 受访问门禁的面板与侧边栏注册 |
| [`src/client/skill-store-source.ts`](src/client/skill-store-source.ts) | 已安装目录与 Remote 动作回调 |
| [`src/client/SkillStorePage.tsx`](src/client/SkillStorePage.tsx) | 搜索、详情、报告、确认与管理流程 |
| [`src/client/categories.ts`](src/client/categories.ts) | 搜索结果的关键词分类器 |
| [`src/client/locales.ts`](src/client/locales.ts) | 八种语言的 `skill.store` 词典 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [NQ 技能商店](../../skill/nq-skill-store/README.zh.md) — 本面板背后的注册表客户端、静态审查与受管安装器。
- [NQ Web bundle](../../bundle/nq-web/README.zh.md) — 挂载本面板的组合。
- [Slots（插槽框架）](../../../docs/subsystems/slots.zh.md) — 框架读者与面板贡献。

<a id="model-experience"></a>
## 模型体验

无。本浏览器包不注册任何模型工具或自动消息；安装只通过 Host 技能商店与 skill-filesystem 发现机制影响后续 Session 的模型上下文。

#### KV Cache effect

无直接影响。安装改变的是未来 Session 的技能集；当前 Session 冻结的工具与技能快照、缓存的请求前缀保持不变。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 搜索只展示最多 20 条的一页结果；尚无分页或 cursor 续查。
- 报告展示发现项与文件清单，但压缩包内的文件正文只通过公开发布的 SKILL.md 详情可见。
- 版本锁定只记录注册表当时提供的版本标签；选择更旧的注册表版本未开放。

<a id="dev-note"></a>
### 开发备注

聚焦测试覆盖受访问门禁的注册、source 的刷新与失败路径、分类器，以及页面的自动加载、分类筛选、搜索、审查、确认安装与卸载流程。

<details>
<summary>维护者上下文 — 点击展开</summary>

受管技能目录与全部写入决策都在 Host；浏览器从不提交文件系统路径，因此面板调用方无法安装到受管目录之外。

</details>
