/**
 * Durable-memory recall facts derived from the logged runtime-context
 * snapshots of one turn. The conversation row presents exactly the records
 * the model request carried, never a guess from the answer text.
 */

import type { ChatNode } from '../contract/chat-nodes.ts'
import type { ChatSnapshot } from '../contract/snapshot.ts'

/** One record the turn's model requests actually received. */
export interface RecalledMemory {
  readonly id: string
  readonly title: string
  readonly sourceChannel: string
}

/**
 * Parse the record lines of one `nq:durable-memory` snapshot text.
 * @param text - the rendered memory section; older free-form lines carry no identity.
 * @returns the records with a complete id/title/channel triple, in prompt order.
 */
export function recalledMemories(text: string): readonly RecalledMemory[] {
  const records: RecalledMemory[] = []
  for (const line of text.split('\n')) {
    if (!line.startsWith('- {')) continue
    let record: unknown
    try {
      record = JSON.parse(line.slice(2))
    } catch (_error: unknown) {
      // Older snapshots used free-form lines and carry no record identity.
      continue
    }
    if (typeof record === 'object' && record !== null
      && 'id' in record && typeof record.id === 'string'
      && 'title' in record && typeof record.title === 'string'
      && 'sourceChannel' in record && typeof record.sourceChannel === 'string') {
      records.push({ id: record.id, title: record.title, sourceChannel: record.sourceChannel })
    }
  }
  return records
}

/**
 * Concatenate the nonempty `nq:durable-memory` sections of one turn's logged
 * context nodes, in node order. The joined string is a value-stable selector
 * result: unchanged recall keeps the same text across snapshot publications.
 * @param snapshot - the current chat snapshot.
 * @param turn - the owning turn.
 * @returns the joined section texts, empty when the turn recalled nothing.
 */
export function turnMemoryText(snapshot: ChatSnapshot, turn: number): string {
  let text = ''
  for (const key of snapshot.locations.getTurn(turn)) {
    // The view-node union is merge-extensible; the chat contract names the
    // kinds this target renders, exactly as the tail's own scan does.
    const node = snapshot.nodes.get(key) as ChatNode | undefined
    if (node?.kind !== 'context') continue
    const source: unknown = node.data.source
    if (typeof source !== 'object' || source === null || !('kind' in source) || source.kind !== 'runtime-context') continue
    if (!('form' in source) || source.form !== 'snapshot' || !('sections' in source) || !Array.isArray(source.sections)) continue
    for (const section of source.sections as readonly unknown[]) {
      if (typeof section === 'object' && section !== null
        && 'name' in section && section.name === 'nq:durable-memory'
        && 'text' in section && typeof section.text === 'string' && section.text !== '') {
        text += `${section.text}\n`
      }
    }
  }
  return text
}

/**
 * Distinct records recalled across the turn's steps, first occurrence first.
 * @param text - joined section texts from {@link turnMemoryText}.
 * @returns one entry per record id.
 */
export function distinctRecalledMemories(text: string): readonly RecalledMemory[] {
  const seen = new Set<string>()
  return recalledMemories(text).filter((record) => {
    if (seen.has(record.id)) return false
    seen.add(record.id)
    return true
  })
}
