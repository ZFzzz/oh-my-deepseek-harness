/** Default Nous·Quest desktop data directory resolution (~/.nqh, fully isolated from ~/.dsh). */

import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DSH_HOME_ENV,
  LEGACY_DSH_HOME_DIR_NAME,
  NQH_HOME_ENV,
  defaultNousQuestHome,
  expandHomePath,
  resolveDshHome,
} from '@deepseek-ai/dsh-home-paths'

async function entry(path: string) {
  try {
    return await lstat(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}

/**
 * Select Desktop's data directory before the Host or profile manager writes to it.
 *
 * Nous·Quest always defaults directly to `~/.nqh` and NEVER touches, reads, or
 * renames DeepSeek Harness's `~/.dsh` directory so both apps can coexist cleanly.
 *
 * Precedence:
 * 1. Explicit `NQH_HOME`
 * 2. Explicit `DSH_HOME` (ignored if it points to `~/.dsh`, to prevent DeepSeek
 *    Harness environment variables from hijacking Nous·Quest)
 * 3. `~/.nqh`
 *
 * @param env - Desktop's inherited environment.
 * @param userHome - the OS user's home.
 * @returns absolute data path.
 * @throws when the default `~/.nqh` path exists and is not a regular directory.
 */
export async function prepareDesktopHome(env: NodeJS.ProcessEnv, userHome = homedir()): Promise<{
  readonly path: string
}> {
  const explicitNqh = env[NQH_HOME_ENV]?.trim()
  if (explicitNqh) return { path: resolve(expandHomePath(explicitNqh)) }

  const explicitDsh = env[DSH_HOME_ENV]?.trim()
  if (explicitDsh) {
    const resolvedDsh = resolveDshHome(undefined, env)
    const legacyDshHome = resolve(join(userHome, LEGACY_DSH_HOME_DIR_NAME))
    const normalizedResolved = process.platform === 'win32' ? resolvedDsh.toLowerCase() : resolvedDsh
    const normalizedLegacy = process.platform === 'win32' ? legacyDshHome.toLowerCase() : legacyDshHome
    if (normalizedResolved !== normalizedLegacy) {
      return { path: resolvedDsh }
    }
  }

  const path = defaultNousQuestHome(userHome)
  const target = await entry(path)
  if (target !== undefined && !target.isDirectory()) {
    throw new Error(`Nous·Quest: ${path} is not a regular directory`)
  }
  return { path }
}
