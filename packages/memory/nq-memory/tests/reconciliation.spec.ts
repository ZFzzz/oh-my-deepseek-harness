/**
 * Retrieval and reconciliation contracts that do not need storage: the
 * three-way candidate classification, deterministic multi-attribute ranking,
 * replacement and expiry filtering, and the bounded recall snapshot.
 */
import { describe, expect, it } from 'vitest'
import { classify } from '../src/automation/reconcile.ts'
import { rankRecords, recallContext, renderMemoryContext } from '../src/search.ts'
import type { MemoryRecord } from '../src/types.ts'

const NOW = Date.parse('2026-02-01T00:00:00.000Z')

function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'mem_one',
    layer: 'long',
    scope: 'owner',
    ownerId: 'local',
    sessionId: 'session_one',
    sourceChannel: 'web',
    title: 'Build command',
    content: 'Run pnpm run build before releasing.',
    tags: ['project'],
    importance: 3,
    createdAt: NOW - 86_400_000,
    updatedAt: NOW - 86_400_000,
    accessedAt: NOW - 86_400_000,
    expiresAt: null,
    status: 'active',
    ...overrides,
  }
}

describe('candidate reconciliation', () => {
  const retained = record({ id: 'mem_runner', title: 'Test runner', content: 'Use the fast unit-test profile.' })

  it('classifies a new subject, an identical restatement, a negated correction, and a changed value', () => {
    expect(classify([retained], { title: 'Deploy window', content: 'Ship after 22:00 local time.' }, NOW))
      .toEqual({ relation: 'new' })
    expect(classify([retained], { title: 'Test runner', content: 'use the fast unit-test profile' }, NOW))
      .toEqual({ relation: 'duplicate', recordId: 'mem_runner' })
    expect(classify([retained], { title: 'Test runner', content: 'Use the slow integration profile.' }, NOW))
      .toEqual({ relation: 'conflict', recordId: 'mem_runner' })
    const semi = record({ id: 'mem_semi', title: 'Semicolons', content: 'Use semicolons' })
    expect(classify([semi], { title: 'Semicolons', content: 'Do not use semicolons' }, NOW))
      .toEqual({ relation: 'conflict', recordId: 'mem_semi' })
  })

  it('treats identical wording as a duplicate and a changed number as a conflict', () => {
    const builds = record({ id: 'mem_builds', title: 'Builds', content: 'Use pnpm 10 for builds' })
    expect(classify([builds], { title: 'Builds', content: 'use pnpm 10 for builds' }, NOW).relation).toBe('duplicate')
    expect(classify([builds], { title: 'Builds', content: 'Use pnpm 11 for builds' }, NOW).relation).toBe('conflict')
  })

  it('prefers the record a retrieval would surface when several share the subject', () => {
    const strong = record({ id: 'mem_aaa', title: 'Test runner', content: 'Use the fast unit-test profile.', importance: 5 })
    const weak = record({ id: 'mem_zzz', title: 'Test runner', content: 'Use the slow integration profile.', importance: 1 })
    expect(classify([weak, strong], { title: 'Test runner', content: 'Use the nightly e2e profile.' }, NOW))
      .toEqual({ relation: 'conflict', recordId: 'mem_aaa' })
  })
})

describe('multi-attribute ranking', () => {
  it('keeps one order for equal relevance and is independent of input order', () => {
    const records = [
      record({ id: 'mem_c', importance: 1, confidence: 0.2, useCount: 0, updatedAt: NOW - 86_400_000 }),
      record({ id: 'mem_a', importance: 5, confidence: 0.9, useCount: 4, updatedAt: NOW - 86_400_000 }),
      record({ id: 'mem_b', importance: 3, confidence: 0.5, updatedAt: NOW - 86_400_000 }),
    ]
    const forward = rankRecords(records, { query: 'build command', limit: 10 }, NOW).map(match => match.record.id)
    const reversed = rankRecords([...records].reverse(), { query: 'build command', limit: 10 }, NOW).map(match => match.record.id)
    expect(forward).toEqual(['mem_a', 'mem_b', 'mem_c'])
    expect(reversed).toEqual(forward)
  })

  it('breaks a full tie by age and then by id', () => {
    const records = [
      record({ id: 'mem_old', updatedAt: NOW - 10 * 86_400_000 }),
      record({ id: 'mem_new_b', updatedAt: NOW - 86_400_000 }),
      record({ id: 'mem_new_a', updatedAt: NOW - 86_400_000 }),
    ]
    expect(rankRecords(records, { query: 'build command', limit: 3 }, NOW).map(match => match.record.id))
      .toEqual(['mem_new_a', 'mem_new_b', 'mem_old'])
  })

  it('orders quality differences below relevance so a topical record still wins', () => {
    const topical = record({ id: 'mem_topical', importance: 1, confidence: 0, useCount: 0,
      title: 'Cache key', content: 'The proxy cache key includes the release tag.' })
    const untopical = record({ id: 'mem_untopical', importance: 5, confidence: 1, useCount: 10,
      title: 'Office plants', content: 'Water the plants on Fridays.' })
    expect(rankRecords([untopical, topical], { query: 'proxy cache key', limit: 2 }, NOW)[0]?.record.id)
      .toBe('mem_topical')
  })

  it('drops replaced and expired records unless replacement is requested', () => {
    const live = record({ id: 'mem_live', contentVersion: 2 })
    const replaced = record({ id: 'mem_replaced', supersededBy: 'mem_live' })
    const expired = record({ id: 'mem_expired', expiresAt: NOW - 1 })
    expect(rankRecords([expired, replaced, live], { query: 'build command', limit: 10 }, NOW).map(match => match.record.id))
      .toEqual(['mem_live'])
    expect(rankRecords([expired, replaced, live], { query: 'build command', limit: 10, includeSuperseded: true }, NOW)
      .map(match => match.record.id)).toEqual(['mem_live', 'mem_replaced'])
  })

  it('keeps a replaced record out of the prompt snapshot, including a pinned one', () => {
    const supersededPreference = record({ id: 'mem_old_pref', pinned: true, supersededBy: 'mem_new_pref',
      title: 'Reply language', content: '默认使用英文' })
    const preference = record({ id: 'mem_new_pref', pinned: true, title: 'Reply language', content: '默认使用简体中文' })
    expect(renderMemoryContext([supersededPreference, preference], { ownerId: 'local' }, 10, 4_000))
      .toContain('默认使用简体中文')
    expect(renderMemoryContext([supersededPreference], { ownerId: 'local' }, 10, 4_000)).toBe('')
    expect(recallContext([supersededPreference, preference], '回复语言', 10, 4_000, NOW)).not.toContain('默认使用英文')
  })
})

describe('bounded recall injection', () => {
  it('fills the snapshot in rank order and stays inside the character budget', () => {
    const records = [0, 1, 2, 3].map(index => record({
      id: `mem_${index}`,
      title: `Cache rule ${index}`,
      content: `Cache rule ${index} ${'详细说明 '.repeat(40)}`,
    }))
    const text = recallContext(records, 'cache rule', 3, 300, NOW)
    const lines = text.split('\n').filter(line => line.startsWith('- {'))
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.length).toBeLessThanOrEqual(3)
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(100)
    // The budget bounds the injected record lines, not the fixed heading.
    expect(lines.reduce((total, line) => total + line.length + 1, 0)).toBeLessThanOrEqual(300)
    expect(lines[0]).toContain('Cache rule 0')
  })

  it('drops a record whose metadata alone exceeds the per-record budget', () => {
    const verbose = record({
      id: 'mem_verbose',
      title: 'A'.repeat(160),
      content: '短内容',
    })
    expect(recallContext([verbose], 'a', 1, 200, NOW)).toBe('')
  })
})
