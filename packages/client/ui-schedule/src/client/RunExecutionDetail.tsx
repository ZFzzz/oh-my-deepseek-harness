/**
 * Execution history list & large detail modal for Automation Tasks.
 *
 * - Displays execution turns as a clean vertical list (newest first) with
 *   per-run delete, select-all, and batch delete (persisted in localStorage).
 * - Clicking any run opens a spacious centered detail modal with:
 *   - Clear, structured API/tool call cards (friendly Chinese category, extracted
 *     endpoint/command/path target, formatted JSON parameters & response).
 *   - Clean Markdown-formatted output typography with one-click copy.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import {
  Button, IconCloseOutlineRegular, IconEditOutlineRegular, IconPlayOutlineRegular, IconTrashOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { ScheduleCatalogEntry } from '@deepseek-ai/dsh-schedule/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { taskName, formatScheduleNextRun, recordTimeZone } from './schedule-format.ts'
import css from './RunExecutionDetail.module.css'

const DELETED_RUNS_STORAGE_KEY = 'nq.schedule.deletedRuns.v1'

export interface ExecutionToolStep {
  readonly id: string
  readonly name: string
  readonly inputRaw?: unknown
  readonly inputSummary?: string | undefined
  readonly outputSummary?: string | undefined
  readonly isError?: boolean | undefined
  readonly done: boolean
}

export interface ExecutionTurnSnapshot {
  readonly turn: number
  readonly startedAt: number
  readonly endedAt?: number | undefined
  readonly status: 'running' | 'completed' | 'error' | 'aborted' | 'unknown'
  readonly errorMessage?: string | undefined
  readonly prompt: string
  readonly tools: readonly ExecutionToolStep[]
  readonly output: string
}

export interface SessionTranscriptState {
  readonly loading: boolean
  readonly error?: string | undefined
  readonly turns: readonly ExecutionTurnSnapshot[]
}

export type ObserveSessionTranscript = (
  sessionId: SessionId,
  onUpdate: (state: SessionTranscriptState) => void,
) => () => void

export interface RunExecutionDetailProps {
  readonly task: ScheduleCatalogEntry
  readonly sessionId?: SessionId | undefined
  readonly observeTranscript?: ObserveSessionTranscript | undefined
  readonly onRunNow: () => void
  readonly runBusy: boolean
  readonly onEditRule: () => void
  readonly onClose: () => void
}

function readDeletedRunKeys(): Set<string> {
  try {
    const raw = globalThis.localStorage?.getItem(DELETED_RUNS_STORAGE_KEY)
    if (!raw) return new Set()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

function writeDeletedRunKeys(keys: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(DELETED_RUNS_STORAGE_KEY, JSON.stringify([...keys]))
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function formatDuration(startedAt: number, endedAt: number | undefined, now: number): string {
  const ms = Math.max(0, (endedAt ?? now) - startedAt)
  if (ms < 1000) return `${ms}ms`
  const sec = Math.floor(ms / 1000)
  if (sec < 60) return `${sec}秒`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return `${min}分${rem}秒`
}

function formatDateTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return new Date(ts).toLocaleTimeString()
  }
}

function parseInputObject(tool: ExecutionToolStep): Record<string, unknown> | undefined {
  if (tool.inputRaw && typeof tool.inputRaw === 'object' && !Array.isArray(tool.inputRaw)) {
    return tool.inputRaw as Record<string, unknown>
  }
  if (!tool.inputSummary) return undefined
  try {
    const parsed = JSON.parse(tool.inputSummary) as unknown
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
  } catch {
    // Non-JSON or truncated input.
  }
  return undefined
}

function tryPrettyJson(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.stringify(JSON.parse(trimmed), null, 2)
    } catch {
      return trimmed
    }
  }
  return trimmed
}

interface ToolPresentation {
  readonly category: string
  readonly displayName: string
  readonly targetLine: string | undefined
  readonly paramsText: string | undefined
  readonly outputText: string | undefined
}

function describeToolCall(tool: ExecutionToolStep): ToolPresentation {
  const rawName = tool.name || 'tool'
  const lower = rawName.toLowerCase()
  const inputObj = parseInputObject(tool)

  let category = '工具调用'
  let displayName = rawName

  if (lower.startsWith('mcp__') || lower.startsWith('mcp_')) {
    const parts = rawName.replace(/^mcp_+/iu, '').split(/__|_/u).filter(Boolean)
    category = 'MCP 接口'
    displayName = parts.length >= 2 ? `${parts[0]} · ${parts.slice(1).join('_')}` : rawName
  } else if (lower.includes('fetch') || lower.includes('http') || lower.includes('request')) {
    category = 'HTTP 接口'
    displayName = rawName
  } else if (lower.includes('search_web') || lower.includes('web_search') || lower === 'search') {
    category = '联网检索'
    displayName = 'Web 搜索'
  } else if (lower.includes('bash') || lower.includes('pwsh') || lower.includes('shell') || lower.includes('command') || lower.includes('exec')) {
    category = '命令执行'
    displayName = 'Shell 命令'
  } else if (lower.includes('read') && (lower.includes('file') || lower === 'read')) {
    category = '文件读取'
    displayName = '读取文件'
  } else if (lower.includes('edit') || lower.includes('write') || lower.includes('patch')) {
    category = '文件修改'
    displayName = '写入/编辑文件'
  } else if (lower.includes('grep') || lower.includes('glob') || lower.includes('find') || lower.includes('list')) {
    category = '代码检索'
    displayName = '目录/代码搜索'
  } else if (lower.includes('kb') || lower.includes('knowledge')) {
    category = '知识库'
    displayName = '知识库检索'
  } else if (lower.includes('memory')) {
    category = '记忆系统'
    displayName = '记忆读写'
  } else if (lower.includes('subagent') || lower.includes('agent')) {
    category = '子 Agent'
    displayName = '委派子任务'
  } else if (lower.includes('schedule')) {
    category = '定时调度'
    displayName = '自动化任务操作'
  }

  let targetLine: string | undefined
  if (inputObj) {
    const method = typeof inputObj.method === 'string' ? inputObj.method.toUpperCase() : undefined
    const url = typeof inputObj.url === 'string' ? inputObj.url
      : typeof inputObj.endpoint === 'string' ? inputObj.endpoint
        : typeof inputObj.uri === 'string' ? inputObj.uri : undefined
    const cmd = typeof inputObj.command === 'string' ? inputObj.command
      : typeof inputObj.cmd === 'string' ? inputObj.cmd
        : typeof inputObj.CommandLine === 'string' ? inputObj.CommandLine : undefined
    const filePath = typeof inputObj.path === 'string' ? inputObj.path
      : typeof inputObj.filePath === 'string' ? inputObj.filePath
        : typeof inputObj.Path === 'string' ? inputObj.Path : undefined
    const query = typeof inputObj.query === 'string' ? inputObj.query
      : typeof inputObj.pattern === 'string' ? inputObj.pattern
        : typeof inputObj.prompt === 'string' ? inputObj.prompt : undefined

    if (url) targetLine = method ? `${method} ${url}` : url
    else if (cmd) targetLine = `$ ${cmd.replace(/\s+/gu, ' ').slice(0, 140)}`
    else if (filePath) targetLine = filePath
    else if (query) targetLine = query.replace(/\s+/gu, ' ').slice(0, 140)
    else {
      const firstEntry = Object.entries(inputObj).find(([, val]) => typeof val === 'string' && val.trim().length > 0)
      if (firstEntry) {
        targetLine = `${firstEntry[0]}: ${String(firstEntry[1]).replace(/\s+/gu, ' ').slice(0, 120)}`
      }
    }
  }

  return {
    category,
    displayName,
    targetLine,
    paramsText: tryPrettyJson(tool.inputSummary),
    outputText: tryPrettyJson(tool.outputSummary),
  }
}

function renderInlineMarkdown(line: string): ReactNode[] {
  const nodes: ReactNode[] = []
  const tokenRe = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\))/gu
  let lastIndex = 0
  let match: RegExpExecArray | null
  let key = 0

  while ((match = tokenRe.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index))
    }
    const token = match[0]
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(<code key={key++} className={css.mdInlineCode}>{token.slice(1, -1)}</code>)
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>)
    } else {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/u.exec(token)
      if (linkMatch) {
        nodes.push(
          <a key={key++} className={css.mdLink} href={linkMatch[2]} target="_blank" rel="noreferrer">
            {linkMatch[1]}
          </a>,
        )
      } else {
        nodes.push(token)
      }
    }
    lastIndex = tokenRe.lastIndex
  }
  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex))
  }
  return nodes
}

function MarkdownResult({ content }: { readonly content: string }) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null)

  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/gu, '\n').split('\n')
    const out: Array<
      | { kind: 'code'; lang: string; text: string }
      | { kind: 'heading'; level: number; text: string }
      | { kind: 'ul'; items: string[] }
      | { kind: 'ol'; items: string[] }
      | { kind: 'quote'; lines: string[] }
      | { kind: 'table'; headers: string[]; rows: string[][] }
      | { kind: 'hr' }
      | { kind: 'p'; text: string }
    > = []

    let i = 0
    while (i < lines.length) {
      const line = lines[i] ?? ''
      const trimmed = line.trim()

      if (trimmed.startsWith('```')) {
        const lang = trimmed.slice(3).trim()
        const codeLines: string[] = []
        i += 1
        while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
          codeLines.push(lines[i] ?? '')
          i += 1
        }
        i += 1
        out.push({ kind: 'code', lang, text: codeLines.join('\n') })
        continue
      }

      if (!trimmed) {
        i += 1
        continue
      }

      if (/^---+$|^\*\*\*+$|^___+$/u.test(trimmed)) {
        out.push({ kind: 'hr' })
        i += 1
        continue
      }

      const headingMatch = /^(#{1,4})\s+(.+)$/u.exec(trimmed)
      if (headingMatch) {
        out.push({ kind: 'heading', level: headingMatch[1]!.length, text: headingMatch[2]! })
        i += 1
        continue
      }

      // Markdown table detection
      if (
        trimmed.includes('|')
        && i + 1 < lines.length
        && /^\s*\|?[\s:-]+\|[\s|:-]*$/u.test((lines[i + 1] ?? '').trim())
      ) {
        const splitRow = (row: string): string[] =>
          row.trim().replace(/^\|/u, '').replace(/\|$/u, '').split('|').map(cell => cell.trim())
        const headers = splitRow(trimmed)
        i += 2
        const tableRows: string[][] = []
        while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim().length > 0) {
          tableRows.push(splitRow(lines[i] ?? ''))
          i += 1
        }
        out.push({ kind: 'table', headers, rows: tableRows })
        continue
      }

      if (trimmed.startsWith('>')) {
        const qLines: string[] = []
        while (i < lines.length && (lines[i] ?? '').trim().startsWith('>')) {
          qLines.push((lines[i] ?? '').trim().replace(/^>\s?/u, ''))
          i += 1
        }
        out.push({ kind: 'quote', lines: qLines })
        continue
      }

      if (/^[-*•]\s+/u.test(trimmed)) {
        const items: string[] = []
        while (i < lines.length && /^\s*[-*•]\s+/u.test(lines[i] ?? '')) {
          items.push((lines[i] ?? '').trim().replace(/^[-*•]\s+/u, ''))
          i += 1
        }
        out.push({ kind: 'ul', items })
        continue
      }

      if (/^\d+\.\s+/u.test(trimmed)) {
        const items: string[] = []
        while (i < lines.length && /^\s*\d+\.\s+/u.test(lines[i] ?? '')) {
          items.push((lines[i] ?? '').trim().replace(/^\d+\.\s+/u, ''))
          i += 1
        }
        out.push({ kind: 'ol', items })
        continue
      }

      const paraLines: string[] = [line]
      i += 1
      while (
        i < lines.length
        && (lines[i] ?? '').trim().length > 0
        && !(lines[i] ?? '').trim().startsWith('```')
        && !/^(#{1,4}\s+|[-*•]\s+|\d+\.\s+|>|---+$)/u.test((lines[i] ?? '').trim())
      ) {
        paraLines.push(lines[i] ?? '')
        i += 1
      }
      out.push({ kind: 'p', text: paraLines.join('\n') })
    }
    return out
  }, [content])

  return (
    <div className={css.mdRoot}>
      {blocks.map((block, idx) => {
        if (block.kind === 'heading') {
          if (block.level === 1) return <h1 key={idx} className={css.mdH1}>{renderInlineMarkdown(block.text)}</h1>
          if (block.level === 2) return <h2 key={idx} className={css.mdH2}>{renderInlineMarkdown(block.text)}</h2>
          return <h3 key={idx} className={css.mdH3}>{renderInlineMarkdown(block.text)}</h3>
        }
        if (block.kind === 'hr') return <hr key={idx} className={css.mdHr} />
        if (block.kind === 'quote') {
          return (
            <blockquote key={idx} className={css.mdQuote}>
              {block.lines.map((l, li) => <p key={li}>{renderInlineMarkdown(l)}</p>)}
            </blockquote>
          )
        }
        if (block.kind === 'ul') {
          return (
            <ul key={idx} className={css.mdList}>
              {block.items.map((item, ii) => <li key={ii}>{renderInlineMarkdown(item)}</li>)}
            </ul>
          )
        }
        if (block.kind === 'ol') {
          return (
            <ol key={idx} className={css.mdList}>
              {block.items.map((item, ii) => <li key={ii}>{renderInlineMarkdown(item)}</li>)}
            </ol>
          )
        }
        if (block.kind === 'table') {
          return (
            <div key={idx} className={css.mdTableWrap}>
              <table className={css.mdTable}>
                <thead>
                  <tr>
                    {block.headers.map((h, hi) => <th key={hi}>{renderInlineMarkdown(h)}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, ri) => (
                    <tr key={ri}>
                      {block.headers.map((_, ci) => <td key={ci}>{renderInlineMarkdown(row[ci] ?? '')}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
        if (block.kind === 'code') {
          return (
            <div key={idx} className={css.mdCodeBlock}>
              <div className={css.mdCodeHeader}>
                <span>{block.lang || 'text'}</span>
                <button
                  type="button"
                  className={css.mdCopyBtn}
                  onClick={() => {
                    void navigator.clipboard?.writeText(block.text)
                    setCopiedIdx(idx)
                    setTimeout(() => { setCopiedIdx(curr => (curr === idx ? null : curr)) }, 1600)
                  }}
                >
                  {copiedIdx === idx ? '已复制' : '复制'}
                </button>
              </div>
              <pre className={css.mdPre}><code>{block.text}</code></pre>
            </div>
          )
        }
        return <p key={idx} className={css.mdP}>{renderInlineMarkdown(block.text)}</p>
      })}
    </div>
  )
}

function statusMeta(status: ExecutionTurnSnapshot['status']): { kind: 'running' | 'done' | 'error' | 'idle'; label: string } {
  if (status === 'running') return { kind: 'running', label: '执行中' }
  if (status === 'error') return { kind: 'error', label: '执行失败' }
  if (status === 'aborted') return { kind: 'idle', label: '已中止' }
  if (status === 'completed') return { kind: 'done', label: '已完成' }
  return { kind: 'idle', label: '未知状态' }
}

export function RunExecutionDetail({
  task,
  sessionId,
  observeTranscript,
  onRunNow,
  runBusy,
  onEditRule,
  onClose,
}: RunExecutionDetailProps) {
  const targetSessionId = sessionId
    ?? task.lastDelivery?.targetSessionId
    ?? (task.target.kind === 'session' || task.target.kind === 'new_once' ? task.target.sessionId : undefined)

  const [transcript, setTranscript] = useState<SessionTranscriptState>({ loading: Boolean(targetSessionId), turns: [] })
  const [deletedKeys, setDeletedKeys] = useState<ReadonlySet<string>>(() => readDeletedRunKeys())
  const [checkedTurns, setCheckedTurns] = useState<ReadonlySet<number>>(() => new Set())
  const [modalTurnNumber, setModalTurnNumber] = useState<number | null>(null)
  const [copiedAll, setCopiedAll] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const runKey = (turn: number): string => `${task.id}:${targetSessionId ?? 'none'}:${turn}`

  useEffect(() => {
    setCheckedTurns(new Set())
    setModalTurnNumber(null)
    if (!targetSessionId || !observeTranscript) {
      setTranscript({ loading: false, turns: [] })
      return
    }
    setTranscript({ loading: true, turns: [] })
    return observeTranscript(targetSessionId, setTranscript)
  }, [targetSessionId, observeTranscript])

  const visibleTurns = useMemo(
    () => [...transcript.turns].reverse().filter(turn => !deletedKeys.has(runKey(turn.turn))),
    [transcript.turns, deletedKeys, task.id, targetSessionId],
  )

  const modalTurn = useMemo(
    () => (modalTurnNumber === null ? undefined : visibleTurns.find(item => item.turn === modalTurnNumber)),
    [visibleTurns, modalTurnNumber],
  )

  const isAnyRunning = task.executionActive === true || visibleTurns.some(t => t.status === 'running')

  useEffect(() => {
    if (!isAnyRunning) return
    const timer = setInterval(() => { setNow(Date.now()) }, 1000)
    return () => { clearInterval(timer) }
  }, [isAnyRunning])

  useEffect(() => {
    if (modalTurnNumber === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setModalTurnNumber(null)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => { window.removeEventListener('keydown', onKeyDown, true) }
  }, [modalTurnNumber])

  const allChecked = visibleTurns.length > 0 && visibleTurns.every(item => checkedTurns.has(item.turn))
  const selectedCount = visibleTurns.filter(item => checkedTurns.has(item.turn)).length

  const toggleCheck = (turn: number): void => {
    setCheckedTurns((prev) => {
      const next = new Set(prev)
      if (next.has(turn)) next.delete(turn)
      else next.add(turn)
      return next
    })
  }

  const toggleCheckAll = (): void => {
    if (allChecked) {
      setCheckedTurns(new Set())
    } else {
      setCheckedTurns(new Set(visibleTurns.map(item => item.turn)))
    }
  }

  const deleteTurns = (turnsToDelete: readonly number[]): void => {
    if (turnsToDelete.length === 0) return
    const nextDeleted = new Set(deletedKeys)
    for (const turn of turnsToDelete) nextDeleted.add(runKey(turn))
    writeDeletedRunKeys(nextDeleted)
    setDeletedKeys(nextDeleted)
    setCheckedTurns((prev) => {
      const next = new Set(prev)
      for (const turn of turnsToDelete) next.delete(turn)
      return next
    })
    if (modalTurnNumber !== null && turnsToDelete.includes(modalTurnNumber)) {
      setModalTurnNumber(null)
    }
  }

  const latestTurn = visibleTurns[0]
  const overallKind = isAnyRunning
    ? 'running'
    : latestTurn?.status === 'error'
      ? 'error'
      : latestTurn?.status === 'completed' || task.lastDelivery !== undefined
        ? 'done'
        : 'idle'

  const overallText = overallKind === 'running'
    ? '执行中'
    : overallKind === 'error'
      ? '最近失败'
      : overallKind === 'done'
        ? '已执行'
        : '尚未执行'

  const cwdLabel = task.target.kind !== 'session' && task.target.create.cwd
    ? task.target.create.cwd
    : '独立执行'

  const lastDelivered = task.lastDelivery?.deliveredAt
    ? formatScheduleNextRun(task.lastDelivery.deliveredAt, 'zh-CN', recordTimeZone(task))
    : undefined

  return (
    <>
      <aside className={css.panel} aria-label={`${taskName(task)} 执行记录`}>
        <header className={css.header}>
          <div className={css.titleGroup}>
            <div className={css.titleRow}>
              <h2 className={css.title} title={taskName(task)}>{taskName(task)}</h2>
              <span
                className={clsx(
                  css.statusPill,
                  overallKind === 'running' && css.statusRunning,
                  overallKind === 'done' && css.statusDone,
                  overallKind === 'error' && css.statusError,
                  overallKind === 'idle' && css.statusIdle,
                )}
              >
                <span className={css.dot} aria-hidden />
                {overallText}
              </span>
            </div>
            <div className={css.metaRow}>
              <span className={css.metaClip} title={cwdLabel}>模式：{cwdLabel}</span>
              {lastDelivered !== undefined && <span>最近触发：{lastDelivered}</span>}
            </div>
          </div>
          <div className={css.headerActions}>
            <Button
              size="sm"
              variant="outline"
              icon={<IconPlayOutlineRegular size={12} />}
              disabled={runBusy || task.executionActive === true}
              onClick={onRunNow}
            >
              立即执行
            </Button>
            <Button
              size="sm"
              variant="outline"
              icon={<IconEditOutlineRegular size={12} />}
              onClick={onEditRule}
            >
              规则
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="关闭执行记录"
              onClick={onClose}
            >
              <IconCloseOutlineRegular size={14} />
            </Button>
          </div>
        </header>

        {visibleTurns.length > 0 && (
          <div className={css.bulkBar}>
            <label className={css.checkAllLabel}>
              <input
                type="checkbox"
                className={css.checkbox}
                checked={allChecked}
                onChange={toggleCheckAll}
              />
              <span>
                {selectedCount > 0 ? `已选 ${selectedCount} / ${visibleTurns.length} 条记录` : `全选（共 ${visibleTurns.length} 次执行）`}
              </span>
            </label>
            <div className={css.bulkActions}>
              <Button
                size="sm"
                variant="outline"
                className={css.dangerBtn}
                disabled={selectedCount === 0}
                icon={<IconTrashOutlineRegular size={13} />}
                onClick={() => {
                  deleteTurns(visibleTurns.filter(item => checkedTurns.has(item.turn)).map(item => item.turn))
                }}
              >
                删除所选{selectedCount > 0 ? ` (${selectedCount})` : ''}
              </Button>
            </div>
          </div>
        )}

        <div className={css.body}>
          {transcript.loading && visibleTurns.length === 0 ? (
            <div className={css.emptyState}>正在加载任务执行记录…</div>
          ) : transcript.error ? (
            <div className={css.errorBanner}>加载执行记录失败：{transcript.error}</div>
          ) : visibleTurns.length === 0 ? (
            <div className={css.emptyState}>
              {isAnyRunning
                ? '自动化任务已启动，正在等待 Agent 输出第一步执行结果…'
                : '暂无可展示的执行记录。点击右上角「立即执行」可马上运行一次。'}
            </div>
          ) : (
            <ul className={css.runList} aria-label="历史执行记录列表">
              {visibleTurns.map((turn) => {
                const st = statusMeta(turn.status)
                const checked = checkedTurns.has(turn.turn)
                const previewText = turn.errorMessage
                  ? `错误：${turn.errorMessage}`
                  : turn.output.trim()
                    ? turn.output.replace(/[#*`>]/gu, '').replace(/\s+/gu, ' ').trim().slice(0, 120)
                    : (turn.status === 'running' ? '正在执行并生成结果…' : '（无文本结果输出）')
                return (
                  <li key={turn.turn} className={clsx(css.runRow, checked && css.runRowChecked)}>
                    <input
                      type="checkbox"
                      className={css.checkbox}
                      aria-label={`选择第 ${turn.turn} 次执行记录`}
                      checked={checked}
                      onChange={() => { toggleCheck(turn.turn) }}
                    />
                    <button
                      type="button"
                      className={css.runRowMain}
                      onClick={() => { setModalTurnNumber(turn.turn) }}
                    >
                      <div className={css.runRowTop}>
                        <span className={css.runIndex}>第 {turn.turn} 次</span>
                        <span
                          className={clsx(
                            css.statusPill,
                            st.kind === 'running' && css.statusRunning,
                            st.kind === 'done' && css.statusDone,
                            st.kind === 'error' && css.statusError,
                            st.kind === 'idle' && css.statusIdle,
                          )}
                        >
                          <span className={css.dot} aria-hidden />
                          {st.label}
                        </span>
                        <span className={css.runTime}>{formatDateTime(turn.startedAt)}</span>
                      </div>
                      <div className={css.runRowMeta}>
                        <span>耗时 {formatDuration(turn.startedAt, turn.endedAt, now)}</span>
                        <span>调用接口/工具 {turn.tools.length} 次</span>
                      </div>
                      <p className={clsx(css.runRowPreview, turn.errorMessage && css.runRowPreviewError)}>
                        {previewText}
                      </p>
                    </button>
                    <div className={css.runRowActions}>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setModalTurnNumber(turn.turn) }}
                      >
                        详情
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className={css.rowDeleteIcon}
                        aria-label={`删除第 ${turn.turn} 次执行记录`}
                        title="删除此条记录"
                        onClick={() => { deleteTurns([turn.turn]) }}
                      >
                        <IconTrashOutlineRegular size={14} />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </aside>

      {modalTurn !== undefined && (
        <div
          className={css.modalBackdrop}
          role="dialog"
          aria-modal="true"
          aria-label={`${taskName(task)} 第 ${modalTurn.turn} 次执行详情`}
          onClick={() => { setModalTurnNumber(null) }}
        >
          <div className={css.modalCard} onClick={(e) => { e.stopPropagation() }}>
            <header className={css.modalHeader}>
              <div className={css.modalTitleGroup}>
                <div className={css.titleRow}>
                  <h2 className={css.modalTitle}>{taskName(task)} · 第 {modalTurn.turn} 次执行</h2>
                  {(() => {
                    const st = statusMeta(modalTurn.status)
                    return (
                      <span
                        className={clsx(
                          css.statusPill,
                          st.kind === 'running' && css.statusRunning,
                          st.kind === 'done' && css.statusDone,
                          st.kind === 'error' && css.statusError,
                          st.kind === 'idle' && css.statusIdle,
                        )}
                      >
                        <span className={css.dot} aria-hidden />
                        {st.label}
                      </span>
                    )
                  })()}
                </div>
                <div className={css.metaRow}>
                  <span>触发时间：{formatDateTime(modalTurn.startedAt)}</span>
                  <span>耗时：{formatDuration(modalTurn.startedAt, modalTurn.endedAt, now)}</span>
                  <span>接口/工具调用：{modalTurn.tools.length} 次</span>
                  <span>模式：{cwdLabel}</span>
                </div>
              </div>
              <div className={css.headerActions}>
                {modalTurn.output.trim().length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard?.writeText(modalTurn.output)
                      setCopiedAll(true)
                      setTimeout(() => { setCopiedAll(false) }, 1600)
                    }}
                  >
                    {copiedAll ? '已复制结果' : '复制结果'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  icon={<IconPlayOutlineRegular size={12} />}
                  disabled={runBusy || task.executionActive === true}
                  onClick={onRunNow}
                >
                  重新执行
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={css.dangerBtn}
                  icon={<IconTrashOutlineRegular size={13} />}
                  onClick={() => { deleteTurns([modalTurn.turn]) }}
                >
                  删除此条
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="关闭弹窗"
                  onClick={() => { setModalTurnNumber(null) }}
                >
                  <IconCloseOutlineRegular size={16} />
                </Button>
              </div>
            </header>

            <div className={css.modalBody}>
              <section className={css.section}>
                <div className={css.sectionHead}>
                  <span className={css.sectionLabel}>任务指令</span>
                </div>
                <div className={css.promptBox}>{modalTurn.prompt || task.prompt}</div>
              </section>

              {modalTurn.errorMessage && (
                <div className={css.errorBanner}>执行错误：{modalTurn.errorMessage}</div>
              )}

              {modalTurn.tools.length > 0 && (
                <section className={css.section}>
                  <div className={css.sectionHead}>
                    <span className={css.sectionLabel}>调用接口与工具明细（共 {modalTurn.tools.length} 步）</span>
                  </div>
                  <div className={css.toolList}>
                    {modalTurn.tools.map((tool, idx) => {
                      const info = describeToolCall(tool)
                      return (
                        <details
                          key={tool.id}
                          className={clsx(css.toolCard, tool.isError && css.toolCardError)}
                        >
                          <summary className={css.toolSummary}>
                            <div className={css.toolSummaryLeft}>
                              <span className={css.toolStepIndex}>#{idx + 1}</span>
                              <span className={css.toolCategory}>{info.category}</span>
                              <span className={css.toolDisplayName}>{info.displayName}</span>
                              {info.displayName !== tool.name && (
                                <code className={css.toolRawName}>{tool.name}</code>
                              )}
                            </div>
                            <span
                              className={clsx(
                                css.toolStatusPill,
                                !tool.done && css.statusRunning,
                                tool.done && !tool.isError && css.statusDone,
                                tool.isError && css.statusError,
                              )}
                            >
                              {!tool.done ? '执行中…' : tool.isError ? '调用失败' : '成功'}
                            </span>
                          </summary>
                          {info.targetLine && (
                            <div className={css.toolTargetBar} title={info.targetLine}>
                              {info.targetLine}
                            </div>
                          )}
                          <div className={css.toolPanels}>
                            <div className={css.toolPane}>
                              <div className={css.toolPaneTitle}>请求参数</div>
                              <pre className={css.toolCode}>{info.paramsText || '（无输入参数）'}</pre>
                            </div>
                            <div className={css.toolPane}>
                              <div className={css.toolPaneTitle}>返回结果</div>
                              <pre className={css.toolCode}>
                                {info.outputText || (tool.done ? '（无文本输出）' : '等待接口返回…')}
                              </pre>
                            </div>
                          </div>
                        </details>
                      )
                    })}
                  </div>
                </section>
              )}

              <section className={css.section}>
                <div className={css.sectionHead}>
                  <span className={css.sectionLabel}>执行结果</span>
                </div>
                <div className={css.outputBox}>
                  {modalTurn.output.trim() ? (
                    <MarkdownResult content={modalTurn.output} />
                  ) : (
                    <div className={css.emptyInline}>
                      {modalTurn.status === 'running' ? '正在生成执行结果，请稍候…' : '（本次执行未返回正文输出）'}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
