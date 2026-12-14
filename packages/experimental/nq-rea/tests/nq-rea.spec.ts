/** The NQ REA wrapper registers the pinned MCP server and bundled skill only when enabled. */

import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { McpServerRegistration } from '@deepseek-ai/dsh-mcp-manager'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as NqRea from '../src/index.ts'
import { buildArgs, SERVER_NAME } from '../src/index.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const assetsRoot = join(packageRoot, 'assets/reverse-engineer-anything')

function filesUnder(root: string): string[] {
  const files: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.isSymbolicLink()) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) files.push(relative(root, full).replaceAll('\\', '/'))
    }
  }
  walk(root)
  return files.sort()
}

describe('dsh-nq-rea configuration', () => {
  it('defaults to disabled with the pinned upstream release', () => {
    expect(NqRea.Config({})).toEqual({ enabled: false, packageVersion: '6.9.0', command: 'npx' })
  })

  it('builds the npx argument vector for the pinned release', () => {
    expect(buildArgs(NqRea.Config({ enabled: true }))).toEqual(['-y', 'rea-agents@6.9.0', 'mcp'])
    expect(buildArgs(NqRea.Config({ enabled: true, packageVersion: '7.0.0' }))).toEqual(['-y', 'rea-agents@7.0.0', 'mcp'])
  })
})

describe('dsh-nq-rea registration', () => {
  const contexts: Context[] = []

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
  })

  async function harness() {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(SkillRegistry)
    const dispose = vi.fn()
    const register = vi.fn((_name: string, _entry: McpServerRegistration) => dispose)
    return { ctx, register, dispose, provide: () => ctx.provide('mcpManager', { register } as never) }
  }

  it('stays inert while disabled', async () => {
    const test = await harness()
    test.provide()
    await test.ctx.plugin(NqRea, {})
    expect(test.register).not.toHaveBeenCalled()
    expect(await test.ctx.skills.list()).toEqual([])
  })

  it('registers the skill and the pinned stdio server when enabled', async () => {
    const test = await harness()
    test.provide()
    const fiber = await test.ctx.plugin(NqRea, { enabled: true })
    expect(test.register).toHaveBeenCalledTimes(1)
    const [name, entry] = test.register.mock.calls[0]!
    expect(name).toBe(SERVER_NAME)
    expect(entry.transport).toBe('stdio')
    expect(entry.command).toBe('npx')
    expect(entry.args).toEqual(['-y', 'rea-agents@6.9.0', 'mcp'])
    expect(entry.cwd).toBeUndefined()

    const resourcePath = join(packageRoot, 'assets/reverse-engineer-anything/')
    expect(await test.ctx.skills.list()).toEqual([{
      name: 'reverse-engineer-anything',
      description: expect.stringContaining('Reverse engineer native, managed, Electron/JavaScript'),
      invocation: { modelInvocable: true, userInvocable: true },
      provider: 'nq-rea',
      source: 'bundled',
      resourceBase: { kind: 'directory', path: resourcePath },
    }])
    const loaded = await test.ctx.skills.get('reverse-engineer-anything')
    expect(loaded?.content.startsWith('# REA')).toBe(true)
    expect(loaded?.content).not.toContain('---\nname:')
    expect(loaded?.metadata).toEqual({ version: '62' })
    expect(loaded?.resourceBase).toEqual({ kind: 'directory', path: resourcePath })

    await fiber.dispose()
    expect(test.dispose).toHaveBeenCalledTimes(1)
    expect(await test.ctx.skills.list()).toEqual([])
  })

  it('passes a custom command, version, and working directory through', async () => {
    const test = await harness()
    test.provide()
    await test.ctx.plugin(NqRea, { enabled: true, command: '/usr/local/bin/npx', packageVersion: '6.8.0', cwd: '/tmp/project' })
    const [, entry] = test.register.mock.calls[0]!
    expect(entry.command).toBe('/usr/local/bin/npx')
    expect(entry.args).toEqual(['-y', 'rea-agents@6.8.0', 'mcp'])
    expect(entry.cwd).toBe('/tmp/project')
  })

  it('waits for a manager that mounts later and keeps the skill without one', async () => {
    const test = await harness()
    await test.ctx.plugin(NqRea, { enabled: true })
    expect(test.register).not.toHaveBeenCalled()
    expect((await test.ctx.skills.list()).map(skill => skill.name)).toEqual(['reverse-engineer-anything'])
    test.provide()
    await vi.waitFor(() => { expect(test.register).toHaveBeenCalledTimes(1) })
    expect(test.dispose).not.toHaveBeenCalled()
    await test.ctx.fiber.dispose()
    expect(test.dispose).toHaveBeenCalledTimes(1)
    contexts.length = 0
  })

  it('supports runtime toggling through ctx.nqRea.setEnabled()', async () => {
    const test = await harness()
    test.provide()
    await test.ctx.plugin(NqRea, { enabled: false })
    expect(test.ctx.nqRea?.isEnabled()).toBe(false)
    expect(await test.ctx.skills.list()).toEqual([])

    const enabledState = await test.ctx.nqRea!.setEnabled(true)
    expect(enabledState.enabled).toBe(true)
    expect(enabledState.mcpRegistered).toBe(true)
    expect(test.register).toHaveBeenCalledTimes(1)
    expect((await test.ctx.skills.list()).map(skill => skill.name)).toEqual(['reverse-engineer-anything'])

    const disabledState = await test.ctx.nqRea!.setEnabled(false)
    expect(disabledState.enabled).toBe(false)
    expect(test.dispose).toHaveBeenCalledTimes(1)
    expect(await test.ctx.skills.list()).toEqual([])
  })

  it('survives a duplicate server name and keeps the skill registered', async () => {
    const test = await harness()
    test.register.mockImplementation(() => { throw new Error('mcp-manager: server "rea" is already configured or registered') })
    test.provide()
    await test.ctx.plugin(NqRea, { enabled: true })
    expect(test.register).toHaveBeenCalledTimes(1)
    expect((await test.ctx.skills.list()).map(skill => skill.name)).toEqual(['reverse-engineer-anything'])
  })
})

describe('dsh-nq-rea vendored skill', () => {
  it('ships the recorded upstream bytes', () => {
    const integrity = JSON.parse(
      readFileSync(join(packageRoot, 'upstream/integrity.json'), 'utf8'),
    ) as { upstream: string; algorithm: string; files: Record<string, string> }
    expect(integrity.upstream).toBe('rea-agents@6.9.0')
    expect(integrity.algorithm).toBe('sha256')
    const shipped = filesUnder(packageRoot).filter(file => file.startsWith('assets/') || file === 'upstream/LICENSE')
    expect(shipped).toEqual(Object.keys(integrity.files).sort())
    for (const [file, expected] of Object.entries(integrity.files)) {
      const actual = createHash('sha256').update(readFileSync(join(packageRoot, file))).digest('hex')
      expect(actual, file).toBe(expected)
    }
  })

  it('keeps every upstream reference document resolvable from the skill body', () => {
    const body = readFileSync(join(assetsRoot, 'SKILL.md'), 'utf8')
    const references = filesUnder(join(assetsRoot, 'references'))
    expect(references).toHaveLength(8)
    for (const file of references) {
      expect(body, file).toContain(`references/${file}`)
    }
  })

  it('records the upstream source and license', () => {
    const source = JSON.parse(
      readFileSync(join(packageRoot, 'upstream/source.json'), 'utf8'),
    ) as { name: string; version: string; source: string; license: string; skillVersion: string }
    expect(source).toMatchObject({
      name: 'rea-agents',
      version: '6.9.0',
      source: 'https://github.com/morluto/rea',
      license: 'MIT',
      skillVersion: '62',
    })
    expect(readFileSync(join(packageRoot, 'upstream/LICENSE'), 'utf8')).toContain('Copyright (c) 2026 morluto')
  })
})
