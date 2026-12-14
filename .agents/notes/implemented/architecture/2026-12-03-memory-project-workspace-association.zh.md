# Agent Note: 记忆项目身份跟随工作区关联

Status: implemented

[English](2026-12-03-memory-project-workspace-association.md) | 中文

## Problem

NQ 记忆曾以会话 header 原始 `cwd` 的 `sha256` 作为项目键。同一项目的 git 工作树、子目录或符号链接写法都会产生不同的键，项目约定因此在那里永不召回；记忆中心的手动保存则完全没有项目关联，除非置顶，否则对任何聊天都不可见。置顶开关是唯一的范围控制，读者无法判断一条记录会在哪里注入，聊天面上的写入拒绝也没有显式的确认契约。

## Decision

`nq-memory` 经工作区注册表解析项目身份。串行 `agent/created` 监听器在 loop 释放首轮排队工作之前缓存 `realpath(header.cwd)`；`identityOf` 随后选取规范化路径等于或包含该规范化 cwd 的最深注册工作区，项目键为 `sha256(workspace.path)`（`projectKeyOf`）。没有注册表或没有包含关系时沿用原始 cwd 摘要。原始 cwd 摘要作为 `MemoryIdentity.projectKeyAliases` 随行：可见性与暂停策略接受它，新记录只携带主键，暂停任一项目键即暂停整个项目。会话级 `working-directory` 变更仍不移动项目身份，因为 header cwd 不可变。

记忆中心保存携带显式 `recallScope`——`cross-project`（置顶长期偏好）、`project`（从新 `nqMemory/projects` Remote 选择的工作区摘要）或 `manual`（仅存档、不注入）。宿主通过受信任的 `assignment` 在新建和更新时应用它；模型 `memory_write` 调用从不指派范围。`nqMemory/verifyRecall` 用同一套可见性、暂停与排序管线渲染某项目全新哨兵会话将收到的确切快照，不冻结或改动任何在用快照。

聊天面显式确认写入：记忆中心在 `conversation.chat.assistant-actions`（该座位现在携带已定稿消息文本）注册「存为记忆」按钮，并在 `conversation.input.overlay` 注册按会话独立的对话框；只有宿主确认的写入才关闭草稿并弹出成功提示。ui-chat 轮次尾部仅当该轮已记录的运行时上下文快照携带非空 `nq:durable-memory` 段时显示「本轮使用了 N 条记忆」可展开行，跨步骤去重列出标题、渠道和 id。

## Alternatives considered

**Git 工作树检测。** 读取 `.git` 文件或 `git worktree list` 会隐式关联检出、在召回时依赖 git，且仍漏掉普通副本或符号链接路径。工作区包含关系使用产品本就维护的注册表，并在构造上保持其他工作区隔离。

**以工作区 id 为项目键。** 稳定工作区 id 的摘要能让 T11 的目录更换免费存活，但会重键所有既有记录。路径摘要让常见情形（原始 cwd 等于规范化工作区路径）保持字节一致，别名机制覆盖其余；工作区路径变化时的重键或别名由 T11 的 rebind 承担。

**显式的逐目录链接表。** 用户管理的别名注册表会为首版增加 UI 和持久状态。注册工作区内的包含关系本身就是用户创建的显式关联；链接表日后仍可在不改键形态的前提下加入。

## Consequences

工作区内的工作树和子目录共享其项目记忆；嵌套工作区因最深匹配获胜而保留自己的记忆。所有工作区之外的会话保持原始路径身份，孤立的临时目录不会合并。按原始 cwd 键控的既有记录经别名仍可召回，暂停任一种写法都阻断该项目。召回证据路径不变：模型收到的一切仍可从已记录的运行时上下文快照重建，新的展示与验证面读取它，而不是从回答重新推断。

T03 不含无密钥的录制会话场景。快照 harness 以真实 API 录制，新增夹具需要 `DEEPSEEK_API_KEY`，本次落地时该变量未设置；已提交的快照也没有任何 `nq:durable-memory` 段，因此没有金标可刷新。召回证据改为 `packages/memory/nq-memory/tests/workspace-association.spec.ts`——它经真实存储、会话持久化、工作区注册表与 loop 读取实际模型请求的运行时上下文段，只 mock LLM 适配器；以及 `apps/web/tests/nq-memory-center.e2e.ts`，它在浏览器中驱动发布的 `nq-web` 组合但不产生模型轮次。覆盖跨项目召回、工作区召回与暂停项目抑制的录制场景，在有密钥前仍是未补的覆盖缺口。
