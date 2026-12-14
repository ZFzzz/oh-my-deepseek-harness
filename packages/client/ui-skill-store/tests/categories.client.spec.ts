/**
 * Store category classifier: topic hits outrank slug hits, slug hits outrank
 * name/summary hits, keyword scores accumulate, ties follow the fixed
 * taxonomy order, Chinese summary keywords classify, and unmatched skills
 * fall back to 'other'.
 */
import { describe, expect, it } from 'vitest'
import { CATEGORY_IDS, categorizeSkill } from '../src/client/categories.ts'

/** One classifier input with neutral defaults the overrides replace. */
function skill(overrides: Partial<{ slug: string; displayName: string; summary: string; topics: readonly string[] }> = {}) {
  return { slug: 'plain-tool', displayName: 'Plain Tool', summary: 'Does one thing well.', topics: [], ...overrides }
}

describe('categorizeSkill', () => {
  it('exports the fixed taxonomy in display order', () => {
    expect(CATEGORY_IDS).toEqual(['dev', 'search', 'finance', 'office', 'media', 'productivity', 'system', 'other'])
  })

  it('falls back to other when no keyword matches', () => {
    expect(categorizeSkill(skill())).toBe('other')
    expect(categorizeSkill(skill({ slug: 'hello-world', displayName: 'Hello World', summary: 'Greetings.', topics: ['fun'] }))).toBe('other')
  })

  it('weighs a topic hit above a slug hit', () => {
    // finance scores 2 from the slug; dev scores 3 from the topic.
    expect(categorizeSkill(skill({ slug: 'stock-watch', displayName: 'Watch', summary: 'market watch', topics: ['code'] }))).toBe('dev')
  })

  it('weighs a slug hit above a summary hit', () => {
    // office scores 2 from the slug; finance and search score 1 from text.
    expect(categorizeSkill(skill({ slug: 'pdf-tools', displayName: 'Helper', summary: 'finance news' }))).toBe('office')
  })

  it('counts a name-or-summary keyword once, not per field', () => {
    // media would tie productivity at 2 if name and summary counted twice;
    // counted once it stays at 1 and the slug hit wins.
    expect(categorizeSkill(skill({ slug: 'task-runner', displayName: 'Image Viewer', summary: 'image preview' }))).toBe('productivity')
  })

  it('accumulates keyword hits within one category', () => {
    // search scores 3 from its topic; dev scores 4 from four text keywords.
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: 'code api debug test', topics: ['news'] }))).toBe('dev')
  })

  it('breaks ties by taxonomy order', () => {
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: 'code search' }))).toBe('dev')
    // Equal weight-3 scores: the topic hit and three text hits tie, dev first.
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: 'code api debug', topics: ['search'] }))).toBe('dev')
  })

  it('matches case-insensitively across topics, slug, and text', () => {
    expect(categorizeSkill(skill({ slug: 'Stock-Bot', displayName: 'STOCK tips', summary: '', topics: ['FINANCE'] }))).toBe('finance')
  })

  it('classifies Chinese summary keywords', () => {
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '开发编程，调试代码' }))).toBe('dev')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '搜索最新新闻资讯' }))).toBe('search')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '查询股票与基金行情' }))).toBe('finance')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '生成幻灯片与表格文档' }))).toBe('office')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '图像视频音频绘画创作' }))).toBe('media')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '记忆笔记与任务自动化' }))).toBe('productivity')
    expect(categorizeSkill(skill({ slug: 'x', displayName: '', summary: '安全审计与网络监控' }))).toBe('system')
  })

  it('reads Chinese display names as text hits too', () => {
    expect(categorizeSkill(skill({ slug: 'x', displayName: '股票助手', summary: '' }))).toBe('finance')
  })
})
