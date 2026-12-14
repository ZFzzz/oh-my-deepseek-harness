/**
 * Fixed category taxonomy for ClawHub search hits. Registry topics are often
 * empty in live data, so a pure keyword classifier scores each hit's topics,
 * slug, and display name plus summary to place it on one category chip.
 */

/** Category ids in chip display order; 'other' collects unmatched skills. */
export const CATEGORY_IDS = ['dev', 'search', 'finance', 'office', 'media', 'productivity', 'system', 'other'] as const

/** One fixed store category. */
export type CategoryId = typeof CATEGORY_IDS[number]

/**
 * Case-insensitive keywords per category, matched as substrings against
 * topics, slug, and the combined display name and summary. English terms
 * cover registry slugs and topics; Chinese terms cover localized summaries.
 */
const KEYWORDS: Record<Exclude<CategoryId, 'other'>, readonly string[]> = {
  dev: ['code', 'git', 'github', 'api', 'debug', 'test', 'python', 'typescript', 'rust', 'sql', 'docker', 'deploy', '开发', '编程', '代码', '调试'],
  search: ['search', 'web', 'news', 'research', 'scrape', 'crawl', 'browser', '搜索', '资讯', '新闻'],
  finance: ['finance', 'stock', 'trading', 'crypto', 'investment', 'market-analysis', '金融', '股票', '基金', '行情'],
  office: ['pdf', 'docx', 'excel', 'sheet', 'slide', 'ppt', 'word', 'email', 'calendar', 'notion', 'report', '文档', '表格', '幻灯片', '邮件', '日历'],
  media: ['image', 'video', 'audio', 'music', 'design', 'photo', 'art', 'tts', 'voice', '图像', '视频', '音频', '绘画', '音乐'],
  productivity: ['memory', 'note', 'task', 'todo', 'plan', 'reminder', 'automation', 'workflow', 'agent', '记忆', '笔记', '任务', '自动化', '提醒', '计划', '待办'],
  system: ['security', 'audit', 'dns', 'network', 'shell', 'monitor', 'backup', 'password', '安全', '审计', '网络', '监控', '备份', '密码'],
}

/**
 * Classify one registry hit by keyword score: a topic hit weighs 3, a slug
 * hit weighs 2, and a display-name-or-summary hit weighs 1, counted once per
 * keyword per field group. The highest total wins, ties resolve to the
 * earlier id in {@link CATEGORY_IDS}, and a zero score reads as 'other'.
 * @param item - the hit's slug, display name, summary, and registry topics.
 * @returns the winning category id.
 */
export function categorizeSkill(item: { slug: string; displayName: string; summary: string; topics: readonly string[] }): CategoryId {
  const slug = item.slug.toLowerCase()
  const text = `${item.displayName} ${item.summary}`.toLowerCase()
  const topics = item.topics.map(topic => topic.toLowerCase())
  let best: CategoryId = 'other'
  let bestScore = 0
  for (const id of CATEGORY_IDS) {
    if (id === 'other') continue
    let score = 0
    for (const keyword of KEYWORDS[id]) {
      if (topics.some(topic => topic.includes(keyword))) score += 3
      if (slug.includes(keyword)) score += 2
      if (text.includes(keyword)) score += 1
    }
    if (score > bestScore) {
      best = id
      bestScore = score
    }
  }
  return best
}
