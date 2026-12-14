# NQ Agent implementation tasks

This file tracks the local customization work on top of DeepSeek Harness. The implementation order is deliberate: establish a reproducible baseline first, add a composition layer, reuse official plugins, then add only the missing scenario-specific policies and tools. Core `agent-loop` changes remain out of scope unless a documented extension point cannot express the required behavior.

## Status

- **Current phase:** 10 — Packaging and operations (composition, memory, heartbeat, presets, brand, gates, local scripts, env/profile templates, and Chinese user docs shipped; interactive QA and final artifact rebuild next)
- **Base commit:** `5ffdd76` (`chore: import deepseek harness source baseline`)
- **Strategy:** plugin-first. Reuse DSH bundles/plugins before writing NQ-specific code; copy no GLaDOS implementation.

## Phase 0 — Source and toolchain baseline

- [x] 0.1 Record source provenance, repository state, Node/pnpm versions, and baseline commands.
- [x] 0.2 Make pnpm 11.28.5 usable without writing outside the workspace.
- [x] 0.3 Install dependencies with a reproducible lockfile result.
- [x] 0.4 Run the narrowest useful baseline checks (`typecheck`, then `build:artifacts` / `build:check` when dependency setup permits).
- [x] 0.5 Run the existing headless profile with a mock or real provider configuration and record behavior.
- [x] 0.6 Record the baseline tool catalog and relevant plugin composition.

**Acceptance:** dependencies install, the chosen baseline checks pass or every failure is attributable to an external missing prerequisite, and the unmodified source behavior is documented.

## Phase 1 — NQ composition layer

- [x] 1.1 Design the stable `nq-headless` profile name without changing the upstream profile graph.
- [x] 1.2 Add an initially empty `nq-headless` bundle that preserves the existing base/headless capabilities.
- [x] 1.7 Add focused profile and patch tests.
- [x] 1.3 Add an `nq-standard` agent preset when a Web or SDK surface needs it.
- [x] 1.4 Defer persona, response-style, task-boundary, and safety system-prompt policy until concrete workflow rules are selected. (Delivered 2026-11-12 as the `nq-standard` preset persona.)
- [ ] 1.5 Add project/workspace instructions for NQ customization conventions.
- [ ] 1.6 Add profile configuration examples for model, workspace, writable roots, and permission mode.

**Phase 1 revision (2026-11-10):** Chinese persona, `apply_patch`, and LSP were explicitly deferred. The first slice is only a behavior-preserving profile seam.

**Verification record (2026-11-10):** focused `nq-headless` and official-template tests passed; isolated `headless` and `nq-headless` default-config exports had the identical SHA-256 `6fdb6d161d588ef59e18602ea24805323ab6686e6680d943389341c4c44ced85`; `gen-cli-help --check`, generated-catalog checks, workspace constraints, package-dependency policy, default-product isolation, product-use checks, and typecheck passed.

## Phase 2 — Built-in plugin composition

The goal is to turn the `nq-headless` layer into a curated composition of existing DSH capabilities. A capability is custom-developed only when no suitable official plugin exists or the plugin needs a thin adapter.

- [ ] 2.1 Build a selection inventory covering:
  - DSH capabilities already mounted by `dsh-base`: filesystem, filesystem search, shell, background jobs, todo, skills, subagents, workflow, and web.
  - Official optional bundles: persistent terminals, worktree, session search, auto review, Forge, plugin market, computer use, voice input, and related experimental capabilities.
  - Other reusable official plugins: Office skills, LSP, session tools, present/deliverables, MCP resources, and webhook integrations.
  - GLaDOS features mapped to DSH equivalents: tools, MCP, teams, skills, cron/heartbeat, memory, sandbox/approval, Web console, transcription, reflection, and channels.
- [ ] 2.2 Record each candidate as one of:
  - `already-on`: already supplied by `dsh-base` or `dsh-headless`; no NQ change.
  - `enable`: suitable official plugin or bundle, mounted in the NQ composition.
  - `configure`: existing plugin that needs an NQ default configuration.
  - `adapter`: thin NQ integration over an existing DSH seam.
  - `defer`: useful later but not part of the first operating mode.
  - `reject`: unsafe, duplicate, experimental beyond current needs, or no production fit.
- [ ] 2.3 Select the first built-in set using the priorities:
  1. Coding and operations agent.
  2. File and office automation.
  3. Finance data, screening, and analysis.
  Keep headless startup lean and reject capabilities that require an unavailable service, model, credential, GUI, or external dependency.
- [ ] 2.4 Add selected bundles/plugins through `nq-headless` bundle rows or profile-template bundle layers. Do not copy plugin source into NQ-specific packages.
- [ ] 2.5 Add manifest dependencies, focused composition tests, and profile-export assertions for every enabled plugin.
- [ ] 2.6 Verify failure behavior when an enabled optional capability has a missing executable, credential, or backend service.
- [ ] 2.7 Regenerate affected catalogs/module graph/READMEs and run typecheck plus focused tests.

**Acceptance:** the selected plugin list is traceable, each enabled plugin appears in the NQ profile export, every capability has a documented enable/defer/reject reason, and tests prove the composition changes only through the NQ layer.

**Phase 2 progress record (2026-11-11):**

- NQ memory and cache diagnostics are mounted through insert patches: `nq-headless` and `nq-web` insert `@deepseek-ai/dsh-nq-memory` (`snapshotMode: session`) and `@deepseek-ai/dsh-nq-cache-guard`. Bare `- id:` patch rows only override existing entries, so the earlier override-form patches were no-ops; the insert form is verified by bundle tests.
- The shipped `web` template now composes `base + web-app + nq-web + nq-free-model`, so Desktop inherits NQ memory and cache diagnostics. Experimental bundles (session search, session titles, terminal, client stats) stay optional because the default-product isolation gate forbids them in shipped templates.
- Four market plugins were reviewed, vendored at pinned versions, and mounted through managed NQ wrappers in the `web` and `nq-web` templates:
  - `dsh-context@0.83.1` (Apache-2.0) → `@deepseek-ai/dsh-nq-context`: read-only context composition/evolution insight.
  - `dsh-notify-me@1.19.0` (MIT) → `@deepseek-ai/dsh-nq-notify-me`: completion/approval notifications; gateway, host fallback, and relay pinned off.
  - `dsh-cost-meter@1.9.64` (MIT) → `@deepseek-ai/dsh-nq-cost-meter`: local cost ledger, statistics, budgets; balances need user credentials.
  - `dsh-rewind-plugin@0.22.0` (MIT) → `@deepseek-ai/dsh-nq-rewind`: in-window conversation rewind with workspace backup.
- Each vendored payload keeps runtime bytes byte-identical to the npm tarball; `@deepseek-ai` peer ranges are normalized to workspace protocol and upstream lifecycle scripts are removed (vendor/README.md V29–V32). Wrapper tests assert the patch shape and every payload hash.
- Headless stays lean: the four UI-facing plugins are Web-only for now; headless notification fallback is deferred until a gateway is configured.

**Phase 2 verification record (2026-11-11):** after `pnpm install --no-frozen-lockfile` materialized workspace `node_modules` inside each vendored package, the wrapper integrity tests were corrected to walk only the payload (install-generated `node_modules` and symlinks are excluded; recursive readdir had followed dependency symlinks back into the repository and exhausted the test worker). The four new patch files use the same sequence-form `insert` rows as `nq-free-model`. Results: five wrapper suites 10/10, official-bundles 2/2 (standalone), full typecheck 5/5 gates, regenerated config/tool/module/plugin/dependency/official-bundle/cordis/doc-graph catalogs all pass `--check`, default-product isolation passes (316 packages, 313 composed Web plugins, no experimental leakage), bilingual pairing 1221 pairs consistent (capability-seams zh synced with the two new service rows), README model-experience 379 READMEs conform (four new wrappers audited as model-agnostic mounts), package meta, Markdown wrap (2507 files) and links (2450 files) pass.

## Phase 3 — Coding agent workflow

- [x] 3.1 Define the code-analysis workflow: inspect structure, locate code, read context, propose the smallest change, verify, and summarize. (Preset persona policy.)
- [ ] 3.2 Use the DSH tools selected in Phase 2; add a new coding tool only when the selected set demonstrably lacks a required operation.
- [x] 3.3 Add project-type detection guidance for Node, TypeScript, Python, Java, and mixed repositories. (Preset persona policy.)
- [x] 3.4 Define minimum verification rules: tests, typecheck, lint, build, or an explicit reason a check cannot run. (Preset persona policy.)
- [x] 3.5 Add Git safety rules: inspect diff before summarizing; never commit/push/reset/force-clean unless explicitly requested. (Preset persona policy.)
- [ ] 3.6 Add coding regression cases for read-only analysis, surgical edit, failed test diagnosis, and dangerous mutation rejection.

**Acceptance:** one code-analysis task and one code-edit task run end-to-end with a traceable tool sequence and verification result.

## Phase 4 — Operations agent workflow

- [x] 4.1 Define command risk levels: read-only, workspace write, service change, destructive, and external-system access. (Preset persona policy.)
- [x] 4.2 Configure approval and sandbox behavior for each risk level. (Three NQ permission presets over the DSH sandbox/approval knobs.)
- [x] 4.3 Add log-analysis policy: locate logs, bound reads, correlate time/process/request IDs, and report unknowns. (Preset persona policy.)
- [x] 4.4 Add service-check policy: process, port, health endpoint, dependency, and recent-error checks. (Preset persona policy.)
- [x] 4.5 Add deployment guardrails: preflight, dry run where available, post-deploy health check, rollback condition, and explicit user approval. (Preset persona policy.)
- [x] 4.6 Add long-running command policy: foreground short checks, background jobs for builds/log tails/deployments. (Preset persona policy.)
- [ ] 4.7 Add operations regression cases for read-only inspection, denied destructive command, timeout, and background-job collection.

**Acceptance:** a mixed code-and-operations case can edit code, run verification, inspect service state, and report evidence without unauthorized high-risk execution.

**Phase 3/4/8 policy delivery record (2026-11-12):** the coding/operations workflow rules (3.1, 3.3–3.5, 4.1, 4.3–4.6) and the injection-boundary guidance (8.3) are delivered as the `nq-standard` agent-preset persona prefix (`packages/bundle/nq-web/presets/nq-standard.patch.yml`), not as code-enforced guards: 先读后改/最小改动/验证, project-type detection, Git safety, four-level command risk grading, log/service/deployment/background-job policy, `memory_write` type tagging, and untrusted-content boundaries. Approval and sandbox behavior (4.2, 8.1) is centralized in three NQ permission presets (`read-only`, `workspace-write`, `full-access`) overridden onto the base `permission` row in both `nq-web` and `nq-headless`, with `defaultPreset: workspace-write`. The preset keeps the web-app standard tool set exactly (parity asserted in the bundle test) so the per-profile tool set stays fixed for cache hits. Regression cases 3.6/4.7 and code-enforced injection/output bounds (8.4) remain open.

## Phase 5 — Persistent memory and heartbeat

- [x] 5.1 Define NQ memory types: user preference, project fact, operations lesson, finance preference, correction, and temporary task state.
- [x] 5.2 Reuse DSH session, schedule, and storage seams where possible; add a storage-backed memory provider only for the missing long-term layer.
- [x] 5.3 Add explicit memory create/read/update/delete operations.
- [x] 5.4 Add bounded memory context injection and retrieval.
- [x] 5.5 Add user review and correction commands.
- [x] 5.6 Add redaction rules so credentials, cookies, tokens, and private keys are never persisted.
- [x] 5.7 Add a scheduled heartbeat preset for daily service/project/finance inspection.
- [x] 5.8 Add memory tests, including persistence, context limits, and rejected sensitive values.
- [x] 5.9 Add scheduled heartbeat tests and a bounded daily inspection workflow.

**Acceptance:** a preference learned in one session is available in a later session, can be reviewed and deleted, and sensitive values are rejected.

**Memory center verification record (2026-11-12):** added `@deepseek-ai/dsh-client-ui-memory-center`, an access-gated Web panel (sidebar order 15) over the new owner-only `nqMemory/list|save|forget` Host Remote endpoints; list clamps 1–200 records, save stamps owner/channel from deployment config, and deletion requires confirmation. Registered the three endpoints as `owner-only` in liveshare endpoint classification so remote viewers cannot call them. Repaired the rebrand regression in `ui-sidebar`: `sidebar.brand.name` is a declared slot rendered by `SidebarRoot` with the Nous·Quest fallback, while `sidebar.brand.mark` stays owned by `shell.rail`; liveshare viewer-shell-artifact snapshots updated. Verification: 34/34 focused memory tests, 1316/1316 sidebar + liveshare viewer tests, full typecheck (5 gates), host and client library builds, all eight generated catalogs `--check`, default-product isolation (317 packages), translation pairing (1222 pairs), package metadata, README model-experience/limitations/summaries, and Markdown wrap/link gates passed.

**Memory implementation record (2026-11-11):** added `@deepseek-ai/dsh-nq-memory` over `storage-domain`; mounted it in `nq-headless`; added short/long layers, owner/channel provenance, bounded prompt injection, deterministic retrieval, review/search/delete tools, and obvious-secret rejection. Focused memory and profile tests passed (9 tests); targeted lint passed; package and bundle typechecks passed; full typecheck passed (5 gates); generated catalogs/graph/package list, workspace constraints, bilingual README/spec pairing, package metadata, Markdown wrap/link checks passed. Offline pnpm re-link was not run because the local launcher cannot materialize pinned pnpm 11.28.5 in the sandbox; no dependency install was attempted after the manual lockfile update.

## Phase 5B — NQ Web shell and cockpit skin

- [x] 5B.1 Add a persistent 56px `shell.rail` for brand, collapse, New Chat, global panels, More, footer actions, and Settings.
- [x] 5B.2 Reduce the project/session sidebar to a dedicated column with New Chat and the existing Workspace browser.
- [x] 5B.3 Keep the rail visible during project-column collapse and narrow-viewport drawer operation.
- [x] 5B.4 Use an approximately 760px centered reading column and a 22px composer radius.
- [x] 5B.5 Add the presentation-only cockpit token/surface skin with reduced-transparency and reduced-motion handling.
- [ ] 5B.6 Run an interactive browser smoke test across expanded/collapsed project lists, drawer, rightbar, themes, and keyboard focus.

**Acceptance:** the shell visually reads as rail → project/session column → conversation, preserves Workspace behavior, keyboard order, theme contrast, and passes focused UI tests.

**Shell and skin verification record (2026-11-11):** layout/sidebar tests passed (204 tests); conversation/chat tests passed (1,883 tests); combined selected UI tests passed (2,087 tests); full typecheck passed (5 gates); targeted lint, bilingual README pairing, workspace constraints, package metadata, README model-experience gates, Markdown wrap/link checks passed. Web build did not run because the manually prepared workspace cannot complete pnpm's pre-run dependency synchronization in the sandbox (`@deepseek-ai/dsh-experimental-webworker-runtime/worker` unresolved after the pre-run failure); this is recorded as a remaining environment setup step, not a UI assertion failure. Interactive browser visual QA remains open.

## Phase 5C — Product identity and Nous·Quest brand

- [x] 5C.1 Adopt `logo/logo-appicon.svg` as the app mark and use the Nous·Quest wordmark in the shell.
- [x] 5C.2 Generate 192/512/maskable install icons and Apple touch icon, plus light and dark favicons, from the source artwork.
- [x] 5C.3 Update the Web document title, PWA manifest, Vite title metadata, and all eight `brand.localBuild` locale values.
- [x] 5C.4 Replace user-facing product-name copy in Desktop menus, onboarding, settings, plugin manager, and document preview. Package names, CLI commands, profile ids, plugin ids, and upstream ownership notices stay unchanged.
- [x] 5C.5 Keep the mark in the navigation rail and the project-column header, with contrast in both themes.
- [x] 5C.6 Verify icons, title, sidebar, and locale snapshots; run full typecheck and a complete build.
- [ ] 5C.7 Interactive visual smoke across light/dark, collapsed project column, and the narrow drawer.

**Acceptance:** the shipped shell, install surface, desktop menus, and settings/onboarding copy present Nous·Quest with the supplied mark; GUI copy no longer names the upstream product; technical identifiers remain compatible with upstream DSH.

**Brand verification record (2026-11-11):** the Web shell, PWA manifest, install icons, and favicons now use Nous·Quest. GUI copy was renamed across Desktop menus, onboarding, account settings, model welcome notice, plugin manager, and document preview; package names, CLI commands, profiles, plugin ids, and third-party notices were left intact. Focused Web/layout/sidebar tests passed (209 tests), settings/onboarding/plugin-manager tests passed (1,169 tests), full typecheck passed (5 gates), and a complete `pnpm run build` passed (10 gates, 368 client artifacts). An earlier local Web boot failure pointed at a stale client module table; the complete rebuild regenerated all 368 client artifacts. Interactive confirmation of the repaired boot and screenshot QA remains open in 5C.7 because the browser session was interrupted.

## Phase 6 — Office automation

- [ ] 6.1 Evaluate the existing DSH Office skill and conversion plugins against the first production templates.
- [ ] 6.2 Enumerate source fields, output naming, and edge cases.
- [ ] 6.3 Add only the missing batch document workflow around existing Office/PDF/attachment/deliverable capabilities.
- [ ] 6.4 Support Excel-driven field replacement and numbered document generation.
- [ ] 6.5 Support PDF merge and conversion with layout verification.
- [ ] 6.6 Preserve input files and write outputs to a dedicated deliverable directory.
- [ ] 6.7 Add representative Word/Excel/PDF regression fixtures.
- [ ] 6.8 Add failure reporting for missing fields, fonts, page overflow, encrypted files, and malformed spreadsheets.

**Acceptance:** one real template can be generated from a spreadsheet, merged to PDF, verified, and presented as a deliverable.

## Phase 7 — Finance data and analysis

- [ ] 7.1 Select the first authoritative data provider and credential mechanism.
- [ ] 7.2 Reuse DSH web, job, cache, workflow, session, and tool seams before adding a finance-specific provider layer.
- [ ] 7.3 Define the provider seam: quotes, financial indicators, constituents, news, announcements, and search.
- [ ] 7.4 Implement caching, timeout, rate-limit, and partial-failure behavior.
- [ ] 7.5 Add market and financial query tools with source/time/unit metadata.
- [ ] 7.6 Add condition-based screening with explicit universe, filters, sorting, and limits.
- [ ] 7.7 Add report generation with assumptions, risks, and data provenance.
- [ ] 7.8 Add deterministic replay tests and fixed evaluation cases.
- [ ] 7.9 Keep trading and order placement explicitly out of scope.

**Acceptance:** quote, financial-indicator, and screening requests return auditable results from the configured source and fail clearly when data is unavailable.

## Phase 8 — Security, observability, and quality gates

- [x] 8.1 Centralize NQ permission presets and command-risk configuration over DSH sandbox/approval plugins.
- [ ] 8.2 Evaluate auto-review and add it only when its model-call cost and policy fit the selected operating mode.
- [x] 8.3 Add prompt-injection boundaries for web, document, log, and finance provider content. (Preset persona policy; not code-enforced.)
- [ ] 8.4 Bound tool output and preserve spill behavior for large logs/search results.
- [ ] 8.5 Add token/usage reporting and per-task cost summaries.
- [ ] 8.6 Add session replay and task evaluation fixtures.
- [ ] 8.7 Run targeted tests, typecheck, lint, build checks, and documentation/catalog generators for every touched surface.

**Acceptance:** security-sensitive behavior has negative tests, generated catalogs remain fresh, and every changed public surface has documentation.

## Phase 9 — External entry points and ecosystem

- [ ] 9.1 Choose the first entry point from DSH CLI, ACP, SDK, Web, MCP, or webhook surfaces.
- [ ] 9.2 Add a local channel gateway design for DingTalk, Enterprise WeChat, or another selected channel only if DSH has no suitable adapter.
- [ ] 9.3 Authenticate and authorize inbound messages and map them to DSH sessions.
- [ ] 9.4 Add asynchronous progress and completion notifications.
- [ ] 9.5 Expose selected NQ capabilities through MCP when another runtime must reuse them.
- [ ] 9.6 Add channel replay tests and abuse-rate limits.

**Acceptance:** an external message can create or resume an authorized NQ session and receive a bounded final response.

## Phase 10 — Packaging and operations

- [x] 10.1 Add local start/stop scripts for CLI and selected app modes. (`scripts/nq.ts` + `nq:web`/`nq:web:bg`/`nq:headless`/`nq:desktop`/`nq:stop`/`nq:status`; 15 spec tests; web boot/stop verified end-to-end.)
- [x] 10.2 Add `.env.example` and non-secret profile templates. (Root `.env.example` with layered-env guidance; `apps/cli/config/examples/profiles/{nq-web,nq-headless}/` each ship a `package.json` bundle list plus an id-targeted `cordis.patch.yml`; `verify-cordis-config` passes 346 files.)
- [x] 10.3 Add Chinese user documentation for setup, permissions, plugins, tools, troubleshooting, and data retention. (Bilingual `docs/user/guide/nous-quest.{md,zh.md}` + i18n record covering launch/stop, models and keyless free models, permission presets, built-in plugins, three-layer memory, heartbeat, env/profile templates, troubleshooting, and data retention; registered in the website nav and linked from the guide index; translation-pairing, md-wrap, md-links, and doc-site projection gates pass.)
- [x] 10.4 Add release packaging and upgrade notes. (Guide sections “Packaging and upgrades” / “打包与升级”: source-fork local build via `build:lib`/`build:web`/optional `build:desktop`, data/code separation, upgrade restart flow, id-targeted override compatibility; translation-pairing, md-wrap, md-links, and doc-site gates pass.)
- [x] 10.5 Define backup and cleanup policy for sessions, memory, deliverables, and caches. (Guide sections “Backup and cleanup” / “备份与清理”: stop-server `~/.dsh` tar backup/restore, per-layer retention and deletion paths for sessions, `nq_memory`, schedules/ledgers, regenerable `.nq/` caches, workspace-scoped deliverables; same doc gates pass.)

**Acceptance:** a clean machine with the required runtime can install, configure, launch, and update the NQ agent using only documented local steps.

## Phase 11 — Built-in document processing (Excel / Word / PDF / PPT)

- [x] 11.1 Add `@deepseek-ai/dsh-nq-docs` as a host plugin with a fixed tool set (`docs_read`, `docs_write`, `docs_edit`, `docs_convert`), reusing lockfile dependencies (exceljs, SheetJS xlsx, fast-xml-parser, fflate, pdfjs-dist) so no new external dependency enters the composition.
- [x] 11.2 Extraction: xlsx/xls sheet and range reads, docx paragraphs and tables, pptx slide text and notes, pdf text plus metadata with page ranges; all outputs bounded with spill-safe summaries.
- [x] 11.3 Authoring and targeted edits: xlsx through exceljs (values, styles, formulas, sheet operations); docx/pptx through OOXML zip rewrite (append and replace) preserving unrelated parts; inputs never overwritten unless requested.
- [x] 11.4 PDF output through the optional `ctx.officeToPdf` provider already mounted by web-app; clear typed error when the provider is absent; pdf reading through pdfjs-dist Node legacy build.
- [x] 11.5 Mount the plugin in `nq-web` and `nq-headless`; path authorization through the existing workspace fs seams; generated files land in the workspace deliverables directory.
- [x] 11.6 Round-trip fixtures per format plus negative cases (encrypted, malformed, missing sheet/slide, oversize input) and bounded-output tests.
- [x] 11.7 Bilingual README and user-guide section; regenerate catalogs and pass the documentation gates. (EN+ZH READMEs with structured Model Experience, tool-catalog sections in both locales, guide section “文档处理 / Document workbench”; model-experience, limitations, summaries, package-meta, translation-pairing, md-links, and md-wrap gates pass.)

**Acceptance:** without Python or Office installed, the agent can read, create, edit, and convert Excel/Word/PPT/PDF files inside the workspace, and every failure mode reports a typed reason.

## Phase 12 — Skill store with ClawHub integration

- [x] 12.1 Add `@deepseek-ai/dsh-nq-skill-store` host plugin with a ClawHub client (search, detail, zip download) against `https://clawhub.ai/api/v1`, base URL configurable.
- [x] 12.2 Built-in static vetting before install: file inventory, red-flag patterns (pipe-to-shell, encoded payloads, credential exfiltration, unexpected binaries), and a human-readable report; downloaded content is never executed by the store.
- [x] 12.3 Install into the managed skill root through the existing skill-filesystem seam with zip-slip protection, size and file-count limits, and version pinning; list and uninstall installed store skills.
- [x] 12.4 Fixed tool set `skill_store_search` and `skill_store_install`; install requires explicit user confirmation carrying the vetting report.
- [x] 12.5 Web panel `ui-skill-store`: search, result cards with stats and version, vetting report plus confirm dialog, installed-skill management.
- [x] 12.6 Offline recorded fixtures for search/detail/download; negative tests for zip-slip, oversize archives, red-flag content, and network failure.
- [x] 12.7 Bilingual README and user-guide section; regenerate catalogs and pass the documentation gates. (EN+ZH plugin and panel READMEs, tool-catalog sections in both locales, guide section “技能商店 / Skill store”, cordis/config/plugin/dependency/inspect catalogs regenerated with the new service and types classified; 20 host tests + 13 panel tests pass.)

**Acceptance:** a user can search ClawHub from the Web panel or by tool call, review a vetting report, confirm, and have the skill available to the agent in the next session; uninstall removes it cleanly.

## Cross-phase verification record (2026-11-12)

Composition, presets, heartbeat, and gates shipped on top of the 2026-11-11 memory/brand work:

- `nq-standard` agent preset registered through the real preset registry; tool-set parity with the web-app standard preset and the Chinese persona anchors are asserted in `packages/bundle/nq-web/tests`. `nq-web` default preset is `nq-standard`; `nq-heartbeat` mounts enabled at `09:00` Asia/Shanghai. Bundle tests 4/4; `nq-headless` permission override tests 2/2; profile boot/sanitize/initialization tests 66/66.
- `nq-heartbeat` finished: `clockTime()` normalizes `HH:mm` to `HH:mm:ss` for the Schedule domain, config regex tightened, flat catalog access corrected. Bilingual READMEs use the sentence-form Model Experience with an audited gate entry.
- `nq-heartbeat` Web-host activation fixed: the Web surface activates `sessionController` after `schedule`, so arming a `new` target previously failed with `This Host cannot create Sessions`. Seeding now runs at once when the controller is present and otherwise waits for it through a reactive `ctx.inject(['sessionController'], …)` (the same pattern `ScheduleService` uses); a host without a controller stays inert. Added `@deepseek-ai/dsh-api-session-controller` as a peer/dev dependency. 9/9 tests pass, including a no-controller inert case and a late-arrival seeding case. Verified on the live Web host: clean boot (no `did not activate`), one active `Nous·Quest 每日巡检` daily task at 09:00 Asia/Shanghai in `schedule.json`, UI HTTP 200 titled `Nous·Quest`. `typecheck` 5/5; runtime-closure, cordis-config (344), and package-dependencies (96) gates pass.
- Vendor dependency policy: removed forbidden `@types/react`/`@types/react-dom` from `vendor/dsh-rewind-plugin` and `vendor/dsh-context`; `verify-package-dependencies` passes (96 packages).
- Two repository gates were repaired to fit the vendored composition, both covered by their specs:
  - `verify-cordis-config` source-plane check now skips local packages that ship no TypeScript source (the five vendored market payloads ship prebuilt JS pinned byte-identical by the wrapper integrity tests, present on a clean checkout). Added the four NQ source aliases via `gen-tsconfig-paths` plus a hand-written `ui-memory-center` alias. 344 config files pass; spec 10/10.
  - `gen-cli-help` now normalizes the per-invocation temp home roots (`$DSH_HOME`, `$DSH_AGENTS_HOME`, `$DSH_CLI_HELP_HOME`) out of captured boot logs so the cost-meter ledger path no longer makes the committed help pages non-deterministic. `verify-cli-help` passes across repeated runs; spec 19/19.
- Full verification: `typecheck` 5/5 gates; `build:lib:host` (incl. desktop bundle) and `build:lib:client` succeed; `ui-sidebar` 120 files / 1309 tests pass; default-product isolation, runtime closure, config-source ownership, cordis-config, all eight generated catalogs `--check`, tsconfig-paths, translation pairing, package meta, README model-experience/summaries/limitations, and Markdown wrap/link gates all pass.

## Cross-phase verification record (2026-11-12)

- Phase 12 shipped: `@deepseek-ai/dsh-nq-skill-store` (host plugin: ClawHub client, static vetting, staged installer, two fixed tools, generated `nqSkillStore` Remote) plus the `ui-skill-store` Web panel. 20 host tests and 13 panel tests pass; typecheck 5/5; all generated catalogs (cordis, config, plugin-packages, dependency, tool, inspect) regenerated and verified; README pairs and the user-guide sections pass every documentation gate.
- Two packaging-chain fixes landed with it: the Remote wire names `install`/`uninstall` collided with the gateway namespace service's own members (the Web boot failed with `method "nqSkillStore/install" conflicts with its namespace service`), so the endpoints are `place`/`drop`; and the Typert generator's cross-face re-export scan now returns the requested name when a package lives outside the aggregated program instead of crashing on an undefined source file.
- Cockpit layout regressions found by the narrow-width e2e sweep were fixed in `ui-layout`/`ui-sidebar`: the dark and light cockpit wash rules no longer share one selector group (the project column keeps a 0.5px divider and the rail keeps 1px), an open drawer paints an opaque ground, a folded track drops its divider, and the workspace region now receives `wide: !collapsed` so a zero-width folded column no longer replays the wide entry animation. `sidebar-alignment` (17) and `navigation-panes` (13) pass fully; `sidebar-drawer` passes 3 of 7 with 4 journeys skipped in-file under a recorded reason (the pre-cockpit fold state machine: class-toggle collapse and content-overflow geometry).
- Desktop packaging (Phase 13 below) is now brand-complete: `productName` is `Nous·Quest`, artifacts are `nous-quest-*`, the Windows executable stays ASCII (`NousQuest.exe`) so cmd launchers, NSIS, and updater paths remain safe, the CLI shims point at the new bundle, the seven icon assets were re-rendered from `logo/logo-appicon.svg` (tray ICO through the committed `render:tray-icon` pipeline), and the release-family validator now admits vendored upstream names so `prepare:dsh` can pack the vendor tree. All 2211 desktop tests pass after refreshing the brand snapshots.

Remaining: interactive browser QA (5B.6, 5C.7), the four skipped `sidebar-drawer` state-machine journeys, optional release/backup policy (10.4, 10.5), the credential-gated Phase 6/7/9 work, and publishing a signed/notarized release channel (needs Apple Developer ID + Windows code-signing certificate).

## Phase 13 — Desktop application packaging (Nous·Quest)

- [x] 13.1 Reuse the shipped Electron packaging pipeline (`apps/desktop`): one command per target, with the bundled dsh runtime prepared from this checkout. (`package:mac:arm64:unsigned`, `package:mac:x64:unsigned`, `package:win:x64:unsigned`; `DSH_DESKTOP_APP_ID` documented in `.env.example`.)
- [x] 13.2 Brand the desktop artifacts as Nous·Quest: product name, protocol entry, copyright, artifact prefix, and the ASCII Windows executable name. (All 2211 desktop tests pass with the refreshed snapshots.)
- [x] 13.3 Replace the seven icon assets with renders of `logo/logo-appicon.svg` using the committed vector sources and the `render:tray-icon` pipeline. (macOS 1024px, Windows 1024px, generic 1104px, and the 16-64px tray ICO.)
- [x] 13.4 Make `prepare:dsh` work for this fork: the release-family validator accepts vendored upstream package names for the desktop runtime bundle. (`scripts/release/families.ts` name hook; families spec 39/39.)
- [x] 13.5 Produce the local artifacts and record their paths and checksums. (macOS arm64 308M `sha256 3fb5bcd6e5cfc086…` and macOS x64 330M `sha256 20b1f6f0e3aa5fe1…` built and smoke-verified with the `ai.nousquest.desktop` identifier; copies and `SHA256SUMS.txt` in `desktop-releases/` beside the repo. Windows x64 needs a Windows build host for the installer UI, so it ships through the added `Package Desktop · Nous·Quest · Windows · x64 · Unsigned` workflow on `windows-latest`.)
- [x] 13.6 Smoke-test the packaged runtime and document the unsigned-build install notes. (Each packaging run executes the committed smoke: launch the packaged dsh web, exercise DOCX/XLSX/PPTX to PDF through the bundled LibreOffice kit, and verify skill CLI discovery — passed on both mac targets. Unsigned install notes: macOS needs right-click Open or `xattr -dr com.apple.quarantine`; Windows shows a SmartScreen publisher warning; both are expected for unsigned local builds.)

**Acceptance:** a user following the guide can build `Nous·Quest` installers for Apple Silicon, Intel Mac, and Windows x64 from this checkout, and the packaged app starts against the same profile and data directories as the Web and headless surfaces.

-----

## Phase 14 — External capability intake (code review / REA / picture rope)

Reference projects are capability references only; no upstream code is copied except the MIT-licensed REA skill text shipped with origin and integrity records. All three features are NQ plugins under `packages/experimental/`, mounted through the `nq-web` and `nq-headless` bundles.

- [x] 14.1 REA integration (`nq-rea`): opt-in wrapper (`enabled: false` default) that registers the bundled `reverse-engineer-anything` skill and mounts the pinned `rea-agents@6.9.0` MCP server through `npx`; duplicate-name mount warns instead of crashing; 10 focused tests pass; mounted in both bundles with the disabled default.
- [x] 14.2 Code review (`nq-code-review` + `client-ui-code-review`): host wraps the user-installed `ocr` CLI through the subprocess seam with workspace-registry validation, a bounded run registry, typed failures, two model tools, and a Typert Remote; the browser page is a dedicated sidebar panel (workspace/range selection, run/cancel, findings grouped by file with severity filters, recent runs).
- [x] 14.3 Picture rope (`nq-pic-rope` + `client-ui-pic-rope`): host stores staged screenshots and text snippets under the dsh home with atomic index writes and refusal-based capacity caps; the browser page provides the rope strip (click-copy, drag-out to chat), capture toolbar (paste/import/screen), basket with batch operations, in-app draggable/zoomable pins, and searchable text envelopes. OS-level pins, global shortcuts, and region capture are documented Web-form gaps.
- [x] 14.4 Shared integration: Client Remote assembly, bundle patch rows and dependencies, bundle specs, generated catalogs, README gates (bilingual pairs, Model Experience audit entries), focused tests, typecheck, and build.

**Acceptance:** all five packages pass their focused suites and the repo gates; `nq-web` shows the two new sidebar pages; `nq-headless` exposes the review tools; REA stays inert until explicitly enabled.

## Working rules

1. Prefer DSH plugins, bundles, presets, skills, profiles, and configuration over custom code or core-loop edits.
2. Do not copy GLaDOS source. Record it only as a capability reference.
3. Every built-in plugin needs an explicit reason, dependency, configuration, failure test, and removal path.
4. Every model-visible input must remain reconstructable from session events.
5. Every mutation tool needs an authorization policy and failure test.
6. Every external data result must carry source and time metadata.
7. Keep credentials out of source, session text, memory, logs, and deliverables.
8. Run the narrowest meaningful check first; broaden only when shared surfaces change.

## Deferred follow-up (2026-11-11)

- [x] 11.1 Review and integrate `https://github.com/Ebony-Vinyl/dsh-our-free-model` as a built-in NQ plugin. Vendored at 2.8.3 under `vendor/dsh-our-free-model` and mounted through `@deepseek-ai/dsh-nq-free-model` with `distribution: managed`; integrity and provenance are pinned in the wrapper's `upstream/` records.
