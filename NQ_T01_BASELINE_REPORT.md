# NQ T01 基线与复现报告

日期：2026-12-03（Asia/Shanghai）。任务：T01「基线与复现」（研究任务，未改产品代码）。执行：lead 委派的执行子 Agent。交付物：本报告 + 仓库外隔离环境 `/Users/zhangfeng/工作/nqagent/.t01-isolated/`（脚本与证据 JSON）。

## 1. 基线标识

| 维度 | 实测值 | 证据 |
| --- | --- | --- |
| 源码仓库 | `/Users/zhangfeng/工作/nqagent/nousquest-agent` | 工作目录 |
| 分支 / commit | `codex/electron-node` @ `a331785b`（`a331785b6d43f719b8ae5242a239dfca7b9c4cae`） | `git rev-parse HEAD`；tracked 工作树干净（`.trash-20261115/`、`*.dshpurge.bak`、src 内 tsc 产物按约定排除，未触碰） |
| 开发工具链 | node `v24.19.0`；pnpm `11.28.5`（仓库 `packageManager`  pin，系统启动器为 10.4.1）；vitest `4.1.11` | `node --version`、`pnpm --version`、`package.json` |
| 依赖 | `node_modules` 已安装；`DEEPSEEK_API_KEY` 未设置 | 环境事实；真实 API e2e 自跳过，快照录制不可用 |
| 构建方式 | 开发：`pnpm run build:artifacts`（tsc 出 lib/types，tsdown 出运行时与 Web）+ `pnpm run build:check`；运行：`pnpm run dev:web` / `dev:desktop`；安装包：`pnpm run package:nousquest` | 根 `AGENTS.md` Commands；`desktop-releases/nousquest-2.0.0/`（mac-arm64 / mac-x64 dmg、win-x64 exe、SHA256SUMS） |
| 本机安装版（实测） | `/Applications/Nous·Quest.app` = `2.0.0`；`app.asar` 内 `package.json` 记 `dshBuildCommit: f61363952d35ca2e13692adb43d369614f5f856c`、`dshBuildDirty: true`；`dsh/desktop-runtime.json` 记 node `24.21.0`、pnpm `11.28.5`；安装时间 2026-12-03 10:25 | `Info.plist`；asar 解包读取（只读） |
| 计划所载安装版 | `1.0.8-test.20261129.1` —— 本机已不存在该安装 | 计划首段；`/Applications` 与 `~/Applications` 仅见 2.0.0；`desktop-releases/` 仅 2.0.0 产物 |

版本关系：`f6136395`（安装版构建 commit）→ `2bbc09a1`（基线固化，1022 文件）→ `a331785b`（HEAD）。`git diff --stat 2bbc09a1 a331785b` 仅 `NQ_PRODUCT_OPTIMIZATION_PLAN.md` 1 个文件；安装版构建于 `f6136395` + dirty 树（其内容即随后固化的 `2bbc09a1`），因此安装版功能面与当前源码一致（第 8 节以包内 bundle 标记逐项核对）。`1.0.8-test.20261129.1` 的功能矩阵无法在本机验证，一律标注未验证。

## 2. 隔离环境与方法

- 目录：`.t01-isolated/{project, project-other, project/worktree-copy, data/{storage,sessions}, repro/{*.mts, results/*.json}}`，详见该目录 `README.md`。
- 数据隔离：全部脚本只写 `.t01-isolated/data/` 下的时间戳根目录；未读写任何真实用户数据目录（真实 `$DSH_HOME` 未触碰）。安装版 asar 仅只读解包检查。
- 复现方法：脚本在仓库根以 `TSX_TSCONFIG_PATH=$PWD/tsconfig.base.json node --import tsx/esm <script>` 运行，bare 导入经仓库 paths 映射解析到 `src`（与 vitest 同一源码平面）。唯一 mock 是 LLM adapter（无 key）；存储、持久层、工作区注册表、记忆、压缩引擎、命令注册表、agent loop 全部为真实实现。证据取自实际模型请求的 runtime-context 段、会话日志事件、存储文件与 provider 方法链，不以回答文本碰巧符合为准。

## 3. 问题一：子 Agent 工作状态看不见

**结论分类：入口不可见（缺全局固定入口）＋ 功能没接通（状态区分）；页头运行数功能本身已接通且安装版 2.0.0 已包含。**

现状（源码与安装版一致）：

- 根会话页头动作区有子 Agent 目录入口：[`ui-subagent/src/client/index.ts`](packages/client/ui-subagent/src/client/index.ts#L81-L94) 注册 `conversation.session.header.actions`（order 10）；[`SubagentHeaderLineage.tsx`](packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx#L544) 统计 `runningCount`，L762–763 同时渲染总数与运行数；文案「{count} 个子智能体」「{count} 个子智能体，正在运行」（[`locales.ts`](packages/client/ui-subagent/src/client/locales.ts#L42-L45)）。
- 子会话在该槽位渲染 null（[`SubagentHeaderLineage.tsx`](packages/client/ui-subagent/src/client/SubagentHeaderLineage.tsx#L832-L837)），改用面包屑切换器（L871–909）。
- 成员状态是二值：`statuses.get(id)?.running ?? summaries[id]?.running` → `running | inactive`（L517–518）；「已完成」标记仅由 `subagentTiming.lastTurnCompleted` 派生（L216–220）。显示态只有 正在运行 / 已完成 / 当前未运行（locales L37–39）。宿主 running 位本身二值：[`api/session-controller/src/list.ts`](packages/api/session-controller/src/list.ts#L133) `ctx.agents.get(id)?.status === 'running'`，经 `api-session/status` 事件推送（index.ts L238）。
- 团队模式是另一个入口：右侧栏团队房间 tab（[`ui-agent-team/src/client/mount.ts`](packages/client/ui-agent-team/src/client/mount.ts#L100)），[`TeamRoom.tsx`](packages/client/ui-agent-team/src/client/TeamRoom.tsx#L102-L105) 已有 `teamActivity` 时间线与成员 active 计数（同样二值）。
- 角色定义无推理强度：[`tool-subagent/src/roles.ts`](packages/subagent/tool-subagent/src/roles.ts#L6-L15) 仅 name / responsibilityPrompt / provider / model；设置 UI `SubagentRolesFields.tsx` 同。
- 普通委派与团队委派都写入父会话 `subagent/catalog` 事件（[`subagent/src/catalog.ts`](packages/subagent/subagent/src/catalog.ts#L150-L163) `establishCatalogChild`），目录投影对两者一致可见。

缺口（对照 T02 验收）：

1. **入口不可见**：无右上角全局固定「子 Agent」入口。`ui-layout`、`ui-sidebar-right` 源码中无任何 subagent 注册（grep 为空）；入口绑定根会话页头，切到无关会话后原根的子 Agent 目录不可见，只能经会话列表切回。
2. **功能没接通**：排队、等待用户、失败、取消、完成没有各自状态；宿主 running 位与目录 activity 都是二值，未启动角色与运行中成员只能靠「目录里有没有这条记录」间接区分。
3. 普通委派（页头目录）与团队模式（房间 tab）入口不统一。

可重复步骤（GUI 路径由源码推导，未在无 key 环境实点；组件行为由聚焦测试覆盖）：

1. `pnpm run dev:web`（或打开安装版），在根会话让模型委派一个子 Agent。
2. 页头动作区出现「N 个子智能体」，运行中追加「N 个子智能体，正在运行」；展开见成员行（状态点＋正在运行/已完成/当前未运行＋token/时长）。
3. 切到无关会话：右上角无固定入口可看回原根的子 Agent 状态。
4. 打开子会话：页头为面包屑切换器，无目录计数入口。
5. 团队模式：启用团队后右侧栏出现团队房间 tab；成员状态同样只有运行/未运行。

自动化证据：`pnpm exec vitest run packages/client/ui-subagent/tests/conversation-ui.client.spec.tsx` → **89 passed**（含 zh/en 运行数文案断言，spec L207–209）。安装版 `dsh-client-ui-subagent/lib/client.js` 含 `data-subagent-count`、`count.running`、`activity.running/completed/inactive` 标记 → 2.0.0 已包含页头运行数；`1.0.8-test` 是否包含：未验证。

## 4. 问题二：会话永久删除入口不存在

**结论分类：当前版本不包含功能（持久层 seam 无删除能力）＋ 入口不存在。不是「入口不可见」——没有任何已实现而被隐藏的删除功能。**

源码证据：

- seam 只有五个方法：[`session-persistence/src/index.ts`](packages/session/session-persistence/src/index.ts#L144-L213) `create / open / flush / stat / list`，无 delete。
- [`session-persistence-jsonl/README.zh.md`](packages/session/session-persistence-jsonl/README.zh.md#L167)：「**不删除会话文件**——日志在 `root` 下累积，直到外部移除；seam 无删除接口。」
- 会话右键菜单仅 置顶/取消置顶、重命名、分叉、复制 ID、归档/恢复：[`context-menus.tsx`](packages/client/ui-workspace/src/client/session-actions/context-menus.tsx#L39-L68)。
- 工作区「更多」菜单仅 重命名、删除工作区：[`ui-workspace/src/client/index.ts`](packages/client/ui-workspace/src/client/index.ts#L280-L291)。
- 宿主语义：[`workspace/src/index.ts`](packages/workspace/workspace/src/index.ts#L310) `delete` 只删工作区记录；L365/L382 `archiveSession` 只把 id 追加进 `archivedSessionIds`。会话文件根为 `$DSH_HOME/sessions`（[`base/cordis.patch.yml`](packages/bundle/base/cordis.patch.yml#L138-L141)）。

隔离实测（`repro/persistence-delete.mts`，真实 JSONL provider＋真实 WorkspaceRegistry，证据 `repro/results/persistence-delete.json`）：

1. 创建会话 `t01-delete-demo`（cwd=隔离项目），写入 6 个事件，物化 `session.v4.jsonl`（1205 字节）。
2. provider 完整方法链（60+ 方法）中无任何 delete/remove/destroy/purge/erase 方法。
3. `archiveSession` → `archivedSessionIds=["t01-delete-demo"]`；文件列表不变；`stat` 仍存在。
4. `registry.delete(workspace.id)` → `true`（工作区记录确被删除）；会话仍在 `list`；文件列表不变；`stat` 仍存在。
5. dispose 后用全新 provider 实例重开同一根：`list` 仍含该会话，`open read` 读出全部 6 个事件。

可重复步骤：

```sh
cd /Users/zhangfeng/工作/nqagent/nousquest-agent
TSX_TSCONFIG_PATH=$PWD/tsconfig.base.json node --import tsx/esm ../.t01-isolated/repro/persistence-delete.mts
```

GUI 对照：会话列表右键与归档过滤器中均无删除项；删除工作区后 `$DSH_HOME/sessions` 下会话目录仍在（本演示在隔离根复现同一语义）。安装版 `dsh-client-ui-workspace/lib/client.js` 无 `session.delete` 标记、有 `workspace/delete` → 与源码一致。

## 5. 问题三：已存记忆在新会话未命中

**结论分类：召回功能本身已接通；未命中来自三个机制——(a) 词法门槛（设计限制）、(b) 记忆中心手动保存未接通项目关联（功能没接通）、(c) 工作树/目录字符串关联缺失（当前版本不包含）。**

机制与源码证据（配置为 nq-web 生产默认：`snapshotMode: project`、`contextRecords: 6`、`contextMaxChars: 3600`，[`nq-web/cordis.patch.yml`](packages/bundle/nq-web/cordis.patch.yml#L3-L12)，安装版一致）：

- 项目键 = `sha256(session.header.cwd 原始字符串)`：[`nq-memory/src/index.ts`](packages/memory/nq-memory/src/index.ts#L632-L640) `identityOf`。
- 可见性：[`visibleInProject`](packages/memory/nq-memory/src/index.ts#L72-L79) —— 有 `projectKey` 的记录只在该键完全相等时可见；无 `projectKey` 的记录仅 `pinned` 或原会话可见。
- 召回：[`recallContext`](packages/memory/nq-memory/src/search.ts#L229-L253) —— pinned 恒带入；其余必须与本轮用户消息词法重叠（`rankRecords` score>0，中文按单字＋相邻双字）。无重叠即不注入。
- 手动保存路径：[`NqMemoryRemoteService.save`](packages/memory/nq-memory/src/index.ts#L541-L565) 固定 `sessionId: 'memory-center'` 且不传 `projectKey`；[`saveRecord`](packages/memory/nq-memory/src/index.ts#L277) 非 pinned 新记录 `projectKey = input.projectKey`（此处为 undefined）→ 该记录在任何聊天会话都不可见，项目模式 `memory_search` 同样过滤掉。唯一逃生门是记忆中心「自动带入上下文」开关（pinned）。

隔离实测（`repro/memory-recall.mts`，真实组合＋捕获 adapter；证据取自实际模型请求的 `nq:durable-memory` 段与会话日志 `request/context` 事件；`repro/results/memory-recall.json`，**11/11 与预测一致**）：

| 用例 | 场景 | 注入？ | 预期 |
| --- | --- | --- | --- |
| A1 | 新会话（同项目），语义相关但词汇不相交：'What checks guarantee a safe deploy?' vs 'Run smoke verification before every release.' | 否 | 否（词法门槛） |
| A2 | 同会话，词汇重叠：'Do we need smoke verification before release?' | 是 | 是 |
| A3 | 同会话，中文重叠：'发版前要做什么验证？' vs '发版冒烟约定' | 是 | 是 |
| A4 | 同会话，中文无关：'今天天气怎么样' | 否 | 否 |
| A5 | 另一项目，重叠问句 | 否 | 否（项目隔离正确） |
| A6 | 同项目不同目录字符串（`project/worktree-copy`），重叠问句 | 否 | 否（原始路径键敏感） |
| B1 | 记忆中心手动保存（未置顶），新会话用完全匹配问句 | 否 | 否（无项目关联） |
| B2 | 同会话项目模式 `memory_search` 查该手动记录 | 不可见 | 不可见 |
| B3 | 将该记录置顶后，另一项目无关问句 | 是 | 是（跨项目恒带入） |
| C1 | dispose 重开同一存储根，新会话重叠问句 | 是 | 是（持久化完好） |
| C2 | 重启后置顶偏好仍在 | 是 | 是 |

可重复步骤：

```sh
cd /Users/zhangfeng/工作/nqagent/nousquest-agent
TSX_TSCONFIG_PATH=$PWD/tsconfig.base.json node --import tsx/esm ../.t01-isolated/repro/memory-recall.mts
```

GUI 对照（源码推导）：会话 A 说「记住：发版前先做冒烟验证」→ 新会话 B 问词汇无关问题 → 请求日志的 `nq:durable-memory` 段无该条；记忆中心手动新建（不勾选「自动带入上下文」）→ 任何新会话都不命中；勾选后跨项目命中。记忆中心编辑/归档/删除/项目暂停能力已存在（`ui-memory-center`），但「验证新会话召回」的直达入口不存在（T03 范围）。

## 6. 补录：/compact 现状

- 入口：`/compact` 命令（[`command-compact`](packages/compaction/command-compact/src/index.ts)）＋输入区「压缩上下文」按钮（[`CompactContextButton.tsx`](packages/client/ui-chat/src/client/chat/CompactContextButton.tsx#L30-L31)：子代理会话隐藏、运行中禁用）。自动阈值 `compactionThresholdPercent: 90`（nq-web patch）。
- 隔离实测（`repro/compact-card.mts`，真实 loop＋真实 BasicCompactionEngine＋真实命令注册表；证据 `repro/results/compact-card.json`）：
  - 成功：命令结算 `Compacted 3 history items (~838 tokens).`；`compaction/summary` 事件记录 `provider/model/maxTokens=65536/shadowedTokenCount=838/shadowedSeqs=3/llmStreamCall=true`（事件契约 [`compaction/src/types.ts`](packages/compaction/compaction/src/types.ts#L34-L67)）；`usage` 由提供方报告（mock 未发则为 null）。
  - 失败（模拟 529）：命令返回分类文本 `The summary request to "demo" / "demo" failed. … Conversation history is intact.`；写入 0 个 summary 事件；模型历史完好。
- 卡片现状：[`CompactionSummaryNode`](packages/client/ui-conversation/src/client/contract/records.ts#L194-L209) 仅暴露 `seq/time/summary/summaryEventSeq/shadowedItemCount/shadowedTokenCount`；[`CompactionItem.tsx`](packages/client/ui-chat/src/client/chat/CompactionItem.tsx#L41-L47) 只显示条数＋估算 token＋可展开摘要。**provider/model/usage/end.error 已在日志、卡片未暴露 → 功能没接通（数据在、呈现缺）**；卡片无重试按钮（失败指引在命令结算文本里）；无压缩前后用量对比（只有被替换项的估算价）。
- 聚焦测试：`command-compact.spec.ts` 15 ＋ `manual-compaction.spec.ts` 43 → **58 passed**。

## 7. 补录：供应商诊断现状

- 入口：侧栏「模型管理」面板（[`ui-approval/src/client/index.ts`](packages/client/ui-approval/src/client/index.ts#L154-L166) 注册 main＋sidebar.panellist；文案 locales L23–57）；设置→模型编辑卡「获取可用模型」。
- 模型列表：面板读会话模型目录（仅已配置且可路由的供应商，[`network.ts`](packages/client/ui-approval/src/client/diagnostics/network.ts#L195-L232)）；编辑卡 discovery 对 pi-ai catalog 已知路由**直接答目录、不走网络**，未知路由走原生列表端点（openai-completions / openai-responses / anthropic-messages / google-generative-ai，[`discovery.ts`](packages/llm/llm-pi-ai/src/discovery.ts#L36-L48)）。
- 测速：[`ctx.llm.probeModel`](packages/llm/llm/src/index.ts#L686-L720) 发最小 `'ping'` 流式完成（maxTokens 16），走普通 `llm/stream` waterfall，测 ttftMs/totalMs/outputTokens；仅支持已保存到供应商的模型。
- 失败分类：[`classifyProbeFailure`](packages/client/ui-approval/src/client/diagnostics/network.ts#L31-L39) → key / proxy / model / unknown 四族。
- 隔离实测（`repro/provider-probe.mts`，证据 `repro/results/provider-probe.json`）：probe 返回 `{ttftMs:27,totalMs:27,outputTokens:1}`；waterfall 记录到 3 次 `'ping'` 调用（证明走正式运行路径）；分类实测：401→key、**529 overload→unknown**、PROBE_TIMEOUT→proxy、fetch failed→proxy、UNKNOWN_MODEL→model。
- 缺口（对照 T05）：无独立「最小文本请求（非流式）」诊断段；上游过载无独立分类（落 unknown）；错误地址与代理问题合并为 proxy；宿主错误文本直接透传，无脱敏原因分层。
- 聚焦测试：`network.client.spec.ts` 14 ＋ `probe-model.spec.ts` 9 → **23 passed**。

## 8. 结论分类汇总

| 问题 | 功能没接通 | 入口不可见 | 当前版本不包含功能 |
| --- | --- | --- | --- |
| 子 Agent 状态 | 状态区分（排队/等待/失败/取消/完成）；宿主 running 位二值 | 全局固定入口缺失（根会话页头入口已存在并显示运行数） | 角色推理强度（T06） |
| 永久删除 | — | —（入口不存在，非隐藏） | seam 删除能力＋Host 协调流程整体缺失 |
| 记忆未命中 | 记忆中心手动保存→项目关联；召回可解释性入口 | — | 工作树/工作区关联召回；语义召回（现为确定性词法，设计限制） |
| /compact | 卡片呈现 provider/model/usage/重试/前后用量（数据已在日志） | — | — |
| 供应商诊断 | 三段分离诊断、脱敏原因 | — | 过载独立分类 |

安装版本维度：2.0.0（构建自 `f6136395`+dirty）经 asar bundle 标记核对，包含上表全部「已存在」能力（页头运行数、记忆中心、模型管理测速、/compact 卡片、归档菜单），且不含 `session.delete`。`1.0.8-test.20261129.1` 本机已不存在，其矩阵未验证。

## 9. 未验证项

- 真实 API e2e 与快照录制：`DEEPSEEK_API_KEY` 未设置，自跳过/不可用；本报告全部证据为 keyless 真实组合。
- `1.0.8-test.20261129.1` 安装版功能矩阵：本机无该安装，无法核对。
- GUI 手动步骤未在真实浏览器/桌面实点（无 key 无法驱动真实模型轮次）；步骤为源码推导的可重复路径，组件行为由聚焦测试与隔离真实组合覆盖。
- Windows 安装包未在目标系统运行。
- 真实用户数据目录未读取（隔离纪律）；真实环境中的记忆未命中实例未直接观察，机制在隔离环境复现。

## 10. 验证命令与结果

| 命令 | 结果 |
| --- | --- |
| `pnpm exec vitest run packages/client/ui-subagent/tests/conversation-ui.client.spec.tsx` | 89 passed |
| `pnpm exec vitest run packages/compaction/command-compact/tests/command-compact.spec.ts packages/compaction/compaction-basic/tests/manual-compaction.spec.ts` | 58 passed |
| `pnpm exec vitest run packages/client/ui-approval/tests/network.client.spec.ts packages/llm/llm/tests/probe-model.spec.ts` | 23 passed |
| `node --import tsx/esm ../.t01-isolated/repro/memory-recall.mts` | 11/11 与预测一致 |
| `node --import tsx/esm ../.t01-isolated/repro/persistence-delete.mts` | seam 无删除；归档/删工作区不删文件；会话可重开 |
| `node --import tsx/esm ../.t01-isolated/repro/compact-card.mts` | 成功/失败路径与日志事实如第 6 节 |
| `node --import tsx/esm ../.t01-isolated/repro/provider-probe.mts` | probe 走 waterfall；529→unknown |
| `pnpm run build:check` | 2 gates passed（9.25s，现有 artifacts；本任务无代码改动） |
| `node --import tsx/esm scripts/verify-repository-references.ts` | 基线已红：`NQ_BASELINE.md`、`NQ_PRODUCT_OPTIMIZATION_PLAN.md`、`NQ_TASKS.md` 等含 hex commit 引用（既有状态，非本任务引入） |

门禁决定：本报告沿用既有 NQ_* 任务记录惯例直书 commit 哈希（任务要求标明 `a331785b`），`verify-repository-references` 因此新增同类 finding；该门禁在基线即已红，未修复既有文件（超出任务边界）。`verify-md-wrap` / `verify-md-links` 的 PATTERNS 不覆盖根级 NQ_* 记录文件。

## 11. 对后续任务的输入

- T02：页头运行数已在；剩余为全局固定入口、状态区分（需扩展宿主 running 位/投影，而非仅 UI）、普通委派与团队统一入口。
- T03：手动保存需接通项目关联（或显式范围选择）；召回证据可直接读请求日志 `nq:durable-memory` 段；工作树关联与 T11 的工作区关联必须同一套键。
- T04：seam 需新增删除能力＋Host 协调；本报告的归档/删工作区语义与文件布局（`$DSH_HOME/sessions/<编码 cwd>/<id>/session.vN.jsonl`）是失败/重启一致性验收的基线。
- T05：卡片契约需扩展 provider/model/usage/end.error；分类需补 overload 族；三段分离诊断。
- T11：workspace.path 经 realpath 规范化（[`workspace/src/index.ts`](packages/workspace/workspace/src/index.ts#L238-L243) `create`），而记忆 projectKey 用原始 cwd 哈希——两套键不一致，rebind 与记忆归属同步时必须统一。

证据文件：`.t01-isolated/repro/results/{memory-recall,persistence-delete,compact-card,provider-probe}.json`；脚本与运行方法见 `.t01-isolated/README.md`。
