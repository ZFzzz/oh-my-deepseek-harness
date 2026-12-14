/**
 * Capability pipeline tests with fake git, ocr, and check processes: target
 * freezing, evidence validation, verdicts, checks, staleness, typed failures,
 * cancellation, concurrency, retention, and durable reload.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CodeReviewCapability, type CodeReviewPolicy, type ReviewCheckConfig } from '../src/index.ts'
import { OcrCancelledError, OcrCliNotFoundError, OcrTimeoutError } from '../src/ocr.ts'
import { RunStore } from '../src/store.ts'
import type { ProcessResult } from '../src/target.ts'
import { deferred, fail, ocrRunner, ocrSuccess, ok, policy, processRunner, workspace } from './helpers.ts'

const stableDiff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-const a = 0\n+const a = 1\n'
const changedDiff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-const a = 0\n+const a = 2\n'
const source = 'const a = 1\nconst b = 2\n'
const confirmedComment = {
  path: 'a.ts',
  content: 'Missing null guard. 影响: The process crashes. 触发: a is null.',
  start_line: 1,
  end_line: 1,
  category: 'bug',
  severity: 'critical',
  existing_code: 'const a = 1',
}
const plausibleComment = { path: 'a.ts', content: 'Consider a guard.', start_line: 1, end_line: 1, category: 'maintainability', severity: 'low' }

/** Mutable Git facts one fake repository reports. */
interface GitState {
  head: string
  diff: string
  nameStatus: string
  porcelain: string
  failRevParse: boolean
}

/** One capability plus the fakes and temp directories it owns. */
interface Harness {
  readonly cap: CodeReviewCapability
  readonly dir: string
  readonly store: RunStore
  readonly state: GitState
  readonly process: { calls: { argv: readonly string[]; cwd: string }[] }
  readonly ocr: { calls: { argv: readonly string[]; cwd: string }[] }
}

let dirs: string[]

beforeEach(() => { dirs = [] })

afterEach(async () => {
  for (const dir of dirs) await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})

/** Build a capability over one fake repository and OCR backend. */
async function harness(options: {
  ocrRunner?: Parameters<typeof ocrRunner>[0]
  checks?: ReviewCheckConfig[]
  checkBehavior?: (argv: readonly string[]) => ProcessResult | Promise<ProcessResult>
  policyOverrides?: Partial<CodeReviewPolicy>
  store?: RunStore
  sourceReader?: (path: string) => string | undefined
  gitState?: Partial<GitState>
} = {}): Promise<Harness> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'nq-cap-')))
  dirs.push(dir)
  const state: GitState = { head: 'headsha', diff: stableDiff, nameStatus: 'M\ta.ts\n', porcelain: '', failRevParse: false, ...options.gitState }
  const fakeProcess = processRunner((argv) => {
    const key = argv.join(' ')
    if (argv[0] === 'git' && argv[1] === 'rev-parse') {
      if (state.failRevParse) return fail(128, 'fatal: not a git repository')
      if (argv[2] === 'HEAD') return ok(`${state.head}\n`)
      if (argv[2] === 'abc^') return ok('basesha\n')
      if (argv[2] === 'abc') return ok('headsha\n')
      return ok('refsha\n')
    }
    if (argv[0] === 'git' && argv[1] === 'diff' && key.startsWith('git diff --no-ext-diff')) return ok(state.diff)
    if (argv[0] === 'git' && argv[1] === 'diff' && key.startsWith('git diff --name-status')) return ok(state.nameStatus)
    if (argv[0] === 'git' && argv[1] === 'status') return ok(state.porcelain)
    return options.checkBehavior?.(argv) ?? ok('check output')
  })
  const fakeOcr = ocrRunner(options.ocrRunner ?? (async () => ocrSuccess([confirmedComment])))
  const store = options.store ?? new RunStore(join(dir, 'runs'))
  const cap = new CodeReviewCapability({
    ocr: fakeOcr.runner,
    process: fakeProcess.runner,
    sourceReader: async request => options.sourceReader?.(request.path) ?? (request.path === 'a.ts' ? source : undefined),
    listWorkspaces: () => [workspace(dir)],
    policy: policy(options.policyOverrides ?? {}, options.checks ?? []),
    store,
  })
  return { cap, dir, store, state, process: fakeProcess, ocr: fakeOcr }
}

/** Wait until one run leaves the running state. */
async function settled(cap: CodeReviewCapability, runId: string): Promise<void> {
  await vi.waitFor(() => {
    expect(cap.status({ runId }).run?.state).not.toBe('running')
  })
}

describe('pipeline', () => {
  it('freezes the target, confirms evidence, persists the report, and exports both formats', async () => {
    const h = await harness()
    const started = await h.cap.start({ workspacePath: h.dir })
    expect(started.ok).toBe(true)
    if (started.runId === undefined) throw new Error('start rejected')
    expect(h.cap.status({ runId: started.runId }).run).toMatchObject({ state: 'running', phase: 'resolving-target' })
    await settled(h.cap, started.runId)
    const run = h.cap.status({ runId: started.runId }).run
    expect(run?.state).toBe('succeeded')
    expect(run?.report).toMatchObject({ schemaVersion: 1, verdict: 'block' })
    expect(run?.report?.findings).toHaveLength(1)
    expect(run?.report?.findings[0]).toMatchObject({ path: 'a.ts', verification: 'confirmed', severity: 'blocker' })
    expect(run?.report?.checks).toEqual([])
    expect(run?.report?.gaps).toEqual([expect.objectContaining({ code: 'checks-not-run' })])
    expect(run?.report?.provenance).toMatchObject({ backend: 'ocr', model: 'chat', totalTokens: 12 })
    expect(run?.report?.target).toMatchObject({ source: 'local', repository: h.dir, baseCommit: 'headsha', headCommit: 'headsha' })
    expect(h.ocr.calls[0]?.argv).toEqual(['ocr', 'review', '--repo', h.dir, '--format', 'json', '--audience', 'agent', '--concurrency', '4', '--timeout', '10'])
    const summary = h.cap.runs().runs[0]
    expect(summary).toMatchObject({ verdict: 'block', findingCount: 1, stale: false })
    const markdown = await h.cap.report({ runId: started.runId, format: 'markdown' })
    expect(markdown.ok).toBe(true)
    expect(markdown.fileName).toBe(`code-review-${started.runId}.md`)
    expect(markdown.content).toContain('Missing null guard')
    const json = await h.cap.report({ runId: started.runId, format: 'json' })
    expect(JSON.parse(json.content ?? '{}')).toMatchObject({ verdict: 'block' })
  })

  it('records configured checks and lets a failed check require changes without confirmed findings', async () => {
    const h = await harness({
      ocrRunner: async () => ocrSuccess([plausibleComment]),
      checks: [{ name: 'unit', command: ['node', '-e', 'process.exit(1)'] }],
      checkBehavior: argv => argv[1] === '-e' ? fail(1, 'boom') : ok(),
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const report = h.cap.status({ runId: started.runId }).run?.report
    expect(report?.verdict).toBe('needs-changes')
    expect(report?.checks).toEqual([expect.objectContaining({ name: 'unit', status: 'failed', exitCode: 1 })])
    expect(report?.checks[0]?.outputSummary).toContain('boom')
    expect(report?.gaps.some(gap => gap.code === 'checks-not-run')).toBe(false)
  })

  it('reports no-confirmed-issue when a passing check finds nothing', async () => {
    const h = await harness({
      ocrRunner: async () => ocrSuccess([]),
      checks: [{ name: 'lint', command: ['node', '-e', 'ok'] }],
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const report = h.cap.status({ runId: started.runId }).run?.report
    expect(report?.verdict).toBe('no-confirmed-issue')
    expect(report?.checks).toEqual([expect.objectContaining({ name: 'lint', status: 'passed' })])
  })

  it('marks the report stale and insufficient when the target moves during review', async () => {
    // eslint-disable-next-line prefer-const -- the OCR callback closes over the harness assigned below.
    let h!: Harness
    h = await harness({
      ocrRunner: async () => {
        h.state.diff = changedDiff
        return ocrSuccess([confirmedComment])
      },
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const run = h.cap.status({ runId: started.runId }).run
    expect(run?.state).toBe('succeeded')
    expect(run?.stale).toBe(true)
    expect(run?.report?.verdict).toBe('insufficient-evidence')
    expect(run?.report?.findings).toHaveLength(1)
    expect(run?.report?.gaps).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'target-changed' })]))
  })

  it('reports checks-not-run and insufficient evidence for an empty change set with no checks', async () => {
    const h = await harness({
      ocrRunner: async () => ocrSuccess([]),
      gitState: { diff: '', nameStatus: '', porcelain: '' },
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const report = h.cap.status({ runId: started.runId }).run?.report
    expect(report?.target.changedFiles).toEqual([])
    expect(report?.verdict).toBe('insufficient-evidence')
  })
})

describe('start validation', () => {
  it('rejects URLs, conflicting selectors, and unknown workspaces', async () => {
    const h = await harness()
    expect(await h.cap.start({ workspacePath: h.dir, url: 'https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782' })).toEqual({ ok: false, code: 'provider-unavailable' })
    expect(await h.cap.start({ workspacePath: h.dir, url: 'https://code.example/pr/1' })).toEqual({ ok: false, code: 'invalid-target' })
    expect(await h.cap.start({ workspacePath: h.dir, commit: 'abc', from: 'main' })).toEqual({ ok: false, code: 'invalid-range' })
    expect(await h.cap.start({ workspacePath: h.dir, target: { kind: 'range', from: '' } })).toEqual({ ok: false, code: 'invalid-target' })
    expect(await h.cap.start({ workspacePath: join(h.dir, 'missing') })).toEqual({ ok: false, code: 'unknown-workspace' })
    expect(h.ocr.calls).toHaveLength(0)
  })

  it('maps legacy selectors onto local targets', async () => {
    const h = await harness()
    const started = await h.cap.start({ workspacePath: h.dir, commit: 'abc' })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    expect(h.ocr.calls[0]?.argv).toContain('--commit')
    expect(h.ocr.calls[0]?.argv[h.ocr.calls[0].argv.indexOf('--commit') + 1]).toBe('abc')
  })

  it('enforces one active run per workspace and the global cap', async () => {
    const gate = deferred<undefined>()
    const h = await harness({
      ocrRunner: async () => {
        await gate.promise
        return ocrSuccess([confirmedComment])
      },
      policyOverrides: { maxConcurrentReviews: 1 },
    })
    const first = await h.cap.start({ workspacePath: h.dir })
    expect(first.ok).toBe(true)
    expect(await h.cap.start({ workspacePath: h.dir })).toEqual({ ok: false, code: 'busy' })
    gate.resolve(undefined)
    if (first.runId !== undefined) await settled(h.cap, first.runId)
    expect((await h.cap.start({ workspacePath: h.dir })).ok).toBe(true)
  })
})

describe('failures and cancellation', () => {
  async function failureOf(ocr: Parameters<typeof ocrRunner>[0]): Promise<{ code?: string; message?: string; state?: string }> {
    const h = await harness({ ocrRunner: ocr })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const run = h.cap.status({ runId: started.runId }).run
    return {
      ...(run?.failure?.code === undefined ? {} : { code: run.failure.code }),
      ...(run?.failure?.message === undefined ? {} : { message: run.failure.message }),
      ...(run?.state === undefined ? {} : { state: run.state }),
    }
  }

  it('classifies OCR exit, output, missing CLI, timeout, and Git failures', async () => {
    expect(await failureOf(async () => ({ stdout: '', stderr: `noise${'x'.repeat(5000)}boom`, exitCode: 3, signal: null, stdoutLossy: false })))
      .toMatchObject({ code: 'exit-failure', state: 'failed' })
    expect((await failureOf(async () => ({ stdout: 'not json', stderr: '', exitCode: 0, signal: null, stdoutLossy: false }))).code).toBe('bad-output')
    expect((await failureOf(async () => { throw new OcrCliNotFoundError('ocr') })).code).toBe('cli-not-found')
    expect((await failureOf(async () => { throw new OcrTimeoutError(900000) })).code).toBe('timeout')
    const h = await harness({ gitState: { failRevParse: true } })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    expect(h.cap.status({ runId: started.runId }).run?.failure?.code).toBe('git-failure')
  })

  it('cancels a running review through the abort signal', async () => {
    const h = await harness({
      ocrRunner: signal => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { reject(new OcrCancelledError()) }, { once: true })
      }),
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    expect(h.cap.cancel({ runId: started.runId })).toEqual({ cancelled: true })
    await settled(h.cap, started.runId)
    expect(h.cap.status({ runId: started.runId }).run?.state).toBe('cancelled')
    expect(h.cap.cancel({ runId: started.runId })).toEqual({ cancelled: false })
  })

  it('aborts active runs and awaits settlement on dispose', async () => {
    const h = await harness({
      ocrRunner: signal => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { reject(new OcrCancelledError()) }, { once: true })
      }),
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await h.cap.dispose()
    expect(h.cap.status({ runId: started.runId }).run?.state).toBe('cancelled')
  })

  it('surfaces a report write failure as report-write-failed', async () => {
    const h = await harness()
    h.store.write = async () => { throw new Error('disk full') }
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const run = h.cap.status({ runId: started.runId }).run
    expect(run?.state).toBe('failed')
    expect(run?.failure).toMatchObject({ code: 'report-write-failed' })
    expect(run?.failure?.message).toContain('disk full')
  })
})

describe('history and retention', () => {
  it('reloads a retained report after a capability restart', async () => {
    const h = await harness()
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    await settled(h.cap, started.runId)
    const again = new CodeReviewCapability({
      ocr: ocrRunner(async () => ocrSuccess([])).runner,
      process: processRunner(() => ok()).runner,
      sourceReader: async () => source,
      listWorkspaces: () => [workspace(h.dir)],
      policy: policy(),
      store: h.store,
    })
    const loaded = again.status({ runId: started.runId })
    expect(loaded.run?.state).toBe('succeeded')
    expect(loaded.run?.report?.verdict).toBe('block')
    expect(again.runs().runs[0]).toMatchObject({ verdict: 'block', findingCount: 1 })
    expect((await again.report({ runId: started.runId, format: 'markdown' })).ok).toBe(true)
  })

  it('evicts the oldest finished runs beyond twenty', async () => {
    const h = await harness()
    const ids: string[] = []
    for (let index = 0; index < 21; index += 1) {
      const started = await h.cap.start({ workspacePath: h.dir })
      if (started.runId === undefined) throw new Error('start rejected')
      await settled(h.cap, started.runId)
      ids.push(started.runId)
    }
    expect(h.cap.runs().runs).toHaveLength(20)
    expect(h.cap.status({ runId: ids[0] ?? '' })).toEqual({ ok: false, code: 'not-found' })
    expect(h.cap.status({ runId: ids[20] ?? '' }).ok).toBe(true)
  })

  it('exports not-found and not-ready through the report method', async () => {
    const h = await harness({
      ocrRunner: signal => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => { reject(new OcrCancelledError()) }, { once: true })
      }),
    })
    const started = await h.cap.start({ workspacePath: h.dir })
    if (started.runId === undefined) throw new Error('start rejected')
    expect(await h.cap.report({ runId: started.runId, format: 'json' })).toEqual({ ok: false, code: 'not-ready' })
    expect(await h.cap.report({ runId: 'missing', format: 'json' })).toEqual({ ok: false, code: 'not-found' })
    h.cap.cancel({ runId: started.runId })
    await settled(h.cap, started.runId)
  })
})
