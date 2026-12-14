---
name: speckit-specify
description: Create or refine a clear, testable feature specification (spec.md) from a user request before writing code. 根据需求编写结构化规格说明书。
---

# Spec Kit · 编写规格说明书（`/speckit-specify`）

在写代码之前，把用户的需求沉淀为清晰、无歧义、可验收的功能规格文档。

## 执行步骤

1. **先读现状**：只读了解相关代码目录、已有约定和关联模块，不修改源码。
2. **识别关键歧义**：若需求存在决定实现方向的核心歧义（如权限边界、数据模型、兼容性取舍），先一次性列出 1–3 个最关键问题向用户确认；若需求已足够明确，直接起草。
3. **落盘规格文档**：在项目 `specs/<kebab-case-feature>/spec.md` 中写入结构化规格（使用用户语言），包含：
   - **背景与目标**：解决什么业务问题、服务哪类用户。
   - **核心用户场景**：正常流程、异常/边界流程与状态流转。
   - **功能需求（FR）**：逐条编号、可验证的具体行为。
   - **非功能约束**：权限/安全、兼容旧数据/旧端、性能与离线要求。
   - **明确排除项（Out of Scope）**：本次明确不做的内容，防止范围蔓延。
   - **验收标准（Acceptance Criteria）**：给定输入/操作后的可观察结果。
4. **交接下一步**：完成后简述规格路径与核心结论，提示用户确认后可继续执行 `/speckit-plan` 产出技术方案。
