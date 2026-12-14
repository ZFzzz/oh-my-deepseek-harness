# Nous·Quest (念起) — Oh My DeepSeek Harness

English | [中文](README.zh.md)

> **Nous·Quest (念起)** is a batteries-included, local-first AI Agent desktop & IDE workbench **built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** (`dsh`) and its **everything-is-a-plugin** [Cordis](https://github.com/cordiverse/cordis) architecture.
> It keeps DeepSeek Harness's composable plugin kernel and agent loop, removes vendor lock-in and built-in promos, and ships a full engineering productivity suite out of the box: **open multi-protocol model hub, local hybrid-retrieval knowledge base, persistent memory center, offline code review workbench, composable work modes, standalone automation, P2P peer chat, LKG self-recovery, and standalone VS Code / JetBrains IDE extensions**.

[![GitHub Release](https://img.shields.io/github/v/release/ZFzzz/oh-my-deepseek-harness?label=Download%20Latest&color=2563eb)](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest)
[![Based on DeepSeek Harness](https://img.shields.io/badge/Based%20on-DeepSeek%20Harness-0f172a)](https://github.com/deepseek-ai/deepseek-harness)
[![License: MIT](https://img.shields.io/badge/License-MIT-16a34a.svg)](LICENSE)

---

## 📦 Download Prebuilt Installers (Recommended)

No Node.js setup or source build required — grab the ready-to-run installer from **[GitHub Releases](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest)**:

| Platform / Integration | Download | Install Notes |
| :--- | :--- | :--- |
| **macOS (Apple Silicon M1–M4)** | [`nousquest-2.3.7-mac-arm64-unsigned.dmg`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-mac-arm64-unsigned.dmg) | Drag into `Applications`. Since builds are unsigned, run `xattr -cr /Applications/Nous·Quest.app` once if Gatekeeper blocks first launch |
| **macOS (Intel x64)** | [`nousquest-2.3.7-mac-x64-unsigned.dmg`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-mac-x64-unsigned.dmg) | Same as above for Intel Macs |
| **Windows (x64)** | [`nousquest-2.3.7-win-x64-unsigned.exe`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-2.3.7-win-x64-unsigned.exe) | Run installer; click **More info → Run anyway** if SmartScreen prompts |
| **Standalone VS Code Extension** | [`nousquest-vscode-2.3.7.vsix`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-vscode-2.3.7.vsix) | **Works 100% standalone without Desktop!** In VS Code Extensions view, choose `... → Install from VSIX...`, then click the top-right Nous·Quest icon to open the right-side split coding panel |
| **JetBrains / Android Studio Plugin** | [`nousquest-jetbrains-2.3.7.zip`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-jetbrains-2.3.7.zip) | `Settings → Plugins → ⚙️ → Install Plugin from Disk` |
| **Chrome Companion Extension** | [macOS](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-chrome-2.3.7-mac-universal.zip) / [Windows](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/nousquest-chrome-2.3.7-win-x64.zip) | Load unpacked in Chrome Developer Mode for browser-bridge workflows |
| **Checksums** | [`SHA256SUMS`](https://github.com/ZFzzz/oh-my-deepseek-harness/releases/latest/download/SHA256SUMS) | Verify SHA-256 hashes of all artifacts |

> **Zero-Conflict Coexistence with DeepSeek Harness**: Nous·Quest keeps all data, profiles, sessions, memories, and knowledge bases in **`~/.nqh`** (overridable via `NQH_HOME`) and **never reads, modifies, or migrates `~/.dsh`**. Both apps can be installed side-by-side on the same machine with zero conflict.

---

## ✨ Product & UI Walkthrough

Nous·Quest uses a clean **Left Primary Rail + Focused Main Workbench + Right Context / Preview Sidebar** layout with full native **Light & Dark Theme** support:

### 1. 💬 Conversation Workbench & Composable Work Modes

![Conversation Workbench](docs/assets/screenshots/chat-workbench.png)

- **Multi-Workspace Session Tree**: Organize sessions by project directory with search, pin, archive, quick switch, and one-click **rewind to any historical turn**.
- **4+1 Composable Engineering Work Modes** (right above the composer):
  - **Standard**: everyday coding, debugging, and terminal execution.
  - **Grill-me**: relentless requirements & design interview before writing code.
  - **Spec**: structured specification-driven workflow (`specify → plan → tasks → implement`).
  - **REA (Reverse-Engineer-Anything)**: structured reverse-engineering & architecture recovery for unfamiliar codebases.
  - **Ponytail (Composable / Stackable)**: can be toggled **alongside any mode above** to enforce minimal-diff, anti-over-engineering discipline.
- **Context Inspector & Overflow Self-Rescue**: Full-width context usage breakdown with zero promotional banners. If a configured context window exceeds the model's real limit (`CONTEXT_WINDOW_EXCEEDED`), compaction automatically **binary-shrinks the compaction span** and prunes oversized tool results to recover deadlocked conversations.
- **Agent Team Routing & Instant Stop**: Route vision/subagent roles to dedicated models; stopping a conversation immediately aborts running subagents too.

### 2. 📚 Local Directory Knowledge Base (Left Rail → Knowledge Base)

![Local Directory Knowledge Base](docs/assets/screenshots/knowledge-base.png)

- **Mount Any Local Docs or Code Repo**: Built on **SQLite WAL + FTS5** offline full-text indexing (no 5,000-file cap) with optional **Embedding + Rerank** hybrid retrieval (local Ollama like `bge-m3` or any OpenAI / SiliconFlow-compatible endpoint) and one-click connection tests.
- **Auto-Watch & Non-Blocking Indexing**: Live filesystem watchers incrementally sync changes using batched SQLite transactions and event-loop yielding so indexing huge repos never stalls chat.
- **AI Q&A, Citations & Wiki Organization**:
  - Switch between pure search and **AI Q&A** with clickable source citation chips;
  - One-click **Wiki auto-organization** and per-document summary cards with extracted key points & tags;
  - Remove a collection or document at any time — **only internal SQLite index tables are deleted; source files are never modified**.

### 3. 🛡️ Offline Code Review Workbench (Left Rail → Code Review)

![Offline Code Review Workbench](docs/assets/screenshots/code-review.png)

- **Intuitive Branch Comparison**: Automatic current-branch diff or manual **`Review Branch → Base Branch`** comparison with branch search and one-click swap.
- **Expandable & Full-Screen Diff Workspace**: Click any changed file to inspect inline unified diffs, or click **Expand Workspace** for a full-screen split diff viewer (full-path file tree + full-height syntax diff).
- **Dedicated Review List Page**: Starting a review keeps you in the workbench — track **active** and **completed** reviews, progress bars, stop running reviews, open HTML audit reports, or jump to the backing session.
- **Ponytail Lean Audit & Restricted-Env Support**: Bundled `private-code-review` skill includes Ponytail simplicity auditing and ships dual **Python + Node.js** offline scripts for corporate environments without Python.

### 4. 🧠 Persistent Memory Center (Left Rail → Memory)

![Persistent Memory Center](docs/assets/screenshots/memory-center.png)

- **Feedback-Driven Learning**: Thumbs-up / thumbs-down on assistant responses feeds directly into cross-session `short` / `long` memories.
- **Trash-Can Lifecycle & Bulk Management**: Forgotten memories move to a reversible **Trash** bin (with manual cleanup or optional auto-delete toggle) plus select-all bulk delete & restore.

### 5. ⏰ Standalone Automation & Schedules (Left Rail → Automation)

![Standalone Automation & Schedules](docs/assets/screenshots/automation-tasks.png)

- **Truly Independent Execution**: Create standalone scheduled tasks (no chat window required) or project-bound tasks, with Cron/interval schedules and **one-click Run Now**.
- **Structured Run History & Detail Modal**: Browse runs in a clean list and open a large detail modal with structured API/tool-call cards and Markdown-rendered results.
- **Non-Intrusive Live Notifications**: Subtle toast notifications when background tasks start or finish, clicking straight into the task detail; full select-all bulk delete on tasks and run history.

### 6. 🔗 Peer Chat & Cross-Network P2P (Left Rail → Peer Chat)

![Peer Chat & Cross-Network P2P](docs/assets/screenshots/peer-chat.png)

- LAN auto-discovery plus simplified pairing-code encrypted cross-network P2P direct chat for teammate and multi-agent collaboration without a relay server.

### 7. ⚙️ Open Model Hub, Self-Configuration & LKG Recovery

![Open Multi-Protocol Model Hub](docs/assets/screenshots/model-settings.png)

- **Zero Lock-In (`llm-pi-ai`)**: Fresh installs start clean with no hardcoded commercial default — add any OpenAI Completions, OpenAI Responses, or Anthropic Messages provider.
- **Live Model Discovery & Multi-Key Failover**: Pull live model catalogs directly from your configured base URL; add multiple backup API keys per provider for automatic failover on rate-limit or auth errors.
- **Self-Configuration + Last-Known-Good (LKG) Rollback**: Ask Nous·Quest in plain language to inspect or toggle its own features; every healthy boot saves an LKG config snapshot for one-click startup recovery without losing sessions, memories, or knowledge bases.

### 8. 🧩 Standalone IDE Extensions (VS Code & JetBrains / Android Studio)
- **VS Code Extension (100% Standalone)**: Claude-Code-style right-side split coding panel that runs independently of Desktop, auto-imports `~/.nqh` providers/keys, supports multi-protocol streaming + multi-key failover, Grill-me / Ponytail modes, live editor selection chips, and 8 workspace coding tools.
- **JetBrains / Android Studio Plugin**: Connect IntelliJ IDEA / WebStorm / Android Studio directly to Nous·Quest.

### 9. 🏢 Enterprise Cloud Desktop Ready
- Automatic Windows shell fallback (**Git Bash / CMD** when PowerShell is restricted) and **Python → Node.js** fallback for scripts & code review.
- Accelerated cold session loading with directory hint caching, parallel project lookup, and larger prepared-session caches.

---

## 🛠️ Run from Source & Development

### Prerequisites
- **Node.js** `>= 22`
- **pnpm** `>= 10`

### Start Web Workbench

```sh
git clone https://github.com/ZFzzz/oh-my-deepseek-harness.git
cd oh-my-deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

Opens at `http://127.0.0.1:3080` by default.

### Start Electron Desktop Dev Preview

```sh
pnpm --filter @deepseek-ai/dsh-desktop dev
```

### Build Standalone VS Code Extension

```sh
cd ide-plugins/vscode
npm test
node scripts/package-vsix.mjs
```

---

## 🙏 Upstream Attribution & Citation

Nous·Quest is built on top of **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** by DeepSeek AI ([paper](https://arxiv.org/abs/2608.25512)):

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
