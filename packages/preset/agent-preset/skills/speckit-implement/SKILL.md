---
name: speckit-implement
description: Implement an approved Spec Kit feature step by step from spec.md, plan.md, and tasks.md with continuous verification. 按规格与任务清单逐步实现并验收。
---

# Spec Kit · 按规格落地实现（`/speckit-implement`）

严格遵循 `specs/<feature>/spec.md`、`plan.md` 与 `tasks.md` 逐步完成编码、测试与验收。

## 执行步骤

1. **加载上下文**：阅读 `spec.md`、`plan.md`、`tasks.md`，确认未勾选任务及约束条件。若缺少规格文件但用户已明确目标，先向用户确认最小范围再动手。
2. **按序实施与勾选**：
   - 严格按 `tasks.md` 顺序执行，保持最小改动原则，不做规格外的顺手重构。
   - 每完成一项原子任务，立刻验证（单测/类型检查），并在 `tasks.md` 中将该项更新为 `- [x]`。
   - 若实施中发现 `plan.md` 与真实源码冲突，先更新方案说明或向用户确认，再继续修改。
3. **对照规格逐条验收**：
   - 全部任务完成后，运行相关测试与构建检查。
   - 逐条对照 `spec.md` 的验收标准核对实际行为，汇报已完成项、验证命令结果及任何残留风险或未决项。
