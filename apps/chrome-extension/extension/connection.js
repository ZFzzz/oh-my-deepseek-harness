/** Compare dotted numeric versions (e.g. 2.1.5 > 2.1.4). */
export function isNewerVersion(candidate, current) {
  if (typeof candidate !== 'string' || typeof current !== 'string') return false
  const left = candidate.trim().split('.').map(part => Number.parseInt(part, 10))
  const right = current.trim().split('.').map(part => Number.parseInt(part, 10))
  if (left.some(Number.isNaN) || right.some(Number.isNaN)) return false
  const length = Math.max(left.length, right.length)
  for (let i = 0; i < length; i += 1) {
    const a = left[i] ?? 0
    const b = right[i] ?? 0
    if (a !== b) return a > b
  }
  return false
}

// Keep the panel's connection indicator current after a desktop restart, and
// notify when the desktop app has synced a newer managed extension version.
export function monitorConnection({
  probe,
  report,
  currentVersion,
  onVersionUpdate,
  schedule = setTimeout,
  cancel = clearTimeout,
}) {
  let stopped = false
  let timer

  async function refresh() {
    if (stopped) return
    let response
    try { response = await probe() }
    catch (error) { response = { ok: false, error: nativeFailure(error?.message) } }
    if (stopped) return
    const status = response?.ok === true
      ? response.value?.ready === true ? 'connected' : 'desktop-starting'
      : response?.error ?? 'native-unavailable'
    report(status)
    const remoteVersion = response?.ok === true ? response.value?.extensionVersion : undefined
    if (status === 'connected' && typeof onVersionUpdate === 'function'
      && isNewerVersion(remoteVersion, currentVersion)) {
      void onVersionUpdate(remoteVersion)
    }
    timer = schedule(refresh, status === 'connected' ? 10_000 : 2_000)
  }

  void refresh()
  return () => {
    stopped = true
    if (timer !== undefined) cancel(timer)
  }
}
// Chrome exposes Native Messaging failures as English strings, without error codes.
export function nativeFailure(message) {
  switch (message) {
    case 'Specified native messaging host not found.': return 'native-missing'
    case 'Failed to start native messaging host.': return 'native-start-failed'
    case 'Access to the specified native messaging host is forbidden.': return 'native-forbidden'
    case 'Native host has exited.': return 'native-disconnected'
    case 'Error when communicating with the native messaging host.': return 'native-disconnected'
    default: return 'native-unavailable'
  }
}
