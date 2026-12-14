# Long-session load baseline (read-only)

Ad-hoc diagnostic baseline for "opening a long Session is slow". It is not yet a budgeted `test:bench` gate: it runs on built workspace `lib/` entries plus two writer helpers from the jsonl package source, and prints raw numbers instead of asserting budgets.

## What it measures

One synthetic current-generation Session of `N` messages (one closed turn per two messages: user + assistant, plus a tool round trip every sixth turn) is written to a private `mkdtemp` root as concatenated Zstandard frames, then opened through the production persistence service.

Phases, each sampled `--repeats` times (median reported):

1. `list` - directory listing of the persistence root.
2. `stat` - snapshot revive of one Session header.
3. `open(read)` - `sessionPersistence.open(id, 'read')`.
4. `firstPage` - `handle.read(0, 400)`.
5. `fullRead` - `handle.read()` with no window.
6. `restore` - `ctx.sessions.prepare` plus `SessionPreparation.create`.
7. `projection` - `ctx.sessionProjections.hydrate`, the Host-side first-screen seed.
8. `decompress` / `parse` - attribution on the same bytes: frame scan + Zstd frame decode only, then `JSON.parse` of every line only.

Memory is reported as heap/RSS delta per phase and process peak RSS, and requires `--expose-gc`.

## Run

```sh
pnpm exec tsx --expose-gc benchmarks/long-session-load/long-session-load.baseline.ts 5000 20000
```

Sizes are message counts. Run each size in its own process for cold-process numbers. Nothing under `packages/` is imported for measurement beyond the writer helpers `toHeaderLine`, `eventLine`, `generationLogFilename`, and `compressZstdFrame`.
