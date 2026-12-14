# 念起 2.0.x 第二轮改造计划（2026-12-04 定稿）

范围：用户提出的 10 项体验问题。仓库 `nousquest-agent`，分支 `codex/electron-node`，基线 `5808ef3e`（2.0.1）。纪律：只改工作区、不自动提交；每项完成后汇报验证证据，提交由用户决定。

## 决策汇总（已确认）

| 项 | 决策 |
| --- | --- |
| Spec 文案 | 就显示 **「Spec」**（中英文界面统一用英文词，不再用「规格/方案模式」） |
| 登录 | 分两步：先下线入口并卸载注册（可回滚），验证后再删账号相关包与代码 |
| 内置模型 | 发布 profile 不带任何默认供应商；首次启动空列表 + 引导去配置 |
| DeepSeek | 不作为默认；保留为「模型设置里可添加的供应商条目」，用户加 Key 后可用 |
| 网络搜索 | **保留**：`web-search-deepseek` / `web-deepseek-api` 改为纯 API Key 凭据，无 Key 时 `web_search` 工具不可见，用户配置 DeepSeek Key 后照常可用 |
| 子 Agent | 团队协作关闭时**直接卸载** `subagent` 工具 |
| 批量删除 | 一项有阻断**整体拒绝**并列出原因 |
| 内置插件 | 方案 A：隐藏内置插件的配置卡片，能力与设置入口保留 |

## 批次与任务

### 第 1 批：交互噪音清理（小改动，先行）

| 编号 | 任务 | 现状 | 改动 | 验收 |
| --- | --- | --- | --- | --- |
| R2 | Spec 文案改为「Spec」 | `ui-spec-mode/src/client/locales.ts` 中文「规格」 | 所有语言 `switch.label` 及 aria/title 改为 Spec 文案；`/spec` 命令与 `spec/mode` 事件不变 | 界面显示 Spec，其余行为不变；相关快照同步 |
| R3 | 团队关闭时卸载子 Agent | `tool-subagent` 的 `mount()` 只看 provider，不看 `agentTeams.isEnabled` | 注册与调用两端加门控：团队关闭即卸载工具；页头入口置灰并解释；系统提示同步 | 团队关→工具不可用且入口不可点；开启→正常；关闭不中断已运行成员的状态查看 |
| R5 | 去掉整个新装引导 | `ui-settings-account` 的 OnboardingConfirmation / DesktopOnboarding 全套（欢迎、额度、充值、设置、完成） | 整条引导流程删除：首次启动直接进主界面；账号相关步骤随 R7 一并移除；i18n、e2e、快照同步清理 | 全新安装直接进入主界面，无任何引导弹窗；`onboarding-native` 等 e2e 移除或改为「不出现」断言 |
| R6 | 去掉侧边栏三点 | `ui-workspace` 行组件渲染「…」菜单触发 | 移除按钮，保留右键菜单与双击重命名；键盘入口保留 | 无三点按钮；右键/重命名/归档/删除可用；golden 更新 |
| R10 | 内置插件不显示（方案 A） | `PluginManagerPage` 渲染官方内置插件卡片 | Host plugin-inventory 按内置标记过滤，UI 只显示已安装与市场；内置插件配置入口移入设置项 | 插件页无内置插件行；自装插件正常；内置能力入口仍在 |

### 第 2 批：永久删除多选（R1）

- 侧边栏选择模式（复选框 + Shift 连选），普通与归档列表都支持。
- Host 新增 `deletePreviewBatch` / `deleteBatch`：先整体预检（子树、活动任务、共享引用），任一阻断则整体拒绝并列出原因；全部通过后逐条执行，失败即停并报告已删/未删。
- 确认框展示批量清单（总数、子会话数、保留范围、阻断分组）。
- 验收：普通/归档各一次多选（含带子 Agent 的会话）；阻断整体拒绝且可操作；取消无副作用；失败/重启无假删除；非目标完好。**规模 L，风险集中在 Host 权限与索引清理。**

### 第 3 批：去登录 + 去内置模型（R7+R8，合并做）

- 发布 profile 移除 `deepseek-account`、`llm-deepseek-account` 注册；下线账号设置页、顶栏账号菜单、欢迎页登录/充值。
- `llm-deepseek-api-key` 保留安装但不预置模型：用户在模型设置里主动添加 DeepSeek 供应商并填 Key 后出现。
- `agent-default-model` 改为无默认；模型列表空态显示「配置供应商」入口；聊天提交时引导而非报错。
- 网络搜索保留（改纯 API Key）：`web-search-deepseek` / `web-deepseek-api` 删除账号 token 分支，只从 `ctx.credentials` / `DEEPSEEK_API_KEY` 取 Key；无 Key 不提供 `web_search` 工具。
- `translator` 实验插件：跟随删除或改为用户 Key 后可用（二选一，实施时确认）。
- 第二步删除：`api/account-controller`、`client/ui-settings-account`、桌面 `account-backend.ts`、`product-analytics` 的账号 id 换 `anonymous-user-id`；同步清理 e2e/golden（account-login、onboarding-native、remote-settings 等）。
- 验收：全新安装无登录入口；模型列表默认空且可解释；配置 DeepSeek Key 后模型与网络搜索都可用；老用户凭据失效有升级提示。**规模 L。**

### 第 4 批：Agent 团队设置扩展（R9）

- 角色列表增删改（名称、职责提示词、provider/model、推理强度）。
- 「主模型规划 → 一个子 Agent 执行 → 主模型验收」模板保存与套用。
- 每角色实际生效值与不可用原因展示；无权限时只读。
- 验收：配置后派发生效、重开保留、主模型不被覆盖、不支持档位解释原因。**规模 M。**

### 第 5 批：Windows 选文件卡顿（R4，深入方案）

现状链路（源码定位）：编辑器附件选择用的是 HTML `<input type="file">`（`ui-conversation/src/client/input/editor/view-binding.ts` → `fileInputRef.click()`），选中后由渲染进程读文件字节并**转成 base64**（`client/file-upload/src/types.ts`「Canonical base64 encoding」）再上传；工作区目录选择则是 Electron 原生 `IFileOpenDialog`（koffi 子进程）。两条链路在 Windows 上都有卡点，且「不只是大目录」说明问题在流程本身，不在条目数。

**分阶段方案**：
1. **先测量**：给三处打点——弹窗打开耗时、选中后到首个附件行出现、单文件读+base64+上传耗时；Windows 真机用小目录（1 文件）、10 文件、大文件三组基线，找出阻塞段（渲染进程主线程 vs IPC vs 磁盘）。
2. **换选择器**：桌面端把 `<input type=file>` 换成 Electron 原生对话框（`dialog.showOpenDialog({properties: ['openFile','multiSelections']})`），只回传路径，渲染进程完全不做 File 读取；浏览器端保留 input 但限制单次批量并异步处理。
3. **改上传形态**：桌面端由 Host 直接按路径读盘并流式上传，取消渲染进程 base64 转换（base64 还让体积膨胀 33%）；必须用 base64 时移到 Web Worker + 并发上限（4–8）。
4. **渲染层**：选中后立即出现乐观附件行 + 逐文件进度 + 可取消；附件列表多时虚拟化；单个大文件显示上传进度而不是卡死。
5. **目录/文件树**：`readdir({withFileTypes:true})` 单次读取，子目录懒加载，树列表虚拟化，Git 状态异步批量（不阻塞列表首屏），避免对每个条目 `realpath`/`stat`（网络盘尤其慢）。
6. **Windows 细节**：减少 open/close 次数（杀软扫描放大成本）；对话框保持现有子进程实现，若要压冷启动就复用 warm worker；取消仍走 WM_CLOSE。

**验收（Windows 真机）**：小目录选文件到可交互 < 300ms；100 个文件全部进入附件区 < 3s 且无 >100ms 长任务；2GB 单文件可取消、有进度、界面不冻结；目录树 1 万文件滚动流畅、首屏 < 1s；拖拽、Git 状态、右键菜单不回退。**规模 M–L（含真机测量）。**

## 实施顺序与依赖

1. 第 1 批（R2/R3/R5/R6/R10）——互相独立，小改动先行
2. 第 2 批（R1）——独立
3. 第 3 批（R7+R8）——依赖 R2/R5/R10 已清掉入口，避免重复改同一批 UI
4. 第 4 批（R9）——依赖 T06 数据层
5. 第 5 批（R4）——需真机，放最后

## 风险与已知限制

- R7 第二步删除会移除额度/充值提示；老用户账号登录失效，需要升级指南。
- R8 去掉默认模型后，压缩、标题生成等后台隐式调用必须显式指定用户模型，否则静默失败——实施时逐处检查。
- R3 行为变化：升级用户若依赖「无团队也委派」，需要在升级指南说明。
- R4 依赖 Windows 实机测量，macOS 上只能做代码层优化与组件测试。


## 11. 侧边栏「代码评审」入口（R11，新需求）

**目标**：侧边栏新增「代码评审」面板，用内置的 `private-code-review` 技能做评审。支持：
1. 选择本地目录（Git 仓库）；
2. 选择本地某个分支 → 评审该分支相对基准分支的改动；
3. 选择两个本地分支 → 评审分支 A 相对分支 B 的差异。

**现状可复用**：
- 技能本体：`standalone-skills/private-code-review`（SKILL.md + references + `scripts/render_report.py` + `verify_coverage.py` + `references/report.schema.json`），只读、离线、生成 HTML 报告。
- 侧边栏入口机制：`packages/client/ui-skill-store` 的 rail 注册是现成模板（Skills & Plugins 入口）。
- 目录选择：`host-directory-picker` 三个后端（native/browse/auto）已就绪。
- 分支列表与 diff：`experimental/client-ui-forge/src/git.ts` 已有分支枚举与 worktree 解析，可抽成通用只读 Git 能力。

**方案**：
1. **技能安装**：把 `private-code-review` 放到发布 profile 的 bundled skill 目录（`skill-filesystem` 的 `bundledSkillDir`），保证每个会话都能发现它；技能内脚本随包分发。
2. **Host 只读 Git 能力**：新增一个 remote（如 `codeReview/`）：
   - `listBranches(dir)`：本地分支列表 + 当前分支 + 自动识别的基准（main/master/upstream）；
   - `diffStat(dir, base, head)`：diff 文件数/行数预览，确认范围；
   - 全部只读，不 checkout、不 stash、不 commit。
3. **侧边栏面板**（新 client 插件 `ui-code-review`）：
   - 选择目录（原生选择器）
   - 模式切换：「当前分支 vs 基准」/「分支 A vs 分支 B」
   - 分支下拉（来自 `listBranches`），开始前显示 diff 预览（文件数、增删行）
   - 点击「开始评审」→ 在新会话（cwd=所选目录）里发指令，让模型调用 `private-code-review` 技能评审 `base...head` 范围；技能产出 `report.json` + HTML 报告
   - 面板内展示评审进度与报告路径/打开入口
4. **报告落盘**：默认写到应用数据目录（如 `~/.dsh/code-review/<时间戳>/`），不写进用户仓库；报告 HTML 可一键打开本地预览。
5. **Python 依赖**：`render_report.py` 需要 Python；若宿主无 Python，按技能的降级路径生成 HTML（或把渲染脚本移植成 TS，实施时确认）。

**验收**：
- 侧边栏出现「代码评审」入口；
- 选目录后能列出分支并预览 diff；
- 「当前分支 vs 基准」与「A vs B」两种模式各跑一次，生成 report.json + HTML；
- 非 Git 目录、空范围、无分支给出可操作提示；
- 全程只读：不 checkout、不提交、不改用户文件；不自动提交。

**规模**：L（新 client 插件 + 新 Host remote + 技能打包）。**风险**：技能脚本的 Python 依赖、Windows 下 git 路径与编码、大 diff 的会话上下文压力（需要分批评审，技能本身支持分批）。

**已定**（用户确认开始实施，采用推荐项）：
1. 报告默认目录：应用数据目录（`~/.dsh/code-review/<时间戳>/`），不写用户仓库。
2. 分支模式 1 的基准：自动识别 main/master/upstream，可手动覆盖。


## 12. 协作室群聊化 + 自动编排 + 独立模型 + 随机命名（R12，新需求）

**目标**：开启「智能体团队协作」后，主智能体按团队配置自动安排子 Agent 干活；协作室变成一个大群聊：主模型 @ 子智能体派活、子智能体完成后 @ 主模型汇报、成员间可讨论；顶部子智能体面板按「进行中 / 已完成」分类；每个子智能体可单独配置模型（如识图专用模型）；主模型给子智能体随机分配不重复名字。

**现状定位**：
- 团队：`packages/team/agent-team`（TeamService：开启开关、角色、dispatch 记录、投影）；`packages/subagent/tool-subagent`（`subagent` 工具与 `team_review_dispatch`）。
- 协作室：`packages/client/ui-agent-team`（TeamRoom 事件时间线 + TeamRoomEntry 入口），当前只有事件流，不是聊天形态。
- 面板：`packages/client/ui-subagent`（SubagentHeaderLineage 目录），当前平铺成员列表。
- 角色模型：T06 已存 roles.provider/model/reasoningEffort，UI 未暴露（F 任务在补）。

**方案**：
1. **自动编排**：团队开启后，主模型收到任务时按团队配置的「启用角色数 / 子 Agent 上限」自动创建并派发；数量严格取 `maxActiveSubagents` 配置值。是否默认自动需确认（见下）。
2. **角色独立模型**：每个角色配 provider/model/reasoning，派发时用该角色的模型；识图等专用模型按角色配置，未配置则继承父模型。UI 在 F 任务（团队设置扩展）里补齐。
3. **随机不重名**：主模型派发时生成随机名（词表 + 去重，中文/英文按界面语言），写入 subagent catalog，替代 agent-1/agent-2；种子来自会话 id + 序号保证可复现。
4. **群聊形态**：协作室改为聊天流：消息类型 = 派活（主→@成员）、汇报（子→@主）、讨论（成员间）、系统事件（创建/完成/失败）；渲染为气泡 + @提及 + 时间分组；数据复用 team 投影的 dispatch/成员消息，必要时新增会话事件（需持久化，不能只做 UI）。
5. **面板分类**：顶部子智能体目录分「进行中」「已完成」两组；已完成的按完成时间倒序、可折叠，样式对齐工作区列表分组。

**验收**：
- 开启团队 + 配置 3 个角色 → 一个任务自动派出 3 个子 Agent（不超过上限），各自用角色模型；
- 协作室能看到完整对话：派活、汇报、讨论都有发送者/接收者与时间；
- 顶部面板「进行中/已完成」分类正确，完成后移入已完成组；
- 每个子 Agent 名字随机且不重复；
- 关闭团队协作后不再自动派发。

**规模**：L（团队编排 + 群聊 UI + 命名 + 面板分类）。**风险**：自动派发会放大 token 消耗与并发压力，需要上限与失败回滚；群聊消息若只做 UI 会丢失「模型可见」的一致性，必须以会话事件为准。

**已确认**：
1. 自动编排：团队开启后**默认自动派发**，不额外加开关。
2. 随机名字：**中英文混合**，同一会话内不重复。
3. 群聊历史：**像会话列表一样可翻旧账**，支持清理删除与多选删除（沿用 R1 的多选删除能力）。
