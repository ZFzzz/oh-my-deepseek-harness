# Nous·Quest 品牌规范

[English](NOUS_QUEST_BRAND.md) | 中文

本文定义 Nous·Quest 面向用户的品牌：字标、logo 体系、启动体验与文案语气。它补充而非替代上游的 [DeepSeek Harness 品牌资产使用规范](BRAND_GUIDELINES.zh.md)；涉及 DeepSeek Harness 的商标规则仍以上游规范为准。

## 字标

- 产品名为 **Nous·Quest**，中间使用间隔号 `·`（U+00B7）。面向用户的文案中不得写作 "NousQuest"、"Nous Quest" 或 "nous quest"。
- 技术标识保持上游：CLI 为 `dsh`，包名保留 `@deepseek-ai/dsh-*` scope，NQ bundle 保留 `nq-*` 前缀，数据位于 `~/.dsh`。绝不因品牌改名技术标识。
- 描述与上游的关系时遵循 `BRAND_GUIDELINES.zh.md`：可以写"基于 DeepSeek Harness 构建"；不得把 DeepSeek Harness 商标用作产品名。

## Logo 体系

Logo 为墨线剪影：深夜色圆角方形上，一个开口的墨色圆环，配晨曦渐变的圆点与向外箭头。开口圆环读作地平线，箭头读作踏上探索的旅程。

| 角色 | 颜色 | 用途 |
| --- | --- | --- |
| 夜 | `#0D1526` | Logo 背景、深色表面 |
| 墨 | `#EAE3D2` | 圆环描边、深底浅线主色 |
| 晨曦 | `#E8993F` → `#F6CB5C` | 圆点与箭头渐变，仅作暖色点缀 |

规范资产（不得重绘或改色）：

| 表面 | 资产 |
| --- | --- |
| 桌面应用图标 | `apps/desktop/resources/icon.svg`（旁边为 PNG/ICO 派生件） |
| Web logo | `apps/web/public/logo.svg` |
| Web favicon | `apps/web/public/favicon.svg`、`apps/web/public/favicon-dark.svg` |
| Web 应用图标 | `apps/web/public/icon-192.png`、`icon-512.png`、`icon-maskable-512.png`、`apple-touch-icon.png` |

规则：应用图标保留圆角方形背景；深色浏览器界面使用深色 favicon 变体；留白不小于图标宽度的四分之一；不得拉伸、旋转或为剪影添加特效。

## 启动体验

- `nq-startup-screen` bundle 在启动时展示文字字标；语音保持平台原生语音，不使用自定义品牌 TTS。
- `nq-boot-animation` bundle 负责启动动画。动画保持短促、可跳过；任何新增动效表面都必须响应 `prefers-reduced-motion`，以静态字标兜底。
- 两个 bundle 均可在设置中关闭；品牌展示绝不阻塞首个可用界面。

## 文案语气

- 中文优先：每条面向用户的文案先有中文 locale 条目，再有英文。
- 平静、简洁、技术化。说清发生了什么、下一步做什么；不用营销式感叹，不用拟人化煽情。
- 英文文案使用句首大写（"Settings"、"Send failed"，而非 "Settings Center Pro"）。
- 错误提示是可行动的中文并给出下一步：重试、切换模型或查看原始错误。
- 产品界面写 Nous·Quest；日志、包名与错误码可以写 dsh。

## 命名边界

- 新增 NQ 托管 bundle 使用 `nq-` 前缀；vendored 上游插件保留 `dsh-` 名称，并在 `upstream/provenance.json` 记录来源。
- 技能经 ClawHub 技能商店分发；编译型插件经插件市场索引或 Git 仓库分发。两者的商店条目都保留 Nous·Quest 字标。
- Logo 画风最终由产品负责人确认；在此之前，上述资产是唯一事实来源。
