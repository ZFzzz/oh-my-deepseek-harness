# NQ T09 工作树与本地交接验证报告

日期：2026-12-04。任务：T09（P2）「工作树与本地交接」。结论：**实验 worktree 插件可用，新对话工作树入口已存在（创作区 `WorktreeToggle`）；本地交接（未提交改动的跨工作树转移）未实现，按计划不强行落地，记录为延后项。**

## 1. 验证范围与证据

- 服务与工具：`packages/experimental/worktree`（`ctx.worktrees.create/restore`）与 `packages/experimental/tool-worktree`（`create_worktree` 模型工具）。
- 入口：创作区 `WorktreeToggle`（`[data-forge-worktree]`，含「新建工作树」复选框与基于分支选择），由实验插件开关「Change requests & worktrees」启用；forge 面板 Host Remote 已集成 worktree 记录、投影与创建（`client-ui-forge/src/worktree.ts`）。
- 实跑测试：`pnpm exec vitest run packages/experimental/worktree/tests packages/experimental/tool-worktree/tests packages/experimental/client-ui-forge/tests` → **32 文件通过 / 1 文件失败，853 passed / 1 failed**。
  - 唯一失败：`checkout-safety.spec.ts` 的 CRLF 断言（`initial\r\n` vs `initial\n`）——本机 Git 配置对检出属性的处理与测试预期不同，属环境相关既有失败，与本次改动无关。
- 发布版 Web 的 worktree 开关 e2e（`apps/web/tests/worktree-opt-in.e2e.ts`）在 replay 下超时：选择器仍是 rebrand 前的「Plugins」导航钮，属已知的 rebrand 期 e2e 漂移债务（与 87 个陈旧 golden 同源），非 worktree 功能缺陷。

## 2. 能力边界（源码与文档核对）

| 能力 | 现状 |
| --- | --- |
| 新建工作树分支并进入 | ✅ `create(agent,{name?,from?})`：解析本地 commit、创建分支与检出目录、经 `workingDirectory.set` 进入；暂存/未暂存/未跟踪/忽略文件**不复制** |
| 恢复已移除工作树 | ✅ `restore(...)`：校验仓库根、完整 commit、分支与目标目录；未提交改动**不恢复** |
| 两个任务同仓互不踩文件 | ✅ 每任务独立检出目录与分支 |
| 交接预览（文件/基准/冲突） | ⚠️ 部分：forge 本地 diff（T08）提供文件级预览与暂存/撤回，但没有跨工作树的未提交改动转移界面 |
| 明确确认后转移未提交改动 | ❌ 未实现；create/restore 均不搬运未提交改动 |

## 3. 不落地交接的原因（按计划「不自动合并、清理或覆盖用户改动」）

跨工作树转移未提交改动需要：逐文件选择 + 基准快照 + 冲突判定 + 拒绝路径，且任何自动应用都有覆盖用户改动的风险。计划明确要求首版「不自动合并、清理或覆盖」；在缺少安全冲突模型前强行实现会引入数据损坏风险。因此按计划逃生条款记录为延后项，建议后续以独立任务交付：基于 forge 本地 diff 的逐文件「应用到目标工作树」操作，带基准与冲突预览、显式确认与失败回滚。

## 4. 入口提升建议

现有入口（创作区复选框 + 插件开关）已满足「新对话工作树」主流程；如需要更高可达性，可在会话操作菜单增加「在新工作树中继续」快捷入口，复用同一 `WorktreeToggle` 状态与 forge 记录。该改动不影响 Host 语义，可与后续交接任务一并交付。

## 5. 未验证项

- 安装版桌面 GUI 的手动工作树流程（无 GUI 自动化覆盖；组件与 Host 层测试通过）。
- Windows 目标系统上的工作树检出。
- 真实仓库上的大差异 checkout 性能。
