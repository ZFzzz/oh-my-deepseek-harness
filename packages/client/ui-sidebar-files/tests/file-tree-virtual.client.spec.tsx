// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { TreeFixture } from './tree-fixture.client.tsx'
import { en } from '../src/client/locales.ts'

const virtual = vi.hoisted(() => ({ scrollToIndex: vi.fn() }))
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () => Array.from({ length: Math.min(count, 24) }, (_, index) => ({ index, start: index * 28 })),
    getTotalSize: () => count * 28,
    scrollToIndex: virtual.scrollToIndex,
  }),
}))

afterEach(() => { cleanup(); vi.clearAllMocks() })

it('windows a large expanded directory and requests scrolling for current and keyboard targets', async () => {
  const entries = Array.from({ length: 240 }, (_, index) => ({
    path: `root/src/file-${index}.ts`, name: `file-${index}.ts`, meta: { kind: 'file' as const },
  }))
  const { container } = render(<div data-files-body>
    <TreeFixture root="root" entries={[{ path: 'root/src', name: 'src', meta: { kind: 'directory' } }, ...entries]}
      expanded={['root', 'root/src']} current="root/src/file-90.ts" onOpen={vi.fn()} onToggle={vi.fn()} />
  </div>)
  const tree = container.querySelector('[role="tree"]')!
  expect(tree.querySelectorAll('[data-files-entry="file"]')).toHaveLength(23)
  expect(tree.querySelector('[data-files-path="root/src"]')?.getAttribute('aria-expanded')).toBe('true')
  expect(tree.querySelector('[data-files-path="root/src/file-0.ts"]')?.getAttribute('aria-level')).toBe('2')
  await waitFor(() => { expect(virtual.scrollToIndex).toHaveBeenCalledWith(91, { align: 'auto' }) })
  expect(virtual.scrollToIndex).toHaveBeenCalledWith(91, { align: 'auto' })
  const first = tree.querySelector<HTMLButtonElement>('[data-tree-index="1"]')!
  fireEvent.keyDown(first, { key: 'ArrowDown' })
  expect(virtual.scrollToIndex).toHaveBeenCalledWith(2, { align: 'auto' })
  virtual.scrollToIndex.mockClear()
  fireEvent.keyDown(first, { key: 'ArrowUp' })
  expect(virtual.scrollToIndex).toHaveBeenCalledWith(0, { align: 'auto' })
  virtual.scrollToIndex.mockClear()
  fireEvent.keyDown(first, { key: 'End' })
  expect(virtual.scrollToIndex).toHaveBeenCalledWith(240, { align: 'auto' })
  virtual.scrollToIndex.mockClear()
  fireEvent.keyDown(tree, { key: 'ArrowDown' })
  expect(virtual.scrollToIndex).not.toHaveBeenCalled()
  expect(en.empty).toBeTruthy()
})
