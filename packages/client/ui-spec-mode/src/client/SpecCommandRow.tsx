/** Localized chat command cards for `/spec` and `/grill`. */

import { useState } from 'react'
import { DisclosureRow, IconDeliverDocRegular, TextShimmer } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import css from './SpecCommandRow.module.css'

/** Framework command payload and the owning `spec` locale dictionary. */
export type SpecCommandRowProps = PropsRuntime<'conversation.chat.commandview'> & PropsLocale<'spec'>

const SPEC_ICON = <IconDeliverDocRegular size={14} />

const GRILL_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="currentColor"
      d="M8 1.1c.4 2.4-1 3.2-2.1 4.6-.8 1-1.2 1.9-1.2 3a3.3 3.3 0 0 0 6.6 0c0-1.5-.8-2.6-1.7-3.5.1 1.1-.4 1.7-.9 2.1.1-2.4-.8-4.6-.7-6.2ZM8 13a1.8 1.8 0 0 1-1.8-1.8c0-.8.3-1.3.9-2.1.1 1 .6 1.5 1.2 1.9.4-.3.7-.6.9-1.1.4.4.6.9.6 1.3A1.8 1.8 0 0 1 8 13Z"
    />
  </svg>
)

const PONYTAIL_ICON = (
  <svg viewBox="0 0 16 16" width="14" height="14" focusable="false" aria-hidden="true">
    <path
      fill="none"
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinecap="round"
      strokeLinejoin="round"
      d="M12.8 3.2C8.4 3.4 4.5 6.4 3.4 11.4c-.2.7-.2 1.1-.2 1.4 3.7-.4 7.7-2.2 9.2-6.2.3-.9.5-2.1.4-3.4ZM3.2 12.8 8.8 7.2"
    />
  </svg>
)

interface LocalizedOutcome {
  readonly summary: string
  readonly body: string | null
}

function localizeSpecOutcome(
  text: string | undefined,
  kind: 'success' | 'error',
  t: SpecCommandRowProps['t'],
): LocalizedOutcome {
  if (text === undefined || text.trim() === '') {
    return { summary: t(kind === 'error' ? 'cmd.failed' : 'cmd.done'), body: null }
  }
  const trimmed = text.trim()
  const unknownArg = /^Unknown \/spec argument "([^"]*)"\./u.exec(trimmed)
  if (unknownArg !== null) {
    return { summary: t('cmd.spec.unknownArg', { arg: unknownArg[1] ?? '' }), body: null }
  }
  if (trimmed.startsWith('Spec mode off.')) {
    return { summary: t('cmd.spec.off'), body: null }
  }
  if (trimmed === 'Spec mode is already off.') {
    return { summary: t('cmd.spec.alreadyOff'), body: null }
  }
  const skillsMatch = /^(Spec mode (?:on|is already on))\.\s*Available Spec Kit skills:\s*(.+?)\.\s*$/u.exec(trimmed)
  if (skillsMatch !== null) {
    const already = skillsMatch[1] === 'Spec mode is already on'
    const skills = skillsMatch[2] ?? ''
    return {
      summary: t(already ? 'cmd.spec.alreadyOnSkills' : 'cmd.spec.onSkills', { skills }),
      body: null,
    }
  }
  if (trimmed.startsWith('Spec mode on. This Session has no project directory')) {
    return { summary: t('cmd.spec.onNoDir'), body: t('cmd.spec.setupHint') }
  }
  if (trimmed.startsWith('Spec mode is already on. This Session has no project directory')) {
    return { summary: t('cmd.spec.alreadyOnNoDir'), body: t('cmd.spec.setupHint') }
  }
  if (trimmed.startsWith('Spec mode on. No Spec Kit skills were found')) {
    return { summary: t('cmd.spec.onNoSkills'), body: t('cmd.spec.setupHint') }
  }
  if (trimmed.startsWith('Spec mode is already on. No Spec Kit skills were found')) {
    return { summary: t('cmd.spec.alreadyOnNoSkills'), body: t('cmd.spec.setupHint') }
  }
  return { summary: trimmed.split(/\r?\n/u)[0] ?? trimmed, body: trimmed.includes('\n') ? trimmed : null }
}

function localizeGrillOutcome(
  text: string | undefined,
  kind: 'success' | 'error',
  t: SpecCommandRowProps['t'],
): LocalizedOutcome {
  if (text === undefined || text.trim() === '') {
    return { summary: t(kind === 'error' ? 'cmd.failed' : 'cmd.done'), body: null }
  }
  const trimmed = text.trim()
  if (trimmed.startsWith('Grill-me off')) {
    return { summary: t('cmd.grill.off'), body: null }
  }
  if (trimmed.startsWith('Grill-me enabled')) {
    return { summary: t('cmd.grill.on'), body: null }
  }
  if (trimmed.startsWith('Use /grill on or /grill off')) {
    return { summary: t('cmd.grill.usage'), body: null }
  }
  return { summary: trimmed.split(/\r?\n/u)[0] ?? trimmed, body: trimmed.includes('\n') ? trimmed : null }
}

/**
 * Render localized `/spec` and `/grill` command receipts in the conversation transcript.
 * @param props - Command node and localized `spec` dictionary.
 * @returns Disclosure row localized to the active client language.
 */
function localizePonytailOutcome(
  text: string | undefined,
  kind: 'success' | 'error',
  t: SpecCommandRowProps['t'],
): LocalizedOutcome {
  if (text === undefined || text.trim() === '') {
    return { summary: t(kind === 'error' ? 'cmd.failed' : 'cmd.done'), body: null }
  }
  const trimmed = text.trim()
  if (trimmed.startsWith('Ponytail mode off')) {
    return { summary: t('cmd.ponytail.off'), body: null }
  }
  const levelMatch = /^Ponytail mode enabled \(level:\s*(lite|full|ultra)\)/u.exec(trimmed)
  if (levelMatch !== null) {
    return { summary: t('cmd.ponytail.on', { level: levelMatch[1] ?? 'full' }), body: null }
  }
  if (trimmed.startsWith('Use /ponytail')) {
    return { summary: t('cmd.ponytail.usage'), body: null }
  }
  return { summary: trimmed.split(/\r?\n/u)[0] ?? trimmed, body: trimmed.includes('\n') ? trimmed : null }
}

export function SpecCommandRow({ node, t }: Pick<SpecCommandRowProps, 'node' | 't'>) {
  const [expanded, setExpanded] = useState(false)
  const isGrill = node.name === 'grill'
  const isPonytail = node.name === 'ponytail'
  const running = node.outcome === null
  const failed = node.outcome?.kind === 'error'
  const localized = node.outcome === null
    ? { summary: t('cmd.running'), body: null }
    : isPonytail
      ? localizePonytailOutcome(node.outcome.text, node.outcome.kind, t)
      : isGrill
        ? localizeGrillOutcome(node.outcome.text, node.outcome.kind, t)
        : localizeSpecOutcome(node.outcome.text, node.outcome.kind, t)
  const expandable = localized.body !== null
  return (
    <div
      className={css.root}
      data-spec-command={isPonytail ? 'ponytail' : isGrill ? 'grill' : 'spec'}
      data-state={running ? 'running' : failed ? 'error' : 'ok'}
      aria-busy={running || undefined}
    >
      <DisclosureRow
        icon={isPonytail ? PONYTAIL_ICON : isGrill ? GRILL_ICON : SPEC_ICON}
        title={t(isPonytail ? 'cmd.ponytail.title' : isGrill ? 'cmd.grill.title' : 'cmd.spec.title')}
        titleClassName={css.title}
        running={running}
        open={expanded && expandable}
        expandable={expandable}
        expandOnRowClick
        keepContentWhenOpen
        onToggle={() => { setExpanded(value => !value) }}
        collapsedContent={(
          <>
            <span className={css.separator} data-shimmer-decoration aria-hidden />
            <span className={css.summary} data-error={failed || undefined}>
              <TextShimmer>{localized.summary}</TextShimmer>
            </span>
          </>
        )}
      >
        {localized.body === null ? null : (
          <pre className={css.body} data-error={failed || undefined}>{localized.body}</pre>
        )}
      </DisclosureRow>
    </div>
  )
}
