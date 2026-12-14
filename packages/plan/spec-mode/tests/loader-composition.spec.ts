/**
 * Real Loader composition: a test `cordis.yml` mounts the shipped skill
 * services beside Spec mode, with only the model and the user's home absent.
 * The command, the durable mode event, and the catalog the model would read
 * are the real ones.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as NativeToolExecutor from '@deepseek-ai/dsh-tool-executor-native'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import SpecModeController from '@deepseek-ai/dsh-spec-mode'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'

const tempDirs: string[] = []

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function tempDir(name: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), `dsh-${name}-`))
  tempDirs.push(dir)
  return dir
}

async function writeSkill(root: string, name: string, description: string, body: string): Promise<void> {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`)
}

/** A Spec Kit project: the git marker, the official skill tree, and one ordinary skill. */
async function project(): Promise<string> {
  const root = await tempDir('spec-mode-loader-project')
  await mkdir(join(root, '.git'), { recursive: true })
  await writeSkill(join(root, '.nqh/skills'), 'speckit-specify', 'Create the feature spec.', 'speckit-specify body.')
  await writeSkill(join(root, '.nqh/skills'), 'plain-skill', 'An ordinary project skill.', 'plain-skill body.')
  return root
}

async function load(): Promise<Context> {
  const root = await tempDir('spec-mode-loader')
  const home = join(root, 'home')
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-tool-executor-native', NativeToolExecutor],
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-commands', CommandRuntime],
    ['@deepseek-ai/dsh-skill', SkillRegistry],
    ['@deepseek-ai/dsh-skill-filesystem', SkillFileSystem],
    ['@deepseek-ai/dsh-tool-skill', ToolSkill],
    ['@deepseek-ai/dsh-spec-mode', SpecModeController],
  ])
  const configs: Record<string, readonly string[]> = {
    '@deepseek-ai/dsh-skill-filesystem': [
      `dshHome: ${JSON.stringify(join(home, '.dsh'))}`,
      `agentsHome: ${JSON.stringify(join(home, '.agents'))}`,
      'watch: false',
    ],
  }
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [...modules.keys()].flatMap(name => [
    `- name: 'cordis:${name}'`,
    ...name in configs ? ['  config:', ...(configs[name] ?? []).map(line => `    ${line}`)] : [],
  ]).join('\n') + '\n')

  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  for (const [specifier, plugin] of modules) ctx.loader.builtins[specifier] = plugin
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  return ctx
}

function agentFor(ctx: Context, cwd: string, id: string): Agent {
  const sessionId = SessionId(id)
  const session = ctx.sessions.create(sessionId, { meta: { cwd } })
  // The consumers read ctx, id, and session; the loop is not part of this composition.
  return { id: sessionId, session, status: 'idle', ctx } as Agent
}

describe('spec mode in a Loader composition', () => {
  it('admits project Spec Kit skills only for the Session that enabled the logged mode', async () => {
    const ctx = await load()
    const root = await project()
    const disabled = agentFor(ctx, root, 'loader-off')
    const enabled = agentFor(ctx, root, 'loader-on')

    expect((await ctx.skills.list({ cwd: root, scope: disabled })).map(skill => skill.name)).toEqual(['plain-skill'])

    const run = await ctx.commands.execute(enabled, '/spec on', [], new AbortController().signal)
    expect(run?.result).toEqual({
      kind: 'success',
      text: 'Spec mode on. Available Spec Kit skills: speckit-specify.',
    })
    expect(enabled.session.snapshotEvents().filter(event => event.type === 'spec/mode').map(event => event.data))
      .toEqual([{ active: true }])
    expect(ctx.sessionProjections.snapshot(enabled.session).values.spec).toMatchObject({ active: true })
    expect((await ctx.skills.list({ cwd: root, scope: enabled })).map(skill => skill.name))
      .toEqual(['plain-skill', 'speckit-specify'])
    const repeat = await ctx.commands.execute(enabled, '/spec on', [], new AbortController().signal)
    expect(repeat?.result).toEqual({
      kind: 'success',
      text: 'Spec mode is already on. Available Spec Kit skills: speckit-specify.',
    })
    // The sibling Session in the same project still sees only the ordinary skill.
    expect((await ctx.skills.list({ cwd: root, scope: disabled })).map(skill => skill.name)).toEqual(['plain-skill'])
  })

  it('shows the official setup steps when the Session has no project directory at all', async () => {
    const ctx = await load()
    const session = ctx.sessions.create(SessionId('loader-no-cwd'))
    const agent = { id: session.id, session, status: 'idle', ctx } as Agent

    const run = await ctx.commands.execute(agent, '/spec on', [], new AbortController().signal)
    const text = run?.result.kind === 'success' ? run.result.text ?? '' : ''
    expect(text).toContain('no project directory')
    expect(text).toContain('.nqh/skills/speckit-<command>/SKILL.md')
    expect(text).toContain('uv tool install specify-cli')
    const repeat = await ctx.commands.execute(agent, '/spec on', [], new AbortController().signal)
    expect(repeat?.result.kind === 'success' ? repeat.result.text ?? '' : '')
      .toContain('Spec mode is already on. This Session has no project directory')
  })
})
