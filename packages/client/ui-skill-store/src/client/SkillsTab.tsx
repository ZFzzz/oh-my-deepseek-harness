/**
 * Skills tab of the consolidated 技能/插件 page: lists every store-managed
 * skill with a confirmed uninstall, over the same `nqSkillStore` Remote and
 * catalog observable the full store page uses.
 */
import { useState } from 'react'
import clsx from 'clsx'
import { Button, IconRefreshOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SkillStoreInjected } from './skill-store-source.ts'
import css from './SkillStorePage.module.css'

/** Tab props: the store locale seat plus the injected catalog and actions. */
export type SkillsTabProps = PropsLocale<'skill.store'> & InjectFace<SkillStoreInjected>

/**
 * Render the installed-skill list.
 * @param props - locale seat and injected store face.
 * @returns the tab panel.
 */
export function SkillsTab({ t, useCatalog, onUninstall, onRetry, openStore }: SkillsTabProps) {
  const catalog = useCatalog(snapshot => snapshot)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const rows = catalog.skills
  const remove = async (slug: string): Promise<void> => {
    setFailed(false)
    setConfirming(null)
    const outcome = await onUninstall(slug)
    if (outcome === 'failed') setFailed(true)
  }
  return (
    <div className={css.page}>
      <div className={css.listPane}>
        <div className={css.pageScroll}>
          <div className={css.pageContent}>
            <div className={css.pageHeading}>
              <div>
                <h1 className={css.heading}>{t('tab.skills')}</h1>
                <p className={css.subtitle}>{t('subtitle')}</p>
              </div>
              <Button size='sm' variant='primary' onClick={() => { openStore?.() }}>{t('tab.store')}</Button>
            </div>
            {catalog.status === 'loading' && <p className={css.notice}>{t('installed.loading')}</p>}
            {catalog.status === 'error' && (
              <div className={css.noticeRow}>
                <p className={clsx(css.notice, css.noticeError)}>{t('installed.error')}</p>
                <Button size='sm' icon={<IconRefreshOutlineRegular size={14} />} onClick={() => { void onRetry() }}>
                  {t('installed.retry')}
                </Button>
              </div>
            )}
            {catalog.status === 'ready' && rows.length === 0 && <p className={css.notice}>{t('installed.empty')}</p>}
            {failed && <p className={clsx(css.notice, css.noticeError)}>{t('uninstall.error')}</p>}
            {catalog.status === 'ready' && rows.length > 0 && (
              <>
                <p className={css.countLine}>{t('installed.count', { count: rows.length })}</p>
                {catalog.root !== '' && <p className={css.rootLine}>{`${t('installed.root')}: ${catalog.root}`}</p>}
                <ul className={css.cardList} aria-label={t('tab.skills')}>
                  {rows.map(skill => (
                    <li key={skill.slug} className={css.installedRow}>
                      <div className={css.installedInfo}>
                        <span className={css.cardTitle}>{skill.slug}</span>
                        <span className={css.cardMeta}>
                          {skill.version !== null && <span>{`${t('card.version')} ${skill.version}`}</span>}
                          <span>{t('installed.files', { count: skill.files })}</span>
                        </span>
                      </div>
                      {confirming === skill.slug
                        ? (
                          <span className={css.noticeRow}>
                            <Button size='sm' onClick={() => { void remove(skill.slug) }}>{t('uninstall.confirm')}</Button>
                            <Button size='sm' onClick={() => setConfirming(null)}>{t('uninstall.cancel')}</Button>
                          </span>
                        )
                        : (
                          <Button
                            size='sm'
                            icon={<IconTrashOutlineRegular size={14} />}
                            disabled={catalog.uninstalling.includes(skill.slug)}
                            onClick={() => setConfirming(skill.slug)}
                          >
                            {catalog.uninstalling.includes(skill.slug) ? t('uninstall.pending') : t('installed.uninstall')}
                          </Button>
                        )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
