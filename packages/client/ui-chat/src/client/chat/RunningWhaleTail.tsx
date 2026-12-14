/** Animated Nous·Quest compass-ring indicator and static SVG fallback for running Chat status. */
import css from './ChatView.module.css'

const COMPASS_ARC_PATH = 'M11.6 6.85A4.6 4.6 0 1 1 9.15 4.4'

/**
 * Render the decorative Nous·Quest running indicator (smooth rotating portal ring + dawn-gold core).
 * Respects `prefers-reduced-motion` via CSS without inline styles.
 */
export function RunningWhaleTail() {
  return (
    <span className={css.runningIcon} aria-hidden="true">
      <svg className={css.runningWhaleAnimated} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={COMPASS_ARC_PATH} stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
        <circle cx="7.4" cy="8.6" r="1.25" fill="#E8993F" />
        <path d="M10.9 5.1L13.4 2.6M11.8 2.9L13.4 2.6L13.1 4.2" stroke="#E8993F" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <svg className={css.runningWhaleStill} width="100%" height="100%" viewBox="0 0 16 16" fill="none">
        <path d={COMPASS_ARC_PATH} stroke="currentColor" strokeWidth={1.55} strokeLinecap="round" />
      </svg>
    </span>
  )
}
