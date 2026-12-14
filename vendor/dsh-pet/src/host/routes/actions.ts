/** Read-only discovery of configured pet instances and their callable animations. */
import { animationNames } from '../anim.ts';
import { readAllConfig } from '../config.ts';
import type { RouteResult } from '../http.ts';
import { readInstalledPairManifest } from '../pair-scenes.ts';
import { failResult, methodNotAllowed, okResult } from './result.ts';
import type { PetRouteDeps, RouteInput } from './types.ts';

/**
 * List actual configuration names without model access or playback side effects.
 * @param deps - Current pet configuration and media directories.
 * @param input - GET /actions; an optional pet query selects one instance.
 * @returns The current catalog, a lookup failure, or undefined for another route.
 */
export async function handleActionsRoutes(
  deps: Pick<PetRouteDeps, 'configPaths' | 'petConfigDir'>,
  input: RouteInput,
): Promise<RouteResult | undefined> {
  if (input.rest !== 'actions') return undefined;
  if (input.method !== 'GET') return methodNotAllowed();
  const requested = input.url.searchParams.get('pet')?.trim();
  if (requested === '') return failResult('pet-required', 'pet 不能留空；省略 pet 可查询全部宠物');
  try {
    const cfg = readAllConfig(deps.configPaths);
    const pets = Object.entries(cfg).flatMap(([assetRoot, conf]) => {
      const instances = conf.pets as Record<string, unknown>[];
      const selected = instances.filter(pet => requested === undefined || pet.id === requested);
      if (selected.length === 0) return [];
      const installed = readInstalledPairManifest({ assetRoot, petConfigDir: deps.petConfigDir });
      return selected.map(pet => ({
        id: String(pet.id),
        name: String(pet.name),
        assetRoot,
        display: pet.display,
        animations: animationNames(conf.animations),
        pairScenes: installed.scenes,
        pairAvailability: { status: installed.status, media: installed.media, ...(installed.reason ? { reason: installed.reason } : {}) },
      }));
    });
    if (requested !== undefined && pets.length === 0) return failResult('unknown-pet', '没有这只桌宠：' + requested);
    return okResult({ ok: true, apiVersion: 1, pets }, { 'Cache-Control': 'no-store' });
  } catch (error) {
    return failResult('generate-error', error instanceof Error ? error.message : String(error));
  }
}
