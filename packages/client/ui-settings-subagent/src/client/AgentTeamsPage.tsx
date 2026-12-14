/** Global page for reusable Agent roles and teams. */
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import { SubagentForm } from './SubagentCard.tsx'
import type { SubagentCardFace } from './subagent-card-controller.ts'
import css from './AgentTeamsPage.module.css'

/** Render the shared configuration form in the main panel. */
export function AgentTeamsPage(props: PropsRuntime<'main'> & PropsLocale<'settings.subagent'> & InjectFace<SubagentCardFace>) {
  return <main className={css.page} data-agent-teams-settings><div className={css.content}><h1>{props.t('teamPageTitle')}</h1><SubagentForm {...props} /></div></main>
}

/** Render the sidebar's decorative Agent Teams icon on the shared 20x20 stroke grid. */
export function AgentTeamsIcon({ size, active }: PropsRuntime<'sidebar.panellist'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle
        cx="7.75"
        cy="6.75"
        r="2.65"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.16 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <path
        d="M3.1 15.8C3.45 13.15 5.3 11.75 7.75 11.75C10.2 11.75 12.05 13.15 12.4 15.8"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
      <circle cx="13.75" cy="7.6" r="2" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M14.1 11.85C15.7 12.05 16.85 13.15 17.15 15.1"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  )
}
