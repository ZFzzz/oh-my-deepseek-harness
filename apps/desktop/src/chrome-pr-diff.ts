/** Unified diff validation and line-addressed review input. Paths are display data, never filesystem paths. */

interface DiffLine {
  readonly file: string
  readonly old?: number
  readonly new?: number
  readonly text: string
}

/** Text rows in patch order, and files without reviewable text hunks. */
export interface ReviewDiff {
  readonly lines: readonly DiffLine[]
  readonly files: number
  readonly skipped: number
}

/**
 * Validate both sides of each hunk before accepting its rows. An incomplete hunk never counts as captured.
 * @param source - unified diff text (Git metadata is optional).
 * @returns addressable rows and file counts, or undefined for an invalid or empty textual patch.
 */
export function parseReviewDiff(source: string): ReviewDiff | undefined {
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(source)) return
  const input = source.replaceAll('\r\n', '\n').split('\n')
  if (input.at(-1) === '') input.pop()
  const lines: DiffLine[] = []
  let files = 0
  let skipped = 0
  let git = false
  let file = ''
  let hasHunk = false
  let hasBinary = false
  let old = 0
  let next = 0
  let oldLeft = 0
  let newLeft = 0
  const validPath = (value: string) => value.length > 0 && value.length <= 1024
  // oxlint-disable-next-line typescript/no-non-null-assertion -- The parser bounds this index to the existing diff lines.
  const path = (header: string) => header.slice(4).split('\t', 1)[0]!.replace(/^[ab]\//u, '')
  const closeFile = () => {
    if (git || file !== '') {
      files++
      if (!hasHunk) skipped++
    }
    file = ''
    hasHunk = false
    hasBinary = false
  }
  for (let index = 0; index < input.length; index++) {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- The parser bounds this index to the existing diff lines.
    const row = input[index]!
    if (oldLeft || newLeft) {
      if (row === '\\ No newline at end of file' && lines.length > 0) continue
      const sign = row[0]
      if (sign !== ' ' && sign !== '-' && sign !== '+') return
      const consumeOld = sign !== '+'
      const consumeNew = sign !== '-'
      if ((consumeOld && oldLeft-- <= 0) || (consumeNew && newLeft-- <= 0)) return
      lines.push({ file, ...(consumeOld ? { old: old++ } : {}), ...(consumeNew ? { new: next++ } : {}), text: row })
    } else if (row.startsWith('diff --git ')) {
      closeFile()
      git = true
    } else if (hasBinary) {
      continue
    } else if (row.startsWith('--- ') && input[index + 1]?.startsWith('+++ ')) {
      if (file !== '') {
        closeFile()
        git = false
      }
      const from = path(row)
      // oxlint-disable-next-line typescript/no-non-null-assertion -- The parser bounds this index to the existing diff lines.
      const to = path(input[++index]!)
      if (!validPath(from) || !validPath(to) || (from === '/dev/null' && to === '/dev/null')) return
      file = to === '/dev/null' ? from : to
    } else if (row.startsWith('@@')) {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/u.exec(row)
      if (!match || file === '') return
      old = Number(match[1])
      oldLeft = Number(match[2] ?? 1)
      next = Number(match[3])
      newLeft = Number(match[4] ?? 1)
      if (old + oldLeft > 100_000_000 || next + newLeft > 100_000_000
        || oldLeft + newLeft === 0 || (old === 0 && oldLeft > 0) || (next === 0 && newLeft > 0)) return
      hasHunk = true
    } else if (git && /^(GIT binary patch|Binary files .* differ)$/u.test(row)) {
      hasBinary = true
    } else if (row !== '' && row !== '\\ No newline at end of file'
      // oxlint-disable-next-line @stylistic/max-len -- Keep the Git metadata header alternatives in one protocol expression.
      && !(git && !hasHunk && /^(?:index |old mode |new mode |deleted file mode |new file mode |similarity index |dissimilarity index |rename (?:from|to) |copy (?:from|to) )/u.test(row))) {
      return
    }
  }
  if (oldLeft || newLeft || !lines.some(line => line.text[0] !== ' ')) return
  closeFile()
  return { lines, files, skipped }
}

/** Contiguous range of patch rows and its exact model input. */
export interface ReviewSlice {
  readonly end: number
  readonly input: string
  readonly first: Pick<DiffLine, 'file' | 'old' | 'new'>
  readonly last: Pick<DiffLine, 'file' | 'old' | 'new'>
}

/**
 * Fit whole rows into a conservative UTF-8 byte allowance. A row that cannot fit is not silently shortened.
 * @param diff - validated patch.
 * @param start - index of the first unreviewed row.
 * @param budget - bytes available after instruction and output reserves.
 * @param maxRows - upper bound from the last overflow, or the caller’s batch limit.
 * @returns the largest fitting prefix, or undefined when its first row does not fit.
 */
export function reviewSlice(diff: ReviewDiff, start: number, budget: number, maxRows: number): ReviewSlice | undefined {
  let end = start
  let bytes = 0
  let file = ''
  const parts: string[] = []
  while (end < diff.lines.length && end - start < maxRows) {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- The parser bounds this index to the existing diff lines.
    const row = diff.lines[end]!
    const group = row.file === file ? '' : `file ${JSON.stringify(row.file)}\n`
    const line = `${group}${row.old ?? '-'} ${row.new ?? '-'} ${JSON.stringify(row.text)}\n`
    bytes += Buffer.byteLength(line)
    if (bytes > budget) break
    parts.push(line)
    file = row.file
    end++
  }
  const addresses = ({ text: _text, ...address }: DiffLine) => address
  return end === start ? undefined : {
    // oxlint-disable-next-line typescript/no-non-null-assertion -- The selected chunk is nonempty and bounded by diff.lines.
    end, input: parts.join(''), first: addresses(diff.lines[start]!), last: addresses(diff.lines[end - 1]!),
  }
}
