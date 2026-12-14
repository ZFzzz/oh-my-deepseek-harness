# Nous·Quest guide

English | [中文](nous-quest.zh.md)

Nous·Quest is a personal agent workbench built on DeepSeek Harness. It keeps the upstream agent loop and tool seams, and adds a Chinese engineering persona, three-layer memory, prompt-cache diagnostics, a daily heartbeat, a curated set of built-in plugins, and the Nous·Quest shell. Start the server through the [root README](../../../README.md#run); this guide begins once it is running.

## Start and stop

The repository ships local launcher scripts that record their process id and log under `.nq/`. Run them from the repository root.

```bash
pnpm run nq:web:bg
pnpm run nq:status
pnpm run nq:stop
```

The background launcher prints the access URL with its token. The same script family also starts the other surfaces.

- `pnpm run nq:web` starts the Web UI in the foreground.
- `pnpm run nq:headless` starts the headless agent.
- `pnpm run nq:desktop` starts the desktop shell.

## Configure models

Open **Settings → Models** and save a [DeepSeek API key](https://platform.deepseek.com/), or put the key in a project `.env` file. The [model configuration guide](./providers.md) covers other providers and custom OpenAI-compatible endpoints.

```bash
cp .env.example .env
```

Bootstrap variables such as `DSH_HOME`, `DSH_PERMISSION_MODE`, and `DEEPSEEK_BASE_URL` cannot live in `.env`; export them before launch. `DEEPSEEK_API_KEY` is the exception and may stay in `.env`.

## Permission presets

Three presets map the upstream sandbox and approval knobs to Chinese display text. The default is workspace write.

| Preset | Sandbox | Approval |
| --- | --- | --- |
| Read-only | read-only | ask |
| Workspace write | workspace-write | ask |
| Full access | danger-full-access | never |

Headless reads `DSH_PERMISSION_MODE` at launch; the Web UI switches presets from the session permission control.

## Built-in plugins

The Web profile composes the base and Web bundles plus the NQ layer and these curated plugins. Each is mounted through a managed wrapper with pinned upstream bytes.

| Plugin | Purpose |
| --- | --- |
| nq-memory | Three-layer memory with a session-frozen snapshot |
| nq-cache-guard | Prompt-cache hit diagnostics |
| nq-context | Read-only context composition insight |
| nq-notify-me | Completion and approval notifications |
| nq-rewind | In-window conversation rewind |
| nq-docs | Excel/Word/PPT/PDF read, create, edit, convert |
| nq-skill-store | ClawHub skill search, static vetting, and installs |
| nq-lanhu | Lanhu design and requirement context (token required) |

## Three-layer memory

Memory is split into three layers so durable writes never rewrite the cached prompt prefix mid-conversation.

- Context: the live working set for the current turn.
- Short-term: cross-conversation memory within a channel, with a configurable retention window.
- Long-term: durable memory across conversations and channels.

The memory center panel browses and edits records. The snapshot is frozen per session (`snapshotMode: session`) to keep cache hits high; the cache guard reports hit rates.

## Daily heartbeat

The heartbeat seeds one bounded read-only inspection task each day at 09:00 Asia/Shanghai. It is idempotent by title and removable from the schedule panel. On the Web host it waits for the session controller before arming, so a host without session creation stays inert.

## Document workbench

The built-in document workbench (`nq-docs`) exposes four fixed tools: `docs_read`, `docs_write`, `docs_edit`, and `docs_convert`. No Python or Office installation is required: the agent reads xlsx/xls/docx/pptx/pdf directly, authors and surgically edits Office files, and converts Office documents to PDF when the deployment mounts the LibreOffice kit. Generated files land in the workspace deliverables directory, and replacing an existing file needs an explicit overwrite.

## Skill store

The skill store (`nq-skill-store`, with a sidebar panel in the Web UI) connects to the public ClawHub registry. After searching and reviewing a skill, installation is always two-phase: the archive is downloaded and statically scanned first, producing a vetting report (verdict, findings, file inventory); only after you confirm that report is the skill written into the managed skill root `~/.dsh/skills`, where the agent discovers it in the next session. Danger verdicts are refused outright and the store never executes downloaded content. The Installed tab lists and uninstalls store-managed skills. The agent sees the same flow through the `skill_store_search` and `skill_store_install` tools: report first, confirm, then install.

## Plugin development

Scaffold a compiled plugin from the built-in template (default target `packages/experimental/<slug>`):

```bash
pnpm run nq:plugin:new my-plugin --name @nq-plugins/my-plugin
pnpm install
```

The template ships one configurable greeting tool, a schemastery config schema, a test harness, and a `cordis.patch.example.yml` mount example. Copy the example row into your profile's `cordis.patch.yml` overlay to mount it; develop with hot reload through `pnpm run dev:web`, which rebuilds the client bundle on source changes; run package tests with `pnpm exec vitest run packages/experimental/my-plugin/tests`. Debug through the web panel's tool call cards with raw inputs and outputs. Distribution: compiled plugins ship through a plugin-market index or a Git repository; skills (prompt-level capabilities) ship through the ClawHub skill store. See `examples/plugin-template/` for the template and full notes.

## Lanhu design context

`nq-lanhu` brings Lanhu design boards and requirement annotations into the agent context: PRD, module, and annotation reads. It mounts inert by default and activates only when a `LANHU_TOKEN` is configured (environment variable or the `token` field on the `nq-lanhu` loader row); without one, nothing else changes.

## Environment variables and profile templates

Non-secret profile templates live under `apps/cli/config/examples/profiles/`. Copy a template directory into `~/.dsh/profiles/` to start from a known composition, then edit its `cordis.patch.yml` override layer.

```bash
cp -r apps/cli/config/examples/profiles/nq-web ~/.dsh/profiles/nq-web
```

The override layer uses id-targeted rows: write only the fields you want to change, such as theme, memory retention, permission preset, or heartbeat time.

## Troubleshooting

- HTTP 401 from the model endpoint means no valid key; configure a valid key in Settings → Models.
- The computer-use bundle needs full Xcode, not only Command Line Tools; it stays optional until then.
- If the heartbeat does not arm, confirm the Web host exposes a session controller and check the schedule panel.
- Read the tail of `.nq/web.log`; the log is appended across restarts, so older errors may be stale.

## Data and privacy

Sessions, memory, deliverables, and caches live under `~/.dsh`. Credentials stay in the credential store and out of source, session text, memory, logs, and deliverables.

- Remove a profile by deleting its directory under `~/.dsh/profiles/`.
- Clear cost history from the cost-meter ledger.
- Back up `~/.dsh` before major upgrades.

## Packaging and upgrades

Nous·Quest ships as a source fork, so a release is a local build rather than an installer. Build from the repository root after `pnpm install`.

```bash
pnpm run build:lib
pnpm run build:web
```

- `build:lib` compiles the host and client libraries, including the desktop bundle.
- `build:web` produces the Web UI served by `dsh web`.
- `pnpm run build:desktop` additionally packages the desktop shell when a full toolchain is available.

For real desktop installers (unsigned, for your own machines), run one command per target from the repository root:

```bash
pnpm run package:desktop:mac:arm64:unsigned
pnpm run package:desktop:mac:x64:unsigned
```

Artifacts land in `apps/desktop/.desktop-build/targets/<target>/unsigned-artifacts/` as `nous-quest-<version>-mac-<arch>-unsigned.dmg`, and every run executes the committed smoke checks (launching the packaged dsh web, LibreOffice document-to-PDF conversion, and skill CLI discovery). The Windows x64 installer UI must compile on a Windows build host: push the fork to GitHub and run the `Package Desktop · Nous·Quest · Windows · x64 · Unsigned` workflow from Actions to get `NousQuest Setup.exe`, or run `pnpm run package:desktop:win:x64:unsigned` on a Windows machine (Node 24, pnpm, PowerShell 7, and Visual C++ Build Tools). First-launch notes for unsigned builds: on macOS right-click and choose Open, or clear the quarantine attribute with `xattr -dr com.apple.quarantine`; on Windows choose More info → Run anyway at the SmartScreen prompt.

Upgrades keep user data separate from code: sessions, memory, profiles, and ledgers live under `~/.dsh`, while the repository holds only source and build artifacts. Pull or merge upstream changes, reinstall dependencies, rebuild, and restart with `pnpm run nq:stop` followed by `pnpm run nq:web:bg`. Profile override layers are id-targeted, so upstream additions rarely conflict with your custom rows. The session format and persistence catalogs are gate-checked; a format change ships with a migration note in the upstream release notes.

## Backup and cleanup

Back up the whole `~/.dsh` directory while the server is stopped; it contains profiles, sessions, structured storages, and plugin state.

```bash
pnpm run nq:stop
tar -czf ~/dsh-backup.tar.gz -C ~ .dsh
```

- Sessions: JSONL transcripts under `~/.dsh/sessions/`, grouped by workspace; delete individual conversations from the UI.
- Memory: the `nq_memory` domain under `~/.dsh/storages/`; short-term records expire after the configured retention (default 14 days), long-term records persist until reviewed and deleted in the memory center.
- Schedules and ledgers: `schedule.json` and the cost-meter ledger under `~/.dsh/storages/`; remove tasks from the schedule panel and clear cost history from the ledger.
- Caches and logs: `.nq/` logs and build artifacts are regenerable; deleting them never removes user data.

Restore by stopping the server, replacing `~/.dsh` with the backup, and starting again. Deliverables stay in their workspace directories and are backed up with the workspace, not with `~/.dsh`.

## Continue

- [Configure models](./providers.md)
- [Session reminders](./schedule.md)
- [Memory MCP](./mcp-memory.md)
- [Plugin indexes](./plugin-market.md)
