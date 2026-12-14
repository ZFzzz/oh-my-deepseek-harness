/** The NQ Lanhu wrapper registers the vendored MCP server only when configured. */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'
import * as NqLanhu from '../src/index.ts'
import { buildArgs, SERVER_NAME } from '../src/index.ts'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repositoryRoot = resolve(packageRoot, '../../..')
const vendoredRoot = join(repositoryRoot, 'vendor/lanhu-context-mcp')

function filesUnder(root: string): string[] {
  // Walk only the vendored payload: pnpm materializes node_modules inside each
  // workspace package after install, and recursive readdir would follow its
  // symlinked dependencies back into the whole repository.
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

describe('dsh-nq-lanhu bundle', () => {
  it('mounts the wrapper once with the recorded row', () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string } }
      dependencies?: Record<string, string>
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dependencies?.['lanhu-context-mcp']).toBe('workspace:~')
    const patch = yaml.load(
      readFileSync(join(packageRoot, manifest.dsh!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    )
    expect(patch).toEqual([{
      insert: [{
        id: 'nq-lanhu',
        name: '@deepseek-ai/dsh-nq-lanhu',
        config: { promptLang: 'zh-CN' },
      }],
    }])
  })

  it('keeps the vendored runtime byte-for-byte identical to the recorded integrity manifest', () => {
    const integrity = JSON.parse(
      readFileSync(join(packageRoot, 'upstream/integrity.json'), 'utf8'),
    ) as { upstream: string; algorithm: string; files: Record<string, string> }
    expect(integrity.upstream).toBe('lanhu-context-mcp@1.0.2')
    expect(integrity.algorithm).toBe('sha256')
    expect(filesUnder(vendoredRoot)).toEqual(Object.keys(integrity.files).sort())
    for (const [file, expected] of Object.entries(integrity.files)) {
      const actual = createHash('sha256').update(readFileSync(join(vendoredRoot, file))).digest('hex')
      expect(actual, file).toBe(expected)
    }
  })
})

describe('buildArgs', () => {
  it('defaults to stdio with Chinese prompts', () => {
    expect(buildArgs(NqLanhu.Config({}))).toEqual(['--stdio', '--prompt-lang', 'zh-CN'])
  })

  it('passes every configured upstream flag through', () => {
    const config = NqLanhu.Config({
      tailwindcss: true, twVersion: 4, skipSlices: true, unitScale: 2,
      promptLang: 'en-US', mode: 'files', outDir: '/tmp/out', cwd: '/tmp/project',
    })
    expect(buildArgs(config)).toEqual([
      '--stdio', '--prompt-lang', 'en-US',
      '--tailwindcss', '--tw-version', '4',
      '--skip-slices', '--unit-scale', '2',
      '--mode', 'files', '--out-dir', '/tmp/out', '--cwd', '/tmp/project',
    ])
  })
})

describe('nq-lanhu registration', () => {
  const contexts: Context[] = []
  let savedToken: string | undefined

  beforeEach(() => {
    savedToken = process.env.LANHU_TOKEN
    delete process.env.LANHU_TOKEN
  })

  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
    if (savedToken === undefined) delete process.env.LANHU_TOKEN
    else process.env.LANHU_TOKEN = savedToken
  })

  function harness() {
    const ctx = new Context()
    contexts.push(ctx)
    const dispose = vi.fn()
    const register = vi.fn(() => dispose)
    return { ctx, register, dispose, provide: () => ctx.provide('mcpManager', { register } as never) }
  }

  it('stays inert without a token', async () => {
    const test = harness()
    test.provide()
    await test.ctx.plugin(NqLanhu, {})
    expect(test.register).not.toHaveBeenCalled()
  })

  it('stays inert when disabled even with a token', async () => {
    const test = harness()
    test.provide()
    await test.ctx.plugin(NqLanhu, { enabled: false, token: 'secret' })
    expect(test.register).not.toHaveBeenCalled()
  })

  it('registers the vendored stdio server with the token in the child environment', async () => {
    const test = harness()
    test.provide()
    await test.ctx.plugin(NqLanhu, { token: 'secret', ddsToken: 'dds-secret' })
    expect(test.register).toHaveBeenCalledTimes(1)
    const [name, entry] = test.register.mock.calls[0] as unknown as [string, {
      transport: string
      command: string
      args: string[]
      env: Record<string, string>
    }]
    expect(name).toBe(SERVER_NAME)
    expect(entry.transport).toBe('stdio')
    expect(entry.command).toBe(process.execPath)
    expect(entry.args[0]!.endsWith('lanhu-context-mcp/dist/run.mjs')).toBe(true)
    expect(entry.args.slice(1)).toEqual(['--stdio', '--prompt-lang', 'zh-CN'])
    expect(entry.env).toEqual({ LANHU_TOKEN: 'secret', DDS_TOKEN: 'dds-secret' })
    expect(JSON.stringify(entry.args)).not.toContain('secret')
  })

  it('falls back to the host LANHU_TOKEN environment variable', async () => {
    process.env.LANHU_TOKEN = 'env-secret'
    const test = harness()
    test.provide()
    await test.ctx.plugin(NqLanhu, {})
    expect(test.register).toHaveBeenCalledTimes(1)
    const [, entry] = test.register.mock.calls[0] as unknown as [string, { env: Record<string, string> }]
    expect(entry.env.LANHU_TOKEN).toBe('env-secret')
  })

  it('waits for a manager that mounts later and withdraws on disposal', async () => {
    const test = harness()
    await test.ctx.plugin(NqLanhu, { token: 'secret' })
    expect(test.register).not.toHaveBeenCalled()
    test.provide()
    await vi.waitFor(() => { expect(test.register).toHaveBeenCalledTimes(1) })
    expect(test.dispose).not.toHaveBeenCalled()
    await test.ctx.fiber.dispose()
    expect(test.dispose).toHaveBeenCalledTimes(1)
    contexts.length = 0
  })

  it('survives a duplicate server name without failing the composition', async () => {
    const test = harness()
    test.register.mockImplementation(() => { throw new Error('mcp-manager: server "lanhu" is already configured or registered') })
    test.provide()
    await test.ctx.plugin(NqLanhu, { token: 'secret' })
    expect(test.register).toHaveBeenCalledTimes(1)
  })
})
