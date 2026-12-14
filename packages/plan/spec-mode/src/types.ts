/**
 * Pure types of the spec domain: the ONE home of the `spec` projection-key
 * declaration, free of this package's host-side value imports (cordis,
 * dsh-skill, dsh-agent). Two namespace projections serve it — `./types` for
 * host consumers and `./client` for client aggregates — with zero content
 * duplication.
 *
 * @module @deepseek-ai/dsh-spec-mode/types
 */

/** Strictness tier for Ponytail lazy-senior-dev mode. */
export type PonytailLevel = 'lite' | 'full' | 'ultra'

/**
 * The spec projection's wire value. `active` is the logged state in force (the
 * last `spec/mode`, inactive before the first). Capability absence (spec-mode
 * not composed) is the key's absence, never a value.
 */
export interface SpecProjection {
  readonly active: boolean
  readonly grillActive: boolean
  readonly consensus: string | null
  readonly consensusConfirmed: boolean
  readonly proposalId: string | null
  readonly ponytailActive?: boolean | undefined
  readonly ponytailLevel?: PonytailLevel | undefined
}

/** Host state used to derive {@link SpecProjection}. */
export interface SpecUnitState {
  /** Logged Spec mode. */
  readonly active: boolean
  readonly grillActive: boolean
  readonly consensus: string | null
  readonly consensusConfirmed: boolean
  readonly proposalId: string | null
  readonly ponytailActive?: boolean | undefined
  readonly ponytailLevel?: PonytailLevel | undefined
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionMap {
    /** Spec Kit collaboration state folded from `spec/mode` events. */
    spec: SpecProjection
  }
}
