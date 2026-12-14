/** The NQ Web profile mounts layered memory, the NQ preset, the daily heartbeat, and the NQ capability rows. */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import type { Context } from '@deepseek-ai/cordis'
import { applyEntryPatches, entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { agentOn, harness, declare } from '../../../preset/agent-preset-registry/tests/harness.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const webAppRoot = fileURLToPath(new URL('../../../bundle/web-app/', import.meta.url))
const baseRoot = fileURLToPath(new URL('../../../bundle/base/', import.meta.url))

function loadPatch(file: string): { insert: EntryOptions[] }[] {
  return yaml.load(readFileSync(file, 'utf8'), { schema: entryListSchema }) as { insert: EntryOptions[] }[]
}

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })

describe('dsh-nq-web bundle', () => {
  it('declares the memory layer, capability mounts, NQ defaults, and heartbeat insert', () => {
    const manifest = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string[] } }
    }
    expect(manifest.dsh?.bundle?.patch).toEqual(['./cordis.patch.yml', './presets/nq-standard.patch.yml'])
    const patch = loadPatch(resolve(root, 'cordis.patch.yml'))
    expect(patch).toEqual([
      {
        insert: [
          {
            id: 'storage-sqlite',
            name: '@deepseek-ai/dsh-storage-sqlite',
            config: {
              path: { __jsExpr: "dshHomePath('storages', 'nq-memory.sqlite')" },
              journalMode: 'wal',
            },
          },
          {
            id: 'nq-memory',
            name: '@deepseek-ai/dsh-nq-memory',
            config: {
              defaultOwner: 'local',
              defaultChannel: 'web',
              shortTermTtlDays: 14,
              maxRecords: 5000,
              contextRecords: 6,
              contextMaxChars: 3600,
              snapshotMode: 'project-hybrid',
              autoConsolidate: true,
              decayDays: 60,
              purgeArchivedDays: 30,
              autoExtractDailyTokenBudget: 120000,
              autoExtractIdleMs: 6000,
            },
          },
          { id: 'nq-cache-guard', name: '@deepseek-ai/dsh-nq-cache-guard' },
          { id: 'nq-docs', name: '@deepseek-ai/dsh-nq-docs' },
          { id: 'nq-skill-store', name: '@deepseek-ai/dsh-nq-skill-store' },
          { id: 'nq-bundled-skills', name: '@deepseek-ai/dsh-skill-filesystem',
            config: { providerName: 'nq-bundled', includeDefaultRoots: false,
              bundledSkillDir: { __jsExpr: "process.getBuiltinModule('node:path').join(process.getBuiltinModule('node:path').dirname(process.getBuiltinModule('node:module').createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json')), 'skills')" } } },
          { id: 'ui-memory-center', name: '@deepseek-ai/dsh-client-ui-memory-center' },
          { id: 'ui-code-review', name: '@deepseek-ai/dsh-client-ui-code-review-local' },
          { id: 'nq-peer-chat', name: '@deepseek-ai/dsh-nq-peer-chat' },
          { id: 'nq-kb', name: '@deepseek-ai/dsh-nq-kb' },
          { id: 'nq-self-config', name: '@deepseek-ai/dsh-nq-web' },
          { id: 'ui-skill-store', name: '@deepseek-ai/dsh-client-ui-skill-store', disabled: true },
          {
            id: 'plugin-market',
            name: '@deepseek-ai/dsh-plugin-market',
            disabled: { __jsExpr: "!ctx.get('profileContext')" },
          },
          { id: 'ui-plugin-market', name: '@deepseek-ai/dsh-client-ui-plugin-market', disabled: true },
          {
            id: 'optional-session-search',
            name: 'cordis:group',
            group: true,
            isolate: { sessionQuery: true },
            config: [
              {
                id: 'optional-session-query-sqlite',
                name: '@deepseek-ai/dsh-session-query-sqlite',
                config: {
                  path: { __jsExpr: "dshHomePath('indexes', 'session-query.sqlite')" },
                  openAt: 'first-search',
                },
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
          {
            id: 'browser-use-playwright-mcp',
            name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
            config: {
              mode: 'launch',
              headless: true,
              coexist: true,
            },
          },
          { id: 'ui-stats', name: '@deepseek-ai/dsh-experimental-client-ui-stats' },
          { id: 'nq-rea', name: '@deepseek-ai/dsh-nq-rea', config: { enabled: false } },
        ],
      },
      {
        id: 'storage-domain',
        config: {
          backend: 'json',
          routes: {
            nq_memory: 'sqlite',
            nq_memory_project_policy: 'sqlite',
            nq_memory_automation: 'sqlite',
          },
        },
      },
      { id: 'session-title-llm', disabled: true },
      { id: 'agent-preset-registry', config: { default: 'nq-standard' } },
      { id: 'preset-standard', disabled: true },
      { id: 'preset-ptc', disabled: true },
      { id: 'preset-minimal', disabled: true },
      { id: 'preset-cordis', disabled: true },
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
      {
        insert: [
          {
            id: 'nq-heartbeat',
            name: '@deepseek-ai/dsh-nq-heartbeat',
            config: {
              enabled: false,
              failureAlerts: { enabled: true, gateway: { target: '', credentialsFile: '', headers: {} } },
            },
          },
        ],
      },
      { id: 'ui-settings-models', config: { welcomeNotice: false, credentialOnboarding: false, setupWizard: false } },
      { id: 'schedule', config: { userCreatedOnly: false } },
      { id: 'ui-chat', config: { compactionThresholdPercent: 90 } },
      { id: 'ui-plugin-manager', disabled: true },
      { id: 'ui-settings-plugins', disabled: true },
      { id: 'ui-settings-plugin-inventory', disabled: true },
    ])
  })

  it('composes the capability rows over base and web-app without a skipped patch', () => {
    const layers: PatchOptions[][] = [
      loadPatch(resolve(baseRoot, 'cordis.patch.yml')),
      ...['cordis.patch.yml', 'presets/standard.patch.yml', 'presets/ptc.patch.yml', 'presets/minimal.patch.yml', 'presets/cordis.patch.yml']
        .map(file => loadPatch(resolve(webAppRoot, file))),
      loadPatch(resolve(root, 'cordis.patch.yml')),
      loadPatch(resolve(root, 'presets/nq-standard.patch.yml')),
    ]
    const warnings: string[] = []
    const composed = applyEntryPatches([], structuredClone(layers.flat()), message => warnings.push(message))
    expect(warnings).toEqual([])
    const byId = new Map(composed.filter(row => typeof row.id === 'string').map(row => [row.id, row]))
    // One top-level row per id: a duplicate would silently replace the earlier layer.
    const topLevelIds = composed.flatMap(row => typeof row.id === 'string' ? [row.id] : [])
    expect(topLevelIds).toHaveLength(new Set(topLevelIds).size)

    const search = byId.get('optional-session-search')
    expect(search?.name).toBe('cordis:group')
    expect(search?.isolate).toEqual({ sessionQuery: true })
    expect((search?.config as EntryOptions[]).map(row => row.id)).toEqual(['optional-session-query-sqlite', 'optional-tool-session-query'])
    expect((search?.config as EntryOptions[])[0]?.config).toEqual({
      path: { __jsExpr: "dshHomePath('indexes', 'session-query.sqlite')" },
      openAt: 'first-search',
    })

    expect(byId.get('session-title-llm')?.disabled).toBe(true)
    const titles = byId.get('optional-session-title-all-prompts')
    expect(titles?.name).toBe('@deepseek-ai/dsh-session-title-all-prompts-llm')
    // Omitted provider/model inherit the current session's model route.
    expect(titles?.config).not.toHaveProperty('provider')
    expect(titles?.config).not.toHaveProperty('model')

    expect(byId.get('ui-settings-models')?.config).toMatchObject({ welcomeNotice: false, credentialOnboarding: false })
    expect(byId.get('ui-stats')?.disabled).toBeUndefined()
    expect(byId.get('ui-stats')?.name).toBe('@deepseek-ai/dsh-experimental-client-ui-stats')

    const heartbeat = byId.get('nq-heartbeat')
    expect(heartbeat?.name).toBe('@deepseek-ai/dsh-nq-heartbeat')
    expect(heartbeat?.config).toMatchObject({ enabled: false, failureAlerts: { enabled: true, gateway: { target: '' } } })
    expect(byId.get('preset-nq-standard')?.name).toBe('@deepseek-ai/dsh-agent-preset')
  })

  it('declares nq-standard with the standard tool set and the NQ persona', () => {
    const preset = loadPatch(resolve(root, 'presets/nq-standard.patch.yml'))
    expect(preset).toHaveLength(1)
    assert(preset[0])
    expect(preset[0].insert).toHaveLength(2)
    const row = preset[0].insert[0]
    assert(row)
    expect(row.id).toBe('preset-nq-standard')
    expect(row.name).toBe('@deepseek-ai/dsh-agent-preset')
    expect(row.config.id).toBe('nq-standard')
    expect(row.config.name).toBe('nousquest 标准')
    expect(row.config.order).toBe(0)

    const standard = loadPatch(resolve(webAppRoot, 'presets/standard.patch.yml'))[0]?.insert[0]
    assert(standard)
    const nqPlugins = row.config.plugins as EntryOptions[]
    const standardPlugins = standard.config.plugins as EntryOptions[]
    expect(nqPlugins.map(plugin => plugin.id)).toEqual(standardPlugins.map(plugin => plugin.id))
    for (const [index, plugin] of nqPlugins.entries()) {
      if (plugin.id === 'persona') continue
      if (plugin.id === 'compaction') {
        const standardPlugin = standardPlugins[index]
        assert(standardPlugin)
        const config = standardPlugin.config.map((child: EntryOptions) => child.id === 'compaction-basic'
          ? { ...child, config: { thresholdRatio: 0.9, headroomTokens: 0, maxTokens: 4096 } }
          : child)
        expect(plugin).toEqual({ ...standardPlugins[index], config })
      } else {
        expect(plugin).toEqual(standardPlugins[index])
      }
    }

    const persona = nqPlugins.find(plugin => plugin.id === 'persona')
    assert(persona)
    expect(persona.name).toBe('@deepseek-ai/dsh-persona')
    const prefix: string = persona.config.prefix
    expect(prefix).toContain('{{model}}')
    for (const anchor of ['先读后改', '最小改动', '项目类型识别', 'Git 安全', '命令风险分级', '日志分析', '部署护栏', '后台任务', 'memory_write', '注入边界']) {
      expect(prefix).toContain(anchor)
    }
  })

  it('registers nq-standard in the real preset registry', async () => {
    const ctx = await harness()
    contexts.push(ctx)
    const preset = loadPatch(resolve(root, 'presets/nq-standard.patch.yml'))
    const row = preset[0]?.insert[0]
    assert(row)
    await declare(ctx, row.config)
    const resolved = await ctx.agentPresets.resolve('nq-standard')
    expect(resolved.id).toBe('nq-standard')
    const listed = await ctx.agentPresets.list()
    const entry = listed.find(row => row.id === 'nq-standard')
    expect(entry?.name).toBe('nousquest 标准')
    expect(entry?.description).toContain('先读后改')
    expect(entry?.order).toBe(0)
  })

  it('keeps inherited tools out of Chrome conversations without masking other sessions', async () => {
    const ctx = await harness()
    contexts.push(ctx)
    ctx.effect(() => ctx.tools.register({
      name: 'test_global',
      description: 'Example global tool', parameters: { type: 'object', properties: {} },
      output: { schema: { type: 'string' }, render: () => [] },
      execute: () => Promise.resolve('example'),
    }))
    const preset = loadPatch(resolve(root, 'presets/nq-standard.patch.yml'))[0]?.insert[1]
    assert(preset)
    await declare(ctx, { ...preset.config, plugins: [] })
    await declare(ctx, { id: 'standard', plugins: [] })
    const chrome = await agentOn(ctx, 'chrome', 'nq-chrome')
    const standard = await agentOn(ctx, 'standard')
    expect(chrome.ctx.tools.definitions(scopeOf(chrome.ctx)).map(tool => tool.name)).not.toContain('test_global')
    expect(standard.ctx.tools.definitions(scopeOf(standard.ctx)).map(tool => tool.name)).toContain('test_global')
  })

  it('stacks the customization layer after base and web-app', () => {
    expect(PROFILE_TEMPLATES['nq-web']).toEqual({
      bundles: [
        '@deepseek-ai/dsh-base',
        '@deepseek-ai/dsh-web-app',
        '@deepseek-ai/dsh-nq-web',
        '@deepseek-ai/dsh-nq-context',
        '@deepseek-ai/dsh-nq-notify-me',
        '@deepseek-ai/dsh-nq-rewind',
        '@deepseek-ai/dsh-nq-plan-note',
        '@deepseek-ai/dsh-nq-purge',
        '@deepseek-ai/dsh-nq-deep-ptc',
      ],
    })
    expect(Object.keys(PROFILE_TEMPLATES).at(-1)).toBe('nq-web')
  })
})
