import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { loadOptionalPatches } from '@deepseek-ai/dsh-app-boot'
import { pruneHoistedRuntimeShadows, upgradeDesktopConfiguration } from '../src/profile-upgrade.ts'

const roots: string[] = []
function setup() {
  const home = mkdtempSync(join(tmpdir(), 'desktop-upgrade-'))
  roots.push(home)
  const profile = join(home, 'profiles', 'desktop')
  mkdirSync(profile, { recursive: true })
  writeFileSync(join(profile, 'package.json'), '{"dependencies":{"plugin":"1.0.0"}}\n')
  const put = (file: string, text: string): void => {
    const path = join(home, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return { home, profile, put }
}
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

it('preserves all user settings across release upgrades while pruning only retired upstream rows', async () => {
  const { home, profile, put } = setup()
  const patch = '- id: ui-theme\n  config: {preference: dark}\n'
    + '- id: dsh-pet\n  disabled: true\n'
    + '- id: llm-pi-ai\n  config: {providers: {custom: {apiKeyEnv: CUSTOM_KEY}}}\n'
    + '- id: llm-deepseek\n  config: {baseURL: !!js "process.env.EXAMPLE_URL"}\n'
    + '- id: agent-default-model\n  config: {provider: custom, model: example}\n'
    + '- id: subagent\n  config: {maxActiveSubagents: 12, maxDepth: 3}\n'
    + '- id: subagent-model-selection-settings\n  config: {enabled: true}\n'
    + '- id: skill-filesystem\n  config: {roots: [./my-skills]}\n'
    + '- id: session-persistence-jsonl\n  config: {root: ./existing-sessions}\n'
    + '- insert:\n    - id: custom-provider\n      name: "@deepseek-ai/dsh-llm-pi-ai"\n      config: {}\n'
    + '    - id: ui-custom\n      name: custom-ui\n'
  put('profiles/desktop/cordis.patch.yml', patch)
  const featureFiles = ['dsh-pet/main-config.jsonc', 'dsh-pet/main-config.json']
  for (const file of featureFiles) put(file, '{"enabled":false}\n')
  const untouched = ['dsh-startup.json', 'boot-animation/selection.json', '.credentials.yaml', 'sessions/example.jsonl', 'profiles/desktop/node_modules/plugin/index.js', 'dsh-pet/memory.json']
  for (const file of untouched) put(file, 'retained private fixture\n')

  expect(await upgradeDesktopConfiguration(profile, '2.3.2')).toBe(true)

  const rows = loadOptionalPatches('test', join(profile, 'cordis.patch.yml'))!
  // Every user setting stays intact; ONLY retired `llm-deepseek` is removed.
  expect(rows.map(row => row.id ?? 'insert')).toEqual([
    'ui-theme', 'dsh-pet', 'llm-pi-ai', 'agent-default-model', 'subagent',
    'subagent-model-selection-settings', 'skill-filesystem', 'session-persistence-jsonl', 'insert',
  ])
  expect(rows.find(row => row.id === 'ui-theme')?.config).toEqual({ preference: 'dark' })
  expect(rows.find(row => row.id === 'dsh-pet')?.disabled).toBe(true)
  expect(rows.at(-1)?.insert?.map(row => row.id)).toEqual(['custom-provider', 'ui-custom'])
  const state = JSON.parse(readFileSync(join(profile, 'desktop-configuration-version.json'), 'utf8')) as { backup: string }
  expect(readFileSync(join(state.backup, 'profile/cordis.patch.yml'), 'utf8')).toBe(patch)
  expect(readFileSync(join(state.backup, 'profile/package.json'), 'utf8')).toBe(readFileSync(join(profile, 'package.json'), 'utf8'))
  for (const file of featureFiles) expect(readFileSync(join(home, file), 'utf8')).toBe('{"enabled":false}\n')
  for (const file of untouched) expect(readFileSync(join(home, file), 'utf8')).toBe('retained private fixture\n')
})

it('never resets user settings on subsequent version upgrades when no retired rows exist', async () => {
  const { profile, put } = setup()
  await upgradeDesktopConfiguration(profile, '2.3.1')
  const patch = '- id: ui-theme\n  config: {preference: dark}\n- id: ui-settings-general\n  config: {language: zh}\n'
  put('profiles/desktop/cordis.patch.yml', patch)
  expect(await upgradeDesktopConfiguration(profile, '2.3.1')).toBe(false)
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(patch)
  expect(await upgradeDesktopConfiguration(profile, '2.3.2')).toBe(false)
  // User settings remain byte-for-byte untouched across the upgrade!
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(patch)
})

it('preserves all custom groups and settings intact across upgrades', async () => {
  const { profile, put } = setup()
  const raw = JSON.stringify([
    { insert: [{ id: 'custom-group', name: 'cordis:group', group: true, config: [
      { id: 'custom-model', name: '@deepseek-ai/dsh-llm-pi-ai', config: { providers: {} } },
      { id: 'custom-theme', name: 'theme', config: {} },
    ] }] },
    { id: 'custom-model', config: { providers: { retained: { apiKeyEnv: 'RETAINED_KEY' } } } },
  ])
  put('profiles/desktop/cordis.patch.yml', raw)
  expect(await upgradeDesktopConfiguration(profile, '2.3.2')).toBe(false)
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(raw)
})

it.each(['{broken', '{}', '{"version":5}'])('refuses an invalid upgrade record %s without changing configuration', async (state) => {
  const { profile, put } = setup()
  put('profiles/desktop/desktop-configuration-version.json', state)
  put('profiles/desktop/cordis.patch.yml', '[]\n')
  await expect(upgradeDesktopConfiguration(profile, '2.3.2')).rejects.toThrow()
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe('[]\n')
  expect(existsSync(join(profile, 'upgrade-backups'))).toBe(false)
})

it('refuses an unreadable configuration file instead of discarding it', async () => {
  const { profile, put } = setup()
  put('profiles/desktop/cordis.patch.yml', ': invalid')
  await expect(upgradeDesktopConfiguration(profile, '2.3.2')).rejects.toThrow()
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(': invalid')
  expect(existsSync(join(profile, 'desktop-configuration-version.json'))).toBe(false)
})

it('leaves configuration unchanged when backup cannot be created for retired-row cleanup', async () => {
  const { profile, put } = setup()
  const raw = JSON.stringify([{ id: 'llm-deepseek', config: {} }])
  put('profiles/desktop/cordis.patch.yml', raw)
  put('profiles/desktop/upgrade-backups', 'blocked')
  await expect(upgradeDesktopConfiguration(profile, '2.3.2')).rejects.toThrow()
  expect(readFileSync(join(profile, 'cordis.patch.yml'), 'utf8')).toBe(raw)
  expect(existsSync(join(profile, 'desktop-configuration-version.json'))).toBe(false)
})

it('retires account and built-in deepseek-official registrations while retaining all other settings and private credential files', async () => {
  const { home, profile, put } = setup()
  put('profiles/desktop/cordis.patch.yml', JSON.stringify([
    { id: 'deepseek-account', config: { platformOrigin: 'https://platform.example' } },
    { id: 'llm-deepseek-account', config: {} },
    { insert: [{ id: 'old-account-route', name: '@deepseek-ai/dsh-llm-deepseek-account', config: {} }] },
    { id: 'llm-deepseek', config: { apiKeyEnv: 'CUSTOM_KEY' } },
    { id: 'agent-default-model', config: { provider: 'deepseek-official', model: 'deepseek-flash' } },
    { id: 'ui-theme', config: { preference: 'dark' } },
    { id: 'llm-pi-ai', config: { providers: { custom: { apiKeyEnv: 'CUSTOM_KEY' } } } },
  ]))
  put('.credentials.yaml', 'CUSTOM_KEY: retained-private-fixture\n')
  expect(await upgradeDesktopConfiguration(profile, '2.3.2')).toBe(true)
  expect(loadOptionalPatches('test', join(profile, 'cordis.patch.yml'))).toEqual([
    { id: 'ui-theme', config: { preference: 'dark' } },
    { id: 'llm-pi-ai', config: { providers: { custom: { apiKeyEnv: 'CUSTOM_KEY' } } } },
  ])
  expect(readFileSync(join(home, '.credentials.yaml'), 'utf8')).toBe('CUSTOM_KEY: retained-private-fixture\n')
})

it('prunes stale hoisted @deepseek-ai runtime shadows while keeping direct profile dependencies', () => {
  const { profile, put } = setup()
  writeFileSync(join(profile, 'package.json'), JSON.stringify({
    dependencies: { '@deepseek-ai/dsh-subagent-codex': '0.2.2-rc.1' },
  }))
  put('profiles/desktop/node_modules/@deepseek-ai/dsh-subagent-codex/package.json', '{"name":"@deepseek-ai/dsh-subagent-codex","version":"0.2.2-rc.1"}\n')
  put('profiles/desktop/node_modules/@deepseek-ai/dsh-tool-subagent/package.json', '{"name":"@deepseek-ai/dsh-tool-subagent","version":"0.2.2-rc.1"}\n')
  put('profiles/desktop/node_modules/@deepseek-ai/dsh-current-match/package.json', '{"name":"@deepseek-ai/dsh-current-match","version":"2.3.2"}\n')

  const pruned = pruneHoistedRuntimeShadows(profile, '2.3.2')

  expect(pruned).toEqual(['@deepseek-ai/dsh-tool-subagent'])
  expect(existsSync(join(profile, 'node_modules/@deepseek-ai/dsh-tool-subagent'))).toBe(false)
  expect(existsSync(join(profile, 'node_modules/@deepseek-ai/dsh-subagent-codex'))).toBe(true)
  expect(existsSync(join(profile, 'node_modules/@deepseek-ai/dsh-current-match'))).toBe(true)
})
