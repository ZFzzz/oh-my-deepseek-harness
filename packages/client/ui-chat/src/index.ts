/** Host registration for browser Chat preferences. */
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-compaction'

import type { Volatile, Context } from '@deepseek-ai/cordis'
import type { ChatSettings, CollapseTiming, FoldedReplies, LinkOpening, PerformanceUsageMode } from './chat-settings.ts'
import z from '@deepseek-ai/schemastery'

import { ChatSettingsFields } from './chat-settings.ts'

export {
  CHAT_SETTINGS_NAMESPACE, DEFAULT_TRANSCRIPT_VIEW_MODE, LEGACY_TRANSCRIPT_VIEW_MODE,
  LEGACY_EXPANDED_TRANSCRIPT_VIEW_MODE, TRANSCRIPT_VIEW_FIELD,
  TRANSCRIPT_VIEW_MODES, type ChatSettings, type TranscriptViewMode,
} from './chat-settings.ts'

/** Runtime preferences projected to the browser. */
export interface Config {
  /** Completed turn transcript presentation. */
  transcriptView: Volatile<ChatSettings['transcriptView']>
  /** When completed work details return to their historical presentation. */
  collapseTiming: Volatile<CollapseTiming>
  /** Assistant replies kept visible while a completed Turn folds its process. */
  foldedReplies: Volatile<FoldedReplies>
  /** Performance and usage detail level. */
  performanceUsage: Volatile<PerformanceUsageMode>
  /** Default destination for Chat HTTP(S) links. */
  linkOpening: Volatile<LinkOpening>
  /** Automatic compaction threshold in whole percent, when configured by the profile. */
  compactionThresholdPercent: Volatile<number | undefined>
}

/** Live preferences projected to the browser. */
export const Config = z.object({
  compactionThresholdPercent: ChatSettingsFields.compactionThresholdPercent.volatile(),
  transcriptView: ChatSettingsFields.transcriptView.volatile(),
  collapseTiming: ChatSettingsFields.collapseTiming.volatile(),
  foldedReplies: ChatSettingsFields.foldedReplies.volatile(),
  performanceUsage: ChatSettingsFields['performanceUsage'].volatile(),
  linkOpening: ChatSettingsFields.linkOpening.volatile(),
})

/** Host preferences are consumed through the configuration form projection.
 * @param ctx Plugin context used for settings and compaction policy.
 * @param config Resolved Chat preferences.
 */
export function apply(ctx: Context, config?: Config): void {
  if (config !== undefined) ctx.provide('compactionThresholdPreference', {
    get ratio() {
      const percent = config.compactionThresholdPercent.get()
      return percent === undefined ? undefined : percent / 100
    },
  })
  ctx.inject(['settings'], (child) => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
}
