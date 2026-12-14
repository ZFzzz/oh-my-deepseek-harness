/** The global network diagnostics page: provider directory, model lists, and per-model latency probes. */
import { useState } from 'react'
import {
  Button,
  IconChevronDownOutlineRegular,
  IconChevronRightOutlineRegular,
  IconEditOutlineRegular,
  IconGaugeOutlineRegular,
  IconGlobeOutlineRegular,
  IconPlusOutlineRegular,
  IconRefreshOutlineRegular,
  IconTrashOutlineRegular,
  StateDot,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type { ConnectionState } from '@deepseek-ai/dsh-client-connection/client'
import type { LlmDiscoveredModel } from '@deepseek-ai/dsh-llm/types'
import type { ModelProbe, NetworkInjected, ProviderRow } from './network.ts'
import css from './NetworkDiagnosticsPanel.module.css'

/** Root-scoped diagnostics page props derived from the framework and injected actions. */
export type NetworkDiagnosticsPageProps = PropsRuntime<'main'>
  & InjectFace<NetworkInjected>
  & PropsLocale<'approval'>

/** StateDot appearance for one Connection state. */
const STATE_DOTS: Readonly<Record<ConnectionState, 'done' | 'ongoing' | 'error'>> = {
  connected: 'done',
  connecting: 'ongoing',
  disconnected: 'error',
}

/** Format one millisecond duration for a probe chip. */
function formatMs(ms: number): string {
  return ms < 1000 ? `${String(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

/** Format one context-window token count as a compact tag label. */
function formatContext(tokens: number): string {
  return tokens >= 1000 ? `${String(Math.round(tokens / 1000))}K` : String(tokens)
}

/**
 * Render the connection state, the provider directory, and each provider's
 * expandable model list with per-model speed tests.
 * @param props - framework diagnostics snapshot, localized copy, and actions.
 * @returns the diagnostics page.
 */
export function NetworkDiagnosticsPanel(props: NetworkDiagnosticsPageProps) {
  const {
    useNetwork, onReload, onToggle, onProbeModel, onProbeProvider, onReconnect,
    onOpenEditor, onDeleteProvider, t,
  } = props
  const snapshot = useNetwork(value => value)
  const { state, providers, listLoading, listFailed } = snapshot
  const [confirmDelete, setConfirmDelete] = useState<string | undefined>(undefined)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteFailure, setDeleteFailure] = useState<{ provider: string; message: string } | undefined>(undefined)
  const removeProvider = async (row: ProviderRow): Promise<void> => {
    setDeleteBusy(true)
    setDeleteFailure(undefined)
    const failure = await onDeleteProvider(row.provider.settingsNs, row.provider.settingsPath)
    setDeleteBusy(false)
    if (failure !== undefined) {
      setDeleteFailure({ provider: row.provider.provider, message: failure })
      return
    }
    setConfirmDelete(undefined)
  }

  const renderProbe = (probe: ModelProbe | undefined) => {
    if (probe === undefined) return null
    if (probe.status === 'ok') {
      return (
        <span className={css.probeResult}>
          <Tag tone="success">{t('net.ttft')} {formatMs(probe.ttftMs ?? 0)}</Tag>
          <Tag tone="neutral">{t('net.total')} {formatMs(probe.totalMs ?? 0)}</Tag>
          {probe.outputTokens !== undefined && (
            <span className={css.probeTokens}>{t('net.outputTokens', { count: String(probe.outputTokens) })}</span>
          )}
        </span>
      )
    }
    if (probe.status === 'failed') {
      return (
        <span className={css.probeResult}>
          <Tag tone={probe.failure === 'key' ? 'danger' : 'warning'}>{t(`net.failure.${probe.failure ?? 'unknown'}`)}</Tag>
          {probe.message !== undefined && probe.message.length > 0 && (
            <span className={css.probeMessage} title={probe.message}>{probe.message}</span>
          )}
        </span>
      )
    }
    return <Tag tone="info">{t('net.probeRunning')}</Tag>
  }

  const renderModel = (row: ProviderRow, model: LlmDiscoveredModel) => {
    const probe = row.probes[model.id]
    return (
      <li key={model.id} className={css.model}>
        <div className={css.modelInfo}>
          <code className={css.modelId}>{model.id}</code>
          {model.name !== undefined && model.name !== model.id && <span className={css.modelName}>{model.name}</span>}
          {model.contextWindow !== undefined && (
            <Tag tone="quiet">{t('net.contextWindow', { size: formatContext(model.contextWindow) })}</Tag>
          )}
        </div>
        <div className={css.modelActions}>
          {renderProbe(probe)}
          <Button
            size="sm"
            variant="outline"
            disabled={probe?.status === 'running' || row.probingAll}
            onClick={() => { void onProbeModel(row.provider.provider, model.id) }}
          >
            <IconGaugeOutlineRegular size={14} />
            {t('net.probe')}
          </Button>
        </div>
      </li>
    )
  }

  const renderModels = (row: ProviderRow) => {
    if (row.models.length === 0) return <p className={css.notice}>{t('net.modelsEmpty')}</p>
    return <ul className={css.models}>{row.models.map(model => renderModel(row, model))}</ul>
  }

  const renderProvider = (row: ProviderRow) => {
    const entry = row.provider
    return (
      <li key={entry.provider} className={css.provider}>
        <div className={css.providerHead}>
          <button
            type="button"
            className={css.providerToggle}
            aria-expanded={row.expanded}
            aria-label={row.expanded ? t('net.collapse') : t('net.expand')}
            onClick={() => { onToggle(entry.provider) }}
          >
            {row.expanded ? <IconChevronDownOutlineRegular size={16} /> : <IconChevronRightOutlineRegular size={16} />}
            <span className={css.providerName}>{entry.displayName}</span>
          </button>
          <code className={css.providerKey}>{entry.provider}</code>
          {entry.declared === true && <Tag tone="neutral">{t('net.custom')}</Tag>}
          <Tag tone="info">{t('net.modelCount', { count: String(row.models.length) })}</Tag>
          <span className={css.providerActions}>
            {row.models.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={row.probingAll}
                onClick={() => { void onProbeProvider(entry.provider) }}
              >
                <IconGaugeOutlineRegular size={14} />
                {row.probingAll ? t('net.probing') : t('net.probeAll')}
              </Button>
            )}
            {entry.settingsNs !== '' && entry.provider !== 'deepseek-account' && (
              confirmDelete === entry.provider ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.dangerButton}
                    disabled={deleteBusy}
                    onClick={() => { void removeProvider(row) }}
                  >
                    <IconTrashOutlineRegular size={14} />
                    {deleteBusy ? t('net.deleting') : t('net.deleteConfirm')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={deleteBusy} onClick={() => { setConfirmDelete(undefined) }}>{t('cancel')}</Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="outline" onClick={() => { onOpenEditor(entry.provider) }}>
                    <IconEditOutlineRegular size={14} />
                    {t('net.edit')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className={css.dangerButton}
                    onClick={() => {
                      setDeleteFailure(undefined)
                      setConfirmDelete(entry.provider)
                    }}
                  >
                    <IconTrashOutlineRegular size={14} />
                    {t('net.delete')}
                  </Button>
                </>
              )
            )}
          </span>
        </div>
        {entry.defaultBaseURL !== undefined && <p className={css.providerUrl}>{entry.defaultBaseURL}</p>}
        {entry.error !== undefined && <p className={css.providerError}>{entry.error}</p>}
        {deleteFailure?.provider === entry.provider && <p className={css.providerError} role="alert">{deleteFailure.message}</p>}
        {row.expanded && <div className={css.providerBody}>{renderModels(row)}</div>}
      </li>
    )
  }

  return (
    <div className={css.page}>
      <div className={css.pageScroll}>
        <div className={css.pageContent}>
          <div className={css.pageHeading}>
            <div>
              <h1 className={css.heading}>{t('net.title')}</h1>
              <p className={css.subtitle}>{t('net.subtitle')}</p>
            </div>
            <div className={css.headingActions}>
              <Button variant="outline" onClick={() => { onOpenEditor(null) }}>
                <IconPlusOutlineRegular size={16} />
                {t('net.addProvider')}
              </Button>
              <Button variant="outline" onClick={() => { void onReload() }} disabled={listLoading}>
                <IconGlobeOutlineRegular size={16} />
                {listLoading ? t('net.reloading') : t('net.reload')}
              </Button>
              <Button variant="outline" onClick={onReconnect}>
                <IconRefreshOutlineRegular size={16} />
                {t('net.reconnect')}
              </Button>
            </div>
          </div>
          <div className={css.stateRow}>
            <span className={css.stateLabel}>{t('net.host')}</span>
            <StateDot state={state === undefined ? 'idle' : STATE_DOTS[state]} />
            <span>{t(`net.state.${state ?? 'unknown'}`)}</span>
            {providers.length > 0 && (
              <span className={css.providerCount}>{t('net.providerCount', { count: String(providers.length) })}</span>
            )}
          </div>
          {state === 'disconnected' && <p className={css.hint}>{t('net.hint.offline')}</p>}
          {listFailed && (
            <div className={css.modelError} role="alert">
              <span className={css.modelErrorText}>{t('net.listFailed')}</span>
              <Button size="sm" variant="outline" onClick={() => { void onReload() }}>{t('net.retry')}</Button>
            </div>
          )}
          {!listFailed && providers.length === 0 && !listLoading && <p className={css.notice}>{t('net.empty')}</p>}
          {providers.length > 0 && <ul className={css.providers}>{providers.map(renderProvider)}</ul>}
        </div>
      </div>
    </div>
  )
}
