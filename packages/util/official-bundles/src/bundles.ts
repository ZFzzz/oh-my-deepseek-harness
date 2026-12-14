/** The bundle package names the dsh installation selects, offers, installs on demand, or retires. */

/** Installation-owned defaults used when a shipped profile is first opened. */
export interface ProfileTemplate {
  /** Ordered bundle layer list. */
  bundles: readonly string[]
}

/** The shipped profile templates auto-initialized on first use, by name. */
export const PROFILE_TEMPLATES: Record<string, ProfileTemplate> = {
  acp: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-acp-app'],
  },
  web: {
    bundles: [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@deepseek-ai/dsh-nq-web',
      '@deepseek-ai/dsh-nq-context',
      '@deepseek-ai/dsh-nq-notify-me',
      '@deepseek-ai/dsh-nq-rewind',
      '@deepseek-ai/dsh-nq-plan-note',
      '@deepseek-ai/dsh-nq-purge',
      '@deepseek-ai/dsh-nq-deep-ptc',
    ],
  },
  headless: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-headless'],
  },
  sdk: {
    bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
  },
  'sdk-minimal': {
    bundles: ['@deepseek-ai/dsh-sdk-minimal'],
  },
  'nq-headless': {
    bundles: [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-headless',
      '@deepseek-ai/dsh-nq-headless',
    ],
  },
  'nq-web': {
    bundles: [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-web-app',
      '@deepseek-ai/dsh-nq-web',
      '@deepseek-ai/dsh-nq-context',
      '@deepseek-ai/dsh-nq-notify-me',
      '@deepseek-ai/dsh-nq-rewind',
      '@deepseek-ai/dsh-nq-plan-note',
      '@deepseek-ai/dsh-nq-purge',
      '@deepseek-ai/dsh-nq-deep-ptc',
    ],
  },
}

/**
 * Installation-owned bundle tuples that an earlier release wrote into a shipped profile; app-boot replaces an exact
 * match with the {@link PROFILE_TEMPLATES} entry of the same name and leaves every other list untouched.
 */
export const INSTALLATION_OWNED_PROFILE_TUPLES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  headless: [['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-headless']],
  // The NQ web composition earlier releases shipped: with the free-model
  // provider, and the same list after that provider was retired.
  web: [
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web', '@deepseek-ai/dsh-nq-free-model', '@deepseek-ai/dsh-nq-context', '@deepseek-ai/dsh-nq-notify-me', '@deepseek-ai/dsh-nq-cost-meter', '@deepseek-ai/dsh-nq-rewind'],
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web', '@deepseek-ai/dsh-nq-context', '@deepseek-ai/dsh-nq-notify-me', '@deepseek-ai/dsh-nq-cost-meter', '@deepseek-ai/dsh-nq-rewind'],
  ],
  'nq-web': [
    ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', '@deepseek-ai/dsh-nq-web', '@deepseek-ai/dsh-nq-free-model', '@deepseek-ai/dsh-nq-context', '@deepseek-ai/dsh-nq-notify-me', '@deepseek-ai/dsh-nq-cost-meter', '@deepseek-ai/dsh-nq-rewind'],
  ],
}

/** Bundles an earlier release shipped and the installation no longer carries; app-boot removes them from profiles. */
export const RETIRED_BUNDLES: ReadonlySet<string> = new Set([
  // The Web composition mounts Schedule itself
  // ([upgrade guide](../../../../docs/upgrade-guide/v0.2.0-rc.2/schedule-bundle-retired/guide.md)).
  '@deepseek-ai/dsh-experimental-schedule-bundle',
  '@deepseek-ai/dsh-experimental-agent-team-profile',
  // Startup animations are excluded from the restored Electron application.
  '@deepseek-ai/dsh-nq-startup',
  '@deepseek-ai/dsh-nq-startup-screen',
  '@deepseek-ai/dsh-nq-boot-animation',
  // The built-in free-model provider was removed from nousquest.
  '@deepseek-ai/dsh-nq-free-model',
  // The built-in cost ledger was removed from nousquest.
  '@deepseek-ai/dsh-nq-cost-meter',
  // The inspector optional bundle left the installation ([upgrade guide](../../../../docs/upgrade-guide/v1.0.1/inspector-bundle-
  // retired/guide.md)).
  '@deepseek-ai/dsh-experimental-inspector-profile',
  // Voice input left the installation; the SenseVoice engine is no longer bundled ([upgrade guide](../../../../docs/upgrade-
  // guide/v1.0.1/voice-input-removed/guide.md)).
  '@deepseek-ai/dsh-experimental-voice-input-bundle',
  // The in-app pet overlay was retired; standalone pets remain independently usable through their HTTP API.
  '@deepseek-ai/dsh-nq-pet',
])

/** The bundle list a `dsh plugin` init uses for a name with no shipped template. */
export const DEFAULT_PROFILE_BUNDLES: readonly string[] = ['@deepseek-ai/dsh-base']

/**
 * The bundles the dsh installation ships for a person to switch on: each a
 * runtime dependency of the installation that declares `dsh.bundle.patch`,
 * an `icon`, and `./locale/*.json` display metadata, selected by no shipped
 * template, and offered switched off by the plugin manager except persistent
 * terminals, which have no page switch
 * ([rationale](../../../../.agents/notes/implemented/process/2026-09-15-shipped-optional-bundles.md),
 * [admission](../../../../.agents/notes/implemented/architecture/2026-09-21-experimental-capabilities-as-optional-bundles.md)).
 */
export const OPTIONAL_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-nq-peer-chat',
  '@deepseek-ai/dsh-personalized-recommendations',
  '@deepseek-ai/dsh-cua-bundle',
  '@deepseek-ai/dsh-experimental-session-search',
  '@deepseek-ai/dsh-experimental-ralph-bundle',
  '@deepseek-ai/dsh-experimental-terminal-bundle',
  '@deepseek-ai/dsh-experimental-badge-skill-bundle',
  '@deepseek-ai/dsh-experimental-session-titles-bundle',
  '@deepseek-ai/dsh-experimental-cot-translation-bundle',
  '@deepseek-ai/dsh-experimental-auto-review',
  '@deepseek-ai/dsh-experimental-liveshare',
  '@deepseek-ai/dsh-experimental-plugin-market-bundle',
  '@deepseek-ai/dsh-experimental-tool-worktree',
  '@deepseek-ai/dsh-experimental-forge-bundle',
]

/** Public DSH release members available through the ordinary on-demand bundle installer. */
export const ON_DEMAND_BUNDLES: readonly string[] = [
  '@deepseek-ai/dsh-subagent-claude-code',
  '@deepseek-ai/dsh-subagent-codex',
]
