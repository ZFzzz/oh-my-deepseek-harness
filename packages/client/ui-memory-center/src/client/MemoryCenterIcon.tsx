/** The sidebar's Memory entry icon: neural memory constellation on the shared 20x20 stroke grid. */

import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render the neural memory node glyph at the size the sidebar asks for.
 * @param props - the sidebar's icon share: the requested edge and whether the panel is selected.
 * @returns the direct SVG icon element.
 */
export function MemoryCenterIcon({ size, active }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle
        cx="10"
        cy="10"
        r="2.4"
        fill={active ? 'currentColor' : 'none'}
        fillOpacity={active ? 0.22 : 0}
        stroke="currentColor"
        strokeWidth="1.55"
      />
      <circle cx="10" cy="3.6" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="4.3" cy="14.2" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <circle cx="15.7" cy="14.2" r="1.5" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M10 5.2V7.5M5.6 13.3L7.9 11.4M14.4 13.3L12.1 11.4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M5.2 6.8A6.3 6.3 0 0 1 7.6 4.4M14.8 6.8A6.3 6.3 0 0 0 12.4 4.4M7.4 16.3A6.3 6.3 0 0 0 12.6 16.3"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeOpacity="0.65"
      />
    </svg>
  )
}
