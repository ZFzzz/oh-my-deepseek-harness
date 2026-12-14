import { describe, expect, it, vi } from 'vitest'
import type { MessageBoxOptions } from 'electron'
import { showDshGoConnection } from '../src/dsh-go.ts'
import { en } from '../src/locale.ts'

const launch = 'http://127.0.0.1:43123/?token=test-credential'
describe('DSH Go attach details', () => {
  it.each([0, 1])('shows only the port and copies only on explicit confirmation (%i)', async (response) => {
    const copy = vi.fn()
    const show = vi.fn(async (options: MessageBoxOptions) => {
      expect(options).toMatchObject({ message: 'Remote DSH port: 43123', detail: en.dshGoDetail,
        buttons: [en.cancel, en.dshGoCopy], cancelId: 0, defaultId: 0 })
      expect(JSON.stringify(options)).not.toContain('test-credential')
      return { response }
    })
    await showDshGoConnection(() => launch, en, show, copy)
    expect(copy.mock.calls).toEqual(response === 1 ? [['test-credential']] : [])
  })
  it.each([undefined, 'invalid', 'http://example.org:1234/?token=t', 'http://127.0.0.1:1234/',
    launch + '&token=t', launch + '#fragment'])('refuses unavailable or invalid details (%#)', async (value) => {
    const copy = vi.fn()
    const show = vi.fn(async () => ({ response: 1 }))
    await showDshGoConnection(() => value, en, show, copy)
    expect(show).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: en.dshGoUnavailable }))
    expect(copy).not.toHaveBeenCalled()
  })
  it.each([undefined, launch.replace('test-credential', 'other')])('rejects a Host change during confirmation (%#)', async (after) => {
    const current = vi.fn().mockReturnValueOnce(launch).mockReturnValue(after)
    const show = vi.fn(async () => ({ response: 1 }))
    const copy = vi.fn()
    await showDshGoConnection(current, en, show, copy)
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ message: en.dshGoUnavailable }))
    expect(copy).not.toHaveBeenCalled()
  })
  it('reports clipboard failure without exposing its input or error', async () => {
    const show = vi.fn(async () => ({ response: 1 }))
    await showDshGoConnection(() => launch, en, show, () => { throw new Error(launch) })
    expect(show).toHaveBeenLastCalledWith({ type: 'error', title: en.dshGoMenu, message: en.dshGoCopyFailed })
  })
})
