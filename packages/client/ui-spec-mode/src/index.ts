/**
 * Spec mode control plugin, node half. Pure UI plugin: the empty apply exists
 * so the plugin appears in the host cordis.yml / Loader; the browser half ships
 * via exports["./client"], discovered through the package.json dsh.client
 * declaration. Spec behavior itself (the logged mode, the `spec` projection
 * unit, the `/spec` command, and the skill admission gate) is owned by
 * `@deepseek-ai/dsh-spec-mode`, composed independently on the host roster.
 *
 * @module @deepseek-ai/dsh-client-ui-spec-mode
 */

/** Host plugin body — no host-side behavior for this surface plugin. */
export function apply(): void {}
