/** Bundled Lulu and Lumei assets and editable first-use configuration. */

import { constants, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { PACKAGE_ROOT } from './paths.ts';

/** Root of the bundled pet packs. */
export const BUILTIN_PET_DIR = join(PACKAGE_ROOT, 'assets', 'pet');

/**
 * Give each bundled pack an editable config without replacing an installed pack.
 * @param petDir - profile's editable pet directory.
 */
export function seedBundledPetConfigs(petDir: string): void {
  for (const id of ['lulu', 'lumei']) {
    const file = id + '-config.json';
    const source = join(BUILTIN_PET_DIR, file);
    if (!existsSync(source) || existsSync(join(petDir, id + '-config.jsonc'))) continue;
    if (existsSync(join(petDir, file))) continue;
    mkdirSync(petDir, { recursive: true, mode: 0o700 });
    try {
      copyFileSync(source, join(petDir, file), constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}
