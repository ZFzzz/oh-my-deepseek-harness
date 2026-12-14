---
name: speckit-plan
description: Turn a feature specification into a concrete technical design plan (plan.md) grounded in the current repository architecture. 基于规格说明书编写技术实现方案。
---

# Spec Kit · 编写技术实现方案（`/speckit-plan`）

基于已确认的 `spec.md`（或用户给出的需求）与当前仓库真实架构，产出最小改动、可验证的技术方案。

## 执行步骤

1. **核对规格与代码**：阅读对应的 `specs/<feature>/spec.md` 及实际要改动的代码、接口、数据库/存储结构和测试现状；以真实源码为准，不臆造文件路径或 API。
2. **设计最小实现方案**：在 `specs/<feature>/plan.md` 中输出结构化方案（使用用户语言）：
   - **架构与模块影响面**：精确列出新增/修改的文件路径及各自职责。
   - **数据模型与契约变更**：字段、类型、默认值、跨端（Java/JS/Vue/Flutter）或旧版本兼容策略。
   - **关键状态流转与边界处理**：并发、重试、异常回滚、空值与资源释放方案。
   - **验证策略**：需要补充或运行的单元测试、集成测试与构建检查。
   - **风险与回滚点**：最容易出回归的地方及最小回滚方式。
3. **确认与下一步**：不直接改动业务源码；简述核心设计决策，提示用户确认后可执行 `/speckit-tasks` 拆解可执行任务清单。
