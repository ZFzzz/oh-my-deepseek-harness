# Nous·Quest（念起）— Oh My DeepSeek Harness

[English](README.md) | 中文

> **一念既起，启程而行。**
> **Nous·Quest（念起）** 是一款**基于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 深度打造**的开源、本地优先（Local-First）AI Agent 桌面与 IDE 工作台。
> 完整继承 DeepSeek Harness「一切皆插件」的 [Cordis](https://github.com/cordiverse/cordis) 内核与 Agent Loop，去掉厂商锁定与内置广告，开箱即用集齐**多协议模型中心、本地混合检索知识库、跨会话记忆中心、离线代码评审工作台、可组合工程工作模式、独立自动化任务、跨网 P2P 互联聊天，以及独立 VS Code / JetBrains 插件**。

[![GitHub Release](https://img.shields.io/github/v/release/ZFzzz/oh-my-deepseek-harness?label=%E6%9C%80%E6%96%B0%E6%88%90%E5%93%81%E5%8C%85&color=2563eb)](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest)
[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-0f172a)](https://github.com/deepseek-ai/deepseek-harness)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a.svg)](LICENSE)

---

## 📦 直接下载成品安装包（推荐，开箱即用）

无需配置 Node.js 或源码编译，直接前往 **[Releases 最新版本页面](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest)** 下载对应平台的安装包即可使用：

| 平台 / 形态 | 推荐下载文件 | 安装与首次启动说明 |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1/M2/M3/M4)** | [`nousquest-2.3.7-mac-arm64-unsigned.dmg`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-mac-arm64-unsigned.dmg) | 双击挂载后拖入 `Applications`。若首次打开提示未签名/已损坏，终端执行一次 `xattr -cr /Applications/Nous·Quest.app` 即可正常打开 |
| **macOS (Intel x64)** | [`nousquest-2.3.7-mac-x64-unsigned.dmg`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-mac-x64-unsigned.dmg) | 同上，适用于 Intel 芯片 Mac |
| **Windows (x64)** | [`nousquest-2.3.7-win-x64-unsigned.exe`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-win-x64-unsigned.exe) | 双击运行安装器；若弹出 Windows SmartScreen 拦截，点击「更多信息 → 仍要运行」即可 |
| **VS Code 独立插件** | [`nousquest-vscode-2.3.7.vsix`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-vscode-2.3.7.vsix) | **完全独立运行，无需安装桌面端**！在 VS Code 扩展栏右上角 `... → 从 VSIX 安装`，安装后点击编辑器右上角念起图标即可在右侧分屏对话写代码 |
| **JetBrains / Android Studio 插件** | [`nousquest-jetbrains-2.3.7.zip`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-jetbrains-2.3.7.zip) | `Settings → Plugins → ⚙️ → Install Plugin from Disk` 选择该 zip 安装 |
| **Chrome 浏览器伴侣扩展** | [macOS](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-chrome-2.3.7-mac-universal.zip) / [Windows](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-chrome-2.3.7-win-x64.zip) | 解压后在 Chrome 扩展页开启开发者模式加载，用于桌面端浏览器联动 |
| **完整性校验** | [`SHA256SUMS`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/SHA256SUMS) | 校验下载包哈希值 |

> **与原版 DeepSeek Harness 无缝共存**：念起所有数据、配置、记忆库与知识库均独立存放在 **`~/.nqh`**（可通过 `NQH_HOME` 自定义），**绝不读写或迁移 `~/.dsh`**，两款产品可以在同一台电脑上放心同时安装。

---

## ✨ 产品界面与核心功能详解

念起以「**左侧主导航栏 + 中央专注工作区 + 右侧上下文/文档辅助栏**」为核心布局，原生支持深色 / 浅色双主题切换，所有核心工程能力均独立模块化呈现：

### 1. 💬 智能对话工作台 & 可组合工作模式

![智能对话工作台](docs/assets/screenshots/chat-workbench.png)

- **多工作区会话管理**：左侧按本地项目工作区组织会话树，支持置顶、搜索、归档、一键新建与快速切换，支持任意历史消息一键**撤回/回滚到此处**。
- **4+1 可组合工程工作模式**（输入框上方一键切换）：
  - **常规模式**：日常问答、代码编写与终端执行。
  - **Grill-me 模式**：需求与技术方案深度追问访谈，把边界条件、异常分支、数据结构全部拷问清楚再动手。
  - **Spec 模式**：标准规范驱动开发流（`specify → plan → tasks → implement`），先产出可验证规格与任务清单再逐项落地。
  - **REA 模式（Reverse-Engineer-Anything）**：面向存量系统与陌生代码库的逆向结构分析与文档还原。
  - **Ponytail 模式（可叠加，不互斥）**：可与上述任意模式同时勾选开启，强制 Agent 遵循「最小改动、拒绝过度设计与冗余抽象」的资深工程师纪律。
- **上下文洞察与超窗自救**：顶部直接展示平铺式上下文占用统计与 Token 构成（已彻底去除广告横幅）；即便手动配大了上下文窗口导致触发 `CONTEXT_WINDOW_EXCEEDED`，压缩器会自动**二分缩小压缩区间**并清理过长工具输出，自动把卡死的会话救活。
- **多 Agent 团队与精准控制**：支持按角色配置独立模型（例如专门指定视觉看图模型，不再默认走主模型）；对话点击停止时，**正在运行的子 Agent 会同步立即中断**，不再后台空跑。

### 2. 📚 本地文档目录知识库（左侧导航「知识库」）

![本地文档目录知识库](docs/assets/screenshots/knowledge-base.png)

- **任意目录/代码库秒变私有知识库**：直接选择本地文档目录或整个代码仓库（无 5000 条硬上限），内置 **SQLite WAL + FTS5** 纯离线全文索引，零依赖可用。
- **可选 Embedding + Rerank 混合检索**：自由接入本地 Ollama（如 `bge-m3`）或任意 OpenAI / SiliconFlow 兼容的 Embedding 与 Rerank 接口，提供一键连接测试与预设模板。
- **目录自动监听 + 非阻塞索引**：开启监听后文件变动自动增量同步；采用批量事务与事件循环让出机制，索引上万文件的大型仓库也不会卡顿对话。
- **大模型知识问答 & Wiki 自动整理**：
  - 支持「纯检索」与「AI 问答」双模式：大模型基于召回片段生成结构化解答，并附带**可点击引用角标**直达原片段；
  - 支持一键 **Wiki 自动整理** 与 **单文档智能摘要卡片**（提炼核心要点与标签）；
  - 随时支持取消同步或移出知识库/单文档，**只清理内部索引表，绝不触碰或破坏原仓库文件**。

### 3. 🛡️ 离线代码评审工作台（左侧导航「代码评审」）

![离线代码评审工作台](docs/assets/screenshots/code-review.png)

- **直观分支对比**：支持「当前分支自动对比」与「手动双分支对比」，采用符合直觉的 **`评审分支 → 基准分支`** 方向布局并支持一键互换与分支模糊搜索。
- **沉浸式 Diff 预览**：变更文件列表支持单文件点击展开查看行级补丁，并提供**放大完整版面**的全屏分栏 Diff 预览工作区（左侧完整路径目录树 + 右侧全高语法着色补丁）。
- **独立「评审列表」页面**：开始评审后不再强行跳转打断对话，可在「评审列表」标签页统一查看**正在评审**与**已完成**的全部记录、实时进度、一键中止、打开 HTML 评审报告或跳转关联会话。
- **深度工程维度 + 受限环境兼容**：内置 `private-code-review` 技能，融合安全性、并发、边界条件与 **Ponytail 精简度检查**；同时提供 Python 与 Node.js 双运行时离线脚本，无 Python 的公司内网环境也能顺畅运行。

### 4. 🧠 持久化记忆中心（左侧导航「记忆中心」）

![持久化记忆中心](docs/assets/screenshots/memory-center.png)

- **点赞/点踩直连记忆**：在对话中对 AI 回答点赞或点踩，反馈会自动沉淀为偏好或纠正记忆，跨会话持续生效。
- **分层管理与垃圾箱防误删**：区分短期任务状态（`short`）与长期稳定事实（`long`）；记忆衰减遗忘时不会直接物理销毁，而是进入**垃圾箱缓冲**，支持由用户手动还原/彻底清理，或按需开启自动清理开关；全面支持**全选批量删除与批量恢复**。

### 5. ⏰ 独立自动化任务中心（左侧导航「自动化任务」）

![独立自动化任务中心](docs/assets/screenshots/automation-tasks.png)

- **脱离会话窗口独立运行**：支持创建**独立执行**的定时任务（不再强制绑定某个聊天窗口），也支持绑定指定项目目录；支持 Cron / 周期定时与**一键手动立即触发**。
- **清晰执行历史 & 结构化详情大弹窗**：每次执行记录以列表形式清晰展示时间、状态与耗时，点击任意记录即可打开**大弹窗详情页**，以结构化卡片查看每一步工具/接口调用入参与 Markdown 排版后的最终结果。
- **精致不打扰弹窗提醒**：后台任务启动或完成时在角落弹出轻量通知，点击即可直达对应任务详情；任务列表与执行历史均支持**全选批量删除**。

### 6. 🔗 互联聊天与跨网直连（左侧导航「互联聊天」）

![互联聊天与跨网直连](docs/assets/screenshots/peer-chat.png)

- **局域网发现 + 极简配对码跨网 P2P**：支持局域网自动发现周边念起实例，跨网环境无需公网服务器，通过简化配对码即可建立端到端加密 P2P 直连，实现多端/团队协作与 Agent 跨机联动。

### 7. ⚙️ 开放模型配置、自配置开关 & LKG 崩溃兜底

![开放多协议模型配置](docs/assets/screenshots/model-settings.png)

- **零预设、纯开放模型配置**：初始化不硬编码任何商业默认模型，全部通过 `llm-pi-ai` 自由添加任意供应商（支持 OpenAI Completions / Responses / Anthropic Messages）。
- **实时模型发现 + 多 Key 自动故障转移**：点击拉取模型列表实时请求远端接口获取最新模型；为同一供应商配置多个备用 API Key 后，单个 Key 限流或报错会自动顺序切换下一个 Key 直至成功。
- **自然语言自配置 + LKG 兜底回滚**：直接在对话中问念起「你有哪些功能 / 帮我开启某功能」，念起可安全修改自身配置；每次正常启动都会自动保存 **Last-Known-Good（LKG）** 配置快照，即使误改配置导致崩溃，启动恢复面板也能一键回滚至上次正常状态（用户会话、记忆与知识库零损失）。

### 8. 🧩 独立 IDE 插件（VS Code & JetBrains / Android Studio）
- **VS Code 插件（完全独立）**：无需启动念起桌面端！点击编辑器右上角图标即可在右侧分屏唤起类似 Claude Code 的沉浸式编程窗口，自动导入 `~/.nqh` 已配置的供应商与 Key，内置多协议流式引擎、多 Key 切换、Grill-me / Ponytail 模式、实时选中代码上下文与 8 个本地文件/命令工具。
- **JetBrains / Android Studio 插件**：在 IDEA / WebStorm / Android Studio 中一键接入念起工作台。

### 9. 🏢 企业受限云桌面深度兼容
- Windows 环境自动检测可用终端：当 PowerShell 受限不可用时，自动无缝降级为 **Git Bash** 或 **CMD**；脚本与代码评审支持 **有 Python 用 Python，无 Python 自动切 Node.js**。
- 优化 Windows 文件选择与大目录历史会话加载速度（目录提示缓存 + 并行扫描 + 冷会话缓存扩容），拒绝卡顿。

---

## 🛠️ 从源码运行与开发

### 环境要求
- **Node.js** `>= 22`
- **pnpm** `>= 10`

### 启动 Web 版

```sh
git clone https://github.com/ZFzzz/oh-my-deepseek-harness.git
cd oh-my-deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

默认会在 `http://127.0.0.1:3080` 启动 Web 工作台。

### 启动 Electron 桌面端开发预览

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

## 🙏 上游致谢与引用

本项目基于 DeepSeek AI 开源的 **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)**（[论文](https://arxiv.org/abs/2608.25512)）深度构建，向 DeepSeek AI 团队与 Cordis 社区致敬：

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

第三方依赖及其许可证详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
