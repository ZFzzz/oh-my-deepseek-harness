/**
 * A controlled file tree Component Factory over flat entries. The caller owns
 * the data, which directories are expanded, each directory's listing
 * state, and what a click does; the tree derives each entry's level from its
 * path, adds the directories the paths imply, orders every drawn level, and
 * draws the rows and their icons. It redraws when its
 * props or the occurrence's local selection change, and orders a drawn level
 * again only when the names or directory kinds in that level change.
 */
import { memo, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import clsx from 'clsx'
import { useVirtualizer } from '@tanstack/react-virtual'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { FileTypeIcon, classifyFileType, IconFolderCloseRegular, IconFolderOpenRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import type {} from './locales.ts'
import css from './FileTree.module.css'

/** What a row is: a directory toggles, a file opens, and anything else is listed without either. */
export type TreeEntryKind = 'file' | 'directory' | 'other'

/** The standard facts the tree reads about an entry; every field is optional. */
export interface TreeEntryMeta {
  /** What the entry is. Without it, an entry with other entries below its path is a directory, and any other is a file. */
  readonly kind?: TreeEntryKind
  /** The row is drawn subdued; the entry and those below it are still listed. */
  readonly hidden?: boolean
  /** Size in bytes; absent means unknown. The tree does not draw it. */
  readonly size?: number
}

/**
 * One tree entry. `path` identifies it and places it: its parent is the part
 * before the last `/`, or the tree's root when it has no `/`. `name` is what
 * the row shows and need not be the end of `path`.
 */
export interface TreeEntry {
  /** The entry's key; only `/` separates levels. */
  readonly path: string
  /** The name drawn on the row. */
  readonly name: string
  /** The standard facts the tree reads. */
  readonly meta?: TreeEntryMeta
}

/** What the caller knows about one directory's listing besides its entries; every field is optional. */
export interface TreeDirectoryState {
  /** The listing is not known yet; the directory shows a loading line instead of its entries. */
  readonly loading?: true
  /** Why the directory could not be listed, already localized; the entries known so far still show. */
  readonly failure?: string
  /** Entries are missing from the listing. */
  readonly truncated?: true
}

/** The `sidebar.files.tree` Factory's input: data and callbacks only. */
export interface FileTreeInput {
  /** The root's key; the root itself has no row and its entries are always shown. */
  readonly root: string
  /**
   * Every entry the caller knows, in any order, each `path` once. Entries
   * whose `path` equals `root` are ignored, including when both are empty.
   * A parent key below the root without an entry of its own gets a directory
   * entry named after the key's last segment; the empty
   * key is never added. An entry under neither the root nor an expanded
   * directory is not drawn.
   */
  readonly entries: readonly TreeEntry[]
  /** Keys of the expanded directories. */
  readonly expanded: readonly string[]
  /** Listing state by directory key, root included; a directory absent here is listed and complete. */
  readonly directories?: Readonly<Record<string, TreeDirectoryState>> | undefined
  /** Key of the file to mark as current, when it is drawn. */
  readonly current?: string | undefined
  /** Receives the current file's main button while drawn. @param row - the button, or `null` once it goes. */
  readonly currentRef?: ((row: HTMLElement | null) => void) | undefined
  /**
   * A directory row was pressed.
   * @param entry - the caller's directory entry, or the one the tree added.
   * @param expanded - whether the press asks to expand it.
   */
  readonly onToggle: (entry: TreeEntry, expanded: boolean) => void
  /**
   * An openable file row was pressed.
   * @param entry - the caller's entry.
   */
  readonly onOpen: (entry: TreeEntry) => void
  /**
   * Whether a file opens; a file it refuses is dimmed and titled with the localized no-viewer message. Every file opens without it.
   * @param entry - the caller's entry.
   * @returns `false` to refuse it.
   */
  readonly canOpen?: ((entry: TreeEntry) => boolean) | undefined
  /**
   * Context menu handlers for a directory row or an openable file row's main button.
   * @param entry - the caller's entry, or the directory the tree added.
   * @param kind - the kind the tree resolved for the row.
   * @returns the handlers spread onto the row's button.
   */
  readonly rowTriggerProps?: ((entry: TreeEntry, kind: 'file' | 'directory') => ContextMenuTriggerProps) | undefined
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotFactoryMap {
    /** A controlled file tree over caller-supplied entries; the caller decides what a click does. */
    'sidebar.files.tree': {
      scope: 'root'
      props: FileTreeInput
      locale: 'sidebarFiles'
      slots: {
        /** Independent content beside each row's main action. */
        accessory: { scope: 'root'; props: { readonly entry: TreeEntry } }
      }
    }
  }
}

/** No row accessory unless the caller selects a local Component. */
function EmptyAccessory(): null {
  return null
}

/** One entry with the kind the tree resolved for it. */
interface TreeNode {
  readonly entry: TreeEntry
  readonly kind: TreeEntryKind
}

/** Natural, case-insensitive name order, so `file2` precedes `file10`. */
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * The key of the level an entry is listed in.
 * @param path - the entry's key.
 * @param root - the root's key.
 * @returns the part of `path` before its last `/`, or `root` when it has none.
 */
function parentOf(path: string, root: string): string {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? root : path.slice(0, slash)
}

/**
 * Group entries under their parent keys, adding the directories their paths imply.
 * @param entries - the caller's entries; a repeated `path` keeps its first entry.
 * @param root - the root's key.
 * @returns each parent key's children.
 */
function levelsOf(entries: readonly TreeEntry[], root: string): ReadonlyMap<string, readonly TreeNode[]> {
  const byPath = new Map<string, TreeEntry>()
  for (const entry of entries) if (entry.path !== root && !byPath.has(entry.path)) byPath.set(entry.path, entry)
  for (const entry of entries) {
    if (entry.path === root) continue
    for (let parent = parentOf(entry.path, root); parent !== root && parent !== '' && !byPath.has(parent); parent = parentOf(parent, root)) {
      byPath.set(parent, { path: parent, name: parent.slice(parent.lastIndexOf('/') + 1), meta: { kind: 'directory' } })
    }
  }
  const groups = new Map<string, TreeEntry[]>()
  for (const entry of byPath.values()) {
    const parent = parentOf(entry.path, root)
    const group = groups.get(parent)
    if (group === undefined) groups.set(parent, [entry])
    else group.push(entry)
  }
  const levels = new Map<string, readonly TreeNode[]>()
  for (const [parent, group] of groups) {
    levels.set(parent, group.map(entry => ({ entry, kind: entry.meta?.kind ?? (groups.has(entry.path) ? 'directory' : 'file') })))
  }
  return levels
}

/**
 * One level's display order: directories first, then everything else, each by name.
 * @param level - one parent key's children.
 * @returns the children's indices in display order.
 */
function orderOf(level: readonly TreeNode[]): readonly number[] {
  return level.map((node, index) => ({ node, index })).sort(({ node: left }, { node: right }) => {
    const group = Number(right.kind === 'directory') - Number(left.kind === 'directory')
    return group !== 0 ? group : byName.compare(left.entry.name, right.entry.name)
  }).map(({ index }) => index)
}

/** What every level shares: the grouped entries, input, locale, and accessory. */
interface TreeContext {
  readonly levels: ReadonlyMap<string, readonly TreeNode[]>
  readonly expanded: ReadonlySet<string>
  readonly input: FileTreeInput
  readonly t: FactoryComponentPropsOf<'sidebar.files.tree'>['t']
  readonly Accessory: ReturnType<FactoryComponentPropsOf<'sidebar.files.tree'>['useFactorySlot']>
}

interface VisibleEntry extends TreeNode { readonly depth: number }
interface VisibleNote { readonly key: string; readonly text: string; readonly kind: 'loading' | 'failed' | 'empty' | 'truncated'; readonly depth: number }
type VisibleRow = VisibleEntry | VisibleNote
function isVisibleNote(row: VisibleRow): row is VisibleNote { return 'text' in row }

/** One entry's row, and its children when it is an expanded directory. */
function Entry({ node, tree, depth, index, style }: { node: TreeNode; tree: TreeContext; depth: number; index: number; style: React.CSSProperties }): ReactNode {
  const { input, Accessory } = tree
  const { entry, kind } = node
  const hidden = entry.meta?.hidden === true && css.hidden
  const label = <span className={css.name}>{entry.name}</span>
  if (kind === 'directory') {
    const expanded = tree.expanded.has(entry.path)
    return (
      <li className={css.item} style={style} role="treeitem" aria-level={depth + 1} aria-expanded={expanded} data-files-entry="directory" data-files-path={entry.path}>
        <div className={css.row}>
          <button type="button" data-tree-index={index} className={clsx(css.action, hidden)} aria-expanded={expanded} onClick={() => { input.onToggle(entry, !expanded) }}
            {...input.rowTriggerProps?.(entry, 'directory')}>
            {expanded ? <IconFolderOpenRegular className={css.icon} /> : <IconFolderCloseRegular className={css.icon} />}
            {label}
          </button>
          <div className={css.accessory}><Accessory entry={entry} /></div>
        </div>
      </li>
    )
  }
  if (kind === 'file' && input.canOpen?.(entry) !== false) {
    const current = entry.path === input.current
    return (
      <li className={css.item} style={style} role="treeitem" aria-level={depth + 1} data-files-entry="file" data-files-path={entry.path}>
        <div className={clsx(css.row, current && css.current)}>
          <button type="button" data-tree-index={index} className={clsx(css.action, hidden)} aria-current={current || undefined}
            ref={current ? input.currentRef : undefined}
            {...input.rowTriggerProps?.(entry, 'file')}
            onClick={() => { input.onOpen(entry) }}>
            <FileTypeIcon kind={classifyFileType(entry.name)} size={16} className={css.fileIcon} />
            {label}
          </button>
          <div className={css.accessory}><Accessory entry={entry} /></div>
        </div>
      </li>
    )
  }
  // A file the caller refuses is listed like anything else that does not open.
  const file = kind === 'file'
  return (
    <li className={css.item} style={style} role="treeitem" aria-level={depth + 1} data-files-entry={kind} data-files-path={entry.path}>
      <div className={clsx(css.row, css.inactive)}>
        <span className={clsx(css.action, hidden, css.other)} aria-disabled="true" title={tree.t(file ? 'entry.noViewer' : 'entry.other')}>
          {file && <FileTypeIcon kind={classifyFileType(entry.name)} size={16} className={css.fileIcon} />}
          {label}
        </span>
        <div className={css.accessory}><Accessory entry={entry} /></div>
      </div>
    </li>
  )
}

const VIRTUALIZATION_THRESHOLD = 100
const ESTIMATED_ROW_HEIGHT = 28

/**
 * The tree from its root.
 * @param props - the caller's entries, expansion, states, callbacks, and framework seats.
 * @returns the root level's list.
 */
function FileTreeView({ t, useFactorySlot, ...input }: FactoryComponentPropsOf<'sidebar.files.tree'>): ReactNode {
  const Accessory = useFactorySlot('accessory', EmptyAccessory)
  const levels = useMemo(() => levelsOf(input.entries, input.root), [input.entries, input.root])
  const expanded = useMemo(() => new Set(input.expanded), [input.expanded])
  const tree: TreeContext = { levels, expanded, input, t, Accessory }
  const orderCache = useRef(new Map<string, { readonly key: string; readonly order: readonly number[] }>())
  for (const path of orderCache.current.keys()) if (!levels.has(path)) orderCache.current.delete(path)
  const rows = useMemo<VisibleRow[]>(() => {
    const visible: VisibleRow[] = []
    const visit = (path: string, depth: number): void => {
      const state = input.directories?.[path]
      const level = levels.get(path) ?? []
      const key = JSON.stringify(level.map(node => [node.kind === 'directory', node.entry.name]))
      const cached = orderCache.current.get(path)
      const order = cached?.key === key ? cached.order : orderOf(level)
      if (cached?.key !== key) orderCache.current.set(path, { key, order })
      if (state?.loading === true) visible.push({ key: `${path}:loading`, kind: 'loading', text: t('loading'), depth })
      else {
        if (state?.failure !== undefined) visible.push({ key: `${path}:failed`, kind: 'failed', text: state.failure, depth })
        if (level.length === 0 && state?.failure === undefined) visible.push({ key: `${path}:empty`, kind: 'empty', text: t('empty'), depth })
        for (const index of order) {
          const node = level[index]
          if (node === undefined) continue
          visible.push({ ...node, depth })
          if (node.kind === 'directory' && expanded.has(node.entry.path)) visit(node.entry.path, depth + 1)
        }
        if (state?.truncated === true) visible.push({ key: `${path}:truncated`, kind: 'truncated', text: t('truncated'), depth })
      }
    }
    visit(input.root, 0)
    return visible
  }, [expanded, input.directories, input.root, levels, t])
  const listRef = useRef<HTMLUListElement>(null)
  const virtualized = rows.length >= VIRTUALIZATION_THRESHOLD
  const scrollHost = (): HTMLDivElement | null => listRef.current?.closest('[data-files-body]') as HTMLDivElement | null
  const scrollMargin = (): number => {
    const list = listRef.current
    const host = scrollHost()
    return list === null || host === null ? 0 : list.getBoundingClientRect().top - host.getBoundingClientRect().top + host.scrollTop
  }
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLLIElement>({
    count: virtualized ? rows.length : 0,
    enabled: virtualized,
    getScrollElement: scrollHost,
    scrollMargin: scrollMargin(),
    initialRect: { width: 320, height: 320 },
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    getItemKey: index => isVisibleNote(rows[index]!) ? (rows[index] as VisibleNote).key : (rows[index] as VisibleEntry).entry.path,
    overscan: 12,
  })
  const virtualItems = virtualized ? virtualizer.getVirtualItems() : []
  const virtualOffset = virtualized ? scrollMargin() : 0
  const indexes = virtualized ? virtualItems.map(item => item.index) : rows.map((_, index) => index)
  const virtualByIndex = new Map(virtualItems.map(item => [item.index, item]))
  const currentIndex = input.current === undefined ? -1 : rows.findIndex(row => !isVisibleNote(row) && row.entry.path === input.current)
  const pendingFocus = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (virtualized && currentIndex >= 0) virtualizer.scrollToIndex(currentIndex, { align: 'auto' })
  }, [currentIndex, virtualized, virtualizer])
  useEffect(() => {
    const index = pendingFocus.current
    if (index === undefined || !indexes.includes(index)) return
    pendingFocus.current = undefined
    listRef.current?.querySelector<HTMLButtonElement>(`[data-tree-index="${index}"]`)?.focus()
  }, [indexes])
  const navigate = (event: React.KeyboardEvent<HTMLUListElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    const indexed = event.target instanceof HTMLElement ? event.target.closest('[data-tree-index]') : null
    const currentValue = indexed?.getAttribute('data-tree-index')
    if (currentValue === null || currentValue === undefined) return
    const current = Number(currentValue)
    const direction = event.key === 'Home' ? 1 : event.key === 'End' || event.key === 'ArrowUp' ? -1 : 1
    let next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1 : current + direction
    while (next >= 0 && next < rows.length) {
      const candidate = rows[next]
      if (candidate !== undefined && !isVisibleNote(candidate)
        && (candidate.kind === 'directory' || (candidate.kind === 'file' && input.canOpen?.(candidate.entry) !== false))) break
      next += direction
    }
    next = Math.max(0, Math.min(rows.length - 1, next))
    event.preventDefault()
    if (next === current) return
    pendingFocus.current = next
    if (virtualized) virtualizer.scrollToIndex(next, { align: 'auto' })
    else listRef.current?.querySelector<HTMLButtonElement>(`[data-tree-index="${next}"]`)?.focus()
  }
  const totalHeight = virtualized ? virtualizer.getTotalSize() : undefined
  return (
    <ul ref={listRef} className={css.level} role="tree" onKeyDown={navigate} style={totalHeight === undefined ? undefined : { height: totalHeight, position: 'relative' }}>
      {indexes.map(index => {
        const row = rows[index]
        if (row === undefined) return null
        const virtual = virtualByIndex.get(index)
        const style = virtual === undefined ? { paddingInlineStart: row.depth * 18 }
          : { paddingInlineStart: row.depth * 18, position: 'absolute' as const, insetBlockStart: 0, transform: `translateY(${virtual.start - virtualOffset}px)`, width: '100%' }
        return isVisibleNote(row)
          ? <li key={row.key} role="presentation" className={css.note} data-files-row={row.kind} style={style}>{row.text}</li>
          : <Entry key={row.entry.path} node={row} depth={row.depth} index={index} style={style} tree={tree} />
      })}
    </ul>
  )
}

/**
 * The file tree. It redraws when a prop or the occurrence's local selection
 * changes, so a caller keeps its inputs and local selection stable between renders.
 */
export const FileTree = memo(FileTreeView)
