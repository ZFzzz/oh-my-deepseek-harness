/**
 * The plugin scaffolder contract: argument parsing and defaults, template
 * rewriting (slug, package name, descriptions, depth-relative paths), test
 * file renaming, and refusal to overwrite an existing target.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { parsePluginTemplateArguments, scaffoldPlugin } from './nq-plugin-template.ts'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

describe('parsePluginTemplateArguments', () => {
  it('applies the default name, target, and description', () => {
    expect(parsePluginTemplateArguments(['my-plugin'], root)).toEqual({
      slug: 'my-plugin',
      name: '@nq-plugins/my-plugin',
      target: join(root, 'packages', 'experimental', 'my-plugin'),
      description: 'Nous·Quest plugin: my-plugin',
    })
  })

  it('honors --name, --target, and --description', () => {
    const parsed = parsePluginTemplateArguments([
      'greeter', '--name', '@acme/greeter', '--target', 'plugins/greeter', '--description', '问候插件',
    ], root)
    expect(parsed.name).toBe('@acme/greeter')
    expect(parsed.target).toBe(join(root, 'plugins', 'greeter'))
    expect(parsed.description).toBe('问候插件')
  })

  it('rejects invalid slugs', () => {
    for (const slug of ['My-Plugin', '1plugin', '插件', 'has space', '']) {
      expect(() => parsePluginTemplateArguments([slug], root)).toThrow(/invalid slug|missing <slug>/)
    }
  })

  it('rejects a missing slug, unknown flags, and valueless flags', () => {
    expect(() => parsePluginTemplateArguments([], root)).toThrow(/missing <slug>/)
    expect(() => parsePluginTemplateArguments(['ok', '--bogus'], root)).toThrow(/unknown flag/)
    expect(() => parsePluginTemplateArguments(['ok', '--name'], root)).toThrow(/requires a value/)
    expect(() => parsePluginTemplateArguments(['ok', 'extra'], root)).toThrow(/unexpected argument/)
  })

  it('rejects an invalid package name', () => {
    expect(() => parsePluginTemplateArguments(['ok', '--name', 'Not Valid'], root)).toThrow(/invalid package name/)
  })
})

describe('scaffoldPlugin', () => {
  const temps: string[] = []

  afterEach(() => {
    for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  function scaffold(argv: readonly string[]) {
    const temp = mkdtempSync(join(tmpdir(), 'nq-plugin-template-'))
    temps.push(temp)
    const target = join(temp, 'packages', 'experimental', argv[0] ?? 'unused')
    const options = parsePluginTemplateArguments([...argv, '--target', target], root)
    const written = scaffoldPlugin(root, options)
    return { target, written, options }
  }

  it('rewrites the slug, package name, and test file for the target depth', () => {
    const { target, written } = scaffold(['my-plugin'])
    const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')) as { name: string; description: string }
    expect(pkg.name).toBe('@nq-plugins/my-plugin')
    expect(pkg.description).toBe('Nous·Quest plugin: my-plugin')
    const source = readFileSync(join(target, 'src', 'index.ts'), 'utf8')
    expect(source).toContain("export const name = 'my-plugin'")
    expect(source).toContain("name: 'my-plugin',")
    expect(source).not.toMatch(/\bhello\b/)
    expect(existsSync(join(target, 'tests', 'my-plugin.spec.ts'))).toBe(true)
    expect(existsSync(join(target, 'tests', 'hello.spec.ts'))).toBe(false)
    expect(written.some(file => file.endsWith('tests/my-plugin.spec.ts'))).toBe(true)
    const patch = readFileSync(join(target, 'cordis.patch.example.yml'), 'utf8')
    expect(patch).toContain('id: my-plugin')
    expect(patch).toContain("'@nq-plugins/my-plugin'")
  })

  it('rewrites tsconfig extends and references so they resolve from the target', () => {
    const { target } = scaffold(['depth-check'])
    const config = JSON.parse(readFileSync(join(target, 'tsconfig.json'), 'utf8')) as {
      extends: string
      references: { path: string }[]
    }
    expect(existsSync(join(target, config.extends))).toBe(true)
    expect(config.references.length).toBe(3)
    for (const reference of config.references) {
      expect(existsSync(join(target, reference.path))).toBe(true)
    }
  })

  it('rewrites README doc links for the target depth in both languages', () => {
    const { target } = scaffold(['link-check'])
    for (const readme of ['README.md', 'README.zh.md']) {
      const text = readFileSync(join(target, readme), 'utf8')
      const match = /\((\.\.[^)]*adding-a-tool[^)]*)\)/.exec(text)
      expect(match).not.toBeNull()
      expect(existsSync(join(target, match?.[1] ?? ''))).toBe(true)
    }
  })

  it('applies a custom name and description to package.json and both READMEs', () => {
    const { target } = scaffold(['greeter', '--name', '@acme/greeter', '--description', '问候插件'])
    const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')) as { name: string; description: string }
    expect(pkg.name).toBe('@acme/greeter')
    expect(pkg.description).toBe('问候插件')
    for (const readme of ['README.md', 'README.zh.md']) {
      expect(readFileSync(join(target, readme), 'utf8')).toContain('问候插件')
    }
    expect(readFileSync(join(target, 'src', 'index.ts'), 'utf8')).toContain('@module @acme/greeter')
  })

  it('keeps the hello test file name when the slug is hello', () => {
    const { target } = scaffold(['hello'])
    expect(existsSync(join(target, 'tests', 'hello.spec.ts'))).toBe(true)
  })

  it('refuses to overwrite an existing target', () => {
    const { target, options } = scaffold(['taken'])
    expect(() => scaffoldPlugin(root, options)).toThrow(/target already exists/)
    expect(existsSync(join(target, 'package.json'))).toBe(true)
  })
})
