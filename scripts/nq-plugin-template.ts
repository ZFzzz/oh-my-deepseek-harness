/**
 * Nous·Quest plugin scaffolder: copy `examples/plugin-template` into a new
 * workspace package with the slug, package name, description, and relative
 * TypeScript paths rewritten for the target location.
 *
 * Usage: `pnpm run nq:plugin:new <slug> [--name <pkg>] [--target <dir>]
 * [--description <text>]`. The default package name is `@nq-plugins/<slug>`
 * and the default target is `packages/experimental/<slug>`. Existing targets
 * are refused so the scaffolder never overwrites work in progress.
 *
 * @module scripts/nq-plugin-template
 */
import { cpSync, existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Parsed scaffolder invocation. */
export interface PluginTemplateOptions {
  /** Lowercase plugin slug; becomes the plugin row name and tool name. */
  readonly slug: string
  /** npm package name written into package.json and the docs. */
  readonly name: string
  /** Absolute target directory for the new package. */
  readonly target: string
  /** One-line package description. */
  readonly description: string
}

/** Shape of the template tsconfig fields the scaffolder rewrites. */
interface TemplateTsconfig {
  extends?: string
  references?: { path: string }[]
}

const SLUG_PATTERN = /^[a-z][a-z0-9-]*$/
const NAME_PATTERN = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/
const TEMPLATE_DESCRIPTION = 'Nous·Quest plugin template: one configurable greeting tool'
const TEMPLATE_README_DESCRIPTION = 'Nous·Quest plugin template: one configurable greeting tool to copy for new plugins.'
const TEMPLATE_README_ZH_DESCRIPTION = 'Nous·Quest 插件模板：一个可配置问候工具，复制即可开始新插件。'
const USAGE = 'usage: pnpm run nq:plugin:new <slug> [--name <pkg>] [--target <dir>] [--description <text>]'

/**
 * Parse scaffolder arguments into validated options with defaults applied.
 * @param argv - Arguments after the script name.
 * @param root - Repository root used to resolve the target directory.
 * @returns The parsed options with an absolute target path.
 * @throws When the slug is missing or invalid, a flag lacks a value, an
 * unknown flag appears, or the package name is not a valid npm name.
 */
export function parsePluginTemplateArguments(argv: readonly string[], root: string): PluginTemplateOptions {
  const tokens = [...argv]
  let slug: string | undefined
  let name: string | undefined
  let target: string | undefined
  let description: string | undefined
  while (tokens.length > 0) {
    const token = tokens.shift()
    if (token === undefined) break
    if (token === '--name' || token === '--target' || token === '--description') {
      const value = tokens.shift()
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`nq-plugin-template: ${token} requires a value`)
      }
      if (token === '--name') name = value
      else if (token === '--target') target = value
      else description = value
      continue
    }
    if (token.startsWith('--')) throw new Error(`nq-plugin-template: unknown flag ${token}`)
    if (slug !== undefined) throw new Error(`nq-plugin-template: unexpected argument ${JSON.stringify(token)}`)
    slug = token
  }
  if (slug === undefined) throw new Error(`nq-plugin-template: missing <slug>; ${USAGE}`)
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(`nq-plugin-template: invalid slug ${JSON.stringify(slug)}; expected lowercase letters, digits, and dashes, starting with a letter`)
  }
  const packageName = name ?? `@nq-plugins/${slug}`
  if (!NAME_PATTERN.test(packageName)) {
    throw new Error(`nq-plugin-template: invalid package name ${JSON.stringify(packageName)}`)
  }
  return {
    slug,
    name: packageName,
    target: resolve(root, target ?? join('packages', 'experimental', slug)),
    description: description ?? `Nous·Quest plugin: ${slug}`,
  }
}

/**
 * Copy the template into the target directory with every placeholder
 * rewritten for the new plugin and the target's depth in the repository.
 * @param root - Repository root that contains `examples/plugin-template`.
 * @param options - Parsed scaffolder options.
 * @returns Written file paths relative to the repository root, sorted.
 * @throws When the target directory already exists.
 */
export function scaffoldPlugin(root: string, options: PluginTemplateOptions): string[] {
  const templateDir = join(root, 'examples', 'plugin-template')
  if (existsSync(options.target)) {
    throw new Error(`nq-plugin-template: target already exists: ${options.target}`)
  }
  cpSync(templateDir, options.target, { recursive: true })
  const testFrom = join(options.target, 'tests', 'hello.spec.ts')
  if (options.slug !== 'hello' && existsSync(testFrom)) {
    renameSync(testFrom, join(options.target, 'tests', `${options.slug}.spec.ts`))
  }
  const rootRel = toPosix(relative(options.target, root))
  const written: string[] = []
  for (const entry of readdirSync(options.target, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const absolute = join(entry.parentPath, entry.name)
    let text = rewriteTemplateText(readFileSync(absolute, 'utf8'), options, rootRel)
    if (entry.name === 'tsconfig.json') text = rewriteTsconfig(text, options.target, root)
    writeFileSync(absolute, text)
    written.push(toPosix(relative(root, absolute)))
  }
  return written.sort()
}

/**
 * Rewrite template placeholders: the hello slug, the package name, the
 * package and README descriptions, and the depth-relative docs links.
 * @param text - Original template file content.
 * @param options - Parsed scaffolder options.
 * @param rootRel - POSIX relative path from the target directory to the root.
 * @returns The rewritten file content.
 */
function rewriteTemplateText(text: string, options: PluginTemplateOptions, rootRel: string): string {
  return text
    .replace(/\bhello\b/g, options.slug)
    .replaceAll(`@nq-plugins/${options.slug}`, options.name)
    .replaceAll(JSON.stringify(TEMPLATE_DESCRIPTION), JSON.stringify(options.description))
    .replaceAll(JSON.stringify(TEMPLATE_README_DESCRIPTION), JSON.stringify(options.description))
    .replaceAll(JSON.stringify(TEMPLATE_README_ZH_DESCRIPTION), JSON.stringify(options.description))
    .replaceAll('../../docs/', `${rootRel}/docs/`)
}

/**
 * Rewrite the template tsconfig so `extends` and project references resolve
 * from the target directory instead of the template's own location.
 * @param text - Original tsconfig.json content.
 * @param target - Absolute target directory of the new package.
 * @param root - Repository root.
 * @returns The rewritten tsconfig.json content with a trailing newline.
 */
function rewriteTsconfig(text: string, target: string, root: string): string {
  const config = JSON.parse(text) as TemplateTsconfig
  config.extends = toPosix(relative(target, join(root, 'tsconfig.base.json')))
  const references = ['vendor/cordis', 'vendor/schemastery', 'packages/core/tools']
  config.references = references.map(path => ({ path: toPosix(relative(target, join(root, path))) }))
  return `${JSON.stringify(config, undefined, 2)}\n`
}

/**
 * Convert a platform path to POSIX separators for tsconfig and doc links.
 * @param path - Platform-specific relative path.
 * @returns The path with forward slashes.
 */
function toPosix(path: string): string {
  return path.split(sep).join('/')
}

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Scaffolder entry point. */
function main(): void {
  const argv = process.argv.slice(2)
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(USAGE)
    return
  }
  let options: PluginTemplateOptions
  try {
    options = parsePluginTemplateArguments(argv, root)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  let written: string[]
  try {
    written = scaffoldPlugin(root, options)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  console.log(`Created ${options.name} at ${options.target}`)
  for (const file of written) console.log(`  ${file}`)
  console.log('Next: pnpm install, then mount the row from cordis.patch.example.yml in your profile overlay.')
}

if (import.meta.main) main()
