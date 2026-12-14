/** The NQ headless profile mounts the host-only NQ capability rows over the shipped headless composition. */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { applyEntryPatches, entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'

const root = fileURLToPath(new URL('..', import.meta.url))
const baseRoot = fileURLToPath(new URL('../../../bundle/base/', import.meta.url))
const headlessRoot = fileURLToPath(new URL('../../../bundle/headless/', import.meta.url))

function loadPatch(file: string): { insert: EntryOptions[] }[] {
  return yaml.load(readFileSync(file, 'utf8'), { schema: entryListSchema }) as { insert: EntryOptions[] }[]
}

describe('dsh-nq-headless bundle', () => {
  it('declares the NQ memory, cache-guard, and host capability insert layer', () => {
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string } }
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    const patch = yaml.load(
      readFileSync(resolve(root, manifest.dsh!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    )
    expect(patch).toEqual([
      {
        insert: [
          {
            id: 'nq-memory',
            name: '@deepseek-ai/dsh-nq-memory',
            config: {
              defaultOwner: 'local',
              defaultChannel: 'agent',
              shortTermTtlDays: 14,
              maxRecords: 5000,
              contextRecords: 6,
              contextMaxChars: 3600,
              snapshotMode: 'project',
            },
          },
          { id: 'nq-cache-guard', name: '@deepseek-ai/dsh-nq-cache-guard' },
          { id: 'nq-docs', name: '@deepseek-ai/dsh-nq-docs' },
          { id: 'nq-skill-store', name: '@deepseek-ai/dsh-nq-skill-store' },
          {
            id: 'optional-session-search',
            name: 'cordis:group',
            group: true,
            isolate: { sessionQuery: true },
            config: [
              {
                id: 'optional-session-query-sqlite',
                name: '@deepseek-ai/dsh-session-query-sqlite',
                config: { path: ':memory:', openAt: 'first-search' },
              },
              { id: 'optional-tool-session-query', name: '@deepseek-ai/dsh-tool-session-query' },
            ],
          },
          {
            id: 'optional-session-title-all-prompts',
            name: '@deepseek-ai/dsh-session-title-all-prompts-llm',
            config: {
              targetWords: 5,
              targetCjkCharacters: 10,
              maxInputBytes: 4096,
              maxOutputTokens: 64,
              timeoutMs: 60000,
            },
          },
          { id: 'session-stats', name: '@deepseek-ai/dsh-session-stats' },
          { id: 'nq-rea', name: '@deepseek-ai/dsh-nq-rea', config: { enabled: false } },
        ],
      },
      { id: 'session-title-llm', disabled: true },
      {
        id: 'permission',
        config: {
          presets: {
            'read-only': { sandbox: 'read-only', approval: 'ask', name: '只读', description: '只读检查；任何写入都需要批准。' },
            'workspace-write': { sandbox: 'workspace-write', approval: 'ask', name: '工作区写入', description: '可在工作区与允许的临时目录内写入；更大范围的操作需要批准。' },
            'danger-full-access': { sandbox: 'danger-full-access', approval: 'never', name: '完全访问', description: '完整文件访问，不再弹出批准提示；仅在可信环境使用。' },
          },
          defaultPreset: 'workspace-write',
        },
      },
    ])
  })

  it('composes the host capability rows over base and headless without a skipped patch', () => {
    const layers: PatchOptions[][] = [
      loadPatch(resolve(baseRoot, 'cordis.patch.yml')),
      loadPatch(resolve(headlessRoot, 'cordis.patch.yml')),
      loadPatch(resolve(root, 'cordis.patch.yml')),
    ]
    const warnings: string[] = []
    const composed = applyEntryPatches([], structuredClone(layers.flat()), message => warnings.push(message))
    expect(warnings).toEqual([])
    const byId = new Map(composed.filter(row => typeof row.id === 'string').map(row => [row.id, row]))
    const topLevelIds = composed.flatMap(row => typeof row.id === 'string' ? [row.id] : [])
    expect(topLevelIds).toHaveLength(new Set(topLevelIds).size)
    expect(byId.get('optional-session-search')?.isolate).toEqual({ sessionQuery: true })
    expect(byId.get('session-title-llm')?.disabled).toBe(true)
    expect(byId.get('optional-session-title-all-prompts')?.name).toBe('@deepseek-ai/dsh-session-title-all-prompts-llm')
    expect(byId.get('session-stats')?.name).toBe('@deepseek-ai/dsh-session-stats')
    // UI rows stay out of the headless composition.
    for (const id of ['ui-stats', 'ui-voice-input', 'speech-to-text', 'api-speech-to-text', 'ui-memory-center']) {
      expect(byId.has(id)).toBe(false)
    }
  })

  it('adds the customization layer after base and headless', () => {
    expect(PROFILE_TEMPLATES['nq-headless']).toEqual({
      bundles: [
        '@deepseek-ai/dsh-base',
        '@deepseek-ai/dsh-headless',
        '@deepseek-ai/dsh-nq-headless',
      ],
    })
    expect(Object.keys(PROFILE_TEMPLATES)).toContain('nq-headless')
  })
})
