import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { CommandDefinition, CommandInvocation } from '@deepseek-ai/dsh-commands'
import * as SessionLogDownload from '../src/index.ts'

describe('/export Web download commands', () => {
  it('registers the pathless export commands and removes them with the plugin fiber', async () => {
    const descriptors = new Map<string, CommandDefinition>()
    const ctx = new Context()
    ctx.provide('commands', {
      register(next: CommandDefinition) {
        descriptors.set(next.name, next)
        return () => { descriptors.delete(next.name) }
      },
    } as never)
    ctx.provide('connection', {
      fetch: { register: () => () => Promise.resolve() },
    } as never)
    const fiber = await ctx.plugin(SessionLogDownload)

    expect(descriptors.get('export')).toMatchObject({
      name: 'export',
      definitionId: '@deepseek-ai/dsh-session-log-export',
      description: 'Download this Session log as a ZIP archive',
    })
    expect(descriptors.get('export-md')).toMatchObject({
      name: 'export-md',
      definitionId: '@deepseek-ai/dsh-session-log-export/markdown',
      description: 'Download this Session transcript as a Markdown file',
    })
    const invoke = (name: string, rawInput: string) => descriptors.get(name)?.handler({ rawInput } as CommandInvocation)
    await expect(invoke('export', '')).resolves.toEqual({
      kind: 'success', text: 'Session log download requested.',
    })
    await expect(invoke('export', ' output.zip')).resolves.toEqual({
      kind: 'error', text: 'The Web /export command does not accept a path.',
    })
    await expect(invoke('export-md', '')).resolves.toEqual({
      kind: 'success', text: 'Session Markdown download requested.',
    })
    await expect(invoke('export-md', ' output.md')).resolves.toEqual({
      kind: 'error', text: 'The Web /export-md command does not accept a path.',
    })

    await fiber.dispose()
    expect(descriptors.size).toBe(0)
  })
})
