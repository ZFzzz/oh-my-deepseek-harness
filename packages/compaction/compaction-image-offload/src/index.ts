/**
 * Image offload executor for the compaction seam. When an image-capable route
 * fails a request with `IMAGE_OFFLOAD_REQUIRED`, the plugin records one
 * `image/offload` decision selecting the oldest retained input occurrences
 * and retries through the agent or compaction summary error waterfall. Every route
 * sends placeholder text for those occurrences in subsequent requests.
 *
 * @module @deepseek-ai/dsh-compaction-image-offload
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-compaction'
import type { RequestErrorAction } from '@deepseek-ai/dsh-agent'
import { IMAGE_OFFLOAD_REQUIRED_CODE, LlmError } from '@deepseek-ai/dsh-llm'
import { CommandDefinitionId } from '@deepseek-ai/dsh-commands/brand'
import type {} from '@deepseek-ai/dsh-commands'
import { offloadOldestImages } from './image-offload.ts'
import { imageOffloadProjection } from './projection.ts'

export const name = 'compaction-image-offload'
export const inject = ['agents', 'sessions']

/**
 * Mount agent and summary recovery listeners without configuration.
 * @param ctx - the plugin context.
 */
export function apply(ctx: Context): void {
  ctx.sessions.registerMessageProjection(imageOffloadProjection)
  ctx.inject(['commands'], scope => scope.effect(() => scope.commands.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-compaction-image-offload/omit-images'),
    name: 'omit-images',
    description: 'Stop sending existing images in this conversation; keep messages and attachments',
    handler: async ({ agent, rawInput, signal }) => {
      if (rawInput.trim() !== '') return { kind: 'error', text: 'Usage: /omit-images' }
      signal.throwIfAborted()
      return agent.runMaintenance(async (operation) => {
        operation.throwIfAborted()
        signal.throwIfAborted()
        if (!offloadOldestImages(agent.session, agent.session.surface.nodes, Infinity)) {
          return { kind: 'success', text: 'No retained images to omit.' }
        }
        await scope.sessions.flush(agent.session)
        return { kind: 'success', text: 'Existing images will not be sent again. Messages and attachments are preserved. New images can still be sent.' }
      })
    },
  }), 'compaction-image-offload: manual image omission'))
  ctx.on('agent/request-error', ({ agent, failure, signal }, next): Promise<RequestErrorAction> => {
    if (failure.code !== IMAGE_OFFLOAD_REQUIRED_CODE || failure.offloadImages === undefined || signal.aborted) return next()
    // A durable surface repair, not a provider retry: it spends no retry budget and logs no retry event.
    if (!offloadOldestImages(agent.session, agent.session.surface.nodes, failure.offloadImages)) return next()
    return Promise.resolve<RequestErrorAction>({ kind: 'retry' })
  })
  ctx.on('compaction/summary-error', ({ session, sourceEventSeqs, error, signal }, next) => {
    if (!(error instanceof LlmError)
      || error.code !== IMAGE_OFFLOAD_REQUIRED_CODE
      || error.failure.offloadImages === undefined) return next()
    signal?.throwIfAborted()
    if (!offloadOldestImages(session, sourceEventSeqs, error.failure.offloadImages)) return next()
    return true
  })
}
