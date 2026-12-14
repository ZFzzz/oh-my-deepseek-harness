import { useId } from 'react'

/** Props shared by the in-app Nous·Quest brand artwork. */
export interface NousQuestMarkProps {
  /** Rendered square edge in CSS pixels. */
  size?: number
}

/**
 * Render the Nous·Quest application mark as inline SVG so it inherits layout
 * sizing without a network request or a second public-asset lookup.
 */
export function NousQuestMark({ size = 24 }: NousQuestMarkProps) {
  const gradientId = `nq-dawn-${useId().replaceAll(':', '')}`
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradientId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E8993F" />
          <stop offset="100%" stopColor="#F6CB5C" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="104" fill="#0D1526" />
      <g transform="translate(252,262) scale(1.45) translate(-120,-124)">
        <path
          d="M 186.8 97 A 72 72 0 1 1 147 57.2"
          fill="none"
          stroke="#EAE3D2"
          strokeWidth="21"
          strokeLinecap="round"
        />
        <circle cx="120" cy="124" r="12.5" fill={`url(#${gradientId})`} />
        <line x1="176.6" y1="67.4" x2="214.8" y2="29.2" stroke={`url(#${gradientId})`} strokeWidth="21" strokeLinecap="round" />
        <polyline
          points="191.6,35.5 214.8,29.2 208.6,52.4"
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth="21"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  )
}
