/**
 * Default model selection for an Agent without a session-specific selection.
 *
 * A deployment may configure no default at all: first launch then starts with
 * no model until the user adds a provider, and the owning entry point guides
 * that setup instead of starting an Agent on an unconfigured route.
 *
 * @module @deepseek-ai/dsh-agent-default-model
 */
import type {} from '@deepseek-ai/dsh-settings'

import type { Volatile } from '@deepseek-ai/cordis'

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { ModelSelection } from '@deepseek-ai/dsh-agent'
import { HarnessError, ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-config-editor'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /**
     * Default model selection for Agents created without an explicit model, or
     * no selection while the deployment configures none.
     */
    agentDefaultModel: AgentDefaultModelConfig
  }
}

/** Default model selection supplied by plugin configuration. */
export interface Config {
  /** Registered provider route; omitting it together with {@link Config.model} leaves no default. */
  provider: Volatile<string | undefined>
  /** Provider-owned model id; omitting it together with {@link Config.provider} leaves no default. */
  model: Volatile<string | undefined>
  /** Adapter-owned reasoning effort; omission follows the provider default. */
  reasoningEffort: Volatile<string | undefined>
}

/** Failure code for a required read of a deployment default that does not exist. */
export const DEFAULT_MODEL_UNCONFIGURED_CODE = 'DEFAULT_MODEL_UNCONFIGURED'

/**
 * A required read met no deployment default, which is the state of a fresh
 * installation before anyone adds a model provider. The code is what an entry
 * point routes on to guide that setup instead of reporting a failed request.
 */
export class DefaultModelUnconfiguredError extends HarnessError {
  constructor() {
    super(
      'The deployment configures no default model: neither a provider nor a model is set.',
      DEFAULT_MODEL_UNCONFIGURED_CODE,
    )
    this.name = 'DefaultModelUnconfiguredError'
  }
}

/**
 * Project stored settings onto the Agent-facing selection type.
 * @param provider - sampled provider route.
 * @param model - sampled provider-owned model id.
 * @param reasoningEffort - sampled adapter-owned reasoning effort.
 * @returns the selection, or undefined while either required field is unset.
 */
function selection(
  provider: string | undefined,
  model: string | undefined,
  reasoningEffort: string | undefined,
): ModelSelection | undefined {
  // A route needs both halves: one without the other names no model, so a
  // partially written profile keeps the deployment's previous answer of "none".
  if (provider === undefined || model === undefined) return undefined
  return {
    provider,
    model,
    ...reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(reasoningEffort) },
  }
}

/**
 * Owns the default model selection independently of any Host or transport.
 * Each operation reads the owning Config references.
 */
export class AgentDefaultModelConfig extends Service {
  private saves: Promise<void> = Promise.resolve()

  static Config = z.object({
    provider: z.string().volatile(),
    model: z.string().volatile(),
    reasoningEffort: z.string().volatile(),
  })

  constructor(private readonly ownerContext: Context, private config: Config) {
    super(ownerContext, 'agentDefaultModel')

    ownerContext.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ownerContext.fiber)) })
  }

  /**
   * Read the current default model selection, or the absence of one.
   *
   * Entry points that cannot start an Agent without a selection read the
   * absence here and guide the user to add a model provider, which is the
   * first-run path of a deployment that ships no default.
   * @returns a detached provider, model, and optional reasoning selection, or
   * undefined while the deployment configures none (or only half of one).
   */
  defaultSelection(): ModelSelection | undefined {
    return selection(
      this.config.provider.get(),
      this.config.model.get(),
      this.config.reasoningEffort.get(),
    )
  }

  /**
   * Read the current default model selection for an entry point that cannot
   * proceed without one.
   * @returns a detached provider, model, and optional reasoning selection.
   * @throws {@link DefaultModelUnconfiguredError} while the deployment configures none.
   */
  currentSelection(): ModelSelection {
    const current = this.defaultSelection()
    if (current === undefined) throw new DefaultModelUnconfiguredError()
    return current
  }

  /**
   * Save the complete default model selection. A deployment without a configuration
   * editor keeps its composition entry. Saves commit in submission order; a failed
   * save rejects its caller without blocking later saves.
   * @param next - resolved selection accepted by an entry point.
   * @returns fulfillment after the optional profile write settles.
   */
  async saveSelection(next: ModelSelection): Promise<void> {
    const entry = this.ownerContext.fiber.entry
    if (entry === undefined) return
    const editor = this.ctx.get('configEditor')
    if (editor === undefined) return
    const config = {
      provider: next.provider, model: next.model,
      ...next.reasoningEffort === undefined ? {} : { reasoningEffort: String(next.reasoningEffort) },
    }
    const saved = this.saves.then(() => editor.edit(entry, () => config))
    this.saves = saved.catch(() => {})
    await saved
  }
}

export default AgentDefaultModelConfig
