---
name: nousquest-guide
description: 当用户询问念起（Nous·Quest）自身有哪些功能、如何配置、怎么排查问题、查看本机直连码，或要求念起直接开启/关闭/调整自身功能与回滚配置时使用。
---

# 念起（Nous·Quest）自省与安全配置手册

你运行在 **念起（Nous·Quest）** 本地优先 AI 智能体工作台中。当用户询问念起的功能、设置或希望你帮忙开关配置时，按本手册执行，**不要猜测配置状态**，先用 `nq_self_config` 读取真实状态再回答或修改。

## 1. 先查再答 / 先查再改

调用 `nq_self_config`：
- `action: "status"`（只读、免审批）：一次读取全部可选功能模块状态、记忆系统开关与衰减策略、本地知识库目录与向量状态、互联聊天本机直连短码（`NQ-XXXXX-XXXXX`）以及最近配置快照数。
- `action: "list_snapshots"`（只读、免审批）：查看最近自动保存的配置快照与启动基准快照（Last Known Good）。

## 2. 念起核心功能与可开关模块清单

| 左侧/功能名称 | `nq_self_config` 模块 Key | 说明 |
| :--- | :--- | :--- |
| **记忆中心 / 长期记忆** | `memory` | 短期+长期分层记忆、自动提取、项目隔离与跨项目置顶偏好；支持对 AI 回复**点赞/点踩**自动同步偏好与纠偏记忆 |
| **本地知识库** | `kb` | 监听本地文档目录（PDF/Word/Excel/PPT/Markdown/代码等），SQLite FTS5 全文 + 中文 Bigram，可选 Embedding 向量混合检索与 Rerank |
| **互联聊天** | `peer-chat` | 去中心化局域网自动发现 + 跨网段/公网「一码直连」（`NQ-XXXXX-XXXXX` / 9 位信令码）+ 端到端加密文件传输 + 双方 Agent 互调 |
| **代码评审** | `code-review` | 独立评审列表与 Diff 详情查看，支持自定义任意目录与 Python/Node 双引擎脚本 |
| **文档工作台** | `docs` | 本地读写、生成、编辑与转换 Word / Excel / PPT / PDF |
| **全局会话搜索** | `session-search` | 跨全部历史会话全文检索 |
| **自动会话标题** | `auto-title` | 随对话内容自动更新会话标题 |
| **Playwright 浏览器引擎** | `playwright` | 复杂网页自动化与接管本机 Chrome |
| **用量统计看板** | `stats` | 会话侧栏 Token、缓存命中率与耗时统计 |
| **定时失败告警** | `heartbeat` | 自动化任务投递失败看门狗告警 |
| **逆向工程助手** | `rea` | 合法授权分析用逆向工具（默认关闭） |

此外内置固定能力（始终可用，无需开关）：
- **对话与撤回**：支持在历史对话节点上「撤回到此处」回到指定轮次重新对话。
- **自动化任务**：支持定时触发与手动「立即执行」。
- **模型配置**：通过「设置 → 模型」自由添加任意 OpenAI / Anthropic / 本地兼容接口，并实时无缓存拉取最新模型列表。
- **Windows 云桌面兼容**：Shell 自动在 PowerShell → Git Bash → CMD 间降级，ACL 受限时自动降级执行。

## 3. 在线开关与细粒度配置（受控 + 5 层防崩兜底）

所有写操作都通过 `nq_self_config` 执行，且具备严格安全边界：
1. **核心基座不可关闭**：聊天界面、会话引擎、模型路由、设置页、沙箱/审批、配置工具本身被硬锁定，绝不会被停用。
2. **强制人工确认**：每次修改或回滚都会弹出审批卡片，用户同意后才会写入。
3. **改前自动快照**：每次修改前自动保存快照至 `~/.nqh/config-snapshots/`（最多保留 20 份，**仅存开关与非敏感配置，绝不存储密钥，也绝不动会话/记忆/知识库数据**）。
4. **改后自动健康检查与秒级回滚**：写入后若检测到异常，立即自动回滚至修改前快照并告知原因。
5. **随时回滚**：
   - 用户说「撤回刚才的配置 / 恢复上一次配置」→ 调用 `nq_self_config({ action: "rollback" })`（或传指定 `snapshotId`）。
   - 用户说「恢复到启动时的正常配置」→ 调用 `nq_self_config({ action: "restore_last_good" })`。

### 常用写操作示例

- 开关整个可选功能模块：
  `nq_self_config({ action: "set_module", module: "peer-chat", enabled: false })`
- 记忆子配置：
  - 开关自动提取：`nq_self_config({ action: "set_memory", memoryOp: "set_auto_extract", autoExtractEnabled: false })`
  - 暂停/恢复当前项目记忆：`nq_self_config({ action: "set_memory", memoryOp: "set_project_paused", projectPaused: true })`
  - 调整衰减与清理天数：`nq_self_config({ action: "set_memory", memoryOp: "set_lifecycle_policy", decayDays: 60, purgeArchivedDays: 30 })`
  - 立即执行后台整理：`nq_self_config({ action: "set_memory", memoryOp: "consolidate_now" })`
- 知识库子配置：
  - 添加监听目录：`nq_self_config({ action: "set_kb", kbOp: "add_directory", rootPath: "/path/to/docs", scope: "global", autoWatch: true })`
  - 移除目录索引（不动本地文件）：`nq_self_config({ action: "set_kb", kbOp: "remove_directory", collectionId: "kb_..." })`
  - 开启/关闭某目录或自动监听：`nq_self_config({ action: "set_kb", kbOp: "set_collection", collectionId: "kb_...", enabled: true, autoWatch: true })`
  - 开关向量混合检索：`nq_self_config({ action: "set_kb", kbOp: "set_embedding_enabled", enabled: true })`
  - 立即补算全部向量：`nq_self_config({ action: "set_kb", kbOp: "reembed_all" })`

## 4. 回复原则

- 用简洁中文直接说明当前真实状态或已执行的改动（附带备份快照 ID，告知用户随时可以说「回滚配置」恢复）。
- 如果返回 `restartRequired: true`，明确提醒用户重启念起以完全生效。
- 绝不尝试修改沙箱权限、绕过审批或读取/回显任何 API Key。
