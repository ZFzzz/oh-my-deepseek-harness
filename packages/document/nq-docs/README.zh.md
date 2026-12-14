---
description: "NQ 内置文档处理：无需外部运行时即可读取、创建、编辑、转换与批量填充 Excel、Word、PowerPoint 与 PDF 文件。"
kind: "package-reference"
---

# @deepseek-ai/dsh-nq-docs

[English](README.md) | 中文

## 概述

本宿主插件为 agent 提供六个固定文档工具：`docs_read`、`docs_write`、`docs_edit`、`docs_convert`、`docs_templates`、`docs_batch_fill`。它把 xlsx/xls/docx/pptx/pdf 读成限长文本，通过 exceljs 与 OOXML zip 改写创建和编辑 Office 文件，在部署挂载了 office-to-pdf 服务时把 Office 文档转换为 PDF 并附结构化质量摘要，还能按 Excel 数据行批量填充 `{{字段}}` 模板并输出编号交付文件。所有路径都走共享文件系统 seam，沙箱策略与写意图守卫和文本文件工具完全一致。

## 目录

- [使用方式](#use-this-package)
- [实现说明](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

`nq-web` 与 `nq-headless` 组合包已挂载本插件，无需配置。默认读取上限 20 MiB（`maxInputBytes`），单次读取渲染上限 20,000 字符（`maxChars`），两者都可在组合行配置中调整。

模板默认扫描工作区 `templates` 目录（`templatesDir`），批量输出默认写入 `deliverables`（`deliverablesDir`），单次批量最多 500 行数据（`maxBatchRows`），单次列表最多返回 50 个模板（`maxTemplates`），四项都可在组合行配置中调整。

| 工具 | 作用 |
| --- | --- |
| `docs_read` | 提取工作表/区域、Word 段落与表格、幻灯片文本与备注，或 PDF 页面文本（`pages: "1-3"` 或 `"2,5"`）。 |
| `docs_write` | 按类型化 spec 创建 xlsx/docx/pptx；除非 `overwrite: true`，否则拒绝覆盖已有文件。 |
| `docs_edit` | 定点原地编辑：单元格/工作表操作、文本替换、追加段落或幻灯片。 |
| `docs_convert` | 通过已挂载的 office-to-pdf 服务把 Office 转 PDF，并附质量摘要（页数、空白页、溢出风险、残留占位符）；未挂载时报类型化错误 `conversion-unavailable`。 |
| `docs_templates` | 列出模板目录（docx/xlsx/pptx，递归扫描）及各模板的 `{{字段}}` 占位符名，或读取单个模板的字段与限长内容；不可读模板以类型化错误列出而不中断调用。 |
| `docs_batch_fill` | 按 Excel 数据行（.xlsx/.xls，首行为表头）逐行填充模板，输出编号 `NN-标签.ext` 文件到输出目录；写入前校验所有行（`missing-fields`），输入文件永不覆盖。 |

<a id="understand-the-implementation"></a>
## 实现说明

读取分别使用 exceljs（xlsx）、SheetJS（旧版 xls）、fast-xml-parser 解析 OOXML 部件（docx/pptx）、pdfjs-dist Node legacy 构建（pdf）。创建与编辑通过 fflate 只改写受影响的 zip 部件，保留无关内容；二进制写入复刻受限文件系统的栅栏（逐次策略、只读拒绝、工作区包含检查、写意图守卫），并把拒绝映射为共享的 `[sandbox: …]` 词汇。所有解析库都已在 lockfile 中，插件不引入新的外部运行时依赖。

模板字段是 Word 正文/页眉/页脚、PowerPoint 幻灯片与 Excel 字符串单元格中去重后的 `{{名称}}` 占位符；填充按从右到左的顺序跨拆分 run 替换，不触碰无关 XML。批量填充在写入前用模板字段校验全部数据行，预先对每个输出目标套栅栏，并在挂载 agents 服务时把产物作为本轮交付物呈现。转换质量摘要用 pdfjs 重新解析生成的 PDF，报告页数、空白页、超出页面框的文本项与残留占位符。

<a id="model-experience"></a>
## 模型体验

### 工具 schema

#### 模型看到什么

六个固定工具 schema，见 [NQ docs 目录章节](../../../docs/tool-catalog.zh.md#deepseek-aidsh-nq-docs)：`docs_read`、`docs_write`、`docs_edit`、`docs_convert`、`docs_templates`、`docs_batch_fill`，各带类型化输出 schema 与限长文本渲染；在受限文件系统下，四个变更类工具（`docs_write`、`docs_edit`、`docs_convert`、`docs_batch_fill`）还会附带 `sandbox_permissions` 与 `justification` 字段，拒绝时渲染共享的 `[sandbox: …]` 标记和同轮升级提示。

#### Token 影响

工具描述与参数文档在同一组合内恒定；读取结果受 `maxChars`（默认 20,000 字符）限制并带 `truncated` 标志，写入/编辑结果只渲染一行简短确认，批量填充结果最多列出十个输出路径加剩余计数，文档内容不会无上限地涌入上下文。

#### KV Cache 影响

工具集在挂载时固定、与会话状态无关，请求前缀跨轮次保持稳定；沙箱与非沙箱部署之间的切换只在组合期一次性改变升级字段的可见性，不会在会话中途变化。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 旧版 `.xls` 只读；`.doc`/`.ppt` 仅 `docs_convert` 接受，PDF 不可编辑。
- OOXML 编辑保留无关部件，但不维护修订记录、批注或宏载荷（未触碰的 zip 条目原样保留）。
- 占位符语法固定为 `{{字段}}`；PowerPoint 备注与 Excel 公式单元格不参与填充，批量数据源必须是 Excel 工作表。
- 转换质量摘要是启发式的：溢出按文本项包围盒与页面框比较，纯图片页不报告文本与占位符。
- PDF 提取只读文本层；扫描件需要 OCR，不在本包范围内。
- Office 转 PDF 需要部署 LibreOffice 套件；缺失字体只报告、不安装。

<a id="dev-note"></a>
### 开发备注

测试在临时文件上覆盖文档工具往返、批量模板填充（含沙箱部署）与转换质量摘要。
