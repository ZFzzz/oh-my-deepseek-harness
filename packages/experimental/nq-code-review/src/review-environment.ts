/** Adapt the default Agent model's endpoint and credential for the bundled review process. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-credentials'

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/**
 * Map a configured model route to the two wire protocols supported by the
 * bundled reviewer.  Most providers expose an OpenAI-compatible endpoint;
 * native DeepSeek routes use Anthropic Messages.  Unknown and newer route
 * identifiers deliberately fall back to OpenAI compatibility so adding a
 * provider does not make code review unavailable before its catalog metadata
 * is updated.
 * @param provider - configured provider route id.
 * @param api - optional adapter protocol from the saved model profile.
 * @returns reviewer protocol name.
 */
function reviewProtocolOf(provider: string, api: unknown): 'openai' | 'anthropic' {
  if (api === 'anthropic-messages' || api === 'anthropic' || provider === 'deepseek-official' || provider === 'deepseek-account') {
    return 'anthropic'
  }
  return 'openai'
}

/**
 * Read the selected model without copying secrets into settings, argv, or results.
 * @param ctx - Host services owning model selection, settings, and credentials.
 * @returns Explicit child environment; standalone compositions retain OCR configuration.
 */
export async function reviewEnvironment(ctx: Context): Promise<NodeJS.ProcessEnv> {
  const selection = ctx.get('agentDefaultModel')?.currentSelection()
  const llm = ctx.get('llm')
  const settings = ctx.get('settings')
  if (selection === undefined || llm === undefined || settings === undefined) return {}
  const route = llm.listConfigurableProviders().find(entry => entry.provider === selection.provider)
  if (route === undefined) throw new Error('Select a configured API model in Models before running code review.')
  let value: unknown = settings.describe().find(entry => entry.ns === route.settingsNs)?.value
  for (const segment of route.settingsPath) value = object(value)[segment]
  const profile = object(value)
  const models = Array.isArray(profile.models) ? profile.models : []
  const model = object(models.find((entry: unknown) => object(entry).id === selection.model))
  const override = object(object(profile.modelOverrides)[selection.model])
  const api = override.api ?? model.api ?? profile.api
  const protocol = reviewProtocolOf(selection.provider, api)
  const endpoint = override.baseURL ?? model.baseURL ?? profile.baseURL ?? route.defaultBaseURL
  if (typeof endpoint !== 'string' || endpoint === '') throw new Error('Configure the review model endpoint in Models.')
  const credentials = ctx.get('credentials')
  const refs = typeof profile.apiKeyEnv === 'string' ? [profile.apiKeyEnv] : route.nativeAuth?.env ?? []
  let token: string | undefined
  for (const ref of refs) {
    token = (await credentials?.resolve(ref as never))?.value
    if (token !== undefined && token !== '') break
  }
  if (token === undefined || token === '') throw new Error('Configure the selected model API key in Models before running code review.')
  return {
    OCR_LLM_URL: endpoint, OCR_LLM_MODEL: selection.model, OCR_LLM_PROTOCOL: protocol, OCR_LLM_TOKEN: token,
    OCR_ENABLE_TELEMETRY: '0', OCR_CONTENT_LOGGING: '0', OCR_RAW_LOGGING: '0', OCR_NO_UPDATE: '1',
  }
}
