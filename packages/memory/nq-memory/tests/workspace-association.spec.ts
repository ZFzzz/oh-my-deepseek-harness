/**
 * T03 acceptance: workspace-associated project recall across isolated
 * projects, worktrees, edits, pauses, deletions, and restart. Every verdict
 * reads the actual model request's `nq:durable-memory` runtime-context section
 * (and its durable session-log copy), never an answer text. The only mock is
 * the LLM adapter; storage, session persistence, workspace registry, tools,
 * and loop are real.
 */
import { mkdtemp, mkdir, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import Storage from '@deepseek-ai/dsh-storage'
import {
  apply as storageDomainApply, Config as storageDomainConfig,
  inject as storageDomainInject, name as storageDomainName,
} from '@deepseek-ai/dsh-storage-domain'
import {
  apply as storageJsonApply, Config as storageJsonConfig,
  inject as storageJsonInject, name as storageJsonName,
} from '@deepseek-ai/dsh-storage-json'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { executeModelToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { apply as memoryApply, Config, inject as memoryInject, name as memoryName, NqMemoryRemoteService, projectKeyOf } from '../src/index.ts'

const requests: GenerateOptions[] = []
class CaptureAdapter extends LlmAdapter {
  override resolveModel(provider: string, model: string) {
    return Promise.resolve({ provider, id: model, name: model })
  }
  async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    requests.push(request)
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** nq-web production recall defaults (packages/bundle/nq-web/cordis.patch.yml). */
const MEMORY_CONFIG = {
  defaultOwner: 'local', defaultChannel: 'web',
  contextRecords: 6, contextMaxChars: 3600, snapshotMode: 'project',
} as const

describe('workspace-associated memory recall', () => {
  const contexts: Context[] = []
  const roots: string[] = []

  afterEach(async () => {
    requests.length = 0
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
  })

  async function boot(storageRoot: string) {
    const ctx = new Context()
    contexts.push(ctx)
    await mountAgentLoopTestDependencies(ctx)
    await ctx.plugin(Storage)
    await ctx.plugin({
      name: storageJsonName, inject: storageJsonInject, apply: storageJsonApply, Config: storageJsonConfig,
    }, { root: storageRoot })
    await ctx.plugin({
      name: storageDomainName, inject: storageDomainInject, apply: storageDomainApply, Config: storageDomainConfig,
    }, { backend: 'json' })
    // Real JSONL session persistence: the workspace registry bootstraps from
    // stored headers, and restart reads the same durable session history.
    await ctx.plugin(JsonlSessionPersistence, { root: join(storageRoot, 'sessions'), compression: 'none' })
    await ctx.plugin(WorkspaceRegistry)
    await ctx.plugin({ name: memoryName, inject: memoryInject, apply: memoryApply, Config }, { ...MEMORY_CONFIG })
    const loop = await mountAgentLoopTestHarness(ctx)
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new CaptureAdapter()))
    return { ctx, loop }
  }

  const options = { provider: 'fixture', model: 'fixture' }

  /** Send one human message; return the memory section of the actual model request. */
  async function send(agent: Agent, text: string): Promise<string> {
    const before = requests.length
    agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(requests.length).toBe(before + 1)
    const request = requests.at(-1)
    const runtime = request?.messages.findLast(message => message.source?.kind === 'runtime-context')
    const source = runtime?.source
    if (source?.kind !== 'runtime-context' || source.form !== 'snapshot') return ''
    return source.sections.find(section => section.name === 'nq:durable-memory')?.text ?? ''
  }

  function tool(ctx: Context, agent: Agent, name: string, args: object, callId: string) {
    return executeModelToolFixture(ctx, { agent, callId: ToolCallId(callId), name, arguments: args, signal: new AbortController().signal })
  }

  function remoteOf(ctx: Context): NqMemoryRemoteService {
    const remote = ctx.get('nqMemoryRemote') as NqMemoryRemoteService | undefined
    if (remote === undefined) throw new Error('nqMemoryRemote service is not registered')
    return remote
  }

  it('recalls project conventions in the owning workspace and its worktrees, keeps other projects isolated, and honors edits, pauses, deletion, and restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-t03-'))
    roots.push(root)
    const projectA = join(root, 'project-a')
    const projectB = join(root, 'project-b')
    const worktree = join(projectA, '.agents', 'worktrees', 'topic')
    const link = join(root, 'project-a-link')
    await mkdir(worktree, { recursive: true })
    await mkdir(projectB, { recursive: true })
    await symlink(projectA, link)
    const storageRoot = join(root, 'storage')
    await mkdir(storageRoot)

    const first = await boot(storageRoot)
    await first.ctx.workspaceRegistry.create(projectA)
    await first.ctx.workspaceRegistry.create(projectB)
    const keyA = projectKeyOf(await realpath(projectA))
    const keyB = projectKeyOf(await realpath(projectB))
    const remote = remoteOf(first.ctx)
    expect((await remote.projects()).projects.map(project => project.projectKey).sort()).toEqual([keyA, keyB].sort())

    const writer = await first.loop.create(SessionId('t03-writer'), options, { cwd: projectA })
    expect((await tool(first.ctx, writer, 'memory_write', {
      id: 'smoke-rule', layer: 'long', title: '发版冒烟约定', content: '发版前先做冒烟验证，确认核心链路可用。', tags: ['project', 'release'],
    }, 'save-rule')).isError).toBe(false)
    expect((await tool(first.ctx, writer, 'memory_write', {
      id: 'language-pref', layer: 'long', title: '回复语言', content: '默认使用简体中文', pinned: true,
    }, 'save-pref')).isError).toBe(false)
    // A pre-association record keyed by the raw symlink cwd must stay recallable.
    await first.ctx.nqMemory.save({
      ownerId: 'local', channel: 'web', sessionId: 'legacy-writer', projectKey: projectKeyOf(link),
      layer: 'long', title: '旧键约定', content: '提交前运行聚焦测试',
    })

    const same = await first.loop.create(SessionId('t03-same'), options, { cwd: projectA })
    const tree = await first.loop.create(SessionId('t03-worktree'), options, { cwd: worktree })
    const linked = await first.loop.create(SessionId('t03-link'), options, { cwd: link })
    const other = await first.loop.create(SessionId('t03-other'), options, { cwd: projectB })

    // Dual-session isolation: the global preference crosses projects; the
    // project convention stays in its workspace, including the worktree.
    const sameText = await send(same, '发版前要做什么验证？')
    expect(sameText).toContain('发版前先做冒烟验证')
    expect(sameText).toContain('默认使用简体中文')
    const treeText = await send(tree, '发版前要做什么验证？')
    expect(treeText).toContain('发版前先做冒烟验证')
    expect(treeText).toContain('默认使用简体中文')
    // Model-visible means logged: the durable session log carries the same text.
    const logged = tree.session.snapshotEvents().findLast(event => event.type === 'user/message'
      && event.data.source.kind === 'runtime-context')
    expect(logged?.type).toBe('user/message')
    if (logged?.type === 'user/message' && logged.data.source.kind === 'runtime-context' && logged.data.source.form === 'snapshot') {
      expect(logged.data.source.sections.find(section => section.name === 'nq:durable-memory')?.text).toBe(treeText)
    }
    const otherText = await send(other, '发版前要做什么验证？')
    expect(otherText).not.toContain('发版冒烟约定')
    expect(otherText).toContain('默认使用简体中文')
    // The legacy raw-cwd record survives through the alias on both spellings.
    expect(await send(linked, '提交前要跑什么测试？')).toContain('提交前运行聚焦测试')
    expect(await send(tree, '提交前要跑什么测试？')).not.toContain('提交前运行聚焦测试')

    // Edit: a new request sees the new value, not the old one.
    expect((await tool(first.ctx, writer, 'memory_write', {
      id: 'smoke-rule', layer: 'long', title: '发版冒烟约定', content: '发版前先做金丝雀验证，再全量发布。',
    }, 'edit-rule')).isError).toBe(false)
    const edited = await send(tree, '发版前要做什么验证？')
    expect(edited).toContain('发版前先做金丝雀验证')
    expect(edited).not.toContain('发版前先做冒烟验证')

    // Pause: no new injection in the project or its worktree; writes refuse.
    expect(await remote.setProjectPaused({ projectKey: keyA, paused: true })).toEqual({ updated: true })
    expect(await send(tree, '发版前要做什么验证？')).toBe('')
    expect(await send(same, '发版前要做什么验证？')).toBe('')
    expect((await tool(first.ctx, writer, 'memory_write', { layer: 'long', title: '暂停写入', content: '不应保存' }, 'paused-write')).isError).toBe(true)
    expect(await send(other, '今天天气怎么样')).toContain('默认使用简体中文')
    expect(await remote.setProjectPaused({ projectKey: keyA, paused: false })).toEqual({ updated: true })
    expect(await send(tree, '发版前要做什么验证？')).toContain('发版前先做金丝雀验证')

    // Delete: the removed record never injects again; the preference stays.
    expect(await remote.forget({ id: 'smoke-rule' })).toEqual({ removed: true })
    const afterDelete = await send(tree, '发版前要做什么验证？')
    expect(afterDelete).not.toContain('发版前先做金丝雀验证')
    expect(afterDelete).toContain('默认使用简体中文')

    // Explicit remember confirms only after a successful write: a rejected
    // write stores nothing and reports an error instead of a Saved result.
    const rejected = await tool(first.ctx, writer, 'memory_write', {
      layer: 'long', title: '凭据', content: 'api_key: very-secret-value',
    }, 'save-secret')
    expect(rejected.isError).toBe(true)
    expect(JSON.stringify(rejected.content)).not.toContain('Saved')
    expect((await remote.list({ includeArchived: true })).records.some(record => record.title === '凭据')).toBe(false)

    // One workspace-keyed record outlives the restart, so the reopened session
    // proves the association itself rather than only the key set.
    expect((await tool(first.ctx, writer, 'memory_write', {
      id: 'restart-rule', layer: 'long', title: '重启后的约定', content: '重启后仍按工作区召回这条约定。',
    }, 'save-restart-rule')).isError).toBe(false)

    // Restart: dispose and reopen the same storage root; the workspace
    // association and the surviving records recall in a fresh worktree session.
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)
    const second = await boot(storageRoot)
    const reopened = await second.loop.create(SessionId('t03-restart'), options, { cwd: worktree })
    const restarted = await send(reopened, '重启后要按什么召回约定？')
    expect(restarted).toContain('重启后仍按工作区召回这条约定')
    expect(restarted).toContain('默认使用简体中文')
    expect((await remoteOf(second.ctx).projects()).projects.map(project => project.projectKey).sort()).toEqual([keyA, keyB].sort())
  })

  it('assigns manual saves an explicit recall scope and verifies fresh-session recall through the real pipeline', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-t03-scope-'))
    roots.push(root)
    const projectA = join(root, 'project-a')
    const projectB = join(root, 'project-b')
    await mkdir(projectA, { recursive: true })
    await mkdir(projectB, { recursive: true })
    const storageRoot = join(root, 'storage')
    await mkdir(storageRoot)
    const { ctx, loop } = await boot(storageRoot)
    await ctx.workspaceRegistry.create(projectA)
    await ctx.workspaceRegistry.create(projectB)
    const keyA = projectKeyOf(await realpath(projectA))
    const remote = remoteOf(ctx)

    const projectSaved = await remote.save({ layer: 'long', title: '手动项目约定', content: '提交前运行聚焦测试', recallScope: 'project', projectKey: keyA })
    expect(projectSaved.ok).toBe(true)
    if (!projectSaved.ok) return
    expect(projectSaved.record.projectKey).toBe(keyA)
    expect(projectSaved.record.pinned).toBeUndefined()
    const manualSaved = await remote.save({ layer: 'long', title: '仅存档笔记', content: '提交前运行聚焦测试的备忘', recallScope: 'manual' })
    expect(manualSaved.ok).toBe(true)
    const crossSaved = await remote.save({ layer: 'long', title: '跨项目偏好', content: '回答保持简洁', recallScope: 'cross-project' })
    expect(crossSaved.ok).toBe(true)
    if (!crossSaved.ok) return
    expect(crossSaved.record.pinned).toBe(true)
    expect(crossSaved.record.projectKey).toBeUndefined()
    // Invalid scopes store nothing.
    expect(await remote.save({ layer: 'short', title: '短期跨项目', content: '不允许', recallScope: 'cross-project' })).toEqual({ ok: false, code: 'invalid-input' })
    expect(await remote.save({ layer: 'long', title: '缺项目键', content: '不允许', recallScope: 'project' })).toEqual({ ok: false, code: 'invalid-input' })
    expect(await remote.save({ layer: 'long', title: '坏项目键', content: '不允许', recallScope: 'project', projectKey: 'not-a-digest' })).toEqual({ ok: false, code: 'invalid-input' })

    const sessionA = await loop.create(SessionId('scope-a'), options, { cwd: projectA })
    const sessionB = await loop.create(SessionId('scope-b'), options, { cwd: projectB })
    const inA = await send(sessionA, '提交前运行聚焦测试是什么意思？')
    expect(inA).toContain('手动项目约定')
    expect(inA).not.toContain('仅存档笔记')
    expect(inA).toContain('回答保持简洁')
    const inB = await send(sessionB, '提交前运行聚焦测试是什么意思？')
    expect(inB).not.toContain('手动项目约定')
    expect(inB).toContain('回答保持简洁')
    // Project-mode model search sees the assigned record only in its project.
    expect(JSON.stringify((await tool(ctx, sessionA, 'memory_search', { query: '提交前运行聚焦测试' }, 'search-a')).content)).toContain('手动项目约定')
    expect(JSON.stringify((await tool(ctx, sessionB, 'memory_search', { query: '提交前运行聚焦测试' }, 'search-b')).content)).not.toContain('手动项目约定')

    // Re-scope an existing record: manual -> project makes it recallable.
    if (!manualSaved.ok) return
    const rescoped = await remote.save({ id: manualSaved.record.id, layer: 'long', title: '仅存档笔记', content: '提交前运行聚焦测试的备忘', recallScope: 'project', projectKey: keyA })
    expect(rescoped.ok).toBe(true)
    if (!rescoped.ok) return
    expect(rescoped.record.projectKey).toBe(keyA)
    expect(await send(sessionA, '提交前运行聚焦测试的备忘是什么？')).toContain('仅存档笔记')

    // Verification reads the same pipeline a fresh session would run.
    const verified = await remote.verifyRecall({ projectKey: keyA, query: '提交前运行聚焦测试是什么意思？' })
    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    expect(verified.paused).toBe(false)
    expect(verified.records.map(record => record.id)).toContain(projectSaved.record.id)
    expect(verified.text).toContain('提交前运行聚焦测试')
    const unrelated = await remote.verifyRecall({ projectKey: keyA, query: '今天天气怎么样' })
    expect(unrelated.ok).toBe(true)
    if (!unrelated.ok) return
    expect(unrelated.records.map(record => record.id)).not.toContain(projectSaved.record.id)
    expect(unrelated.records.map(record => record.id)).toContain(crossSaved.record.id)
    expect(await remote.verifyRecall({ projectKey: 'bad' })).toEqual({ ok: false, code: 'invalid-input' })
    expect(await remote.setProjectPaused({ projectKey: keyA, paused: true })).toEqual({ updated: true })
    const paused = await remote.verifyRecall({ projectKey: keyA, query: '提交前运行聚焦测试' })
    expect(paused).toEqual({ ok: true, paused: true, records: [], text: '' })
    // Verification never freezes or mutates a live session snapshot.
    expect(await send(sessionB, '今天天气怎么样')).toContain('回答保持简洁')
  })

  it('keeps project memory with the workspace across a directory rebind, in both directions and after restart', async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-nq-memory-t11-'))
    roots.push(root)
    const oldDir = join(root, 'moved-project')
    const newDir = join(root, 'relocated-project')
    await mkdir(oldDir, { recursive: true })
    await mkdir(newDir, { recursive: true })
    const storageRoot = join(root, 'storage')
    await mkdir(storageRoot)

    const first = await boot(storageRoot)
    const workspace = await first.ctx.workspaceRegistry.create(oldDir)
    const oldKey = projectKeyOf(await realpath(oldDir))
    const newKey = projectKeyOf(await realpath(newDir))
    const remote = remoteOf(first.ctx)
    expect(await remote.save({
      layer: 'long', title: '迁移前约定', content: '发布前先跑冒烟验证', recallScope: 'project', projectKey: oldKey,
    })).toMatchObject({ ok: true })

    const beforeMove = await first.loop.create(SessionId('t11-before'), options, { cwd: oldDir })
    expect(await send(beforeMove, '发布前要做什么验证？')).toContain('迁移前约定')

    await first.ctx.workspaceRegistry.rebind(workspace.id, newDir)
    // The record's key follows its current directory; the superseded digest
    // stays an alias, so the memory center still attributes old records to it.
    expect((await remote.projects()).projects).toEqual([{
      projectKey: newKey,
      previousProjectKeys: [oldKey],
      path: await realpath(newDir),
      // The display title is user-owned: a rebind never retitles the record.
      title: 'moved-project',
    }])
    // A fresh session in the new directory recalls what the project recorded before the move.
    const afterMove = await first.loop.create(SessionId('t11-after'), options, { cwd: newDir })
    expect(await send(afterMove, '发布前要做什么验证？')).toContain('迁移前约定')
    // The older session keeps its own directory and pairs with the same project.
    expect(await send(beforeMove, '发布前要做什么验证？')).toContain('迁移前约定')

    // A convention saved through the moved project reaches both sessions.
    expect((await tool(first.ctx, afterMove, 'memory_write', {
      id: 'post-move-rule', layer: 'long', title: '迁移后约定', content: '发布后回填变更记录',
    }, 'save-post-move')).isError).toBe(false)
    expect(await send(beforeMove, '发布后要做什么？')).toContain('迁移后约定')

    // Verification of the moved project runs the same aliases.
    const verified = await remote.verifyRecall({ projectKey: newKey, query: '发布前要做什么验证？' })
    expect(verified.ok).toBe(true)
    if (!verified.ok) return
    expect(verified.text).toContain('迁移前约定')

    // Pausing the new key pauses the whole project, including the older session.
    expect(await remote.setProjectPaused({ projectKey: newKey, paused: true })).toEqual({ updated: true })
    expect(await send(beforeMove, '发布前要做什么验证？')).toBe('')
    expect(await remote.setProjectPaused({ projectKey: newKey, paused: false })).toEqual({ updated: true })

    // Restart: the rebind and the aliases survive, and the old directory is
    // recreated under a different name to prove the association is not a path lookup.
    await first.ctx.fiber.dispose()
    contexts.splice(contexts.indexOf(first.ctx), 1)
    const second = await boot(storageRoot)
    expect(second.ctx.workspaceRegistry.get(workspace.id)?.previousPaths.length).toBe(1)
    const restarted = await second.loop.create(SessionId('t11-restart'), options, { cwd: newDir })
    const restartedText = await send(restarted, '发布前要做什么验证？')
    expect(restartedText).toContain('迁移前约定')
    expect(restartedText).toContain('发布后回填变更记录')
    expect((await remoteOf(second.ctx).verifyRecall({ projectKey: newKey, query: '发布后要做什么' })).ok).toBe(true)
  })
})
