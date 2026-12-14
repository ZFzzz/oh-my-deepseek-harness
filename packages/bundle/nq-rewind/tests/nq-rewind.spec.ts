/** The NQ wrapper mounts the vendored dsh-rewind-plugin plugin exactly once. */

import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { entryListSchema } from '@deepseek-ai/cordis-plugin-include'

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repositoryRoot = resolve(packageRoot, '../../..')
const vendoredRoot = join(repositoryRoot, 'vendor/dsh-rewind-plugin')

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

describe('dsh-nq-rewind bundle', () => {
  it('mounts the vendored plugin once with the recorded row', () => {
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      dsh?: { bundle?: { patch?: string } }
      dependencies?: Record<string, string>
    }
    expect(manifest.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(manifest.dependencies?.['dsh-rewind-plugin']).toBe('workspace:~')
    const patch = yaml.load(
      readFileSync(join(packageRoot, manifest.dsh!.bundle!.patch!), 'utf8'),
      { schema: entryListSchema },
    )
    expect(patch).toEqual([{
      insert: [{
        id: 'dsh-rewind-plugin',
        name: 'dsh-rewind-plugin',
      }],
    }])
  })

  it('keeps the vendored runtime byte-for-byte identical to the recorded integrity manifest', () => {
    const integrity = JSON.parse(
      readFileSync(join(packageRoot, 'upstream/integrity.json'), 'utf8'),
    ) as { upstream: string; algorithm: string; files: Record<string, string> }
    expect(integrity.upstream).toBe('dsh-rewind-plugin@0.22.0')
    expect(integrity.algorithm).toBe('sha256')
    expect(filesUnder(vendoredRoot)).toEqual(Object.keys(integrity.files).sort())
    for (const [file, expected] of Object.entries(integrity.files)) {
      const actual = createHash('sha256').update(readFileSync(join(vendoredRoot, file))).digest('hex')
      expect(actual, file).toBe(expected)
    }
  })
})
