// @vitest-environment jsdom
/**
 * Store tab component: mounts into one live ClawHub search even under
 * StrictMode, filters ready results through category chips with counts,
 * keeps or resets the selected category across searches, labels each card
 * with its category, and keeps the manual search and detail flows working.
 */
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SkillStoreSummary } from '@deepseek-ai/dsh-nq-skill-store/types'
import { SkillStorePage, type SkillStorePageProps } from '../src/client/SkillStorePage.tsx'
import type { SkillStoreCatalogSnapshot, SkillStoreSearchOutcome } from '../src/client/skill-store-source.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const CATALOG: SkillStoreCatalogSnapshot = { skills: [], root: '', status: 'ready', settled: true, uninstalling: [] }

/** One registry hit with neutral provenance counters. */
function summary(slug: string, displayName: string, text: string): SkillStoreSummary {
  return { slug, displayName, summary: text, ownerHandle: 'acme', latestVersion: '1.0.0', downloads: 10, installs: 3, stars: 2, updatedAt: null, topics: [] }
}

const PDF = summary('pdf-tools', 'PDF Tools', 'Read and write PDFs.')
const STOCK = summary('stock-quant', 'Stock Quant', '金融数据与股票分析')
const CODE = summary('code-helper', 'Code Helper', 'Debug Python code.')

/** A settled search reply carrying the given hits. */
function reply(items: readonly SkillStoreSummary[]): SkillStoreSearchOutcome {
  return { items, source: 'https://clawhub.test', fetchedAt: 1 }
}

/** Props bench: an empty installed catalog and a search stub returning three categorized hits. */
function bench() {
  const onSearch = vi.fn(async (_query: string) => reply([PDF, STOCK, CODE]))
  const props: SkillStorePageProps = {
    useCatalog: bindSnapshotSelector(createSnapshotStore(CATALOG)),
    onSearch,
    onDetail: vi.fn(async () => ({ skill: { ...PDF, description: '', changelog: null, license: null }, source: 'https://clawhub.test', fetchedAt: 1 })),
    onPrepare: vi.fn(),
    onInstall: vi.fn(),
    onUninstall: vi.fn(),
    onRetry: vi.fn(),
    t: makeTranslate(en),
  }
  return { props, onSearch }
}

/** The category chip row, addressed by its localized group label. */
function chipRow(): HTMLElement {
  return screen.getByRole('group', { name: en['category.filterLabel'] })
}

/** One chip by its label prefix; the count rides inside the same button. */
function chip(label: string): HTMLElement {
  return within(chipRow()).getByRole('button', { name: name => name.startsWith(label) })
}

describe('SkillStorePage', () => {
  it('auto-searches once on mount under StrictMode and renders the cards', async () => {
    const b = bench()
    render(<StrictMode><SkillStorePage {...b.props} /></StrictMode>)
    await screen.findByText('PDF Tools')
    expect(b.onSearch).toHaveBeenCalledTimes(1)
    expect(b.onSearch).toHaveBeenCalledWith('')
    expect(screen.getByText('Stock Quant')).toBeTruthy()
    expect(screen.getByText('Code Helper')).toBeTruthy()
    expect(chipRow()).toBeTruthy()
  })

  it('shows the pending notice while the mount search is in flight', async () => {
    let release: (outcome: SkillStoreSearchOutcome) => void = () => {}
    const gate = new Promise<SkillStoreSearchOutcome>((resolve) => { release = resolve })
    const b = bench()
    b.onSearch.mockImplementationOnce(() => gate)
    render(<SkillStorePage {...b.props} />)
    // The notice and the submit button both read as pending.
    expect(screen.getAllByText(en['search.pending'])).toHaveLength(2)
    await act(async () => { release(reply([PDF])) })
    await screen.findByText('PDF Tools')
  })

  it('filters cards through category chips with counts and restores them with all', async () => {
    const b = bench()
    render(<SkillStorePage {...b.props} />)
    await screen.findByText('PDF Tools')
    const row = chipRow()
    expect(within(row).getAllByRole('button')).toHaveLength(4)
    expect(chip(en['category.all']).textContent).toBe(`${en['category.all']}3`)
    expect(chip(en['category.finance']).textContent).toBe(`${en['category.finance']}1`)
    expect(chip(en['category.all']).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(chip(en['category.finance']))
    expect(chip(en['category.finance']).getAttribute('aria-pressed')).toBe('true')
    expect(chip(en['category.all']).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByText('Stock Quant')).toBeTruthy()
    expect(screen.queryByText('PDF Tools')).toBeNull()
    expect(screen.queryByText('Code Helper')).toBeNull()

    fireEvent.click(chip(en['category.all']))
    expect(screen.getByText('PDF Tools')).toBeTruthy()
    expect(screen.getByText('Stock Quant')).toBeTruthy()
    expect(screen.getByText('Code Helper')).toBeTruthy()
  })

  it('counts and filters several hits in one category', async () => {
    const fund = summary('fund-flow', 'Fund Flow', '基金数据速览')
    const b = bench()
    b.onSearch.mockImplementationOnce(async () => reply([STOCK, fund, PDF]))
    render(<SkillStorePage {...b.props} />)
    await screen.findByText('Stock Quant')
    expect(chip(en['category.finance']).textContent).toBe(`${en['category.finance']}2`)
    fireEvent.click(chip(en['category.finance']))
    expect(screen.getByText('Stock Quant')).toBeTruthy()
    expect(screen.getByText('Fund Flow')).toBeTruthy()
    expect(screen.queryByText('PDF Tools')).toBeNull()
  })

  it('labels each card with its category and keeps the detail flow working', async () => {
    const b = bench()
    render(<SkillStorePage {...b.props} />)
    const card = (await screen.findByText('PDF Tools')).closest('button')
    expect(card).not.toBeNull()
    expect(within(card as HTMLElement).getByText(en['category.office'])).toBeTruthy()
    const stockCard = screen.getByText('Stock Quant').closest('button') as HTMLElement
    expect(within(stockCard).getByText(en['category.finance'])).toBeTruthy()
    fireEvent.click(card as HTMLElement)
    expect(b.props.onDetail).toHaveBeenCalledWith('pdf-tools')
  })

  it('keeps the selected category across searches while it has hits, then resets to all', async () => {
    const b = bench()
    render(<SkillStorePage {...b.props} />)
    await screen.findByText('PDF Tools')
    fireEvent.click(chip(en['category.finance']))
    expect(screen.queryByText('PDF Tools')).toBeNull()

    // A manual search whose reply still carries finance keeps the selection.
    b.onSearch.mockImplementationOnce(async () => reply([STOCK, CODE]))
    const input = screen.getByRole('textbox', { name: en['search.placeholder'] })
    fireEvent.change(input, { target: { value: 'stock' } })
    fireEvent.click(screen.getByRole('button', { name: en['search.action'] }))
    await waitFor(() => { expect(screen.getByText('Stock Quant')).toBeTruthy() })
    expect(b.onSearch).toHaveBeenLastCalledWith('stock')
    expect(screen.queryByText('Code Helper')).toBeNull()
    expect(chip(en['category.finance']).getAttribute('aria-pressed')).toBe('true')

    // A reply without finance resets the selection to all.
    b.onSearch.mockImplementationOnce(async () => reply([PDF]))
    fireEvent.click(screen.getByRole('button', { name: en['search.action'] }))
    await screen.findByText('PDF Tools')
    expect(chip(en['category.all']).getAttribute('aria-pressed')).toBe('true')
    expect(within(chipRow()).queryByRole('button', { name: name => name.startsWith(en['category.finance']) })).toBeNull()
  })
})
