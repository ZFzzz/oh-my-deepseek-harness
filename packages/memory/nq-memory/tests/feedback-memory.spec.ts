import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import Storage from '@deepseek-ai/dsh-storage'
import {
  apply as storageDomainApply,
  Config as storageDomainConfig,
  inject as storageDomainInject,
  name as storageDomainName,
} from '@deepseek-ai/dsh-storage-domain'
import {
  apply as storageJsonApply,
  Config as storageJsonConfig,
  inject as storageJsonInject,
  name as storageJsonName,
} from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { apply as memoryApply, Config, inject as memoryInject, name as memoryName, projectKeyOf } from '../src/index.ts'
import { feedbackMemoryId } from '../src/feedback-bridge.ts'

async function waitFor<T>(fn: () => Promise<T>, predicate: (value: T) => boolean, timeoutMs = 2_000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  let last = await fn()
  while (!predicate(last) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 15))
    last = await fn()
  }
  return last
}

describe('message feedback -> nq-memory bridge', () => {
  const contexts: Context[] = []
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  async function setup(config: Parameters<typeof memoryApply>[1] = {}) {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-fb-'))
    roots.push(root)
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(SystemPrompt)
    await ctx.plugin(ToolRuntime)
    await ctx.plugin(NativeToolExecutor)
    await ctx.plugin(Storage)
    await ctx.plugin({ name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig }, { root })
    await ctx.plugin({ name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig }, { backend: 'json' })
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config }, {
      snapshotMode: 'project-hybrid',
      autoExtract: false,
      ...config,
    })
    return { ctx, root }
  }

  function makeLiveEvents(_sessionId: string, messageId: string, feedbackEvent: Record<string, unknown>) {
    return [
      {
        type: 'user/message',
        seq: 0,
        time: 1_000,
        data: {
          id: 'u-1',
          role: 'user',
          source: { kind: 'user' },
          content: [{ type: 'text', text: '帮我写一份简洁的接口设计文档' }],
        },
      },
      {
        type: 'assistant/message',
        seq: 1,
        time: 2_000,
        data: {
          message: {
            id: messageId,
            role: 'assistant',
            source: { kind: 'model' },
            content: [{ type: 'text', text: '这里是一大段没有表格、没有代码块的纯文字说明。' }],
          },
        },
      },
      feedbackEvent,
    ]
  }

  it('syncs live dislike with note into a pinned correction memory and recalls it in a new session', async () => {
    const { ctx } = await setup()
    const sessionId = 'sess-live-1'
    const messageId = 'msg-a-1'
    const feedbackEvent = {
      type: 'feedback/message-put',
      seq: 2,
      time: 3_000,
      data: {
        sessionId,
        item: {
          messageId,
          rating: 'negative',
          category: 'instruction-following',
          note: '接口文档必须包含 Markdown 参数表格和 JSON 示例，不要只写纯文字',
          version: 'v-1',
          createdAt: 3_000,
          updatedAt: 3_000,
        },
      },
    }
    const events = makeLiveEvents(sessionId, messageId, feedbackEvent)
    const fakeSession = {
      id: sessionId,
      header: { id: sessionId, cwd: '/tmp/project-alpha' },
      inheritedEventCount: 0,
      snapshotEvents: () => events,
    }

    ctx.emit('session/event' as never, fakeSession as never, feedbackEvent as never)

    const id = feedbackMemoryId(sessionId, messageId)
    const records = await waitFor(
      () => ctx.nqMemory.listAll('local'),
      list => list.some(r => r.id === id),
    )
    const saved = records.find(r => r.id === id)
    expect(saved).toBeDefined()
    expect(saved!.layer).toBe('long')
    expect(saved!.importance).toBe(5)
    expect(saved!.pinned).toBe(true)
    expect(saved!.extractor).toBe('message_feedback_dislike')
    expect(saved!.tags).toEqual(['correction', 'feedback', 'disliked', 'instruction-following'])
    expect(saved!.title).toContain('纠偏偏好：接口文档必须包含 Markdown 参数表格')
    expect(saved!.content).toContain('【用户点踩纠偏 · 指令理解与遵循】')
    expect(saved!.content).toContain('对应提问摘要：帮我写一份简洁的接口设计文档')

    // A brand-new session in another project recalls this pinned correction immediately.
    const recalled = await ctx.nqMemory.context({
      ownerId: 'local',
      channel: 'agent',
      sessionId: 'sess-next-brand-new',
      projectKey: projectKeyOf('/tmp/project-beta'),
    }, '写个接口文档')
    expect(recalled).toContain('纠偏偏好：接口文档必须包含 Markdown 参数表格')
  })

  it('syncs bare like without note as project-scoped memory, updates in place on flip, and deletes on retract', async () => {
    const { ctx } = await setup()
    const sessionId = 'sess-live-2'
    const messageId = 'msg-a-2'
    const cwd = '/tmp/project-gamma'
    const putLike = {
      type: 'feedback/message-put',
      seq: 2,
      time: 3_000,
      data: {
        sessionId,
        item: {
          messageId,
          rating: 'positive',
          version: 'v-1',
          createdAt: 3_000,
          updatedAt: 3_000,
        },
      },
    }
    const events = makeLiveEvents(sessionId, messageId, putLike)
    const fakeSession = {
      id: sessionId,
      header: { id: sessionId, cwd },
      inheritedEventCount: 0,
      snapshotEvents: () => events,
    }

    ctx.emit('session/event' as never, fakeSession as never, putLike as never)

    const id = feedbackMemoryId(sessionId, messageId)
    let records = await waitFor(() => ctx.nqMemory.listAll('local'), list => list.some(r => r.id === id))
    expect(records).toHaveLength(1)
    expect(records[0]!.pinned).toBeUndefined()
    expect(records[0]!.projectKey).toBe(projectKeyOf(cwd))
    expect(records[0]!.importance).toBe(4)
    expect(records[0]!.extractor).toBe('message_feedback_like')
    expect(records[0]!.tags).toEqual(['preference', 'feedback', 'liked'])

    // Flip the same message to dislike with a note -> updates the SAME record in place!
    const putDislike = {
      type: 'feedback/message-put',
      seq: 3,
      time: 4_000,
      data: {
        sessionId,
        item: {
          messageId,
          rating: 'negative',
          note: '以后不要输出多余客套话',
          version: 'v-2',
          createdAt: 3_000,
          updatedAt: 4_000,
        },
      },
    }
    events.push(putDislike)
    ctx.emit('session/event' as never, fakeSession as never, putDislike as never)

    records = await waitFor(
      () => ctx.nqMemory.listAll('local'),
      list => list.find(r => r.id === id)?.extractor === 'message_feedback_dislike',
    )
    expect(records).toHaveLength(1)
    expect(records[0]!.pinned).toBe(true)
    expect(records[0]!.projectKey).toBeUndefined()
    expect(records[0]!.importance).toBe(5)
    expect(records[0]!.title).toContain('以后不要输出多余客套话')

    // Retract feedback -> deletes the memory record.
    const delEvent = {
      type: 'feedback/message-delete',
      seq: 4,
      time: 5_000,
      data: { sessionId, messageId },
    }
    events.push(delEvent)
    ctx.emit('session/event' as never, fakeSession as never, delEvent as never)

    records = await waitFor(() => ctx.nqMemory.listAll('local'), list => list.length === 0)
    expect(records).toHaveLength(0)
  })

  it('syncs cold feedback/committed events (create and delete) and ignores sensitive notes safely', async () => {
    const { ctx } = await setup()
    const sessionId = 'sess-cold-1'
    const messageId = 'msg-cold-1'
    const putEvent = {
      type: 'feedback/message-put',
      seq: 2,
      time: 3_000,
      data: {
        sessionId,
        item: {
          messageId,
          rating: 'positive',
          note: '这种分步排查加命令验证的格式非常实用',
          version: 'v-1',
          createdAt: 3_000,
          updatedAt: 3_000,
        },
      },
    }

    await (ctx as unknown as {
      parallel: (name: string, payload: unknown) => Promise<void>
    }).parallel('feedback/committed', {
      meta: { id: sessionId, cwd: '/tmp/project-cold' },
      inheritedEventCount: 0,
      events: makeLiveEvents(sessionId, messageId, putEvent),
    })

    const id = feedbackMemoryId(sessionId, messageId)
    let records = await waitFor(() => ctx.nqMemory.listAll('local'), list => list.some(r => r.id === id))
    expect(records.find(r => r.id === id)?.title).toContain('认可偏好：这种分步排查加命令验证的格式非常实用')

    // Sensitive note (API key) is safely dropped without crashing or storing secrets.
    const sensitiveEvent = {
      type: 'feedback/message-put',
      seq: 3,
      time: 4_000,
      data: {
        sessionId,
        item: {
          messageId: 'msg-secret',
          rating: 'negative',
          note: 'Authorization: Bearer sk-secret-token-1234567890',
          version: 'v-secret',
          createdAt: 4_000,
          updatedAt: 4_000,
        },
      },
    }
    await (ctx as unknown as {
      parallel: (name: string, payload: unknown) => Promise<void>
    }).parallel('feedback/committed', {
      meta: { id: sessionId, cwd: '/tmp/project-cold' },
      inheritedEventCount: 0,
      events: makeLiveEvents(sessionId, 'msg-secret', sensitiveEvent),
    })
    await new Promise(resolve => setTimeout(resolve, 50))
    expect((await ctx.nqMemory.listAll('local')).some(r => r.id === feedbackMemoryId(sessionId, 'msg-secret'))).toBe(false)

    // Cold delete removes the first record.
    const deleteEvent = {
      type: 'feedback/message-delete',
      seq: 4,
      time: 5_000,
      data: { sessionId, messageId },
    }
    await (ctx as unknown as {
      parallel: (name: string, payload: unknown) => Promise<void>
    }).parallel('feedback/committed', {
      meta: { id: sessionId, cwd: '/tmp/project-cold' },
      inheritedEventCount: 0,
      events: [...makeLiveEvents(sessionId, messageId, putEvent), deleteEvent],
    })
    records = await waitFor(() => ctx.nqMemory.listAll('local'), list => !list.some(r => r.id === id))
    expect(records.some(r => r.id === id)).toBe(false)
  })
})
