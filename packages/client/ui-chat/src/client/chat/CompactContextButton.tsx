/** Composer action for the active session's manual compaction command. */
import { useCallback, useState, useSyncExternalStore } from 'react'
import type { SessionBinding } from '@deepseek-ai/dsh-api-session-controller/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { Button, IconCompactOutlineRegular, IconLoadingOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatSettings } from '../../chat-settings.ts'
import css from './RequestLog.module.css'

/**
 * Execute `/compact` without changing the session's draft.
 * @param props - retained Session binding, active profile configuration, and Chat dictionary.
 * @returns the idle-session composer action and an admission failure notice.
 */
export function CompactContextButton({ binding, settings, t }: PropsLocale<'chat'> & {
  binding: SessionBinding
  settings: ConfigForm<ChatSettings>
}) {
  const session = binding.session
  const state = useSyncExternalStore(
    useCallback(listener => session.subscribe(listener), [session]),
    () => session.getSnapshot(),
  )
  const config = useSyncExternalStore(
    useCallback(listener => settings.subscribe(listener), [settings]),
    () => settings.getSnapshot(),
  )
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  if (config.value?.compactionThresholdPercent === undefined || state.subagent !== null) return null
  const disabled = pending || state.running || state.openState !== 'open'
  const compact = async () => {
    if (disabled) return
    setPending(true)
    setFailed(false)
    try {
      const result = await session.command('/compact')
      setFailed(!result.ok || !result.value.matched)
    } catch (_error: unknown) {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  return <>
    <Tooltip label={t('composer.compact')} side="top" portal>
      <span><Button size="sm" className={css.iconButton} aria-label={t('composer.compact')} aria-busy={pending}
        disabled={disabled} onClick={() => { void compact() }}>
        {pending ? <IconLoadingOutlineRegular className={css.spinner} /> : <IconCompactOutlineRegular />}
      </Button></span>
    </Tooltip>
    {failed && <span className={css.failureText} role="alert">{t('composer.compactError')}</span>}
  </>
}
