# Nous·Quest (念起) — Oh My DeepSeek Harness

English | [中文](README.zh.md)

**Nous·Quest (念起)** is a batteries-included, local-first AI Agent desktop & IDE workbench **built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** (`dsh`) and its **everything-is-a-plugin** [Cordis](https://github.com/cordiverse/cordis) architecture.

While preserving DeepSeek Harness's composable plugin kernel and agent loop, **Oh My DeepSeek Harness (Nous·Quest)** removes vendor lock-in and adds a complete suite of out-of-the-box engineering productivity capabilities: local hybrid-retrieval knowledge bases, persistent cross-session memory, an offline code review workbench, composable engineering work modes, standalone scheduled automation, encrypted P2P peer chat, and standalone IDE extensions.

> **Upstream attribution**: This project is based on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) by DeepSeek AI (MIT License). All upstream architecture, plugin runtime, and credits belong to DeepSeek AI; Nous·Quest builds on top of it as an enhanced distribution and runs in its own isolated `~/.nqh` home directory so it can coexist side-by-side with DeepSeek Harness (`~/.dsh`) with zero conflicts.

---

## Why Oh My DeepSeek Harness (Nous·Quest)?

| Capability | Highlights |
| :--- | :--- |
| **Open Multi-Protocol Model Hub** | Powered by `llm-pi-ai` with zero hardcoded vendor lock-in: connect any OpenAI Completions, OpenAI Responses, or Anthropic Messages endpoint (Ollama, vLLM, SiliconFlow, Zhipu, DeepSeek, Claude, OpenAI, etc.). Supports **live model list discovery**, **automatic multi-API-key failover**, per-role vision/subagent model routing, and **context-window overflow binary-shrink self-rescue** during compaction. |
| **Local Directory Knowledge Base (`nq-kb`)** | Mount any local documentation folder or code repository with **SQLite WAL + FTS5** full-text search, optional **Embedding + Rerank** hybrid retrieval (local Ollama or remote OpenAI-compatible APIs), real-time directory auto-watch, non-blocking transactional indexing, **AI Q&A with clickable citations**, **Wiki auto-organization**, and non-destructive index cleanup (never touches source files). |
| **Persistent Memory Center (`nq-memory`)** | Cross-session layered memory (`short` / `long`) integrated with message thumbs-up/thumbs-down feedback, trash-can retention lifecycle (manual cleanup or auto-purge toggle), and select-all bulk management. |
| **Offline Code Review Workbench** | Dedicated side-rail workbench with `Review Branch → Base Branch` diff comparison, expandable file-level diffs, a full-screen split **Diff Preview Workspace**, a dedicated **Review List** page tracking running and completed audits, **Ponytail lean-code auditing**, and Python/Node dual-runtime scripts for restricted corporate environments. |
| **Composable Work Modes** | Switch between `Standard`, `Grill-me` (relentless requirements & design interview), `Spec` (`specify → plan → tasks → implement`), and `REA` (Reverse-Engineer-Anything) — plus composable **`Ponytail`** (minimal-diff, anti-over-engineering discipline) that stacks cleanly with any mode. |
| **Standalone Automation & Schedules** | Independent scheduled tasks (not tied to a chat window), one-click manual trigger, structured run-history list with a full detail modal (API/tool call cards + Markdown result view), non-intrusive live run toast notifications, and bulk management. |
| **Peer Chat & Cross-Network P2P** | Built-in LAN discovery and simplified pairing-code cross-network encrypted P2P direct chat for multi-agent / teammate collaboration. |
| **Self-Configuration & LKG Recovery** | Ask Nous·Quest in plain language to inspect or toggle its own features/settings, backed by automatic **Last-Known-Good (LKG)** config snapshots and one-click rollback if a config breaks startup. |
| **Standalone IDE Extensions** | Ships a completely standalone **VS Code extension** (`ide-plugins/vscode`, Claude-Code-style right-side split coding panel with multi-protocol streaming, multi-key failover, and 8 workspace tools) plus a **JetBrains / Android Studio plugin** (`ide-plugins/jetbrains`). |
| **Enterprise & Side-by-Side Ready** | Clean `~/.nqh` isolation (never touches or migrates `~/.dsh`), Git Bash / CMD / Node fallbacks for restricted Windows cloud desktops without PowerShell/Python, full light & dark theme parity, and ad-free workspace UI. |

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22`
- **pnpm** `>= 10`

### Run from Source (Web UI)

```sh
git clone https://github.com/ZFzzz/oh-my-deepseek-harness.git
cd oh-my-deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

The Web UI starts at `http://127.0.0.1:3080` by default.

### Run Desktop App (Electron)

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

## Coexistence with DeepSeek Harness

- Nous·Quest stores all user data, profiles, sessions, memories, and knowledge bases in **`~/.nqh`** (overridable via `NQH_HOME`).
- It **never reads, modifies, or renames** DeepSeek Harness's `~/.dsh` directory, allowing both applications to be installed and used on the same machine without conflict.

---

## Upstream Attribution & Citation

Nous·Quest is built on top of **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)** by DeepSeek AI:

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
