# NQ Agent source baseline

Recorded on 2026-11-10 in Asia/Shanghai.

## Source

- Source directory: `deepseek-harness-master`, downloaded as source by the user.
- Imported baseline commit: `5ffdd760` (`chore: import deepseek harness source baseline`).
- Root package: `@deepseek-ai/dsh-root` `0.2.2-rc.1`.
- Local tracking repository initialized inside the source directory before customization.
- Task-plan commit at recording time: `ed1d6128`.

## Toolchain

- Node.js: `v24.19.0` (repository requires `>=24.9.0`).
- pnpm: `11.28.5`, provided by Corepack.
- Java: OpenJDK `17.0.18` (not required by the DSH TypeScript baseline).
- Git: `2.39.5`.

The system pnpm launcher is 10.4.1 and attempts to manage the repository's pinned pnpm version by writing under the user's Library directory. The sandbox-safe invocation is:

```sh
COREPACK_HOME=/private/tmp/dsh-corepack \
PNPM_HOME=/private/tmp/dsh-pnpm-home \
corepack pnpm --version
```

## Dependency baseline

Installed with:

```sh
COREPACK_HOME=/private/tmp/dsh-corepack \
PNPM_HOME=/private/tmp/dsh-pnpm-home \
corepack pnpm install --frozen-lockfile
```

Results:

- 1,434 packages added.
- Lockfile supply-chain policy passed for 1,755 entries.
- No tracked source or lockfile changes were introduced by installation.
- Native/postinstall steps for esbuild, lefthook, koffi, node-pty, and the subprocess helper completed.

## Checks

### Repository typecheck

Command:

```sh
COREPACK_HOME=/private/tmp/dsh-corepack \
PNPM_HOME=/private/tmp/dsh-pnpm-home \
corepack pnpm run typecheck
```

Result: **pass** — 5 passed, 0 failed, 0 skipped in 87.91 seconds.

The first sandboxed attempt failed before TypeScript ran because `tsx` could not listen on its local IPC pipe (`listen EPERM`). The unchanged command passed when run outside the sandbox. This is a host sandbox limitation, not a source defect.

### Headless runner tests

Command:

```sh
COREPACK_HOME=/private/tmp/dsh-corepack \
PNPM_HOME=/private/tmp/dsh-pnpm-home \
corepack pnpm exec vitest run \
  packages/bundle/headless/tests/headless.spec.ts \
  packages/bundle/headless/tests/startup.spec.ts
```

Result: **pass** — 2 test files, 95 tests passed.

### Default headless composition

Command:

```sh
rm -rf /private/tmp/nq-dsh-home
mkdir -p /private/tmp/nq-dsh-home
COREPACK_HOME=/private/tmp/dsh-corepack \
PNPM_HOME=/private/tmp/dsh-pnpm-home \
DSH_HOME=/private/tmp/nq-dsh-home \
corepack pnpm dsh --profile headless --dump-default-config
```

Result: **pass**. The isolated profile initialized from `@deepseek-ai/dsh-base` plus `@deepseek-ai/dsh-headless`.

Important default behavior:

- Default provider/model: `deepseek-official` / `deepseek-flash`.
- Default sandbox mode: `workspace-write`.
- Default approval policy: `ask` unless danger-full-access selects `never`.
- Session persistence and query services are mounted.
- Headless disables HMR, credentials store, authorization, and DeepSeek account platform rows.

Baseline model-visible capability rows include:

- `tool-working-directory`
- `tool-bash` on non-Windows / `tool-pwsh` on Windows
- `tool-jobs`
- `tool-fs`
- `tool-fs-search`
- `tool-skill`
- `plan-mode`
- `tool-agent-team`
- `tool-subagent-control`
- `tool-subagent`
- `tool-subagent-fork`
- `tool-workflow`
- `tool-todo`
- `tool-goal`
- `tool-web`
- `tools`
- `tool-executor-native`
- `tool-executor-ptc`
- `system-prompt`

The exported default configuration is retained at `/private/tmp/nq-headless-default-config.yml` for this working session. It is temporary and not source evidence; this file is the durable record.

## Baseline conclusions

- The downloaded source is buildable with the documented toolchain.
- Dependency installation and the repository typecheck are healthy.
- The headless profile initializes correctly in an isolated DSH home.
- Existing coding/operations primitives are already present; NQ work should compose them rather than replace the loop or tool pipeline.
