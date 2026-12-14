/**
 * Standalone multi-turn coding Agent Loop + local JSON session persistence
 * for the Nous·Quest VS Code extension.
 */

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { streamCompletion, LlmRequestError } = require('./llm-client')
const { TOOL_DEFINITIONS, needsApproval, summarizeToolCall, executeTool } = require('./tools')

const MAX_STEPS_PER_TURN = 24

const PONYTAIL_PROMPT = `
## 极简代码模式 (Ponytail, active)
- 做能完整解决当前任务的**最小改动**，禁止顺手重构无关代码、禁止引入一次性抽象、禁止添加未被要求的配置开关或防御性冗余代码。
- 写新工具函数前先搜索项目里是否已有可复用的 helper 或标准库方法。
- 保持回复简洁直接，优先展示关键结论与改动点；对高风险核心逻辑确保有测试验证。
- 尊重已有 \`shortcut:\` 注释，不要擅自清理或重写它们。`.trim()

const GRILL_PROMPT = `
## 先问清再做模式 (Grill-me, active)
- 面对存在多种设计方案或边界模糊的需求时，**先不要直接改文件**。
- 一次提出 1–3 个最关键、带推荐选项的澄清问题，与用户达成明确共识后再开始修改代码。
- 若用户的指令已经完全明确（例如修复明确报错、解释选中代码），则可直接执行。`.trim()

function buildSystemPrompt({ workspaceRoot, activeFile, workMode, ponytailActive }) {
  const parts = [
    '你是 Nous·Quest（念起）VS Code 编程助手，直接在用户当前代码工作区中工作。',
    workspaceRoot ? `当前工作区根目录：${workspaceRoot}` : '当前未打开特定工作区目录。',
    activeFile ? `用户当前正在查看的文件：${activeFile}` : '',
    '行为规范：',
    '- 涉及代码理解、修改、排错或评审时，主动调用 read_file / search_code / list_files / get_diagnostics / git_diff / edit_file / run_command 获取一手事实，不要凭空猜测。',
    '- 修改文件优先使用 edit_file 做精准局部替换，改完后如有测试或类型检查，主动运行验证。',
    '- 在回复中引用项目文件或行号时，统一使用可点击 Markdown 链接格式 `[文件名:行号](file:///绝对路径#L行号)`，方便用户一键在左侧编辑器定位。',
    '- 若用户要求代码评审，按 P0/P1/P2/P3 严重度列出可落地问题，同时兼顾 Ponytail 精简维度（死代码、重复实现、过度抽象、高风险缺失测试与预计可精简行数）。',
    '- 默认使用简洁清晰的中文回复（除非用户使用其他语言提问）。',
  ].filter(Boolean)

  if (workMode === 'grill') parts.push(GRILL_PROMPT)
  if (ponytailActive) parts.push(PONYTAIL_PROMPT)
  return parts.join('\n\n')
}

class SessionStore {
  /** @param {string} storageDir */
  constructor(storageDir) {
    this.sessionsDir = path.join(storageDir, 'sessions')
    fs.mkdirSync(this.sessionsDir, { recursive: true })
  }

  create(workspaceRoot) {
    const now = Date.now()
    const session = {
      id: `s_${now}_${crypto.randomBytes(3).toString('hex')}`,
      title: '新会话',
      workspaceRoot: workspaceRoot || '',
      createdAt: now,
      updatedAt: now,
      messages: [],
    }
    this.save(session)
    return session
  }

  filePath(id) {
    const safe = String(id).replace(/[^a-zA-Z0-9_-]/gu, '')
    return path.join(this.sessionsDir, `${safe}.json`)
  }

  load(id) {
    const fp = this.filePath(id)
    if (!fs.existsSync(fp)) return null
    try {
      return JSON.parse(fs.readFileSync(fp, 'utf8'))
    } catch {
      return null
    }
  }

  save(session) {
    session.updatedAt = Date.now()
    fs.mkdirSync(this.sessionsDir, { recursive: true })
    fs.writeFileSync(this.filePath(session.id), JSON.stringify(session, null, 2), 'utf8')
  }

  delete(id) {
    const fp = this.filePath(id)
    if (fs.existsSync(fp)) fs.unlinkSync(fp)
  }

  list(limit = 40) {
    if (!fs.existsSync(this.sessionsDir)) return []
    const items = []
    for (const file of fs.readdirSync(this.sessionsDir)) {
      if (!file.endsWith('.json')) continue
      try {
        const data = JSON.parse(fs.readFileSync(path.join(this.sessionsDir, file), 'utf8'))
        items.push({
          id: data.id,
          title: data.title || '新会话',
          updatedAt: data.updatedAt || data.createdAt || 0,
          messageCount: Array.isArray(data.messages) ? data.messages.length : 0,
        })
      } catch {}
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
  }
}

/**
 * Find a balanced split index in `messages` so we never separate an assistant toolCall
 * from its following tool results.
 */
function findBalancedSplitIndex(messages, targetEnd) {
  let idx = Math.min(Math.max(1, targetEnd), messages.length - 1)
  while (idx > 0 && messages[idx].role === 'tool') {
    idx -= 1
  }
  while (idx > 0 && messages[idx - 1].role === 'assistant' && Array.isArray(messages[idx - 1].toolCalls) && messages[idx - 1].toolCalls.length > 0) {
    // Check if the matching tool outputs are after idx; if so, pull back before the assistant tool call.
    if (messages[idx]?.role === 'tool') {
      idx -= 1
    } else {
      break
    }
  }
  return idx
}

class StandaloneAgentRunner {
  /**
   * @param {{
   *   configStore: import('./config-store').ConfigStore,
   *   storageDir: string,
   *   getWorkspaceRoot: () => string | undefined,
   *   getActiveFile: () => string | undefined,
   *   getDiagnostics: (filePath?: string) => string,
   *   onFileChanged?: (filePath: string) => void,
   *   onEvent: (event: any) => void
   * }} opts
   */
  constructor(opts) {
    this.configStore = opts.configStore
    this.sessions = new SessionStore(opts.storageDir)
    this.getWorkspaceRoot = opts.getWorkspaceRoot
    this.getActiveFile = opts.getActiveFile
    this.getDiagnostics = opts.getDiagnostics
    this.onFileChanged = opts.onFileChanged
    this.onEvent = opts.onEvent

    const recent = this.sessions.list(1)
    this.currentSession = (recent[0] && this.sessions.load(recent[0].id)) || this.sessions.create(opts.getWorkspaceRoot())
    this.runningAbort = null
    /** @type {Map<string, (approved: boolean) => void>} */
    this.pendingApprovals = new Map()
  }

  isRunning() {
    return this.runningAbort !== null
  }

  getSession() {
    return this.currentSession
  }

  listSessions() {
    return this.sessions.list(40)
  }

  newSession() {
    this.stop()
    this.currentSession = this.sessions.create(this.getWorkspaceRoot())
    this.emitState()
    return this.currentSession
  }

  switchSession(id) {
    this.stop()
    const loaded = this.sessions.load(id)
    if (loaded) {
      this.currentSession = loaded
      this.emitState()
    }
    return this.currentSession
  }

  deleteSession(id) {
    this.sessions.delete(id)
    if (this.currentSession.id === id) {
      const next = this.sessions.list(1)
      this.currentSession = (next[0] && this.sessions.load(next[0].id)) || this.sessions.create(this.getWorkspaceRoot())
    }
    this.emitState()
  }

  stop() {
    if (this.runningAbort) {
      this.runningAbort.abort()
      this.runningAbort = null
    }
    for (const [id, resolve] of this.pendingApprovals.entries()) {
      resolve(false)
      this.pendingApprovals.delete(id)
    }
    this.onEvent({ type: 'run-state', running: false })
  }

  resolveApproval(approvalId, approved) {
    const resolver = this.pendingApprovals.get(approvalId)
    if (resolver) {
      this.pendingApprovals.delete(approvalId)
      resolver(Boolean(approved))
    }
  }

  emitState() {
    this.onEvent({
      type: 'session-state',
      session: this.currentSession,
      sessions: this.sessions.list(40),
      running: this.isRunning(),
    })
  }

  async resolveActiveModel() {
    const providers = await this.configStore.listProviders()
    const selection = await this.configStore.getSelection()
    if (!selection) {
      throw new Error('尚未配置可用模型，请点击右上角「配置模型」添加供应商和模型。')
    }
    const provider = providers.find(p => p.id === selection.providerId)
    if (!provider) {
      throw new Error('当前选中的供应商不存在，请重新选择模型。')
    }
    const modelMeta = provider.models.find(m => m.id === selection.modelId)
    return { provider, modelId: selection.modelId, modelMeta }
  }

  /**
   * Compact older conversation turns into a concise checkpoint summary.
   * Automatically binary-shrinks the summarized prefix if the summary request itself
   * exceeds the model's real context window.
   */
  async compactSession(signal) {
    const msgs = this.currentSession.messages
    if (msgs.length < 4) {
      return { compacted: false, note: '当前会话较短，暂无需压缩。' }
    }
    const { provider, modelId } = await this.resolveActiveModel()
    // Keep last 2 messages verbatim, summarize prefix; halve prefix on CONTEXT_WINDOW_EXCEEDED.
    let endIdx = findBalancedSplitIndex(msgs, msgs.length - 2)
    if (endIdx < 2) return { compacted: false, note: '可压缩的历史范围过短。' }

    while (endIdx >= 1) {
      const prefix = msgs.slice(0, endIdx)
      const transcript = prefix.map((m) => {
        if (m.role === 'user') return `[User]\n${m.content}`
        if (m.role === 'assistant') {
          const calls = m.toolCalls?.length ? `\n(called tools: ${m.toolCalls.map(c => c.name).join(', ')})` : ''
          return `[Assistant]\n${m.content || ''}${calls}`
        }
        return `[Tool:${m.name}]\n${String(m.content || '').slice(0, 600)}`
      }).join('\n\n')

      try {
        const res = await streamCompletion({
          provider,
          model: modelId,
          systemPrompt: '你是上下文压缩助手。请将以下对话历史浓缩为简洁、准确的结构化摘要（保留：任务目标、已修改文件与关键决策、未完成事项、重要报错与结论），不要遗漏关键路径与约束。',
          messages: [{ role: 'user', content: transcript }],
          signal,
        })
        const summaryMsg = {
          id: `m_${Date.now()}`,
          role: 'user',
          content: `[上下文压缩摘要 — 已压缩前 ${endIdx} 条消息]\n${res.text.trim()}`,
          isCompactionSummary: true,
          timestamp: Date.now(),
        }
        this.currentSession.messages = [summaryMsg, ...msgs.slice(endIdx)]
        this.sessions.save(this.currentSession)
        this.emitState()
        return { compacted: true, note: `已将前 ${endIdx} 条历史消息压缩为摘要。` }
      } catch (error) {
        if (error instanceof LlmRequestError && error.code === 'CONTEXT_WINDOW_EXCEEDED' && endIdx > 1) {
          const nextEnd = findBalancedSplitIndex(msgs, Math.floor(endIdx / 2))
          if (nextEnd < endIdx && nextEnd >= 1) {
            endIdx = nextEnd
            continue
          }
        }
        throw error
      }
    }
    return { compacted: false, note: '压缩未能缩小上下文范围。' }
  }

  /**
   * Send a user message and run the multi-step coding Agent Loop.
   * @param {string} rawText
   */
  async sendUserMessage(rawText) {
    const text = String(rawText || '').trim()
    if (!text) return
    if (this.runningAbort) this.stop()

    if (text === '/compact') {
      const abort = new AbortController()
      this.runningAbort = abort
      this.onEvent({ type: 'run-state', running: true })
      try {
        const res = await this.compactSession(abort.signal)
        this.onEvent({ type: 'toast', message: res.note })
      } catch (error) {
        this.onEvent({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      } finally {
        if (this.runningAbort === abort) this.runningAbort = null
        this.onEvent({ type: 'run-state', running: false })
      }
      return
    }

    const abort = new AbortController()
    this.runningAbort = abort
    this.onEvent({ type: 'run-state', running: true })

    const userMsg = {
      id: `m_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      role: 'user',
      content: text,
      timestamp: Date.now(),
    }
    if (this.currentSession.messages.length === 0) {
      this.currentSession.title = text.replace(/\s+/gu, ' ').slice(0, 36)
    }
    this.currentSession.messages.push(userMsg)
    this.sessions.save(this.currentSession)
    this.emitState()

    try {
      const { provider, modelId, modelMeta } = await this.resolveActiveModel()
      let retriedOverflow = false

      for (let step = 0; step < MAX_STEPS_PER_TURN; step += 1) {
        if (abort.signal.aborted) break

        const prefs = this.configStore.getPrefs()
        const systemPrompt = buildSystemPrompt({
          workspaceRoot: this.getWorkspaceRoot(),
          activeFile: this.getActiveFile(),
          workMode: prefs.workMode,
          ponytailActive: prefs.ponytailActive,
        })

        const assistantId = `m_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`
        this.onEvent({ type: 'assistant-start', id: assistantId })

        let completion
        try {
          completion = await streamCompletion({
            provider,
            model: modelId,
            systemPrompt,
            messages: this.currentSession.messages,
            tools: TOOL_DEFINITIONS,
            maxTokens: modelMeta?.maxTokens,
            signal: abort.signal,
            onDelta: (delta) => {
              this.onEvent({ type: 'assistant-delta', id: assistantId, deltaType: delta.type, text: delta.text })
            },
          })
        } catch (error) {
          if (error instanceof LlmRequestError && error.code === 'CONTEXT_WINDOW_EXCEEDED' && !retriedOverflow && this.currentSession.messages.length >= 4) {
            retriedOverflow = true
            this.onEvent({ type: 'toast', message: '上下文超出模型窗口，正在自动压缩历史并重试…' })
            const compacted = await this.compactSession(abort.signal)
            if (compacted.compacted) {
              step -= 1
              continue
            }
          }
          throw error
        }

        const assistantMsg = {
          id: assistantId,
          role: 'assistant',
          content: completion.text || '',
          ...(completion.reasoning ? { reasoning: completion.reasoning } : {}),
          ...(completion.toolCalls.length > 0 ? { toolCalls: completion.toolCalls } : {}),
          timestamp: Date.now(),
        }
        this.currentSession.messages.push(assistantMsg)
        this.sessions.save(this.currentSession)
        this.onEvent({ type: 'assistant-end', message: assistantMsg })

        if (!completion.toolCalls || completion.toolCalls.length === 0) {
          break
        }

        // Execute requested tools sequentially with permission checks.
        for (const tc of completion.toolCalls) {
          if (abort.signal.aborted) break
          let parsedArgs = {}
          try {
            parsedArgs = typeof tc.arguments === 'string' ? JSON.parse(tc.arguments || '{}') : (tc.arguments || {})
          } catch {
            parsedArgs = {}
          }
          const summary = summarizeToolCall(tc.name, parsedArgs)
          this.onEvent({ type: 'tool-start', toolCallId: tc.id, name: tc.name, summary, args: parsedArgs })

          let toolResult
          const currentPrefs = this.configStore.getPrefs()
          if (needsApproval(tc.name, currentPrefs.permissionMode)) {
            const approved = await new Promise((resolve) => {
              this.pendingApprovals.set(tc.id, resolve)
              this.onEvent({
                type: 'tool-approval-request',
                approvalId: tc.id,
                name: tc.name,
                summary,
                args: parsedArgs,
              })
            })
            if (!approved) {
              toolResult = { ok: false, output: '用户拒绝了该工具操作。请调整方案或向用户说明。' }
            }
          }

          if (!toolResult) {
            toolResult = await executeTool(tc.name, parsedArgs, {
              workspaceRoot: this.getWorkspaceRoot(),
              signal: abort.signal,
              getDiagnostics: this.getDiagnostics,
              onFileChanged: this.onFileChanged,
            })
          }

          const toolMsg = {
            id: `t_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            role: 'tool',
            toolCallId: tc.id,
            name: tc.name,
            summary,
            ok: toolResult.ok,
            content: toolResult.output,
            ...(toolResult.diffPreview ? { diffPreview: toolResult.diffPreview } : {}),
            ...(toolResult.filePath ? { filePath: toolResult.filePath } : {}),
            timestamp: Date.now(),
          }
          this.currentSession.messages.push(toolMsg)
          this.sessions.save(this.currentSession)
          this.onEvent({ type: 'tool-end', message: toolMsg })
        }
      }
    } catch (error) {
      if (!(error instanceof LlmRequestError && error.code === 'ABORTED')) {
        this.onEvent({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      }
    } finally {
      if (this.runningAbort === abort) this.runningAbort = null
      this.emitState()
      this.onEvent({ type: 'run-state', running: false })
    }
  }
}

module.exports = {
  StandaloneAgentRunner,
  SessionStore,
  buildSystemPrompt,
  findBalancedSplitIndex,
}
