/** Decorative occupant for the task-manager sidebar entry: recurring schedule clock on the 20x20 grid. */
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the recurring schedule clock glyph at the size the sidebar asks for.
 * Returns a direct `<svg>` element so the sidebar aligns it cleanly on its baseline.
 * @param props - the sidebar's icon share: the requested edge and whether the panel is selected.
 * @returns decorative recurring-clock icon.
 */
export function TaskManagerIcon({ size, active }: PropsRuntime<'sidebar.panellist'>) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle
        cx="10"
        cy="10.25"
        r="6.5"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.14 : 0}
      />
      <path
        d="M16.15 8.2A6.5 6.5 0 1 1 14.3 5.35"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
      />
      <path
        d="M14.5 2.75V5.6H11.65"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M10 6.8V10.3L12.45 11.75"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
