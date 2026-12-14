// @vitest-environment jsdom
/** The files page's read-only git strip over a stubbed status route. */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'
import type { WorkspaceGitStatus } from '@deepseek-ai/dsh-workspace-changes/types'
import { zh } from '../src/client/locales.ts'
import { gitStatusUrl } from '../src/git-status.ts'
import { mountBody, SESSION } from './mount.client.tsx'

afterEach(() => { cleanup() })

const STATUS: WorkspaceGitStatus = {
  branch: 'main', upstream: 'origin/main', ahead: 2, behind: 1, changed: 3, untracked: 2,
  untrackedFiles: ['notes.txt'], truncated: false,
}

/** Serve one answer from the status route before mounting, replacing the harness's quiet default. */
function serve(body: unknown, status = 200) {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetcher)
  onTestFinished(() => { vi.unstubAllGlobals() })
  return fetcher
}

describe('GitStatus strip', () => {
  it('shows the branch, ahead/behind arrows, and change counts beside the path', async () => {
    const fetcher = serve(STATUS)
    const { view } = mountBody()
    await vi.waitFor(() => { expect(view.container.querySelector('[data-files-git]')).not.toBeNull() })
    const strip = view.container.querySelector('[data-files-git]')!
    expect(fetcher).toHaveBeenCalledWith(gitStatusUrl(SESSION), expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(strip.getAttribute('aria-label')).toBe(zh['git.label'])
    expect(strip.previousElementSibling?.hasAttribute('data-files-path')).toBe(true)
    const branch = strip.querySelector('[data-files-git-branch]')!
    expect(branch.textContent).toBe('main')
    expect(branch.getAttribute('title')).toBe('main')
    expect(strip.querySelector('[data-files-git-ahead]')?.textContent).toBe('↑2')
    expect(strip.querySelector('[data-files-git-ahead]')?.getAttribute('title')).toBe('领先上游 2 个提交')
    expect(strip.querySelector('[data-files-git-behind]')?.textContent).toBe('↓1')
    expect(strip.querySelector('[data-files-git-behind]')?.getAttribute('title')).toBe('落后上游 1 个提交')
    expect(strip.querySelector('[data-files-git-changed]')?.textContent).toBe('已修改 3')
    expect(strip.querySelector('[data-files-git-untracked]')?.textContent).toBe('未跟踪 2')
  })

  it('keeps the header controls unchanged while the strip shows', async () => {
    serve(STATUS)
    const { view } = mountBody()
    await vi.waitFor(() => { expect(view.container.querySelector('[data-files-git]')).not.toBeNull() })
    const header = view.container.querySelector('[data-files-page]')!.firstElementChild!
    expect([...header.querySelectorAll('button:not([data-files-auto-refresh])')].map(button => button.getAttribute('aria-label')))
      .toEqual([zh.reload])
    expect(view.container.querySelector('[data-files-git] button')).toBeNull()
  })

  it('stays hidden when the route answers not-found', async () => {
    serve(null, 404)
    const { view } = mountBody()
    await act(async () => {})
    expect(view.container.querySelector('[data-files-git]')).toBeNull()
  })

  it('stays hidden for a malformed record', async () => {
    serve({ ...STATUS, ahead: -1 })
    const { view } = mountBody()
    await act(async () => {})
    expect(view.container.querySelector('[data-files-git]')).toBeNull()
  })

  it('stays hidden when the read fails', async () => {
    const fetcher = serve(STATUS)
    fetcher.mockImplementation(async () => { throw new Error('offline') })
    const { view } = mountBody()
    await act(async () => {})
    expect(view.container.querySelector('[data-files-git]')).toBeNull()
  })

  it('names a detached HEAD and hides zero counts', async () => {
    serve({ branch: null, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0, untrackedFiles: [], truncated: false })
    const { view } = mountBody()
    await vi.waitFor(() => { expect(view.container.querySelector('[data-files-git]')).not.toBeNull() })
    const strip = view.container.querySelector('[data-files-git]')!
    const branch = strip.querySelector('[data-files-git-branch]')!
    expect(branch.textContent).toBe(zh['git.detached'])
    expect(branch.getAttribute('title')).toBe(zh['git.detached'])
    expect(strip.querySelector('[data-files-git-ahead]')).toBeNull()
    expect(strip.querySelector('[data-files-git-behind]')).toBeNull()
    expect(strip.querySelector('[data-files-git-changed]')).toBeNull()
    expect(strip.querySelector('[data-files-git-untracked]')).toBeNull()
  })

  it('reads the status again on the header reload', async () => {
    const fetcher = serve(STATUS)
    const { view } = mountBody()
    await vi.waitFor(() => { expect(view.container.querySelector('[data-files-git]')).not.toBeNull() })
    fireEvent.click(view.getByRole('button', { name: zh.reload }))
    expect(fetcher).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => { expect(view.container.querySelector('[data-files-git]')).not.toBeNull() })
    expect(view.container.querySelector('[data-files-git-branch]')?.textContent).toBe('main')
  })
})
