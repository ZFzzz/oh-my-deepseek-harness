/** Target engine and transitive installed packages for Office process sidecars. */

/**
 * Select the declared native engine, or WASM when the target has no native package.
 * @param manifest - Installed kit manifest.
 * @param target - Distribution platform and CPU.
 * @returns Engine package suffix.
 */
export function selectOfficeEngine(manifest: { optionalDependencies?: Record<string, string> }, target: { platform: string; arch: string }): string

/**
 * Whether the distribution ships without a bundled engine and resolves one at runtime.
 * @param target - Distribution platform.
 * @returns True when packaging must tolerate a missing engine.
 */
export function officeEngineOnDemand(target: { platform: string }): boolean

/**
 * Identify engine package directories omitted from an on-demand distribution.
 * @param path - Path relative to the production node_modules directory.
 * @returns Omission reason, or undefined when the entry must be copied.
 */
export function onDemandOfficeEngineExclusion(path: string): string | undefined

/**
 * Return absolute package directories inside the installed project, rejecting an incomplete closure.
 * @param staging - Symlink-free installed Node project.
 * @param target - Distribution platform and CPU.
 * @param options - On-demand distributions omit a missing engine instead of rejecting.
 * @returns Installed package directories.
 */
export function officePackageDirectories(staging: string, target: { platform: string; arch: string }, options?: { engineOnDemand?: boolean }): Promise<string[]>
