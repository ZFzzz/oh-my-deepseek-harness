/** Read visible unified diff text or addressable diff rows in the granted top frame. */
export function collectPRDiff() {
  const isVisible = element => element.getClientRects().length > 0 && !element.closest('[hidden], [aria-hidden="true"]')
  const max = 2 * 1024 * 1024
  const candidates = new Set()
  const selected = getSelection()?.toString()
  const isPatch = value => /^(?:diff --git |--- [^\n]+\n\+\+\+ )/m.test(value) && /^@@ -\d/m.test(value)
  if (selected && isPatch(selected)) return selected.length <= max ? { diff: selected } : { error: 'pr-size' }
  for (const pre of document.querySelectorAll('pre, [data-unified-diff]')) {
    if (!isVisible(pre)) continue
    const value = pre.innerText?.trimStart()
    if (!value || !isPatch(value)) continue
    if (value.length > max || candidates.size >= 64) return { error: 'pr-size' }
    candidates.add(value)
  }
  if (candidates.size) {
    const diff = [...candidates].map(value => value.endsWith('\n') ? value : value + '\n').join('')
    return diff.length <= max ? { diff } : { error: 'pr-size' }
  }

  function* attributeRows(file) {
    for (const row of file.querySelectorAll('[data-old-line-number], [data-new-line-number]')) {
      if (!isVisible(row)) continue
      const code = row.querySelector('[data-diff-code], .blob-code-inner, .line-content')
      yield code && {
        old: Number(row.getAttribute('data-old-line-number')) || 0,
        next: Number(row.getAttribute('data-new-line-number')) || 0,
        sign: code.getAttribute('data-diff-sign'),
        text: code.textContent,
      }
    }
  }

  // CODING Enterprise uses CSS module hashes and puts line numbers on the gutters.
  function codingSide(gutter, cell, changed) {
    if (!gutter.matches('th[data-line-data]') || !cell.matches('td')) return
    const kind = element => [...element.classList].find(name => /^(?:gi|gd|empty)__/u.test(name))?.split('__')[0]
    const marker = kind(gutter)
    if (marker !== kind(cell)) return
    const number = gutter.getAttribute('data-line-data')
    if (marker === 'empty') return number === '' ? { line: 0 } : undefined
    const code = cell.querySelector(':scope > pre')
    if (!/^[1-9][0-9]*$/u.test(number) || (marker && marker !== changed) || !code || !isVisible(code)) return
    return { line: Number(number), text: code.textContent, changed: marker === changed }
  }

  function* codingRows(table) {
    for (const row of table.rows) {
      if (!isVisible(row) || row.cells.length !== 4) {
        yield undefined
        continue
      }
      const [oldGutter, oldCode, newGutter, newCode] = row.cells
      const left = codingSide(oldGutter, oldCode, 'gd')
      const right = codingSide(newGutter, newCode, 'gi')
      if (left?.line && right?.line && !left.changed && !right.changed && left.text === right.text) {
        yield { old: left.line, next: right.line, sign: ' ', text: left.text }
      } else if (left && right && (!left.line || left.changed) && (!right.line || right.changed)) {
        if (left.changed) yield { old: left.line, next: 0, sign: '-', text: left.text }
        if (right.changed) yield { old: 0, next: right.line, sign: '+', text: right.text }
      } else {
        yield undefined
      }
    }
  }

  // Split hunks at unloaded rows or line-number gaps.
  let diff = ''
  function appendFile(name, sourceRows) {
    if (!name || /[\n\r\t]/u.test(name)) return true
    const hunks = []
    let hunk
    function flush() {
      if (!hunk?.changed) return
      const { old, oldCount, next, newCount, rows } = hunk
      hunks.push(`@@ -${old ?? 0},${oldCount} +${next ?? 0},${newCount} @@\n${rows.join('\n')}\n`)
    }
    for (const row of sourceRows) {
      const { old, next, sign, text } = row ?? {}
      const invalid = ![' ', '+', '-'].includes(sign) || (!!old !== (sign !== '+')) || (!!next !== (sign !== '-'))
        || (old && (!Number.isSafeInteger(old) || old < 1)) || (next && (!Number.isSafeInteger(next) || next < 1))
        || /[\n\r]/u.test(text)
      if (invalid || !hunk || (old && hunk.old && old !== hunk.old + hunk.oldCount)
        || (next && hunk.next && next !== hunk.next + hunk.newCount)) {
        flush()
        hunk = undefined
      }
      if (invalid) continue
      hunk ??= { oldCount: 0, newCount: 0, changed: false, rows: [] }
      if (old) { hunk.old ??= old; hunk.oldCount++ }
      if (next) { hunk.next ??= next; hunk.newCount++ }
      hunk.changed ||= sign !== ' '
      hunk.rows.push(sign + text)
    }
    flush()
    if (hunks.length) diff += `--- a/${name}\n+++ b/${name}\n${hunks.join('')}`
    return diff.length <= max
  }

  const fileSelector = '[data-file-path], [data-new-path]'
  for (const file of document.querySelectorAll(fileSelector)) {
    if (!isVisible(file) || file.parentElement?.closest(fileSelector)) continue
    const name = file.getAttribute('data-file-path') ?? file.getAttribute('data-new-path')
    if (!appendFile(name, attributeRows(file))) return { error: 'pr-size' }
  }
  for (const table of document.querySelectorAll('table[class*="split-diff__"]')) {
    if (!isVisible(table)) continue
    const name = table.closest('[data-path]')?.getAttribute('data-path')
    if (!appendFile(name, codingRows(table))) return { error: 'pr-size' }
  }
  return diff ? { diff } : { error: 'pr-no-diff' }
}
