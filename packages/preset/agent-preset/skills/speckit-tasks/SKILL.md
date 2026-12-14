---
name: speckit-tasks
description: Break an approved technical plan into an ordered, atomic, verifiable task checklist (tasks.md). 将技术方案拆解为可执行任务清单。
---

# Spec Kit · 拆解原子任务清单（`/speckit-tasks`）

将 `specs/<feature>/plan.md` 拆解为按依赖排序、每步可独立验证的原子开发任务。

## 执行步骤

1. **读取输入**：核对 `specs/<feature>/spec.md` 与 `specs/<feature>/plan.md`。
2. **生成任务清单**：写入 `specs/<feature>/tasks.md`，使用复选框 `- [ ] T01 ...` 组织：
   - **按依赖分阶段**：基础数据结构/契约 → 核心业务逻辑 → 界面/交互接入 → 测试与回归验证。
   - **每条任务必须具体**：明确涉及文件路径、变更内容、完成标志（对应哪条测试或验证动作）。
   - **控制粒度**：每条任务保持小而完整，避免“实现整个模块”之类的粗粒度条目，也避免拆得过碎。
   - **标注并行性**：互不依赖的任务标注 `[可并行]`。
3. **交接下一步**：汇报任务总数与关键里程碑，提示用户可直接执行 `/speckit-implement` 逐步落地。
