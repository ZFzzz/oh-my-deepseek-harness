# Nous·Quest（念起）— Oh My DeepSeek Harness

[English](README.md) | 中文

**Nous·Quest（念起）** 是一款**基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 深度打造**的本地优先（Local-First）AI Agent 桌面与 IDE 工作台，完整继承了 DeepSeek Harness「一切皆插件」的 [Cordis](https://github.com/cordiverse/cordis) 架构与 Agent Loop 底座。

在保留上游可扩展插件内核的基础上，**Oh My DeepSeek Harness（念起）** 面向真实工程研发场景做了全链路增强：去除单一厂商绑定，开箱即用集成**本地知识库混合检索、跨会话记忆中心、离线代码评审工作台、可组合工作模式、独立自动化任务、跨网 P2P 互联聊天、自配置与崩溃兜底恢复，以及独立 VS Code / JetBrains 插件**。

> **致谢与声明**：本项目基于 DeepSeek AI 开源的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（MIT 协议）二次开发。念起默认使用完全独立的 **`~/.nqh`** 数据目录，绝不读写或迁移 `~/.dsh`，可与原版 DeepSeek Harness 在同一台电脑上无缝共存、互不干扰。

---

## 核心优势与增强亮点

| 能力模块 | 相比原版的核心增强 |
| :--- | :--- |
| **开放多协议模型中心（无锁定）** | 全面接入 `llm-pi-ai`，支持 OpenAI Completions / OpenAI Responses / Anthropic Messages 任意模型供应商（Ollama、vLLM、硅基流动、智谱、DeepSeek、Claude、OpenAI 等）。支持**实时拉取远端模型列表**、**多 API Key 自动故障转移（Failover）**、多 Agent 团队看图/角色独立路由，以及**上下文超窗自动二分压缩自救**。 |
| **本地目录知识库（`nq-kb`）** | 将任意本地文档目录或代码仓库接入为私有知识库：内置 **SQLite WAL + FTS5** 离线全文检索，可选配 **Embedding + Rerank** 混合检索（支持本地 Ollama 或远端兼容接口）；支持目录自动监听增量更新、大仓库非阻塞批量事务索引、**大模型问答与可点击引用溯源**、**Wiki 自动整理与文档摘要**，移出索引只清理内部表，绝不破坏原仓库文件。 |
| **持久化记忆中心（`nq-memory`）** | 跨会话分层记忆（`short` / `long`），打通对话点赞/点踩反馈自动沉淀；记忆遗忘后进入**垃圾箱缓冲**（支持手动清理或开启自动删除），支持全选批量管理。 |
| **离线代码评审工作台** | 左侧独立入口，支持 `评审分支 → 基准分支` 自由对比、单文件展开 Diff 与**全屏分栏 Diff 预览工作区**；内置独立的**评审列表页**统一管理正在评审与已完成记录；融入 **Ponytail 精简度评审维度**，并提供 Python / Node 双运行时离线脚本，完美兼容无 Python 的受限内网环境。 |
| **可组合研发工作模式** | 内置 `常规`、`Grill-me`（需求深度追问访谈）、`Spec`（`specify → plan → tasks → implement` 规范驱动开发）、`REA`（逆向工程分析），并支持与 **`Ponytail`（最小改动 / 反过度设计）** 模式自由叠加，互不互斥。 |
| **独立自动化任务中心** | 自动化任务彻底解耦对话窗口，支持**独立执行**、**一键手动立即触发**、执行历史列表化展示与**大弹窗结构化详情**（接口/工具调用卡片 + Markdown 结果排版）、运行期精致不打扰弹窗提醒，以及全选批量删除。 |
| **互联聊天与跨网直连（`nq-peer-chat`）** | 支持局域网自动发现与简化配对码的跨网加密 P2P 直连，方便多人/多端协作与 Agent 联动。 |
| **自配置与 LKG 兜底恢复** | 支持直接用自然语言让念起查询、开关自身功能与配置；启动正常后自动保存 **Last-Known-Good（LKG）** 配置快照，改崩配置时可一键回滚恢复。 |
| **独立 IDE 插件（VS Code & JetBrains）** | 内置完全独立的 **VS Code 插件**（[ide-plugins/vscode](ide-plugins/vscode)，右侧分屏沉浸式对话写代码，无需依赖桌面端，支持多协议流式响应、多 Key 切换与 8 个工作区开发工具）及 **JetBrains / Android Studio 插件**（[ide-plugins/jetbrains](ide-plugins/jetbrains)）。 |
| **企业云桌面兼容 & 极速体验** | 全面适配 Windows 受限云桌面（无 PowerShell 时自动降级 Git Bash / CMD，无 Python 自动降级 Node）；优化历史会话加载与目录定位缓存；深浅色主题全界面原生适配，去除内置广告与冗余横幅。 |

---

## 快速开始

### 环境要求

- **Node.js** `>= 22`
- **pnpm** `>= 10`

### 从源码启动 Web 版

```sh
git clone https://github.com/ZFzzz/oh-my-deepseek-harness.git
cd oh-my-deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

默认会在 `http://127.0.0.1:3080` 启动 Web 工作台。

### 启动桌面端（Electron）开发预览

```sh
pnpm --filter @deepseek-ai/dsh-desktop dev
```

### 打包独立 VS Code 插件

```sh
cd ide-plugins/vscode
npm test
node scripts/package-vsix.mjs
```

---

## 与 DeepSeek Harness 共存说明

- 念起的所有配置、会话历史、记忆库与知识库均独立存放在 **`~/.nqh`**（可通过环境变量 `NQH_HOME` 自定义）。
- 念起**不会读取、修改或重命名** `~/.dsh`，可与原版 DeepSeek Harness 同时安装使用，API 配置互不冲突。

---

## 上游致谢与引用

本项目基于 DeepSeek AI 开源的 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** 构建：

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
