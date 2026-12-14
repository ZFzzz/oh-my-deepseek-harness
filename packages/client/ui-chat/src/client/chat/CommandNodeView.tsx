import { memo, useMemo } from 'react'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type {
  ChatNodeViewProps, CommandRowOwnerProps,
} from '../contract/slots.ts'
import { CompactionCommandCard } from './CompactionCommandCard.tsx'
import { GenericCommandCard } from './GenericCommandCard.tsx'
import css from './ChatView.module.css'

type CommandNodeViewProps = ChatNodeViewProps<'command'> & PropsRenderSlots<'conversation.chat.commandview'>

/** Ordinary command lifecycle renderer with command-name keyed specialization. */
export const CommandNodeView = memo(function CommandNodeView({
  node, renderSlot, t, retryCompact, useAccess, useSession,
}: CommandNodeViewProps) {
  const command = node.data
  const allowed = useAccess('commands/execute')
  const running = useSession(state => state.running)
  if (command.name === 'compact' && command.outcome?.kind === 'error' && retryCompact !== undefined) {
    return <CompactionCommandCard node={command} retryCompact={retryCompact} canRetry={allowed && !running} t={t} />
  }
  const owner = useMemo<CommandRowOwnerProps>(() => ({ node: command }), [command])
  return (
    <div className={css.callRow}>
      {renderSlot('conversation.chat.commandview', owner, {
        entryKey: command.name ?? '',
        fallback: <GenericCommandCard {...owner} t={t} />,
      })}
    </div>
  )
})

/** One integrated `/compact` command and compaction transaction renderer. */
export const ManualCompactionNodeView = memo(function ManualCompactionNodeView({
  node, t, retryCompact, useAccess, useSession,
}: ChatNodeViewProps<'manual-compaction'>) {
  const allowed = useAccess('commands/execute')
  const running = useSession(state => state.running)
  const canRetry = allowed && !running
  const data = node.data
  return (
    <div className={css.callRow}>
      <CompactionCommandCard
        node={data.command}
        {...data.compaction === null ? {} : { compaction: data.compaction }}
        {...retryCompact === undefined ? {} : { retryCompact }}
        canRetry={canRetry}
        t={t}
      />
    </div>
  )
})
