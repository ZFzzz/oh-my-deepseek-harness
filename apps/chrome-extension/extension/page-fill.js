/** Discover and fill a bounded set of visible top-frame text fields. */
export function pageFill({ url, ticket, actions }) {
  if (location.href !== url || document.visibilityState !== 'visible') return { kind: 'stale', count: 0 }
  const allowed = field => (field instanceof HTMLTextAreaElement
      || (field instanceof HTMLInputElement && ['text', 'search', 'email', 'tel', 'url'].includes(field.type)))
    && field.isConnected && !field.matches(':disabled') && !field.readOnly
    && !field.closest('[inert], [aria-hidden="true"]') && field.getClientRects().length > 0
    && getComputedStyle(field).visibility === 'visible'
  const label = field => (Array.from(field.labels ?? [], item => item.innerText).join(' ').trim()
    || field.getAttribute('aria-label') || field.placeholder || field.name).trim()
  const safe = (field, name) => name.length > 0
    && !/password|passcode|token|secret|otp|one-time|pin\b|credit|card|cvv|cvc|密码|验证码|口令|令牌|密钥|银行卡/i
      .test(`${field.name} ${field.id} ${field.autocomplete} ${field.getAttribute('aria-label')} ${field.placeholder} ${name}`)

  if (actions === undefined) {
    const fields = []
    for (const field of document.querySelectorAll('input, textarea')) {
      if (!allowed(field)) continue
      const name = label(field)
      if (!safe(field, name)) continue
      fields.push({ field, name, value: field.value, form: field.form })
      if (fields.length === 40) break
    }
    globalThis.nousquestFill = { ticket, fields }
    return { fields: fields.map(({ name }, index) => ({ id: index + 1, label: name.slice(0, 120) })) }
  }

  const selection = globalThis.nousquestFill
  if (selection?.ticket !== ticket) return { kind: 'stale', count: 0 }
  delete globalThis.nousquestFill
  const current = action => {
    const target = selection.fields[action.id - 1]
    return location.href === url && document.visibilityState === 'visible' && target
      && allowed(target.field) && target.form === target.field.form && target.name === label(target.field)
      && safe(target.field, target.name) && target.value === target.field.value
      && (target.field.maxLength < 0 || action.value.length <= target.field.maxLength) ? target.field : undefined
  }
  if (actions.some(action => !current(action))) return { kind: 'stale', count: 0 }
  let count = 0
  for (const action of actions) {
    const field = current(action)
    if (!field) break
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const previous = field.value
    const set = Object.getOwnPropertyDescriptor(prototype, 'value').set
    set.call(field, action.value)
    if (field.value !== action.value) {
      set.call(field, previous)
      break
    }
    count++
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
    if (!field.isConnected || field.value !== action.value) return { kind: 'unconfirmed', count }
  }
  return { kind: count === actions.length ? 'applied' : 'stale', count }
}

/** Accept only an explicit list of field ids and literal text values. */
export function parseFillPlan(reply, fields) {
  let actions
  try { actions = JSON.parse(reply) }
  catch (error) {
    if (error instanceof SyntaxError) return undefined
    throw error
  }
  if (!Array.isArray(actions) || actions.length > 20) return undefined
  const ids = new Set(fields.map(field => field.id))
  for (const action of actions) {
    if (!action || Object.keys(action).length !== 2 || !ids.delete(action.id)
      || typeof action.value !== 'string' || action.value.length > 4000) return undefined
  }
  return actions
}
