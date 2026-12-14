/**
 * Nous·Quest (念起) Standalone VS Code Extension
 *
 * Completely independent of Nous·Quest Desktop:
 *  - Bright top-right editor toolbar icon (like Claude Code) -> opens Right-Side Split Panel (ViewColumn.Beside)
 *  - Built-in multi-protocol streaming Agent Loop (OpenAI / Responses / Anthropic + multi-key failover)
 *  - Auto-imports existing `~/.nqh` / `~/.dsh` provider configs if present, AND works 100% standalone on fresh machines
 *  - Live editor selection chip, clickable file:line links jumping to left editor (ViewColumn.One),
 *    workspace read/edit/search/shell/diagnostics/git-review tools, and Grill-me + Ponytail modes.
 */

const vscode = require('vscode')
const fs = require('node:fs')
const path = require('node:path')
const { ConfigStore, fetchProviderModels, splitApiKeys } = require('./config-store')
const { StandaloneAgentRunner } = require('./agent-loop')
const { buildStandaloneWebviewHtml } = require('./webview-html')
const {
  buildCodeContextPrompt,
  buildDiagnosticsPrompt,
  buildGitReviewPrompt,
} = require('./context-formatter')

const VIEW_ID = 'nousquest.workbenchView'
const PANEL_VIEW_TYPE = 'nousquest.workbenchPanel'

function getActiveWorkspacePath() {
  const activeUri = vscode.window.activeTextEditor?.document.uri
  if (activeUri) {
    const folder = vscode.workspace.getWorkspaceFolder(activeUri)
    if (folder) return folder.uri.fsPath
  }
  const first = vscode.workspace.workspaceFolders?.[0]
  return first ? first.uri.fsPath : undefined
}

function getActiveEditorFile() {
  const editor = vscode.window.activeTextEditor
  if (!editor || editor.document.uri.scheme !== 'file') return undefined
  return editor.document.uri.fsPath
}

function formatWorkspaceDiagnostics(filterPath) {
  const all = vscode.languages.getDiagnostics()
  const lines = []
  for (const [uri, diags] of all) {
    if (uri.scheme !== 'file') continue
    if (filterPath && path.normalize(uri.fsPath) !== path.normalize(filterPath)) continue
    const relevant = diags.filter(
      d => d.severity === vscode.DiagnosticSeverity.Error || d.severity === vscode.DiagnosticSeverity.Warning,
    )
    if (relevant.length === 0) continue
    const rel = getActiveWorkspacePath() ? path.relative(getActiveWorkspacePath(), uri.fsPath) : uri.fsPath
    for (const d of relevant.slice(0, 25)) {
      const sev = d.severity === vscode.DiagnosticSeverity.Error ? 'ERROR' : 'WARN'
      const line = d.range.start.line + 1
      const src = d.source ? `[${d.source}] ` : ''
      lines.push(`${rel}:${line} ${sev} ${src}${d.message}`)
    }
    if (lines.length >= 60) break
  }
  return lines.length > 0 ? lines.join('\n') : '当前未检测到错误或警告诊断信息。'
}

/**
 * Open a local file at the specified 1-based line/column in the LEFT editor column (ViewColumn.One)
 * so the right-side Nous·Quest panel stays anchored in place.
 */
async function openFileInLeftEditor(filePath, line, column) {
  if (!filePath || typeof filePath !== 'string') return
  let targetPath = filePath.trim()
  if (!path.isAbsolute(targetPath)) {
    const root = getActiveWorkspacePath()
    if (root) targetPath = path.resolve(root, targetPath)
  }
  if (!fs.existsSync(targetPath)) {
    vscode.window.showWarningMessage(`文件不存在：${targetPath}`)
    return
  }
  try {
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(targetPath))
    const editor = await vscode.window.showTextDocument(doc, {
      viewColumn: vscode.ViewColumn.One,
      preview: false,
      preserveFocus: false,
    })
    if (typeof line === 'number' && line >= 1) {
      const lineIdx = Math.min(Math.max(0, line - 1), Math.max(0, doc.lineCount - 1))
      const colIdx = typeof column === 'number' && column >= 1 ? column - 1 : 0
      const pos = new vscode.Position(lineIdx, colIdx)
      editor.selection = new vscode.Selection(pos, pos)
      editor.revealRange(new vscode.Range(pos, pos), vscode.TextEditorRevealType.InCenter)
    }
  } catch (error) {
    vscode.window.showErrorMessage(`无法打开文件：${error instanceof Error ? error.message : String(error)}`)
  }
}

function parseFileHref(href) {
  if (!href || typeof href !== 'string') return null
  if (href.startsWith('file://')) {
    try {
      const u = new URL(href)
      let fp = decodeURIComponent(u.pathname)
      if (/^\/[A-Za-z]:\//u.test(fp)) fp = fp.slice(1)
      let line
      let column
      const m = /^#L(\d+)(?:C(\d+))?/iu.exec(u.hash || '')
      if (m) {
        line = Number.parseInt(m[1], 10)
        if (m[2]) column = Number.parseInt(m[2], 10)
      }
      return { path: fp, line, column }
    } catch {
      return null
    }
  }
  return { path: href }
}

function buildLiveSelectionPayload(editor) {
  if (!editor || editor.document.uri.scheme !== 'file') return null
  const sel = editor.selection
  if (!sel || sel.isEmpty) return null
  const startLine = sel.start.line + 1
  const endLine = sel.end.line + 1
  const lineCount = endLine - startLine + 1
  const baseName = path.basename(editor.document.uri.fsPath)
  const code = editor.document.getText(sel).slice(0, 16000)
  return {
    label: `${baseName}:${startLine}${endLine > startLine ? `-${endLine}` : ''} (${lineCount} 行)`,
    promptBlock: buildCodeContextPrompt({
      filePath: editor.document.uri.fsPath,
      workspacePath: getActiveWorkspacePath(),
      languageId: editor.document.languageId,
      code,
      startLine,
      endLine,
    }),
  }
}

function buildActiveFileContext(editor, instruction) {
  if (!editor) return null
  const doc = editor.document
  const sel = editor.selection
  let code
  let startLine
  let endLine
  if (!sel.isEmpty) {
    code = doc.getText(sel)
    startLine = sel.start.line + 1
    endLine = sel.end.line + 1
  } else {
    const maxLine = Math.min(doc.lineCount - 1, 399)
    code = doc.getText(new vscode.Range(0, 0, maxLine, doc.lineAt(maxLine).text.length))
    startLine = 1
    endLine = maxLine + 1
  }
  const fp = doc.uri.scheme === 'file' ? doc.uri.fsPath : doc.fileName
  return {
    label: `${path.basename(fp)}:${startLine}-${endLine}`,
    promptBlock: buildCodeContextPrompt({
      filePath: fp,
      workspacePath: getActiveWorkspacePath(),
      languageId: doc.languageId,
      code,
      startLine,
      endLine,
      instruction,
    }),
  }
}

class NousQuestStandaloneController {
  /**
   * @param {vscode.ExtensionContext} context
   * @param {vscode.StatusBarItem} statusBar
   */
  constructor(context, statusBar) {
    this.context = context
    this.statusBar = statusBar
    this.configStore = new ConfigStore(context)
    this.panel = undefined
    this.view = undefined
    this.lastEditor = vscode.window.activeTextEditor
    this.liveSelection = buildLiveSelectionPayload(this.lastEditor)
    this.pendingPrefill = null

    const storageDir = context.globalStorageUri.fsPath
    fs.mkdirSync(storageDir, { recursive: true })

    this.runner = new StandaloneAgentRunner({
      configStore: this.configStore,
      storageDir,
      getWorkspaceRoot: getActiveWorkspacePath,
      getActiveFile: () => getActiveEditorFile() || (this.lastEditor?.document.uri.scheme === 'file' ? this.lastEditor.document.uri.fsPath : undefined),
      getDiagnostics: formatWorkspaceDiagnostics,
      onEvent: (event) => {
        this.postToWebviews(event)
        if (event.type === 'run-state') {
          void this.updateStatusBar()
        }
      },
    })
  }

  dispose() {
    this.runner.stop()
    if (this.panel) {
      this.panel.dispose()
      this.panel = undefined
    }
  }

  postToWebviews(message) {
    if (this.panel) void this.panel.webview.postMessage(message)
    if (this.view) void this.view.webview.postMessage(message)
  }

  async updateStatusBar() {
    const selection = await this.configStore.getSelection()
    if (this.runner.isRunning()) {
      this.statusBar.text = '$(sync~spin) 念起 · 思考中'
      this.statusBar.tooltip = 'Nous·Quest 念起正在处理任务 — 点击聚焦右侧窗口'
      return
    }
    if (selection) {
      this.statusBar.text = `$(sparkle) 念起 · ${selection.modelId}`
      this.statusBar.tooltip = `Nous·Quest 独立模式 (${selection.providerId} / ${selection.modelId}) — 点击在右侧打开 (Cmd/Ctrl+Alt+N)`
    } else {
      this.statusBar.text = '$(sparkle) 念起 · 配置模型'
      this.statusBar.tooltip = '点击在右侧打开 Nous·Quest 念起并配置模型供应商'
    }
  }

  async pushConfigState(targetWebview) {
    const [providers, selection] = await Promise.all([
      this.configStore.listProvidersForUi(),
      this.configStore.getSelection(),
    ])
    const payload = {
      type: 'init',
      providers,
      selection,
      prefs: this.configStore.getPrefs(),
      session: this.runner.getSession(),
      sessions: this.runner.listSessions(),
      running: this.runner.isRunning(),
    }
    if (targetWebview) {
      void targetWebview.postMessage(payload)
      if (this.liveSelection) {
        void targetWebview.postMessage({ type: 'live-selection', selection: this.liveSelection })
      }
      if (this.pendingPrefill) {
        const prefill = this.pendingPrefill
        this.pendingPrefill = null
        void targetWebview.postMessage({ type: 'prefill-prompt', ...prefill })
      }
    } else {
      this.postToWebviews(payload)
    }
    await this.updateStatusBar()
  }

  onEditorOrSelectionChanged(editor) {
    if (editor && editor.document.uri.scheme === 'file') {
      this.lastEditor = editor
    }
    this.liveSelection = buildLiveSelectionPayload(editor)
    this.postToWebviews({ type: 'live-selection', selection: this.liveSelection })
  }

  bindWebview(webview) {
    webview.onDidReceiveMessage(async (msg) => {
      if (!msg || typeof msg !== 'object') return
      try {
        if (msg.type === 'ready') {
          await this.pushConfigState(webview)
        } else if (msg.type === 'send') {
          void this.runner.sendUserMessage(msg.text)
        } else if (msg.type === 'stop') {
          this.runner.stop()
        } else if (msg.type === 'tool-approval-response') {
          this.runner.resolveApproval(msg.approvalId, msg.approved)
        } else if (msg.type === 'new-session') {
          this.runner.newSession()
        } else if (msg.type === 'switch-session') {
          this.runner.switchSession(msg.id)
        } else if (msg.type === 'delete-session') {
          this.runner.deleteSession(msg.id)
        } else if (msg.type === 'select-model') {
          await this.configStore.setSelection(msg.providerId, msg.modelId)
          await this.pushConfigState()
        } else if (msg.type === 'update-prefs') {
          await this.configStore.updatePrefs(msg.patch || {})
          await this.pushConfigState()
        } else if (msg.type === 'save-provider') {
          const id = await this.configStore.saveProvider(msg.provider || {})
          const firstModel = msg.provider?.models?.[0]?.id
          if (firstModel) await this.configStore.setSelection(id, firstModel)
          await this.pushConfigState()
          this.postToWebviews({ type: 'provider-saved', id })
        } else if (msg.type === 'delete-provider') {
          await this.configStore.deleteProvider(msg.id)
          await this.pushConfigState()
          this.postToWebviews({ type: 'toast', message: '已删除供应商' })
        } else if (msg.type === 'fetch-models') {
          let apiKeys = splitApiKeys(msg.apiKeysText || '')
          if (apiKeys.length === 0 && msg.providerId) {
            const all = await this.configStore.listProviders()
            const found = all.find(p => p.id === msg.providerId)
            if (found) apiKeys = found.apiKeys
          }
          const models = await fetchProviderModels({
            baseUrl: msg.baseUrl,
            protocol: msg.protocol,
            apiKeys,
          })
          void webview.postMessage({ type: 'models-fetched', models })
        } else if (msg.type === 'attach-active-file') {
          const ctx = buildActiveFileContext(vscode.window.activeTextEditor || this.lastEditor)
          if (ctx) {
            void webview.postMessage({ type: 'attach-context', context: ctx })
          } else {
            void webview.postMessage({ type: 'toast', message: '请先在左侧打开一个代码文件' })
          }
        } else if (msg.type === 'quick-action') {
          await this.runQuickAction(msg.action)
        } else if (msg.type === 'open-file-href') {
          const parsed = parseFileHref(msg.href)
          if (parsed) await openFileInLeftEditor(parsed.path, parsed.line, parsed.column)
        } else if (msg.type === 'open-file') {
          await openFileInLeftEditor(msg.path, msg.line, msg.column)
        } else if (msg.type === 'copy-text') {
          await vscode.env.clipboard.writeText(String(msg.text || ''))
        } else if (msg.type === 'insert-to-editor') {
          const editor = vscode.window.activeTextEditor || this.lastEditor
          if (!editor) {
            await vscode.env.clipboard.writeText(String(msg.text || ''))
            void webview.postMessage({ type: 'toast', message: '未找到活动编辑器，已复制到剪贴板' })
            return
          }
          await editor.edit((editBuilder) => {
            editBuilder.replace(editor.selection, String(msg.text || ''))
          })
          void webview.postMessage({ type: 'toast', message: '已插入到左侧编辑器' })
        }
      } catch (error) {
        void webview.postMessage({
          type: 'toast',
          message: `操作失败：${error instanceof Error ? error.message : String(error)}`,
        })
      }
    })
  }

  /** Open or focus the primary right-side split panel (ViewColumn.Beside, like Claude Code). */
  openRightPanel() {
    if (this.panel) {
      this.panel.reveal(this.panel.viewColumn ?? vscode.ViewColumn.Beside, false)
      return this.panel
    }
    const panel = vscode.window.createWebviewPanel(
      PANEL_VIEW_TYPE,
      'Nous·Quest 念起',
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
      { enableScripts: true, retainContextWhenHidden: true },
    )
    panel.iconPath = {
      light: vscode.Uri.joinPath(this.context.extensionUri, 'media', 'nousquest-toolbar-light.svg'),
      dark: vscode.Uri.joinPath(this.context.extensionUri, 'media', 'nousquest-toolbar-dark.svg'),
    }
    this.panel = panel
    this.bindWebview(panel.webview)
    panel.onDidDispose(() => {
      if (this.panel === panel) this.panel = undefined
    })
    panel.webview.html = buildStandaloneWebviewHtml()
    return panel
  }

  /** Optional Activity Bar fallback view sharing the exact same standalone session. */
  resolveWebviewView(webviewView) {
    this.view = webviewView
    webviewView.webview.options = { enableScripts: true }
    this.bindWebview(webviewView.webview)
    webviewView.onDidDispose(() => {
      if (this.view === webviewView) this.view = undefined
    })
    webviewView.webview.html = buildStandaloneWebviewHtml()
  }

  async sendPromptToRightPanel(text, autoSend) {
    const alreadyOpen = Boolean(this.panel)
    this.openRightPanel()
    if (autoSend) {
      void this.runner.sendUserMessage(text)
    } else if (alreadyOpen && this.panel) {
      void this.panel.webview.postMessage({ type: 'prefill-prompt', text, autoSend: false })
    } else {
      this.pendingPrefill = { text, autoSend: false }
    }
  }

  async runQuickAction(action) {
    const editor = vscode.window.activeTextEditor || this.lastEditor
    if (action === 'explain') {
      const ctx = buildActiveFileContext(editor, '请解释以下代码的核心逻辑、关键边界条件及潜在注意事项：')
      if (!ctx) {
        this.postToWebviews({ type: 'toast', message: '请先在左侧打开一个代码文件' })
        return
      }
      await this.sendPromptToRightPanel(ctx.promptBlock, true)
      return
    }
    if (action === 'diagnostics') {
      await vscode.commands.executeCommand('nousquest.fixDiagnostics')
      return
    }
    if (action === 'review') {
      await vscode.commands.executeCommand('nousquest.reviewGitChanges')
      return
    }
    if (action === 'structure') {
      await this.sendPromptToRightPanel('请先浏览当前工作区目录结构与核心入口文件，用简明清晰的要点帮我梳理整个项目的技术架构和模块职责。', true)
    }
  }
}

/** @param {vscode.ExtensionContext} context */
function activate(context) {
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100)
  statusBar.command = 'nousquest.openWorkbench'
  statusBar.show()

  const controller = new NousQuestStandaloneController(context, statusBar)
  void controller.updateStatusBar()

  context.subscriptions.push(
    statusBar,
    controller,
    vscode.window.registerWebviewViewProvider(VIEW_ID, controller, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      controller.onEditorOrSelectionChanged(editor)
    }),
    vscode.window.onDidChangeTextEditorSelection((evt) => {
      controller.onEditorOrSelectionChanged(evt.textEditor)
    }),
    vscode.commands.registerCommand('nousquest.openWorkbench', () => {
      controller.openRightPanel()
    }),
    vscode.commands.registerCommand('nousquest.newSession', () => {
      controller.openRightPanel()
      controller.runner.newSession()
    }),
    vscode.commands.registerCommand('nousquest.sendSelection', async () => {
      const ctx = buildActiveFileContext(vscode.window.activeTextEditor || controller.lastEditor)
      if (!ctx) {
        vscode.window.showInformationMessage('请先在编辑器中打开一个代码文件。')
        return
      }
      await controller.sendPromptToRightPanel(ctx.promptBlock, false)
    }),
    vscode.commands.registerCommand('nousquest.explainSelection', async () => {
      const ctx = buildActiveFileContext(
        vscode.window.activeTextEditor || controller.lastEditor,
        '请解释以下代码的核心逻辑、关键边界条件及潜在注意事项：',
      )
      if (!ctx) {
        vscode.window.showInformationMessage('请先在编辑器中打开一个代码文件。')
        return
      }
      const autoSend = vscode.workspace.getConfiguration('nousquest').get('autoSendQuickActions', true)
      await controller.sendPromptToRightPanel(ctx.promptBlock, Boolean(autoSend))
    }),
    vscode.commands.registerCommand('nousquest.fixDiagnostics', async () => {
      const editor = vscode.window.activeTextEditor || controller.lastEditor
      if (!editor) {
        vscode.window.showInformationMessage('请先打开需要诊断报错的文件。')
        return
      }
      const raw = vscode.languages.getDiagnostics(editor.document.uri)
      const relevant = raw.filter(d => d.severity === vscode.DiagnosticSeverity.Error || d.severity === vscode.DiagnosticSeverity.Warning)
      if (relevant.length === 0) {
        vscode.window.showInformationMessage('当前文件没有错误或警告诊断信息。')
        return
      }
      const items = relevant.slice(0, 30).map((d) => ({
        line: d.range.start.line + 1,
        severity: d.severity === vscode.DiagnosticSeverity.Error ? 'Error' : 'Warning',
        message: d.message,
        source: d.source,
        code: typeof d.code === 'object' && d.code !== null ? String(d.code.value) : (d.code !== undefined ? String(d.code) : undefined),
      }))
      const minLine = Math.max(0, Math.min(...relevant.map(d => d.range.start.line)) - 5)
      const maxLine = Math.min(editor.document.lineCount - 1, Math.max(...relevant.map(d => d.range.end.line)) + 10)
      const excerpt = maxLine - minLine <= 200
        ? editor.document.getText(new vscode.Range(minLine, 0, maxLine, editor.document.lineAt(maxLine).text.length))
        : undefined
      const prompt = buildDiagnosticsPrompt({
        filePath: editor.document.uri.scheme === 'file' ? editor.document.uri.fsPath : editor.document.fileName,
        workspacePath: getActiveWorkspacePath(),
        languageId: editor.document.languageId,
        diagnostics: items,
        excerpt,
      })
      const autoSend = vscode.workspace.getConfiguration('nousquest').get('autoSendQuickActions', true)
      await controller.sendPromptToRightPanel(prompt, Boolean(autoSend))
    }),
    vscode.commands.registerCommand('nousquest.reviewGitChanges', async () => {
      const workspacePath = getActiveWorkspacePath()
      if (!workspacePath) {
        vscode.window.showInformationMessage('请先在 VS Code 中打开一个项目文件夹。')
        return
      }
      const autoSend = vscode.workspace.getConfiguration('nousquest').get('autoSendQuickActions', true)
      await controller.sendPromptToRightPanel(buildGitReviewPrompt(workspacePath), Boolean(autoSend))
    }),
  )
}

function deactivate() {}

module.exports = { activate, deactivate }
