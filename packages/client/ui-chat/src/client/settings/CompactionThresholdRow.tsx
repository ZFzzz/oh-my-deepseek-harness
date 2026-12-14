/** General Settings editor for the active profile's automatic compaction threshold. */
import { useCallback, useState, useSyncExternalStore } from 'react'
import type { FormEvent } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ChatSettings } from '../../chat-settings.ts'
import css from './CompactionThresholdRow.module.css'

type Props = PropsLocale<'chat'> & { readonly settings: ConfigForm<ChatSettings> }

function ThresholdForm({ threshold, writable, settings, t }: Props & { threshold: number; writable: boolean }) {
  const [value, setValue] = useState(String(threshold))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || !writable) return
    setSaving(true)
    setFailed(false)
    try {
      setFailed(!await settings.set('compactionThresholdPercent', Number(value)))
    } catch (_error: unknown) {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }
  return (
    <form className={css.row} onSubmit={(event) => { void submit(event) }}>
      <div className={css.rowText}>
        <div className={css.title}>{t('settings.compaction.title')}</div>
        <p className={css.desc}>{t('settings.compaction.description')}</p>
      </div>
      <div className={css.controlGroup}>
        <div className={css.controlRow}>
          <span className={css.inputPill}>
            <input
              className={css.input}
              aria-label={t('settings.compaction.title')}
              type="number"
              required
              min={50}
              max={99}
              step={1}
              disabled={!writable || saving}
              value={value}
              onChange={(event) => { setValue(event.currentTarget.value) }}
            />
            <span className={css.unit} aria-hidden="true">%</span>
          </span>
          <Button
            className={css.saveButton}
            size="sm"
            variant="outline"
            type="submit"
            disabled={!writable || saving || Number(value) === threshold}
          >
            {t('settings.compaction.save')}
          </Button>
        </div>
        {failed && <p className={css.error} role="alert">{t('settings.compaction.saveError')}</p>}
      </div>
    </form>
  )
}

/**
 * Show the threshold editor for a profile with live compaction preferences.
 * @param props - configuration form and Chat dictionary.
 * @returns the profile preference, when available.
 */
export function CompactionThresholdRow({ settings, t }: Props) {
  const snapshot = useSyncExternalStore(
    useCallback(listener => settings.subscribe(listener), [settings]),
    () => settings.getSnapshot(),
  )
  const threshold = snapshot.value?.compactionThresholdPercent
  return threshold === undefined ? null : (
    <ThresholdForm key={threshold} threshold={threshold} writable={snapshot.writable} settings={settings} t={t} />
  )
}
