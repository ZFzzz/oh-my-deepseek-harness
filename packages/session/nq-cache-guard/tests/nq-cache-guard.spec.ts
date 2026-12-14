/** Cache-guard folds and real-composition diagnostics. */

import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { addUsage, diffFingerprints, fingerprint, hasChange, hitRate, stepUsageOf, usageBuckets, zeroUsage } from '../src/fold.ts'
import { apply, Config, inject, name } from '../src/index.ts'

describe('cache-guard folds', () => {
  it('fingerprints contributions independently and diffs them deterministically', () => {
    const before = fingerprint([
      { name: 'section:persona', text: 'You are an agent.' },
      { name: 'context:memory', text: 'fact one' },
    ])
    const after = fingerprint([
      { name: 'section:persona', text: 'You are an agent.' },
      { name: 'context:memory', text: 'fact two' },
      { name: 'context:extra', text: 'new' },
    ])
    const diff = diffFingerprints(before, after)
    expect(diff).toEqual({ changed: ['context:memory'], added: ['context:extra'], removed: [] })
    expect(hasChange(diff)).toBe(true)
    expect(hasChange(diffFingerprints(before, before))).toBe(false)
  })

  it('sums disjoint usage buckets and computes the cache-read share', () => {
    const first = usageBuckets({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 900, cacheWriteTokens: 0 })
    const second = usageBuckets({ inputTokens: 50, outputTokens: 10 })
    const totals = addUsage(addUsage(zeroUsage, first), second)
    expect(totals).toEqual({ uncachedInputTokens: 150, cacheReadTokens: 900, cacheWriteTokens: 0, outputTokens: 30 })
    expect(hitRate(totals)).toBeCloseTo(900 / 1050)
    expect(hitRate(zeroUsage)).toBeNull()
  })

  it('extracts usage only from committed assistant messages', () => {
    const message = {
      type: 'assistant/message', seq: 3, time: 0,
      data: { turn: 1, step: 2, message: { source: { kind: 'model', provider: 'fixture', model: 'one' } }, stream: [], usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 90 } },
    } as unknown as SessionEvent
    expect(stepUsageOf(message)).toEqual({ turn: 1, step: 2, cacheReadsReported: true, provider: 'fixture', model: 'one', usage: { uncachedInputTokens: 10, cacheReadTokens: 90, cacheWriteTokens: 0, outputTokens: 5 } })
    const attempt = { type: 'assistant/attempt', seq: 4, time: 0, data: { turn: 1, step: 2, stream: [] } } as unknown as SessionEvent
    expect(stepUsageOf(attempt)).toBeUndefined()
    expect(Config({})).toMatchObject({ maxBreaks: 50, maxSessions: 128 })
  })
})

describe('cache-guard composition', () => {
  const contexts: Context[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  })

  async function harness(config: Parameters<typeof apply>[1] = {}) {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolExecutor)
    await ctx.plugin({ name, inject, apply, Config }, config)
    const agent = { id: 'guard-session' } as Agent
    return { ctx, agent }
  }

  function usageEvent(turn: number, step: number, inputTokens: number, cacheReadTokens: number | undefined, provider = 'fixture'): SessionEvent {
    return {
      type: 'assistant/message', seq: step, time: Date.now(),
      data: { turn, step, message: { source: { kind: 'model', provider, model: 'fixture' } }, stream: [],
        usage: { inputTokens, outputTokens: 10, ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }) } },
    } as unknown as SessionEvent
  }

  it('records a prefix break when a context contribution changes', async () => {
    const { ctx, agent } = await harness()
    let body = 'stable fact'
    ctx.systemPrompt.context({ name: 'test:volatile', order: 50, text: () => body })
    const assemble = () => ctx.systemPrompt.assemble({ agent, scope: agent })

    await assemble()
    expect(ctx.nqCacheGuard.report(agent.id)).toMatchObject({ assemblies: 1, prefixBreaks: 0, lastBreak: null })

    await assemble()
    expect(ctx.nqCacheGuard.report(agent.id).prefixBreaks).toBe(0)

    body = 'changed fact'
    await assemble()
    const report = ctx.nqCacheGuard.report(agent.id)
    expect(report.assemblies).toBe(3)
    expect(report.prefixBreaks).toBe(1)
    expect(report.lastBreak?.changed).toEqual(['context:test:volatile'])

    const tool = await executeModelToolFixture(ctx, {
      agent,
      callId: ToolCallId('cache-report'),
      name: 'cache_report',
      arguments: {},
      signal: new AbortController().signal,
    })
    expect(tool.isError).toBe(false)
    expect(tool.value).toMatchObject({ sessionId: 'guard-session', prefixBreaks: 1, assemblies: 3 })
  })

  it('does not count unknown cache reads as zero or mark a model switch as a cache drop', async () => {
    const { ctx, agent } = await harness()
    const session = { id: agent.id } as Session
    ctx.emit('session/event', session, usageEvent(1, 1, 100, 2_000))
    ctx.emit('session/event', session, usageEvent(1, 2, 2_500, undefined))
    expect(ctx.nqCacheGuard.report(agent.id)).toMatchObject({
      hitRate: 2_000 / 2_100, lastStepHitRate: null, cacheDrops: 0,
    })
    ctx.emit('session/event', session, usageEvent(2, 1, 100, 2_000))
    ctx.emit('session/event', session, usageEvent(2, 2, 2_500, 0, 'other'))
    expect(ctx.nqCacheGuard.report(agent.id)).toMatchObject({ lastStepHitRate: 0, cacheDrops: 0 })
  })

  it('folds usage events and detects a provider cache drop', async () => {
    const { ctx, agent } = await harness()
    const session = { id: agent.id } as unknown as Session
    ctx.emit('session/event', session, usageEvent(1, 1, 100, 2_000))
    ctx.emit('session/event', session, usageEvent(1, 2, 2_500, 0))
    const report = ctx.nqCacheGuard.report(agent.id)
    expect(report.steps).toBe(2)
    expect(report.totals).toEqual({ uncachedInputTokens: 2_600, cacheReadTokens: 2_000, cacheWriteTokens: 0, outputTokens: 20 })
    expect(report.hitRate).toBeCloseTo(2_000 / 4_600)
    expect(report.lastStepHitRate).toBe(0)
    expect(report.cacheDrops).toBe(1)
    ctx.nqCacheGuard.reset(agent.id)
    expect(ctx.nqCacheGuard.report(agent.id).steps).toBe(0)
  })
})
