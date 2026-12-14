/** Protocol-specific API endpoint resolution shared by requests and model discovery. */

/**
 * Resolve the versioned Gemini endpoint while preserving explicit versions and gateway prefixes.
 * Other protocols retain the configured endpoint.
 * @param baseURL - Configured endpoint or installed catalog default.
 * @param api - Resolved wire protocol.
 * @returns Endpoint passed to the protocol client.
 */
export function resolveApiBaseURL(baseURL: string, api: string): string {
  if (api !== 'google-generative-ai') return baseURL
  const base = baseURL.replace(/\/+$/, '')
  return /\/v\d+(?:(?:alpha|beta)\d*)?$/.test(base) ? base : `${base}/v1beta`
}
