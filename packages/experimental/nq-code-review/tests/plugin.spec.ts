/**
 * Plugin mount tests: the fixed tool set, the capability service, the Host
 * Remote surface (including report export), session-cwd defaulting, and the
 * disabled inert mount. Git, OCR, sources, and the store are injected; no real
 * process runs.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { ToolRuntime } from '@deepseek-ai/dsh-tools'
import { TypertRegistry } from '@deepseek-ai/dsh-typert-registry'
import * as NqCodeReview from '../src/index.ts'
import { NqCodeReviewRemoteService } from '../src/index.ts'
import { fail, ocrSuccess, ok, processRunner } from './helpers.ts'

let dir: string
let workspacePath: string
let storeRoot: string

const diff = 'diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+new\n'
const source = 'new\n'

/** Fake git and check process routing for the plugin tests. */
function fakeProcess() {
  return processRunner((argv) => {
    const key = argv.join(' ')
    if (argv[1] === 'rev-parse') return ok(argv[2]?.endsWith('^') === true ? 'base\n' : 'head\n')
    if (argv[1] === 'diff' && key.startsWith('git diff --no-ext-diff')) return ok(diff)
    if (argv[1] === 'diff' && key.startsWith('git diff --name-status')) return ok('M\tsrc/a.ts\n')
    if (argv[1] === 'status') return ok('')
    return argv[0] === 'node' ? ok('check ok') : fail(1, 'unexpected')
  })
}

/** Boot the plugin with offline seams. */
async function boot(config: NqCodeReview.Config): Promise<Context> {
  const ctx = new Context()
  ctx.provide('workspaceRegistry', { list: () => [{ id: 'ws-1', path: workspacePath, title: 'demo' }] })
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(ToolRuntime)
  const options: NqCodeReview.Config = {
    processRunnerImpl: fakeProcess().runner,
    sourceReaderImpl: async request => request.path === 'src/a.ts' ? source : undefined,
    dataRoot: storeRoot,
  }
  await ctx.plugin(NqCodeReview, Object.assign(options, config))
  return ctx
}

/** Read the mounted Remote service. */
function remoteOf(ctx: Context): NqCodeReviewRemoteService {
  const remote = ctx.get('nqCodeReviewRemote') as NqCodeReviewRemoteService | undefined
  if (remote === undefined) throw new Error('nqCodeReviewRemote service is not registered')
  return remote
}

/** Wait until one run leaves the running state. */
async function settled(ctx: Context, runId: string): Promise<void> {
  await vi.waitFor(() => {
    expect(ctx.nqCodeReview.status({ runId }).run?.state).not.toBe('running')
  })
}

/** OCR outcome with one confirmed finding. */
function outcome() {
  return ocrSuccess([{
    path: 'src/a.ts',
    content: 'Missing null guard. 影响: crash. 触发: null input.',
    start_line: 1,
    end_line: 1,
    category: 'bug',
    severity: 'high',
    existing_code: 'new',
  }])
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'nq-code-review-plugin-')))
  workspacePath = dir
  storeRoot = join(dir, 'runs')
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
})

describe('plugin mount', () => {
  it('registers the capability, the fixed two-tool set, and the Remote', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    expect(ctx.nqCodeReview).toBeDefined()
    expect(ctx.tools.get('code_review_start')?.name).toBe('code_review_start')
    expect(ctx.tools.get('code_review_status')?.name).toBe('code_review_status')
    expect(remoteOf(ctx)).toBeInstanceOf(NqCodeReviewRemoteService)
    await ctx.fiber.dispose()
  })

  it('stays inert when disabled', async () => {
    const ctx = await boot({ enabled: false })
    expect(ctx.nqCodeReview).toBeUndefined()
    expect(ctx.tools.get('code_review_start')).toBeUndefined()
    expect(ctx.tools.get('code_review_status')).toBeUndefined()
    expect(ctx.get('nqCodeReviewRemote')).toBeUndefined()
    await ctx.fiber.dispose()
  })

  it('rejects out-of-bounds configuration and empty checks at load', async () => {
    await expect(boot({ timeoutMs: 10 })).rejects.toThrow()
    await expect(boot({ checks: [{ name: '', command: ['node'] }] })).rejects.toThrow(/non-empty name/)
    await expect(boot({ checks: [{ name: 'bad', command: [] }] })).rejects.toThrow(/non-empty command/)
  })
})

describe('model tools', () => {
  it('starts a commit review and reports verdict, findings, checks, and gaps through the status tool', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    const exec = { signal: new AbortController().signal } as never
    const start = ctx.tools.get('code_review_start')
    const status = ctx.tools.get('code_review_status')
    const started = await start?.execute({ workspacePath, commit: 'abc' }, exec) as { ok: boolean; runId?: string }
    expect(started.ok).toBe(true)
    await settled(ctx, started.runId ?? '')
    const read = await status?.execute({ runId: started.runId ?? '' }, exec) as {
      ok: boolean
      state: string
      verdict?: string
      summary?: string
      findings: { path: string; severity: string; verification: string }[]
      findingsOmitted: number
      checks: { name: string; status: string }[]
      gaps: { code: string }[]
      gapsOmitted: number
    }
    expect(read.ok).toBe(true)
    expect(read.state).toBe('succeeded')
    expect(read.verdict).toBe('needs-changes')
    expect(read.summary).toContain('Verdict: needs-changes')
    expect(read.findings).toHaveLength(1)
    expect(read.findings[0]).toMatchObject({ path: 'src/a.ts', severity: 'high', verification: 'confirmed' })
    expect(read.findingsOmitted).toBe(0)
    expect(read.checks).toEqual([])
    expect(read.gaps).toEqual([expect.objectContaining({ code: 'checks-not-run' })])
    expect(read.gapsOmitted).toBe(0)
    await ctx.fiber.dispose()
  })

  it('recognizes a CODING merge URL but reports the provider as unavailable', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    const start = ctx.tools.get('code_review_start')
    expect(await start?.execute({
      workspacePath,
      url: 'https://coding.example.com/p/demo-project/d/demo-client/git/merge/396782',
    }, { signal: new AbortController().signal } as never)).toEqual({ ok: false, code: 'provider-unavailable' })
    expect(await start?.execute({ workspacePath, url: 'https://code.example/pr/1' }, { signal: new AbortController().signal } as never))
      .toEqual({ ok: false, code: 'invalid-target' })
    await ctx.fiber.dispose()
  })

  it('defaults the workspace to the session cwd and rejects unregistered cwds', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    const start = ctx.tools.get('code_review_start')
    const registered = { signal: new AbortController().signal, agent: { session: { header: { cwd: workspacePath } } } } as never
    const started = await start?.execute({}, registered) as { ok: boolean; runId?: string }
    expect(started.ok).toBe(true)
    await settled(ctx, started.runId ?? '')
    const unregistered = { signal: new AbortController().signal, agent: { session: { header: { cwd: join(dir, 'nope') } } } } as never
    expect(await start?.execute({}, unregistered)).toEqual({ ok: false, code: 'unknown-workspace' })
    expect(await start?.execute({}, { signal: new AbortController().signal } as never)).toEqual({ ok: false, code: 'unknown-workspace' })
    await ctx.fiber.dispose()
  })

  it('reports unknown runs and renders bounded status text', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    const exec = { signal: new AbortController().signal } as never
    const start = ctx.tools.get('code_review_start')
    const status = ctx.tools.get('code_review_status')
    expect(await status?.execute({ runId: 'missing' }, exec)).toEqual({
      ok: false, code: 'not-found', findings: [], findingsOmitted: 0, checks: [], checksOmitted: 0, gaps: [], gapsOmitted: 0,
    })
    const started = await start?.execute({ workspacePath }, exec) as { runId?: string }
    await settled(ctx, started.runId ?? '')
    const read = await status?.execute({ runId: started.runId ?? '' }, exec)
    const rendered = status?.output.render({ runId: started.runId ?? '' }, read as never)
    expect(rendered?.[0]?.type).toBe('text')
    expect((rendered?.[0] as { text: string }).text).toContain('src/a.ts')
    await ctx.fiber.dispose()
  })
})

describe('Host Remote', () => {
  it('drives the run lifecycle and exports both report formats', async () => {
    const ctx = await boot({ runnerImpl: { run: async () => outcome() } })
    const remote = remoteOf(ctx)
    expect(await remote.workspaces()).toEqual({ workspaces: [{ id: 'ws-1', path: workspacePath, title: 'demo' }] })
    const started = await remote.start({ workspacePath, from: 'main', to: 'HEAD' })
    expect(started.ok).toBe(true)
    if (!started.ok || started.runId === undefined) return
    expect((await remote.status({ runId: started.runId })).run?.state).toBeDefined()
    await settled(ctx, started.runId)
    const done = await remote.status({ runId: started.runId })
    expect(done.run?.state).toBe('succeeded')
    expect(done.run?.report?.findings).toHaveLength(1)
    const runs = await remote.runs()
    expect(runs.runs).toHaveLength(1)
    expect(runs.runs[0]).toMatchObject({ workspaceTitle: 'demo', verdict: 'needs-changes', findingCount: 1 })
    const markdown = await remote.report({ runId: started.runId, format: 'markdown' })
    expect(markdown).toMatchObject({ ok: true, fileName: `code-review-${started.runId}.md` })
    expect(markdown.content).toContain('# Code review report')
    expect((await remote.report({ runId: started.runId, format: 'json' })).content).toContain('"schemaVersion": 1')
    expect(await remote.cancel({ runId: started.runId })).toEqual({ cancelled: false })
    expect(await remote.start({ workspacePath: '/not/registered' })).toEqual({ ok: false, code: 'unknown-workspace' })
    expect(await remote.report({ runId: 'missing', format: 'json' })).toEqual({ ok: false, code: 'not-found' })
    await ctx.fiber.dispose()
  })
})
