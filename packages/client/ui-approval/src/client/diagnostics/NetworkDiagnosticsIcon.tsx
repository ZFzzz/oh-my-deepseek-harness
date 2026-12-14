/** The sidebar's network diagnostics entry icon: pulse monitor on the shared 20x20 stroke grid. */
import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the diagnostic pulse glyph at the size the sidebar asks for.
 * @param props - the sidebar's icon share: the requested edge length and active state.
 * @returns the direct SVG icon element.
 */
export function NetworkDiagnosticsIcon({ size, active }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect
        x="2.75"
        y="3.5"
        width="14.5"
        height="13"
        rx="3.2"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.14 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <path
        d="M5 10.2H7.25L8.75 6.8L11.2 13.2L12.75 10.2H15"
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
