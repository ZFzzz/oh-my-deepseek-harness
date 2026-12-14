// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RunningWhaleTail } from '../src/client/chat/RunningWhaleTail.tsx'

afterEach(cleanup)

describe('RunningWhaleTail', () => {
  it('renders the animated Nous·Quest compass indicator and static SVG fallback without inline styles', () => {
    const view = render(<RunningWhaleTail />)
    const icon = view.container.firstElementChild!
    expect(icon.tagName).toBe('SPAN')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(icon.children).toHaveLength(2)
    const svgs = icon.querySelectorAll('svg')
    expect(svgs).toHaveLength(2)
    const staticSvg = svgs[1]!
    expect(staticSvg.getAttribute('viewBox')).toBe('0 0 16 16')
    expect(staticSvg.querySelectorAll('path')).toHaveLength(1)
    expect(staticSvg.querySelector('path')?.getAttribute('d')).toMatch(/^M/)
    expect(staticSvg.querySelector('path')?.getAttribute('stroke')).toBe('currentColor')
    expect(view.container.querySelector('animate')).toBeNull()
    expect(view.container.querySelector('[style]')).toBeNull()
  })
})
