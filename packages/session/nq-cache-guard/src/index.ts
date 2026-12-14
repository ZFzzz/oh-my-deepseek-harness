/**
 * NQ prompt-prefix cache guard: per-session cache-hit accounting and
 * prefix-break attribution. Observes prompt assemblies and committed usage
 * events; never mutates the prompt, tools, or session log.
 * @module @deepseek-ai/dsh-nq-cache-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { addUsage, diffFingerprints, fingerprint, hasChange, hitRate, stepUsageOf, zeroUsage } from './fold.ts'
import type { CacheReport, CacheUsage, NqCacheGuardController, PrefixBreak, PromptEntry } from './types.ts'
import type { StepUsage } from './fold.ts'

export type * from './types.ts'
export { addUsage, diffFingerprints, fingerprint, hasChange, hitRate, promptTokens, stepUsageOf, usageBuckets, zeroUsage } from './fold.ts'

/** Validated plugin configuration. */
export interface Config {
  /** Maximum prefix breaks retained per session. */
  maxBreaks?: number
  /** Maximum sessions tracked before the oldest is evicted. */
  maxSessions?: number
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  maxBreaks: z.number().step(1).min(1).max(500).default(50),
  maxSessions: z.number().step(1).min(1).max(1_000).default(128),
}).default({})

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** NQ cache diagnostics; lifecycle-owned by this plugin. */
    nqCacheGuard: NqCacheGuardController
  }
}

/** Mutable per-session diagnostics. */
interface SessionState {
  prefixes: Map<string, string> | undefined
  breaks: PrefixBreak[]
  assemblies: number
  steps: number
  totals: CacheUsage
  measuredTotals: CacheUsage
  lastStep: StepUsage | null
  lastTurn: number | null
  cacheDrops: number
}

function emptyState(): SessionState {
  return {
    prefixes: undefined,
    breaks: [],
    assemblies: 0,
    steps: 0,
    totals: zeroUsage,
    measuredTotals: zeroUsage,
    lastStep: null,
    lastTurn: null,
    cacheDrops: 0,
  }
}

/** Capability implementation; all state is in-memory and bounded. */
class CacheGuard implements NqCacheGuardController {
  private readonly sessions = new Map<string, SessionState>()

  constructor(private readonly config: Required<Config>) {}

  /** Get or create one session state, refreshing LRU order and evicting the oldest beyond the bound. */
  private state(sessionId: string): SessionState {
    let state = this.sessions.get(sessionId)
    if (state !== undefined) {
      this.sessions.delete(sessionId)
      this.sessions.set(sessionId, state)
      return state
    }
    state = emptyState()
    this.sessions.set(sessionId, state)
    while (this.sessions.size > this.config.maxSessions) {
      const oldest = this.sessions.keys().next().value
      if (oldest === undefined) break
      this.sessions.delete(oldest)
    }
    return state
  }

  /** Fingerprint one assembly and record a break when contributions change. */
  observePrompt(sessionId: string, entries: readonly PromptEntry[]): void {
    const state = this.state(sessionId)
    state.assemblies += 1
    const next = fingerprint(entries)
    const previous = state.prefixes
    state.prefixes = next
    if (previous === undefined) return
    const diff = diffFingerprints(previous, next)
    if (!hasChange(diff)) return
    state.breaks.push({ at: Date.now(), turn: state.lastTurn, ...diff })
    while (state.breaks.length > this.config.maxBreaks) state.breaks.shift()
  }

  /** Fold one committed usage report into the session totals. */
  observeUsage(sessionId: string, step: StepUsage): void {
    const state = this.state(sessionId)
    const previous = state.lastStep
    // A warm prefix collapsing to zero reads on a substantial prompt is a
    // provider-side cache drop even when the local prefix text is unchanged.
    if (previous !== null
      && step.cacheReadsReported && previous.cacheReadsReported
      && previous.provider === step.provider && previous.model === step.model
      && previous.usage.cacheReadTokens > 0
      && step.usage.cacheReadTokens === 0
      && step.usage.uncachedInputTokens + step.usage.cacheWriteTokens >= 1_024) {
      state.cacheDrops += 1
    }
    state.steps += 1
    state.totals = addUsage(state.totals, step.usage)
    if (step.cacheReadsReported) state.measuredTotals = addUsage(state.measuredTotals, step.usage)
    state.lastStep = step
    state.lastTurn = step.turn
  }

  report(sessionId: string): CacheReport {
    const state = this.sessions.get(sessionId)
    if (state === undefined) {
      return {
        sessionId,
        assemblies: 0,
        prefixBreaks: 0,
        lastBreak: null,
        steps: 0,
        totals: zeroUsage,
        hitRate: null,
        lastStepHitRate: null,
        cacheDrops: 0,
      }
    }
    return {
      sessionId,
      assemblies: state.assemblies,
      prefixBreaks: state.breaks.length,
      lastBreak: state.breaks.at(-1) ?? null,
      steps: state.steps,
      totals: state.totals,
      hitRate: hitRate(state.measuredTotals),
      lastStepHitRate: state.lastStep?.cacheReadsReported === true ? hitRate(state.lastStep.usage) : null,
      cacheDrops: state.cacheDrops,
    }
  }

  reset(sessionId: string): void {
    this.sessions.delete(sessionId)
  }

  clear(): void {
    this.sessions.clear()
  }
}

/** Plugin identity consumed by the Cordis loader. */
export const name = 'nq-cache-guard'
/** Required shared-instance services. */
export const inject = ['tools', 'systemPrompt']

/** Render one percentage for tool output, or `n/a` without prompt input. */
function percent(value: number | null): string {
  return value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`
}

/**
 * Mount the cache guard. It observes assemblies and usage events, exposes a
 * read-only diagnostics service, and registers the `cache_report` tool. It
 * never rewrites prompt content, so mounting it cannot itself break caching.
 * @param ctx - host context providing tools and system prompt.
 * @param config - optional retention bounds.
 */
export async function apply(ctx: Context, config: Config = {}): Promise<void> {
  const resolved = Config(config) as Required<Config>
  const guard = new CacheGuard(resolved)
  ctx.effect(() => {
    ctx.reflect.provide('nqCacheGuard', guard)
    return () => guard.clear()
  }, 'nq-cache-guard: diagnostics service')

  // Prepend so this listener wraps every other assembly listener: after
  // `next()` resolves, all contributions carry their final text.
  ctx.on('system-prompt/assemble', async (_assembly, context, next) => {
    const assembled = await next()
    const agent: Agent | undefined = context.agent
    if (agent === undefined) return assembled
    const entries: PromptEntry[] = [
      ...assembled.sections.map(section => ({ name: `section:${section.name}`, text: section.text })),
      ...assembled.contexts.map(entry => ({ name: `context:${entry.name}`, text: entry.text })),
    ]
    guard.observePrompt(agent.id, entries)
    return assembled
  }, { prepend: true })

  ctx.on('session/event', (session, event) => {
    const step = stepUsageOf(event)
    if (step === undefined) return
    guard.observeUsage(session.id, step)
  })

  ctx.tools.register(defineTool({
    name: 'cache_report',
    description:
      'Report this session\'s prompt-cache diagnostics: cache-hit rate, token buckets, and which prompt '
      + 'contributions changed when the prefix was rebuilt. Use when the user asks about cache hits, token '
      + 'cost, or why the context was rebuilt. Read-only; it never changes the prompt.',
    parameters: {},
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          sessionId: { type: 'string', required: true },
          assemblies: { type: 'integer', required: true },
          prefixBreaks: { type: 'integer', required: true },
          lastBreak: {
            required: true,
            oneOf: [
              {
                type: 'object', additionalProperties: false,
                properties: {
                  at: { type: 'integer', required: true },
                  turn: { required: true, oneOf: [{ type: 'integer' }, { type: 'null' }] },
                  changed: { type: 'array', required: true, items: { type: 'string' } },
                  added: { type: 'array', required: true, items: { type: 'string' } },
                  removed: { type: 'array', required: true, items: { type: 'string' } },
                },
              },
              { type: 'null' },
            ],
          },
          steps: { type: 'integer', required: true },
          totals: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              uncachedInputTokens: { type: 'integer', required: true },
              cacheReadTokens: { type: 'integer', required: true },
              cacheWriteTokens: { type: 'integer', required: true },
              outputTokens: { type: 'integer', required: true },
            },
          },
          hitRate: { required: true, oneOf: [{ type: 'number' }, { type: 'null' }] },
          lastStepHitRate: { required: true, oneOf: [{ type: 'number' }, { type: 'null' }] },
          cacheDrops: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => {
        const lines = [
          `Cache report for session ${value.sessionId}: ${value.steps} usage-reporting step(s), `
          + `hit rate ${percent(value.hitRate)} (last step ${percent(value.lastStepHitRate)}), `
          + `${value.prefixBreaks} prefix break(s), ${value.cacheDrops} provider cache drop(s).`,
          `Prompt tokens: ${value.totals.uncachedInputTokens} uncached + ${value.totals.cacheReadTokens} cache read `
          + `+ ${value.totals.cacheWriteTokens} cache write; output ${value.totals.outputTokens}.`,
        ]
        if (value.lastBreak !== null) {
          lines.push(`Last break: changed [${value.lastBreak.changed.join(', ')}], `
            + `added [${value.lastBreak.added.join(', ')}], removed [${value.lastBreak.removed.join(', ')}].`)
        }
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    execute(_args, exec) {
      if (exec.agent === undefined) throw new Error('cache_report requires an owning agent session')
      const report = guard.report(exec.agent.id)
      // The tool output schema infers mutable arrays; copy the readonly report
      // into a plain JSON value without changing its content.
      return Promise.resolve({
        ...report,
        lastBreak: report.lastBreak === null ? null : {
          ...report.lastBreak,
          changed: [...report.lastBreak.changed],
          added: [...report.lastBreak.added],
          removed: [...report.lastBreak.removed],
        },
      })
    },
  }))
}
