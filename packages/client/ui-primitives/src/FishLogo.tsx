import type { IconProps } from './icons/props.ts'

/** Native viewBox of {@link FISH_LOGO_PATH} (width and height in user units). */
export const FISH_LOGO_VIEWBOX = { width: 24, height: 24 }

/** Monochrome Nous·Quest portal-compass glyph path data (kept under legacy export name for compatibility). */
export const FISH_LOGO_PATH = 'M17.34 10.65A6.5 6.5 0 1 1 13.75 7.06M11.3 13.1a1.15 1.15 0 1 0 0.01 0M16.42 7.98L19.86 4.54M17.77 5.11L19.86 4.54L19.3 6.63'

/**
 * Render the Nous·Quest brand mark in `currentColor`.
 * @param props.size - width and height in px (default 24).
 * @param props.className - extra class for layout placement.
 * @returns the logo svg (aria-hidden; pair with the wordmark for accessibility).
 */
export function FishLogo({ size = 24, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      className={className}
      viewBox={`0 0 ${FISH_LOGO_VIEWBOX.width} ${FISH_LOGO_VIEWBOX.height}`}
      fill="none"
      aria-hidden="true"
    >
      <path
        d={FISH_LOGO_PATH}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
