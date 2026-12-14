# 图绳与代码审查重构方案（可执行版）

## 1. 结论

两条线共用一条原则：**先冻结输入，再产出可复核的证据，最后才生成给人看的界面。**

- **图绳**从“挂绳 / 篮子 / 文字信封 / 贴图”的多概念工作台，收敛成**纯图片剪贴板**：截图 → 裁剪 → 自动复制 + 入图库 → 拖进对话。
- **代码审查**从“调用 ocr 并把它的 comment 列表画出来”，收敛成**目标快照 → 审查 → 证据校验 → Markdown/JSON 报告**。ocr 降级为 Reviewer 后端之一，不再定义报告模型。
- 两边都改成**持久化记录**：图绳重启不丢图，审查重启不丢报告。

## 2. 现状诊断

### 2.1 图绳

证据：
- `packages/experimental/nq-pic-rope/src/types.ts`：图片与文字信封混在同一 `PicRopeItem`，图片还带 `staged` / `order`。
- `packages/experimental/client-ui-pic-rope/src/client/PicRopePage.tsx`：挂绳、篮子、文字信封三个 tab，另有最多 5 个内存 pin。
- `packages/experimental/client-ui-pic-rope/src/client/capture.ts`：只有 `getDisplayMedia` 的整屏/窗口抓帧，没有区域裁剪、没有自动复制、没有全局入口。

问题不在“图能不能存”，而在于用户为了贴一张图，要先打开一个独立页面，再完成“选择共享源 → 截图 → 切回挂绳 → 找图 → 点击复制”五步。真正高频的是“截一块区域，马上粘到对话里”。

### 2.2 代码审查

证据：
- `packages/experimental/nq-code-review/src/index.ts`：`execute()` 直接拼 `ocr` argv，解析 envelope，结果只存在内存 `Map`。
- `packages/experimental/nq-code-review/src/types.ts`（改造前）：`CodeReviewComment` 只有 `content` 字符串和可选的 `thinking`，没有证据、触发条件、影响、验证状态。
- `packages/bundle/nq-web/cordis.patch.yml`：`nq-code-review` 与 `ui-code-review` 默认 `disabled: true`，功能在桌面端默认不可见。
- `packages/experimental/client-ui-code-review/src/client/CodeReviewPage.tsx`：按文件分组展示 comment，无法回答“这条意见凭什么成立、什么条件下会出问题、我能不能信”。

结果是“又一个 AI 评论列表”，不是可审计的审查报告。

## 3. 目标形态

### 3.1 图绳：图片剪贴板

- 入口：页面按钮、粘贴、拖入文件、桌面全局快捷键。
- 截图：抓一帧 → 页面内拖框裁剪 → 确认。
- 落地：同时写入系统剪贴板 + 图绳存储；提示“已复制并放入图绳”。
- 使用：点击复制、拖进对话、预览、批量删除、清空。
- 数据：只有图片；按 `createdAt` 倒序；`sha256` 去重；容量满时拒绝并提示清理，不静默删用户图。
- 兼容：v1 `index.json` 自动迁移；旧文字信封写到 `text-envelopes.legacy.json`，不丢数据。

### 3.2 代码审查：证据化报告

流水线：

```
start
  → 解析目标（本地 working / commit / range；PR URL 预留 Provider）
  → 冻结快照（base/head、diff、变更文件、文件内容）
  → Reviewer（当前为 ocr）产出候选
  → 证据校验（文件存在、行号有效、引用代码与 head 一致）
  → 去重 / 排序 / 判定 verdict
  → 写 runs/<id>/{meta.json,report.json,report.md,diff.patch}
  → Remote / 页面 / 模型工具读取报告
```

报告必须能回答五个问题：在哪、凭什么、什么条件下触发、会造成什么影响、是否经过验证。

## 4. 架构决策

1. **不新造第二套代码托管 Provider 注册表。** PR 支持下一阶段接到现有 `ctx.forge`：`changeRequestFromUrl` 负责 URL 识别，`fetch` 提供 head/checks，`diff`/`fileText` 提供内容。内部平台实现为 `forge-<platform>`，同时获得既有 PR 面板能力。当前 `CodeReviewStartRequest.url` 在缺少 Provider 时返回 `provider-unavailable`，不抓任意网页。
2. **ocr 保留为 Reviewer 后端。** 这样今天就能产出报告，同时保留后续“多 Reviewer + 独立 Verifier”的演进点；阶段 7 的对比评估也有基线。
3. **报告是磁盘上的第一等产物。** 内存注册表只做运行态；`runs/<id>/report.{md,json}` 是权威结果，重启可读、可下载、可转发。
4. **证据校验不信任模型输出。** finding 的文件、行号、引用代码必须回到 head 快照核对；不成立就丢弃并记入 `gaps`，不进入正式问题列表。
5. **远程 PR 默认只读。** 未信任来源的仓库命令不在本机执行；本地仓库的 `checks` 也必须由配置显式声明为字面 argv，不经 shell。

## 5. 核心不变量

- `ReviewTarget` 在一次运行内不可变；运行结束后重新解析 head 与 diff 哈希，变化则 `stale: true` + `insufficient-evidence`。
- 正式 finding 必须有：有效路径、有效行号、与 head 一致的证据、触发条件、影响、验证状态。
- `thinking` 不进入任何 wire 类型、报告或工具输出。
- 图绳的图片写入顺序是“先写文件，再写索引”；索引永远不引用不存在的文件。
- 图绳的失败是 typed refusal，且失败不产生半条记录。
- 所有远程内容都是不可信输入；URL、diff、文件内容不得直接变成命令。

## 6. 阶段与验收

### 第一批（本次落地）

1. 代码审查核心模型：`ReviewTarget` / `ReviewFinding` / `ReviewReport`。
2. 本地审查：working tree、单 commit、range；固定 base/head；变更文件与 diff。
3. 证据校验：行号、文件、引用代码；confirmed / plausible / unverified。
4. 持久化：`~/.dsh/code-review/runs/<id>/`；重启后历史仍在。
5. Markdown + JSON 报告；页面可筛选、可下载。
6. 图绳 v2：纯图片、哈希去重、v1 迁移。
7. 图绳截图：区域裁剪、自动复制、导入/粘贴、拖入对话。
8. 桌面截图桥：原生命中截图 + 全局快捷键 + 托盘入口（macOS 走系统区域选择，其他平台整屏抓取后页面裁剪）。

验收命令见第 8 节。

### 第二批（需要真实内部 PR URL）

1. 阶段 0 只读探测：域名、URL 结构、仓库标识、认证方式、REST/OpenAPI/CLI/MCP/浏览器接口。
2. 确认可读：PR 元数据、base/head、diff、完整文件、CI、现有评论。
3. `forge-<platform>` 只读 Provider；`review <URL>` 生成固定 `ReviewTarget`。
4. PR head 变化时拒绝旧快照。

### 第三批

1. 多 Reviewer（正确性 / API 与持久化 / 并发与生命周期 / 安全 / 测试 / UI）。
2. 独立 Verifier 尝试推翻 finding；跨文件组合风险。
3. 人工确认后发布评论；webhook / 自动触发。
4. 20 个历史 PR 离线评估：precision、recall、重复率、不可操作率、verdict 准确率。

## 7. 内部平台探测记录

已拿到真实目标：

```text
https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782
```

已确认：

- URL 形态：`/p/<project>/d/<repository>/git/merge/<number>`，与腾讯 CODING DevOps 企业版一致。
- 示例项目：`demo-project`；仓库：`demo-client`；合并请求号：`396782`。
- 2026-11-17 从当前执行环境探测：DNS 无法解析内部自建域名，确认不在内网，无法直接读取页面或 API。
- 离线解析已落地：`packages/experimental/nq-code-review/src/code-host.ts` 的 `parseCodingMergeUrl`，并有单测覆盖。
- API 形态待内网确认：优先验证 `/open-api?Action=...` + `Authorization: token <PAT>`；同时探测 `/api/open-api`、`/api`、OpenAPI 文档路径。
- 2026-11-17 决定：内部平台适配整段延期，等能在内网调试时再从阶段 0 继续。当前 `CodeReviewStartRequest.url` 对未支持来源返回 `provider-unavailable`，不会抓取网页。
- 已按此前提更新探测脚本：同一 `Action` 会分别尝试 `GET ?Action=`、`POST ?Action=`（`Authorization: token`）与 `POST` 头部 `Action` + `AccessToken` 三种形式，只输出状态码、`Error.Code` 和顶层字段名。

内网只读探测命令（在能访问内网的机器上执行）：

```sh
CODING_TOKEN='<个人访问令牌>' \
  node packages/experimental/nq-code-review/scripts/probe-coding-merge.mjs \
  'https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782'
```

Token 只通过环境变量传入，不要贴进聊天、Issue 或提交。若曾在聊天或文档中出现过明文 Token，先撤销再签发新的。

脚本只读、不打印 Token；输出只包含页面跳转、OpenAPI 路径、状态码、HTML 标题和 JSON 顶层键，不回显 MR 正文。把输出贴回来即可确定 Provider 的认证方式、Action 名和字段。

能力矩阵（待内网探测确认）：

| 能力 | 需要确认 | 第一版用途 |
| --- | --- | --- |
| URL 结构 | 域名、路径、仓库标识、PR 号 | `changeRequestFromUrl` |
| 认证 | Token / Cookie / CLI / SSO | `readiness` + 凭据读取 |
| 元数据 | title、author、state、base/head SHA | `ReviewTarget` |
| Diff | 统一 patch / 文件列表 | Reviewer 输入 |
| 文件内容 | 按 commit 读单文件 | 证据校验 |
| CI | 检查列表与结论 | `ReviewCheck` 远程部分 |
| 评论 | 现有讨论、行内评论 | 去重与后续发布 |
| 写入 | 是否允许发评论 | 第三批 |

在拿到 URL 之前，不实现猜测性的协议客户端。

## 8. 验证

```sh
pnpm exec vitest run packages/experimental/nq-code-review/tests
pnpm exec vitest run packages/experimental/nq-pic-rope/tests
pnpm exec vitest run packages/experimental/client-ui-code-review/tests
pnpm exec vitest run packages/experimental/client-ui-pic-rope/tests
pnpm exec vitest run packages/bundle/nq-web/tests
pnpm exec tsx scripts/generate-typert.ts
```

最终以 `pnpm run build:check` 或 `pnpm run build` 为准；若环境不允许全量构建，报告只列实际执行过的命令。

## 9. 交付状态（2026-11-17 凌晨）

已完成：

- 代码审查：本地 working / commit / range 目标冻结；`ReviewTarget` / `ReviewFinding` / `ReviewReport`；ocr 作为 Reviewer 后端；证据校验（文件、行号、引用代码、±5 行窗口）；去重、排序、四种 verdict；可选 `checks` 字面 argv；`~/.dsh/code-review/runs/<id>/` 持久化；head 变化标记 stale；Markdown/JSON 导出；面板结论横幅、筛选、证据卡、检查表、gaps、历史、下载。
- 图绳：纯图片 v2 存储；v1 自动迁移（文字信封保留到 `text-envelopes.legacy.json`）；SHA-256 去重；最新优先；截图 + 页面内区域裁剪；自动复制到系统剪贴板；导入/粘贴来源；点击复制、拖入对话、预览、批量删除、清空。
- 桌面：`dshDesktop.screenshot.capture()` 与 `onRequest()`；macOS 使用系统区域/窗口选择，其他平台抓主屏后在页面裁剪；全局快捷键 `CommandOrControl+Shift+Y`；Windows 托盘 Capture 项；截图自动写系统剪贴板。
- 集成：`nq-web` 默认启用 `nq-code-review`（Host 服务）与 `ui-code-review`（面板入口）；Typert、tool catalog、cordis API catalog 已重新生成。
- 评审引擎：随包安装的 `@alibaba-group/ocr-<platform>-<arch>`（本机为 open-code-review v1.13.10 darwin/arm64）；`executable: 'ocr'` 时由 `bundledReviewExecutable()` 解析到包内二进制，不依赖 PATH。子进程凭据来自当前默认模型的 endpoint / model / key，不写进 argv 或报告。

已验证：

- 聚焦测试 233 例（四个 NQ 包，含 8 例 CODING URL 解析）+ 桌面/束测试 212 例全部通过。
- `pnpm run build:artifacts` 8/8 gate 通过。
- `pnpm run build:check` host/client 两个 aggregate 均通过。
- 四个 README 双语配对、tool catalog、cordis API catalog 校验通过。
- 变更文件 oxlint 通过。
- `ui-code-review` 入口：`packages/bundle/nq-web/tests` + `client-ui-code-review/tests` 45 例通过；README 双语配对校验通过。
- 评审引擎直连 smoke：用插件构造的同款 argv 在临时 git 仓库跑通到 LLM 调用层（假 endpoint 下按预期报 0 findings / failed），证明二进制解析、参数、JSON envelope 都成立。

未完成 / 明确延期：

- 真实内部 Coding 平台 Provider：仍返回 `provider-unavailable`。按 2026-11-17 决定延期，等能在内网调试时执行第 7 节的探测。
- 多 Reviewer / 独立 Verifier / 跨文件组合风险：当前是单 Reviewer（ocr）+ 确定性证据校验。
- 远程 PR 上的 CI 读取与评论发布：未实现。
- 20 个历史 PR 的离线质量评估：未开始；建议先用公开 GitHub PR 做代理样本。
- 非 macOS 的区域框选：当前是整屏抓取后页面裁剪。
- 浏览器真实视觉 QA 与系统剪贴板人工 smoke test：需要在桌面应用里点一遍。
- 代码审查的真实模型跑分：本机没有配置模型凭据，未产出真实 finding；需要在已配置 API 模型的桌面端或 `dsh` profile 里跑一次。

明早验收建议：

1. 打开图绳，点“截图”，拖框后确认：图片应同时出现在图库和系统剪贴板；按 `Cmd/Ctrl+Shift+Y` 也应打开裁剪层。
2. 打开代码审查，选工作区 → 工作区变更 → 开始：看结论横幅、finding 证据、checks/gaps，并下载 Markdown/JSON。
3. 评审期间修改工作区文件：报告应标记 stale，verdict 为 `insufficient-evidence`。
4. 若桌面端未配置 `ocr`，会得到明确的 `cli-not-found`；这是当前唯一 Reviewer 后端的预期失败。
