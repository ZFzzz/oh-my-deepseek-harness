/** Local desktop confirmation for attaching DSH Go to the running Host over SSH. */
import type { MessageBoxOptions } from 'electron'
import { formatDesktopMessage, type DesktopMessages } from './locale.ts'

/**
 * @param current - Launch URL of the ready Host, absent during startup or teardown.
 * @param messages - Desktop user's language.
 * @param show - Display a native dialog and return the chosen button.
 * @param copy - Write the confirmed token to the ordinary system clipboard.
 * @returns Completion of the user's decision.
 */
export async function showDshGoConnection(current: () => string | undefined, messages: DesktopMessages,
  show: (options: MessageBoxOptions) => Promise<{ response: number }>, copy: (text: string) => void): Promise<void> {
  const launch = current()
  const url = launch === undefined ? null : URL.parse(launch)
  const unavailable = () => show({ type: 'info', title: messages.dshGoMenu, message: messages.dshGoUnavailable })
  const tokens = url?.searchParams.getAll('token')
  if (url?.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.port === '0'
    || url.pathname !== '/' || url.username || url.password || url.hash || tokens?.length !== 1 || !tokens[0]) {
    await unavailable()
    return
  }
  const { response } = await show({ type: 'info', title: messages.dshGoMenu,
    message: formatDesktopMessage(messages.dshGoPort, { port: url.port }), detail: messages.dshGoDetail,
    buttons: [messages.cancel, messages.dshGoCopy], defaultId: 0, cancelId: 0,
  })
  if (response !== 1) return
  if (current() !== launch) {
    await unavailable()
    return
  }
  try { copy(tokens[0]) } catch (_error) {
    await show({ type: 'error', title: messages.dshGoMenu, message: messages.dshGoCopyFailed })
  }
}
