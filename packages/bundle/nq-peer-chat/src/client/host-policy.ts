import { CHAT_POLICY_PATH, parseChatPolicy, type ChatPolicy } from '../host-policy.ts'

export type { ChatPolicy } from '../host-policy.ts'

/** Load current policy from the authenticated Host before creating a chat client.
 * @param signal - Cancels lookup when the plugin is disabled.
 * @returns Validated configuration, or null when chat is unavailable.
 */
export async function readHostChatPolicy(signal: AbortSignal): Promise<ChatPolicy | null> {
  const response = await fetch(CHAT_POLICY_PATH, { signal, cache: 'no-store' })
  if (!response.ok) return null
  return parseChatPolicy(await response.json())
}
