import { useId } from 'react'
import type { IconProps } from './icons/props.ts'

/** Display options for the Nous·Quest brand wordmark. */
export interface BrandWordmarkProps extends IconProps {
  /** Whether to include the leading Nous·Quest squircle mark; defaults to true. */
  includeMark?: boolean | undefined
}

/**
 * Render the Nous·Quest brand wordmark.
 * @param props.size - height in px (default 24; width follows the selected artwork).
 * @param props.className - extra class for layout placement.
 * @param props.includeMark - whether to include the leading Nous·Quest mark.
 * @returns the wordmark svg (aria-hidden decorative brand art).
 */
export function BrandWordmark({ size = 24, className, includeMark = true }: BrandWordmarkProps) {
  const uid = useId().replaceAll(':', '')
  const dawnId = `nq-wm-dawn-${uid}`
  const width = includeMark ? 148 : 116
  return (
    <svg
      width={(size * width) / 24}
      height={size}
      className={className}
      viewBox={includeMark ? '0 0 148 24' : '32 0 116 24'}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={dawnId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#E8993F" />
          <stop offset="100%" stopColor="#F6CB5C" />
        </linearGradient>
      </defs>
      {includeMark && (
        <g transform="translate(0, 1)">
          <rect width="22" height="22" rx="5.2" fill="#0D1526" />
          <g transform="scale(0.04296875)">
            <g transform="translate(252,262) scale(1.45) translate(-120,-124)">
              <path d="M 186.8 97 A 72 72 0 1 1 147 57.2" fill="none" stroke="#EAE3D2" strokeWidth="21" strokeLinecap="round" />
              <circle cx="120" cy="124" r="12.5" fill={`url(#${dawnId})`} />
              <line x1="176.6" y1="67.4" x2="214.8" y2="29.2" stroke={`url(#${dawnId})`} strokeWidth="21" strokeLinecap="round" />
              <polyline points="191.6,35.5 214.8,29.2 208.6,52.4" fill="none" stroke={`url(#${dawnId})`} strokeWidth="21" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          </g>
        </g>
      )}
      <text
        x="33"
        y="17.5"
        fontFamily="Avenir Next, -apple-system, BlinkMacSystemFont, Segoe UI, Helvetica Neue, sans-serif"
        fontSize="16.5"
        fontWeight="600"
        letterSpacing="-0.25"
        fill="currentColor"
      >
        Nous
        <tspan fill={`url(#${dawnId})`} dx="1">·</tspan>
        <tspan dx="1">Quest</tspan>
      </text>
    </svg>
  )
}
