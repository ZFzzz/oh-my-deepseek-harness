/** Bundled NQ Web and standalone review skill discovery, resource reads, and validation. */
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { interpolate } from '@deepseek-ai/cordis-plugin-loader'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as SkillFileSystem from '@deepseek-ai/dsh-skill-filesystem'
import { load } from 'js-yaml'
import { assert, expect, it } from 'vitest'

const name = 'private-code-review'
const bundledDir = fileURLToPath(new URL(`../skills/${name}`, import.meta.url))
const standaloneDir = fileURLToPath(new URL(`../../../../standalone-skills/${name}`, import.meta.url))
const patchUrl = new URL('../../../bundle/nq-web/cordis.patch.yml', import.meta.url)

it.for(['nq-web', 'standalone'] as const)('discovers private review skill with its packaged distribution (%s)', async (distribution, test) => {
  const temp = await mkdtemp(join(tmpdir(), 'private-review-'))
  test.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const ctx = new Context()
  test.onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SkillRegistry)

  const customRoot = join(temp, 'skills')
  let config: SkillFileSystem.Config
  if (distribution === 'nq-web') {
    const patches = load(await readFile(patchUrl, 'utf8'), { schema: entryListSchema }) as PatchOptions[]
    const row = patches.flatMap(patch => patch.insert ?? []).find(entry => entry.id === 'nq-bundled-skills')
    assert(row?.name === '@deepseek-ai/dsh-skill-filesystem' && !row.disabled)
    config = interpolate({ baseUrl: patchUrl.href }, row.config) as SkillFileSystem.Config
    expect(config).toMatchObject({ providerName: 'nq-bundled', includeDefaultRoots: false })
  } else {
    await cp(standaloneDir, join(customRoot, name), { recursive: true })
    config = { includeDefaultRoots: false, customSkillDirs: [customRoot] }
  }
  await ctx.plugin(SkillFileSystem, { ...config, watch: false, dshHome: join(temp, '.dsh'), agentsHome: join(temp, '.agents') })

  const lookup = { cwd: temp }
  const summaries = await ctx.skills.list(lookup)
  if (distribution === 'nq-web') {
    expect(summaries).toContainEqual(expect.objectContaining({ name: 'agent-experience', source: 'bundled', provider: 'nq-bundled' }))
    expect(summaries).toContainEqual(expect.objectContaining({ name, source: 'bundled', provider: 'nq-bundled' }))
  } else {
    expect(summaries.find(skill => skill.name === name)).toMatchObject({ name, source: 'custom', provider: 'filesystem' })
  }

  const skill = await ctx.skills.get(name, lookup)
  assert(skill?.resourceBase?.kind === 'directory')
  const base = skill.resourceBase.path
  expect(await readFile(join(base, 'SKILL.md'), 'utf8')).toContain('name: private-code-review')

  const references = [...skill.content.matchAll(/`(references\/[^`\n]+)`/gu)].map(match => match[1]!)
  expect(references).toEqual(expect.arrayContaining(['references/javascript.md', 'references/report.schema.json']))
  for (const resource of new Set(references)) {
    expect(resource).toMatch(/^references\/[\w.-]+\.(?:md|json)$/u)
    const text = await readFile(join(base, resource), 'utf8')
    if (resource === 'references/report.schema.json') {
      expect(JSON.parse(text)).toMatchObject({ type: 'object', required: expect.arrayContaining(['findings', 'coverage']) })
    } else {
      expect(text.trim(), resource).not.toBe('')
    }
  }

  // A registry lookup accepts a skill name, not a file path (even one that exists).
  for (const invalid of ['missing-review-skill', `${name}/references/javascript.md`, join(base, 'SKILL.md')]) {
    expect(await ctx.skills.get(invalid, lookup)).toBeUndefined()
  }
})

it('keeps bundled and standalone private-code-review scripts and SKILL.md in sync', async () => {
  for (const rel of [
    'SKILL.md',
    'scripts/prepare_review.py',
    'scripts/verify_coverage.py',
    'scripts/render_report.py',
    'scripts/report.html',
  ]) {
    const bundled = await readFile(join(bundledDir, rel), 'utf8')
    const standalone = await readFile(join(standaloneDir, rel), 'utf8')
    expect(standalone, rel).toBe(bundled)
  }
})

it('runs prepare_review.py accurately on non-HEAD branch snapshots, monorepos, Vue/React/Java/SQL, and callers', async test => {
  const temp = await mkdtemp(join(tmpdir(), 'private-review-git-'))
  test.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const repo = join(temp, 'repo')
  const out = join(temp, 'out')
  await mkdir(join(repo, 'frontend/src'), { recursive: true })
  await mkdir(join(repo, 'backend/src'), { recursive: true })

  const git = (...args: string[]) => execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'Tester', GIT_COMMITTER_EMAIL: 't@example.com' },
  })
  git('init', '-b', 'main')
  await writeFile(join(repo, 'frontend/package.json'), JSON.stringify({ dependencies: { vue: '^3.4.0', react: '^18.3.0' }, devDependencies: { typescript: '^5.6.0' } }))
  await writeFile(join(repo, 'backend/pom.xml'), '<project><parent><artifactId>spring-boot-starter-parent</artifactId><version>3.2.5</version></parent><properties><java.version>17</java.version></properties></project>')
  await writeFile(join(repo, 'frontend/src/consumer.ts'), 'import { processOrderSettlement } from "./OrderApi"\nexport const run = () => processOrderSettlement()\n')
  git('add', '.')
  git('commit', '-m', 'chore: init monorepo')

  git('checkout', '-b', 'feat/audit')
  await writeFile(join(repo, 'frontend/src/regex-safe.ts'), 'export function parseParens(s: string) {\n  const re = /^\\([^)]*\\)$/;\n  return re.test(s);\n}\n')
  await writeFile(join(repo, 'frontend/src/Broken.vue'), '<template><div>ok</div></template>\n<script setup lang="ts">\nexport function broken() {\n  const x = 1\n</script>\n')
  await writeFile(join(repo, 'frontend/src/Component.tsx'), 'import { useEffect } from "react"\nexport function Demo() {\n  useEffect(async () => { await fetch("/api/orders") }, [])\n  return <div />\n}\n')
  await writeFile(join(repo, 'frontend/src/OrderApi.ts'), 'export function processOrderSettlement() {\n  return true\n}\n')
  await writeFile(join(repo, 'backend/src/OrderService.java'), [
    'import javax.persistence.Entity;',
    'public class OrderService {',
    '  @Value("${app.name}")',
    '  private String appName;',
    '  public String query() {',
    '    this.helper();',
    '    return """',
    '      SELECT (1',
    '    """;',
    '  }',
    '  private void helper() {}',
    '}',
  ].join('\n') + '\n')
  await writeFile(join(repo, 'backend/src/OrderMapper.xml'), '<mapper>\n  <select id="list">SELECT id FROM orders ORDER BY ${sortCol}</select>\n</mapper>\n')
  await writeFile(join(repo, 'backend/src/OrderServiceTest.java'), 'public class OrderServiceTest {\n  String apiKey = "super_secret_test_token_1234567890";\n}\n')
  git('add', '.')
  git('commit', '-m', 'feat: audit fixtures\n\nEnsure settlement retry stays idempotent')
  // Switch back to main so feat/audit files do not exist on disk in the working tree.
  git('checkout', 'main')

  execFileSync('python3', ['-I', join(bundledDir, 'scripts/prepare_review.py'), '--repo', repo, '--range', 'main...feat/audit', '--out', out], { encoding: 'utf8' })
  const brief = JSON.parse(await readFile(join(out, 'review_brief.json'), 'utf8'))

  expect(brief.repo_meta.vue_version).toContain('vue3')
  expect(brief.repo_meta.react_version).toBe('^18.3.0')
  expect(brief.repo_meta.spring).toBe(true)
  expect(brief.repo_meta.spring_boot_version).toBe('3.2.5')
  expect(brief.commits[0]).toContain('Ensure settlement retry stays idempotent')

  const signals: Array<{ rule: string; path: string }> = brief.signals
  expect(signals).toContainEqual(expect.objectContaining({ rule: 'SYN-BRACKET-UNCLOSED', path: 'frontend/src/Broken.vue' }))
  expect(signals).toContainEqual(expect.objectContaining({ rule: 'REACT-ASYNC-EFFECT', path: 'frontend/src/Component.tsx' }))
  expect(signals).toContainEqual(expect.objectContaining({ rule: 'JV-SB3-JAVAX', path: 'backend/src/OrderService.java' }))
  expect(signals).toContainEqual(expect.objectContaining({ rule: 'SEC-SQL-INJ', path: 'backend/src/OrderMapper.xml' }))

  // False-positive guards
  expect(signals.filter(s => s.path === 'frontend/src/regex-safe.ts' && s.rule.startsWith('SYN-'))).toEqual([])
  expect(signals.filter(s => s.path === 'backend/src/OrderService.java' && ['SYN-BRACKET-UNCLOSED', 'SYN-BRACKET-MISMATCH', 'SEC-SQL-INJ', 'JV-TX-SELF'].includes(s.rule))).toEqual([])
  expect(signals.filter(s => s.path === 'backend/src/OrderServiceTest.java' && s.rule === 'SEC-HARDCODED-SECRET')).toEqual([])

  // Caller index & test-file deprioritization
  const orderApi = brief.files.find((f: { path: string }) => f.path === 'frontend/src/OrderApi.ts')
  expect(orderApi?.callers?.processOrderSettlement?.[0]).toContain('frontend/src/consumer.ts')
  const testFile = brief.files.find((f: { path: string }) => f.path === 'backend/src/OrderServiceTest.java')
  expect(testFile?.is_test).toBe(true)
  expect(brief.files[0].path).not.toBe('backend/src/OrderServiceTest.java')
})

it('rejects placeholder coverage notes and renders HTML with copy controls, P0-P3 filters, and light theme', async test => {
  const temp = await mkdtemp(join(tmpdir(), 'private-review-render-'))
  test.onTestFinished(() => rm(temp, { recursive: true, force: true }))
  const exampleReport = join(standaloneDir, 'examples/report.json')
  const exampleTargets = join(standaloneDir, 'examples/targets.json')

  // 1. Placeholder coverage note must fail verify_coverage.py
  const badReport = JSON.parse(await readFile(exampleReport, 'utf8'))
  badReport.coverage.lines[0].note = '待填写：记录实际核对的分支'
  const badReportPath = join(temp, 'bad-report.json')
  await writeFile(badReportPath, JSON.stringify(badReport))
  expect(() => execFileSync('python3', ['-I', join(bundledDir, 'scripts/verify_coverage.py'), exampleTargets, badReportPath], { stdio: 'pipe' })).toThrow()

  // 2. Invalid schema field must fail render_report.py
  const invalidSide = JSON.parse(await readFile(exampleReport, 'utf8'))
  invalidSide.findings[0].side = 'right'
  const invalidSidePath = join(temp, 'invalid-side.json')
  await writeFile(invalidSidePath, JSON.stringify(invalidSide))
  expect(() => execFileSync('python3', ['-I', join(bundledDir, 'scripts/render_report.py'), invalidSidePath, '--manifest', exampleTargets, '--output-dir', temp, '--no-open'], { stdio: 'pipe' })).toThrow()

  // 3. Valid example report renders cleanly with copy controls, P0-P3 filters, and light-only theme
  const outRaw = execFileSync('python3', ['-I', join(bundledDir, 'scripts/render_report.py'), exampleReport, '--manifest', exampleTargets, '--output-dir', temp, '--no-open'], { encoding: 'utf8' })
  const { html: htmlPath } = JSON.parse(outRaw) as { html: string }
  const html = await readFile(htmlPath, 'utf8')
  for (const token of ['data-filter="P0"', 'data-filter="P1"', 'data-filter="P2"', 'data-filter="P3"', 'data-filter="quality"', 'data-filter="question"', 'id="copy-summary"', 'class="copy-btn"', 'id="md-summary"']) {
    expect(html).toContain(token)
  }
  expect(html).not.toContain('prefers-color-scheme: dark')
  expect(html).not.toContain('$markdown_summary')
})
