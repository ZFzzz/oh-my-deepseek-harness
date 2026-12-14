/**
 * Generates the self-contained, zero-CDN, Claude-Code-inspired native VS Code Webview UI
 * for the standalone Nous·Quest (念起) coding assistant.
 */

const crypto = require('node:crypto')

function buildStandaloneWebviewHtml() {
  const nonce = crypto.randomBytes(16).toString('hex')
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
<title>Nous·Quest 念起</title>
<style>
  :root {
    --nq-accent: #e07b42;
    --nq-accent-hover: #c96a35;
    --nq-emerald: #10b981;
    --nq-danger: #ef4444;
    --nq-border: var(--vscode-panel-border, rgba(128, 128, 128, 0.24));
    --nq-surface: var(--vscode-sideBar-background, var(--vscode-editor-background));
    --nq-elevated: var(--vscode-input-background, rgba(128, 128, 128, 0.12));
    --nq-muted: var(--vscode-descriptionForeground, #8b949e);
    --nq-fg: var(--vscode-foreground, #e5e7eb);
    --nq-bg: var(--vscode-editor-background, #1e1e1e);
    --nq-code-bg: var(--vscode-textCodeBlock-background, rgba(0, 0, 0, 0.25));
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--nq-bg);
    color: var(--nq-fg);
    font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
    font-size: 13px;
    line-height: 1.55;
  }
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100%;
    position: relative;
  }
  /* Header */
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    height: 40px;
    padding: 0 12px;
    border-bottom: 1px solid var(--nq-border);
    flex-shrink: 0;
    user-select: none;
  }
  .header-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .brand-title {
    font-size: 12.5px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    height: 26px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--nq-muted);
    font-size: 12px;
    cursor: pointer;
  }
  .icon-btn:hover {
    color: var(--nq-fg);
    background: var(--nq-elevated);
  }
  .icon-btn.active {
    color: var(--nq-accent);
    border-color: rgba(224, 123, 66, 0.35);
    background: rgba(224, 123, 66, 0.1);
  }

  /* Toast */
  .toast {
    position: absolute;
    top: 48px;
    right: 12px;
    z-index: 50;
    padding: 6px 12px;
    border-radius: 8px;
    background: var(--vscode-notifications-background, #252526);
    border: 1px solid var(--nq-border);
    color: var(--nq-fg);
    font-size: 12px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.28);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.18s ease;
  }
  .toast.show { opacity: 1; }

  /* Transcript */
  .transcript {
    flex: 1;
    overflow-y: auto;
    padding: 14px 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .empty-state {
    margin: auto;
    max-width: 380px;
    text-align: center;
    padding: 20px 12px;
  }
  .empty-logo {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 44px;
    height: 44px;
    border-radius: 12px;
    background: rgba(224, 123, 66, 0.12);
    border: 1px solid rgba(224, 123, 66, 0.25);
    margin-bottom: 12px;
  }
  .empty-title {
    font-size: 16px;
    font-weight: 600;
    margin: 0 0 6px;
  }
  .empty-sub {
    margin: 0 0 18px;
    font-size: 12px;
    color: var(--nq-muted);
  }
  .quick-grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
    margin-bottom: 14px;
  }
  .quick-chip {
    padding: 6px 11px;
    border-radius: 8px;
    border: 1px solid var(--nq-border);
    background: var(--nq-elevated);
    color: var(--nq-fg);
    font-size: 12px;
    cursor: pointer;
  }
  .quick-chip:hover {
    border-color: var(--nq-accent);
  }
  .cta-btn {
    padding: 8px 16px;
    border-radius: 8px;
    border: none;
    background: var(--nq-accent);
    color: #fff;
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .cta-btn:hover { background: var(--nq-accent-hover); }

  /* Messages */
  .msg-user {
    align-self: flex-end;
    max-width: 92%;
    background: var(--nq-elevated);
    border: 1px solid var(--nq-border);
    border-radius: 10px;
    padding: 8px 12px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .msg-summary {
    border: 1px dashed var(--nq-border);
    border-radius: 8px;
    padding: 8px 10px;
    font-size: 12px;
    color: var(--nq-muted);
    background: rgba(128, 128, 128, 0.06);
  }
  .msg-assistant {
    display: flex;
    flex-direction: column;
    gap: 6px;
    word-break: break-word;
  }
  .msg-error {
    border: 1px solid rgba(239, 68, 68, 0.45);
    background: rgba(239, 68, 68, 0.1);
    color: var(--nq-fg);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 12.5px;
  }
  .reasoning-box {
    border-left: 2px solid var(--nq-border);
    padding-left: 10px;
    color: var(--nq-muted);
    font-size: 12px;
  }
  .reasoning-box summary {
    cursor: pointer;
    user-select: none;
    font-weight: 500;
  }
  .reasoning-content {
    margin-top: 4px;
    white-space: pre-wrap;
  }

  /* Markdown */
  .md p { margin: 0 0 8px; }
  .md p:last-child { margin-bottom: 0; }
  .md h1, .md h2, .md h3 { margin: 10px 0 6px; font-weight: 600; }
  .md h1 { font-size: 15px; }
  .md h2 { font-size: 14px; }
  .md h3 { font-size: 13px; }
  .md ul, .md ol { margin: 4px 0 8px; padding-left: 20px; }
  .md li { margin-bottom: 3px; }
  .md code.inline-code {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--nq-code-bg);
  }
  .md a.file-link {
    color: var(--vscode-textLink-foreground, #60a5fa);
    text-decoration: none;
    border-bottom: 1px dotted currentColor;
    cursor: pointer;
  }
  .md a.file-link:hover { text-decoration: underline; }
  .code-block {
    margin: 8px 0;
    border: 1px solid var(--nq-border);
    border-radius: 8px;
    overflow: hidden;
    background: var(--nq-code-bg);
  }
  .code-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 10px;
    font-size: 11px;
    color: var(--nq-muted);
    border-bottom: 1px solid var(--nq-border);
  }
  .code-actions { display: flex; gap: 6px; }
  .code-btn {
    border: none;
    background: transparent;
    color: var(--nq-muted);
    font-size: 11px;
    cursor: pointer;
    padding: 1px 5px;
    border-radius: 4px;
  }
  .code-btn:hover { color: var(--nq-fg); background: var(--nq-elevated); }
  .code-block pre {
    margin: 0;
    padding: 10px;
    overflow-x: auto;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 12px;
    line-height: 1.45;
  }

  /* Tool Cards */
  .tool-card {
    border: 1px solid var(--nq-border);
    border-radius: 8px;
    background: rgba(128, 128, 128, 0.05);
    font-size: 12px;
    overflow: hidden;
  }
  .tool-card summary {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    cursor: pointer;
    list-style: none;
    user-select: none;
  }
  .tool-card summary::-webkit-details-marker { display: none; }
  .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .dot.running { background: #f59e0b; animation: pulse 1.1s infinite; }
  .dot.ok { background: var(--nq-emerald); }
  .dot.err { background: var(--nq-danger); }
  @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  .tool-summary {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 11.5px;
  }
  .tool-body {
    border-top: 1px solid var(--nq-border);
    padding: 8px 10px;
    margin: 0;
    max-height: 220px;
    overflow: auto;
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 11.5px;
    white-space: pre-wrap;
    color: var(--nq-muted);
  }
  .diff-add { color: #34d399; }
  .diff-del { color: #f87171; }

  /* Approval Card */
  .approval-card {
    border: 1px solid rgba(224, 123, 66, 0.55);
    background: rgba(224, 123, 66, 0.08);
    border-radius: 9px;
    padding: 10px 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .approval-title { font-size: 12.5px; font-weight: 600; }
  .approval-code {
    margin: 0;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--nq-code-bg);
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 11.5px;
    max-height: 140px;
    overflow: auto;
    white-space: pre-wrap;
  }
  .approval-actions { display: flex; gap: 8px; }
  .btn-approve {
    padding: 5px 12px;
    border-radius: 6px;
    border: none;
    background: var(--nq-accent);
    color: #fff;
    font-size: 12px;
    cursor: pointer;
  }
  .btn-deny {
    padding: 5px 12px;
    border-radius: 6px;
    border: 1px solid var(--nq-border);
    background: var(--nq-elevated);
    color: var(--nq-fg);
    font-size: 12px;
    cursor: pointer;
  }

  /* Composer (Claude Code style) */
  .composer-wrap {
    padding: 8px 12px 12px;
    flex-shrink: 0;
  }
  .composer {
    border: 1px solid var(--nq-border);
    border-radius: 11px;
    background: var(--nq-elevated);
    padding: 8px 10px 8px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    transition: border-color 0.15s ease;
  }
  .composer:focus-within {
    border-color: var(--nq-accent);
  }
  .chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chips-row:empty { display: none; }
  .ctx-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 6px;
    border: 1px solid var(--nq-border);
    background: var(--nq-bg);
    font-size: 11px;
    color: var(--nq-fg);
    max-width: 100%;
  }
  .ctx-chip span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ctx-chip button {
    border: none;
    background: transparent;
    color: var(--nq-muted);
    cursor: pointer;
    padding: 0 2px;
    font-size: 12px;
    line-height: 1;
  }
  .ctx-chip button:hover { color: var(--nq-fg); }

  #prompt-input {
    width: 100%;
    min-height: 36px;
    max-height: 160px;
    resize: none;
    border: none;
    outline: none;
    background: transparent;
    color: var(--nq-fg);
    font-family: inherit;
    font-size: 13px;
    line-height: 1.45;
  }
  #prompt-input::placeholder { color: var(--nq-muted); }

  .composer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    flex-wrap: wrap;
  }
  .bar-left, .bar-right {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .pill-select {
    max-width: 175px;
    height: 24px;
    padding: 0 6px;
    border-radius: 6px;
    border: 1px solid var(--nq-border);
    background: var(--nq-bg);
    color: var(--nq-fg);
    font-size: 11.5px;
    outline: none;
    cursor: pointer;
  }
  .pill-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 6px;
    border: 1px solid var(--nq-border);
    background: transparent;
    color: var(--nq-muted);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .pill-btn:hover { color: var(--nq-fg); background: var(--nq-bg); }
  .pill-btn.on-grill {
    color: #f59e0b;
    border-color: rgba(245, 158, 11, 0.45);
    background: rgba(245, 158, 11, 0.12);
  }
  .pill-btn.on-ponytail {
    color: var(--nq-emerald);
    border-color: rgba(16, 185, 129, 0.45);
    background: rgba(16, 185, 129, 0.12);
  }
  .pill-btn.on-auto {
    color: #60a5fa;
    border-color: rgba(96, 165, 250, 0.45);
    background: rgba(96, 165, 250, 0.12);
  }
  .send-btn {
    width: 28px;
    height: 28px;
    border-radius: 7px;
    border: none;
    background: var(--nq-accent);
    color: #fff;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    font-size: 14px;
    font-weight: 700;
  }
  .send-btn:hover { background: var(--nq-accent-hover); }
  .send-btn.stop { background: var(--nq-danger); }

  /* Drawers / Modals */
  .drawer {
    position: absolute;
    inset: 40px 0 0 0;
    z-index: 40;
    background: var(--nq-bg);
    display: none;
    flex-direction: column;
    overflow: hidden;
  }
  .drawer.open { display: flex; }
  .drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    border-bottom: 1px solid var(--nq-border);
    font-weight: 600;
  }
  .drawer-body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .card {
    border: 1px solid var(--nq-border);
    border-radius: 9px;
    padding: 10px 12px;
    background: var(--nq-elevated);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .field label {
    font-size: 11.5px;
    color: var(--nq-muted);
  }
  .field input, .field select, .field textarea {
    width: 100%;
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--nq-border);
    background: var(--nq-bg);
    color: var(--nq-fg);
    font-family: inherit;
    font-size: 12px;
    outline: none;
  }
  .field input:focus, .field select:focus, .field textarea:focus {
    border-color: var(--nq-accent);
  }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .provider-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--nq-border);
    background: var(--nq-elevated);
  }
  .provider-meta { min-width: 0; }
  .provider-name { font-weight: 600; font-size: 12.5px; }
  .provider-sub { font-size: 11px; color: var(--nq-muted); word-break: break-all; }
  .tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 10.5px;
    background: rgba(224, 123, 66, 0.16);
    color: var(--nq-accent);
    margin-left: 5px;
  }
  .session-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--nq-border);
    background: var(--nq-elevated);
    cursor: pointer;
  }
  .session-item.active { border-color: var(--nq-accent); }
  .session-title { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .session-sub { font-size: 11px; color: var(--nq-muted); }
</style>
</head>
<body>
<div class="app">
  <div class="header">
    <div class="header-left">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="11.5" cy="12.5" r="7.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="36 10" stroke-dashoffset="4"/>
        <circle cx="11.5" cy="12.5" r="2.1" fill="#e07b42"/>
        <path d="M13.2 10.8L19.5 4.5M19.5 4.5H14.8M19.5 4.5V9.2" stroke="#e07b42" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span class="brand-title" id="session-title">Nous·Quest 念起</span>
    </div>
    <div class="header-actions">
      <button class="icon-btn" id="btn-history" title="历史会话">历史</button>
      <button class="icon-btn" id="btn-compact" title="压缩当前上下文 (/compact)">压缩</button>
      <button class="icon-btn" id="btn-settings" title="配置模型供应商">模型</button>
      <button class="icon-btn" id="btn-new" title="新建会话">＋ 新会话</button>
    </div>
  </div>

  <div class="toast" id="toast"></div>
  <div class="transcript" id="transcript"></div>

  <div class="composer-wrap">
    <div class="composer">
      <div class="chips-row" id="chips-row"></div>
      <textarea id="prompt-input" rows="2" placeholder="向念起提问、修改代码、排查报错或评审变更… (Enter 发送，Shift+Enter 换行)"></textarea>
      <div class="composer-bar">
        <div class="bar-left">
          <select class="pill-select" id="model-select" title="选择模型"></select>
          <button class="pill-btn" id="btn-mode" title="切换工作模式：常规 / 先问清再做 (Grill-me)">常规</button>
          <button class="pill-btn" id="btn-ponytail" title="叠加极简代码模式 (Ponytail)：最小完整改动，拒绝过度设计">极简</button>
          <button class="pill-btn" id="btn-perm" title="切换工具权限：询问修改 / 自动编辑 / 全自动">询问</button>
        </div>
        <div class="bar-right">
          <button class="pill-btn" id="btn-attach-file" title="附加当前编辑器文件上下文">＋文件</button>
          <button class="send-btn" id="btn-send" title="发送 (Enter)">↑</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Settings Drawer -->
  <div class="drawer" id="drawer-settings">
    <div class="drawer-head">
      <span>模型与供应商配置（独立运行）</span>
      <button class="icon-btn" id="close-settings">关闭</button>
    </div>
    <div class="drawer-body">
      <div id="providers-list" style="display:flex;flex-direction:column;gap:8px;"></div>
      <div class="card">
        <div style="font-weight:600;font-size:12.5px;" id="form-title">添加自定义供应商</div>
        <input type="hidden" id="edit-provider-id" />
        <div class="field">
          <label>供应商名称</label>
          <input id="p-name" placeholder="例如：DeepSeek / 智谱 / 公司网关 / OpenAI" />
        </div>
        <div class="row">
          <div class="field" style="flex:1;min-width:140px;">
            <label>协议类型</label>
            <select id="p-protocol">
              <option value="openai-completions">OpenAI 兼容 (/chat/completions)</option>
              <option value="openai-responses">OpenAI Responses (/responses)</option>
              <option value="anthropic-messages">Anthropic (/v1/messages)</option>
            </select>
          </div>
          <div class="field" style="flex:2;min-width:180px;">
            <label>Base URL</label>
            <input id="p-url" placeholder="https://api.deepseek.com/v1" />
          </div>
        </div>
        <div class="field">
          <label>API Key（支持多个 Key 换行或逗号分隔，失败自动切换备用 Key；编辑时留空保留原 Key）</label>
          <textarea id="p-keys" rows="2" placeholder="sk-..."></textarea>
        </div>
        <div class="field">
          <div class="row" style="justify-content:space-between;">
            <label>模型列表（每行一个模型 ID，或点右侧自动拉取）</label>
            <button class="pill-btn" id="btn-fetch-models" type="button">拉取模型列表</button>
          </div>
          <textarea id="p-models" rows="4" placeholder="deepseek-chat&#10;deepseek-reasoner"></textarea>
        </div>
        <div class="row">
          <button class="cta-btn" id="btn-save-provider" type="button">保存供应商</button>
          <button class="pill-btn" id="btn-reset-form" type="button">重置表单</button>
        </div>
      </div>
    </div>
  </div>

  <!-- History Drawer -->
  <div class="drawer" id="drawer-history">
    <div class="drawer-head">
      <span>历史会话</span>
      <button class="icon-btn" id="close-history">关闭</button>
    </div>
    <div class="drawer-body" id="history-list"></div>
  </div>
</div>

<script nonce="${nonce}">
(function () {
  var vscode = acquireVsCodeApi();
  var state = {
    providers: [],
    selection: null,
    prefs: { workMode: 'standard', ponytailActive: false, permissionMode: 'ask' },
    session: null,
    sessions: [],
    running: false,
    liveSelection: null,
    attachedContexts: [],
    streaming: null,
    pendingTools: {},
    pendingApprovals: [],
    errors: [],
  };

  var els = {
    title: document.getElementById('session-title'),
    transcript: document.getElementById('transcript'),
    chips: document.getElementById('chips-row'),
    input: document.getElementById('prompt-input'),
    modelSelect: document.getElementById('model-select'),
    btnMode: document.getElementById('btn-mode'),
    btnPonytail: document.getElementById('btn-ponytail'),
    btnPerm: document.getElementById('btn-perm'),
    btnSend: document.getElementById('btn-send'),
    btnAttach: document.getElementById('btn-attach-file'),
    btnNew: document.getElementById('btn-new'),
    btnHistory: document.getElementById('btn-history'),
    btnCompact: document.getElementById('btn-compact'),
    btnSettings: document.getElementById('btn-settings'),
    drawerSettings: document.getElementById('drawer-settings'),
    drawerHistory: document.getElementById('drawer-history'),
    providersList: document.getElementById('providers-list'),
    historyList: document.getElementById('history-list'),
    toast: document.getElementById('toast'),
  };

  var toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.remove('show'); }, 2800);
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMarkdown(text) {
    var src = String(text || '');
    var blocks = [];
    src = src.replace(/\`\`\`([a-zA-Z0-9_-]*)\\n([\\s\\S]*?)\`\`\`/g, function (_, lang, code) {
      var idx = blocks.length;
      blocks.push({ lang: lang || 'text', code: code.replace(/\\n$/, '') });
      return '@@CODEBLOCK_' + idx + '@@';
    });

    var lines = src.split(/\\r?\\n/);
    var html = [];
    var inUl = false;
    var inOl = false;

    function closeLists() {
      if (inUl) { html.push('</ul>'); inUl = false; }
      if (inOl) { html.push('</ol>'); inOl = false; }
    }

    function inlineFormat(line) {
      var s = esc(line);
      // Inline code
      s = s.replace(/\`([^\`]+)\`/g, '<code class="inline-code">$1</code>');
      // Markdown file:// links
      s = s.replace(/\\[([^\\]]+)\\]\\((file:\\/\\/[^)]+)\\)/g, function (_, label, href) {
        return '<a class="file-link" data-file-href="' + href + '">' + label + '</a>';
      });
      // Bold
      s = s.replace(/\\*\\*([^*]+)\\*\\*/g, '<strong>$1</strong>');
      return s;
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var cbMatch = /^@@CODEBLOCK_(\\d+)@@$/.exec(line.trim());
      if (cbMatch) {
        closeLists();
        var b = blocks[Number(cbMatch[1])];
        html.push(
          '<div class="code-block">' +
            '<div class="code-header"><span>' + esc(b.lang) + '</span>' +
              '<div class="code-actions">' +
                '<button class="code-btn" data-copy-code="' + cbMatch[1] + '">复制</button>' +
                '<button class="code-btn" data-insert-code="' + cbMatch[1] + '">插入光标</button>' +
              '</div></div>' +
            '<pre><code>' + esc(b.code) + '</code></pre>' +
          '</div>'
        );
        continue;
      }
      var hMatch = /^(#{1,3})\\s+(.+)$/.exec(line);
      if (hMatch) {
        closeLists();
        var lvl = hMatch[1].length;
        html.push('<h' + lvl + '>' + inlineFormat(hMatch[2]) + '</h' + lvl + '>');
        continue;
      }
      var ulMatch = /^\\s*[-*]\\s+(.+)$/.exec(line);
      if (ulMatch) {
        if (inOl) { html.push('</ol>'); inOl = false; }
        if (!inUl) { html.push('<ul>'); inUl = true; }
        html.push('<li>' + inlineFormat(ulMatch[1]) + '</li>');
        continue;
      }
      var olMatch = /^\\s*\\d+\\.\\s+(.+)$/.exec(line);
      if (olMatch) {
        if (inUl) { html.push('</ul>'); inUl = false; }
        if (!inOl) { html.push('<ol>'); inOl = true; }
        html.push('<li>' + inlineFormat(olMatch[1]) + '</li>');
        continue;
      }
      if (!line.trim()) {
        closeLists();
        continue;
      }
      closeLists();
      html.push('<p>' + inlineFormat(line) + '</p>');
    }
    closeLists();
    var container = document.createElement('div');
    container.className = 'md';
    container.innerHTML = html.join('');
    container._codeBlocks = blocks;
    return container;
  }

  function renderDiff(text) {
    return String(text || '').split(/\\r?\\n/).map(function (line) {
      if (line.startsWith('+ ')) return '<span class="diff-add">' + esc(line) + '</span>';
      if (line.startsWith('- ')) return '<span class="diff-del">' + esc(line) + '</span>';
      return esc(line);
    }).join('\\n');
  }

  function renderControls() {
    els.btnMode.textContent = state.prefs.workMode === 'grill' ? '先问清' : '常规';
    els.btnMode.classList.toggle('on-grill', state.prefs.workMode === 'grill');

    els.btnPonytail.classList.toggle('on-ponytail', Boolean(state.prefs.ponytailActive));
    els.btnPonytail.textContent = state.prefs.ponytailActive ? '极简 ✓' : '极简';

    var permLabels = { ask: '询问', 'auto-edit': '自动改', 'full-auto': '全自动' };
    els.btnPerm.textContent = permLabels[state.prefs.permissionMode] || '询问';
    els.btnPerm.classList.toggle('on-auto', state.prefs.permissionMode !== 'ask');

    els.btnSend.textContent = state.running ? '■' : '↑';
    els.btnSend.classList.toggle('stop', state.running);
    els.btnSend.title = state.running ? '停止生成 (Esc)' : '发送 (Enter)';

    // Model dropdown
    var sel = els.modelSelect;
    sel.innerHTML = '';
    var hasAny = false;
    state.providers.forEach(function (p) {
      if (!p.models || p.models.length === 0) return;
      var group = document.createElement('optgroup');
      group.label = p.name + (p.source === 'nqh' ? ' (念起配置)' : '');
      p.models.forEach(function (m) {
        hasAny = true;
        var opt = document.createElement('option');
        opt.value = p.id + '::' + m.id;
        opt.textContent = m.name || m.id;
        if (state.selection && state.selection.providerId === p.id && state.selection.modelId === m.id) {
          opt.selected = true;
        }
        group.appendChild(opt);
      });
      sel.appendChild(group);
    });
    if (!hasAny) {
      var emptyOpt = document.createElement('option');
      emptyOpt.value = '';
      emptyOpt.textContent = '未配置模型…';
      sel.appendChild(emptyOpt);
    }
  }

  function renderChips() {
    els.chips.innerHTML = '';
    if (state.liveSelection) {
      var c = document.createElement('div');
      c.className = 'ctx-chip';
      c.innerHTML = '<span>' + esc(state.liveSelection.label) + '</span><button title="移除选区">×</button>';
      c.querySelector('button').addEventListener('click', function () {
        state.liveSelection = null;
        renderChips();
      });
      els.chips.appendChild(c);
    }
    state.attachedContexts.forEach(function (ctx, idx) {
      var c = document.createElement('div');
      c.className = 'ctx-chip';
      c.innerHTML = '<span>' + esc(ctx.label) + '</span><button title="移除">×</button>';
      c.querySelector('button').addEventListener('click', function () {
        state.attachedContexts.splice(idx, 1);
        renderChips();
      });
      els.chips.appendChild(c);
    });
  }

  function renderTranscript(scrollToBottom) {
    var box = els.transcript;
    box.innerHTML = '';
    var msgs = (state.session && state.session.messages) || [];
    els.title.textContent = (state.session && state.session.title) || 'Nous·Quest 念起';

    if (msgs.length === 0 && !state.streaming && state.errors.length === 0) {
      var hasModels = state.providers.some(function (p) { return p.models && p.models.length > 0; });
      var empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.innerHTML =
        '<div class="empty-logo">' +
          '<svg width="24" height="24" viewBox="0 0 24 24" fill="none">' +
            '<circle cx="11.5" cy="12.5" r="7.2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="36 10" stroke-dashoffset="4"/>' +
            '<circle cx="11.5" cy="12.5" r="2.1" fill="#e07b42"/>' +
            '<path d="M13.2 10.8L19.5 4.5M19.5 4.5H14.8M19.5 4.5V9.2" stroke="#e07b42" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</svg>' +
        '</div>' +
        '<div class="empty-title">Nous·Quest 念起</div>' +
        '<div class="empty-sub">独立运行 · 直接读写工作区代码、排查报错与评审变更</div>' +
        '<div class="quick-grid">' +
          '<button class="quick-chip" data-quick="explain">解释当前文件</button>' +
          '<button class="quick-chip" data-quick="diagnostics">修复当前报错</button>' +
          '<button class="quick-chip" data-quick="review">评审 Git 变更</button>' +
          '<button class="quick-chip" data-quick="structure">梳理项目结构</button>' +
        '</div>' +
        (!hasModels ? '<button class="cta-btn" id="empty-config-btn">配置模型供应商</button>' : '');
      box.appendChild(empty);
      empty.querySelectorAll('[data-quick]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          vscode.postMessage({ type: 'quick-action', action: btn.getAttribute('data-quick') });
        });
      });
      var cfgBtn = empty.querySelector('#empty-config-btn');
      if (cfgBtn) cfgBtn.addEventListener('click', function () { openDrawer('settings'); });
      return;
    }

    msgs.forEach(function (m) {
      if (m.role === 'user') {
        var el = document.createElement('div');
        el.className = m.isCompactionSummary ? 'msg-summary' : 'msg-user';
        el.textContent = m.content || '';
        box.appendChild(el);
      } else if (m.role === 'assistant') {
        var wrap = document.createElement('div');
        wrap.className = 'msg-assistant';
        if (m.reasoning) {
          var det = document.createElement('details');
          det.className = 'reasoning-box';
          det.innerHTML = '<summary>思考过程</summary><div class="reasoning-content">' + esc(m.reasoning) + '</div>';
          wrap.appendChild(det);
        }
        if (m.content) {
          wrap.appendChild(renderMarkdown(m.content));
        }
        if (wrap.childNodes.length > 0) box.appendChild(wrap);
      } else if (m.role === 'tool') {
        var card = document.createElement('details');
        card.className = 'tool-card';
        var dotClass = m.ok ? 'ok' : 'err';
        var bodyHtml = m.diffPreview ? renderDiff(m.diffPreview) : esc(m.content || '');
        card.innerHTML =
          '<summary><span class="dot ' + dotClass + '"></span>' +
          '<span class="tool-summary">' + esc(m.summary || m.name) + '</span>' +
          (m.filePath ? '<span class="code-btn" data-open-path="' + esc(m.filePath) + '">打开</span>' : '') +
          '</summary><pre class="tool-body">' + bodyHtml + '</pre>';
        box.appendChild(card);
      }
    });

    // Live streaming assistant turn
    if (state.streaming) {
      var sw = document.createElement('div');
      sw.className = 'msg-assistant';
      if (state.streaming.reasoning) {
        var sd = document.createElement('details');
        sd.className = 'reasoning-box';
        sd.open = !state.streaming.text;
        sd.innerHTML = '<summary>正在思考…</summary><div class="reasoning-content">' + esc(state.streaming.reasoning) + '</div>';
        sw.appendChild(sd);
      }
      if (state.streaming.text) {
        sw.appendChild(renderMarkdown(state.streaming.text));
      } else if (!state.streaming.reasoning) {
        var thinking = document.createElement('div');
        thinking.style.color = 'var(--nq-muted)';
        thinking.style.fontSize = '12px';
        thinking.textContent = '念起正在思考…';
        sw.appendChild(thinking);
      }
      box.appendChild(sw);
    }

    // Running tools
    Object.keys(state.pendingTools).forEach(function (id) {
      var t = state.pendingTools[id];
      var card = document.createElement('div');
      card.className = 'tool-card';
      card.innerHTML = '<summary><span class="dot running"></span><span class="tool-summary">' + esc(t.summary) + '</span></summary>';
      box.appendChild(card);
    });

    // Pending approvals
    state.pendingApprovals.forEach(function (ap) {
      var ac = document.createElement('div');
      ac.className = 'approval-card';
      var detail = ap.name === 'run_command'
        ? (ap.args && ap.args.command) || ''
        : ap.name === 'edit_file'
          ? '文件: ' + (ap.args && ap.args.path) + '\\n- ' + String((ap.args && ap.args.target) || '').slice(0, 260) + '\\n+ ' + String((ap.args && ap.args.replacement) || '').slice(0, 260)
          : '文件: ' + (ap.args && ap.args.path);
      ac.innerHTML =
        '<div class="approval-title">请求确认操作：' + esc(ap.summary) + '</div>' +
        '<pre class="approval-code">' + esc(detail) + '</pre>' +
        '<div class="approval-actions">' +
          '<button class="btn-approve" data-approve="' + esc(ap.approvalId) + '">允许执行</button>' +
          '<button class="btn-deny" data-deny="' + esc(ap.approvalId) + '">拒绝</button>' +
        '</div>';
      box.appendChild(ac);
    });

    state.errors.forEach(function (errMsg) {
      var er = document.createElement('div');
      er.className = 'msg-error';
      er.textContent = errMsg;
      box.appendChild(er);
    });

    if (scrollToBottom !== false) {
      box.scrollTop = box.scrollHeight;
    }
  }

  function renderProvidersDrawer() {
    var list = els.providersList;
    list.innerHTML = '';
    if (state.providers.length === 0) {
      list.innerHTML = '<div style="font-size:12px;color:var(--nq-muted);">暂无已配置的模型供应商，请在下方添加一个（支持 OpenAI 兼容 / Responses / Anthropic）。</div>';
      return;
    }
    state.providers.forEach(function (p) {
      var item = document.createElement('div');
      item.className = 'provider-item';
      var tag = p.source === 'nqh' ? '<span class="tag">已自动导入念起配置</span>' : '<span class="tag">VS Code 独立</span>';
      item.innerHTML =
        '<div class="provider-meta">' +
          '<div class="provider-name">' + esc(p.name) + tag + '</div>' +
          '<div class="provider-sub">' + esc(p.protocol) + ' · ' + esc(p.baseUrl) + ' · ' + (p.models ? p.models.length : 0) + ' 个模型 · ' + (p.apiKeyCount || 0) + ' 个 Key</div>' +
        '</div>' +
        '<div class="row">' +
          (p.readOnly
            ? ''
            : '<button class="pill-btn" data-edit-p="' + esc(p.id) + '">编辑</button>' +
              '<button class="pill-btn" data-del-p="' + esc(p.id) + '">删除</button>') +
        '</div>';
      list.appendChild(item);
    });
  }

  function renderHistoryDrawer() {
    var list = els.historyList;
    list.innerHTML = '';
    if (!state.sessions || state.sessions.length === 0) {
      list.innerHTML = '<div style="font-size:12px;color:var(--nq-muted);">暂无历史会话</div>';
      return;
    }
    state.sessions.forEach(function (s) {
      var item = document.createElement('div');
      item.className = 'session-item' + (state.session && state.session.id === s.id ? ' active' : '');
      var timeStr = s.updatedAt ? new Date(s.updatedAt).toLocaleString() : '';
      item.innerHTML =
        '<div style="min-width:0;flex:1;">' +
          '<div class="session-title">' + esc(s.title || '新会话') + '</div>' +
          '<div class="session-sub">' + (s.messageCount || 0) + ' 条消息 · ' + esc(timeStr) + '</div>' +
        '</div>' +
        '<button class="pill-btn" data-del-s="' + esc(s.id) + '">删除</button>';
      item.addEventListener('click', function (evt) {
        if (evt.target && evt.target.getAttribute('data-del-s')) return;
        vscode.postMessage({ type: 'switch-session', id: s.id });
        closeDrawers();
      });
      item.querySelector('[data-del-s]').addEventListener('click', function (evt) {
        evt.stopPropagation();
        vscode.postMessage({ type: 'delete-session', id: s.id });
      });
      list.appendChild(item);
    });
  }

  function openDrawer(name) {
    closeDrawers();
    if (name === 'settings') {
      renderProvidersDrawer();
      els.drawerSettings.classList.add('open');
      els.btnSettings.classList.add('active');
    } else if (name === 'history') {
      renderHistoryDrawer();
      els.drawerHistory.classList.add('open');
      els.btnHistory.classList.add('active');
    }
  }
  function closeDrawers() {
    els.drawerSettings.classList.remove('open');
    els.drawerHistory.classList.remove('open');
    els.btnSettings.classList.remove('active');
    els.btnHistory.classList.remove('active');
  }

  function resetProviderForm() {
    document.getElementById('edit-provider-id').value = '';
    document.getElementById('form-title').textContent = '添加自定义供应商';
    document.getElementById('p-name').value = '';
    document.getElementById('p-protocol').value = 'openai-completions';
    document.getElementById('p-url').value = '';
    document.getElementById('p-keys').value = '';
    document.getElementById('p-models').value = '';
  }

  function sendCurrentPrompt() {
    if (state.running) {
      vscode.postMessage({ type: 'stop' });
      return;
    }
    var raw = els.input.value.trim();
    if (!raw && !state.liveSelection && state.attachedContexts.length === 0) return;

    var parts = [];
    if (state.liveSelection && state.liveSelection.promptBlock) {
      parts.push(state.liveSelection.promptBlock);
    }
    state.attachedContexts.forEach(function (c) {
      if (c.promptBlock) parts.push(c.promptBlock);
    });
    if (raw) parts.push(raw);

    state.errors = [];
    state.attachedContexts = [];
    els.input.value = '';
    els.input.style.height = '36px';
    renderChips();
    vscode.postMessage({ type: 'send', text: parts.join('\\n\\n') });
  }

  // Delegate transcript clicks (links, code copy/insert, approvals, open-file)
  els.transcript.addEventListener('click', function (evt) {
    var target = evt.target;
    if (!target || !target.closest) return;

    var link = target.closest('[data-file-href]');
    if (link) {
      evt.preventDefault();
      vscode.postMessage({ type: 'open-file-href', href: link.getAttribute('data-file-href') });
      return;
    }
    var openPathBtn = target.closest('[data-open-path]');
    if (openPathBtn) {
      evt.preventDefault();
      evt.stopPropagation();
      vscode.postMessage({ type: 'open-file', path: openPathBtn.getAttribute('data-open-path') });
      return;
    }
    var copyBtn = target.closest('[data-copy-code]');
    if (copyBtn) {
      var md = copyBtn.closest('.md');
      var idx = Number(copyBtn.getAttribute('data-copy-code'));
      var block = md && md._codeBlocks && md._codeBlocks[idx];
      if (block) {
        vscode.postMessage({ type: 'copy-text', text: block.code });
        showToast('已复制代码');
      }
      return;
    }
    var insertBtn = target.closest('[data-insert-code]');
    if (insertBtn) {
      var md2 = insertBtn.closest('.md');
      var idx2 = Number(insertBtn.getAttribute('data-insert-code'));
      var block2 = md2 && md2._codeBlocks && md2._codeBlocks[idx2];
      if (block2) {
        vscode.postMessage({ type: 'insert-to-editor', text: block2.code });
      }
      return;
    }
    var approveBtn = target.closest('[data-approve]');
    if (approveBtn) {
      var aid = approveBtn.getAttribute('data-approve');
      state.pendingApprovals = state.pendingApprovals.filter(function (a) { return a.approvalId !== aid; });
      vscode.postMessage({ type: 'tool-approval-response', approvalId: aid, approved: true });
      renderTranscript(false);
      return;
    }
    var denyBtn = target.closest('[data-deny]');
    if (denyBtn) {
      var did = denyBtn.getAttribute('data-deny');
      state.pendingApprovals = state.pendingApprovals.filter(function (a) { return a.approvalId !== did; });
      vscode.postMessage({ type: 'tool-approval-response', approvalId: did, approved: false });
      renderTranscript(false);
    }
  });

  els.providersList.addEventListener('click', function (evt) {
    var editBtn = evt.target && evt.target.closest('[data-edit-p]');
    if (editBtn) {
      var id = editBtn.getAttribute('data-edit-p');
      var p = state.providers.find(function (x) { return x.id === id; });
      if (p) {
        document.getElementById('edit-provider-id').value = p.id;
        document.getElementById('form-title').textContent = '编辑供应商：' + p.name;
        document.getElementById('p-name').value = p.name;
        document.getElementById('p-protocol').value = p.protocol;
        document.getElementById('p-url').value = p.baseUrl;
        document.getElementById('p-keys').value = '';
        document.getElementById('p-models').value = (p.models || []).map(function (m) { return m.id; }).join('\\n');
      }
      return;
    }
    var delBtn = evt.target && evt.target.closest('[data-del-p]');
    if (delBtn) {
      vscode.postMessage({ type: 'delete-provider', id: delBtn.getAttribute('data-del-p') });
    }
  });

  // Wire buttons
  els.btnSend.addEventListener('click', sendCurrentPrompt);
  els.input.addEventListener('input', function () {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(els.input.scrollHeight, 160) + 'px';
  });
  els.input.addEventListener('keydown', function (evt) {
    if (evt.key === 'Enter' && !evt.shiftKey && !evt.isComposing) {
      evt.preventDefault();
      sendCurrentPrompt();
    } else if (evt.key === 'Escape') {
      if (state.running) vscode.postMessage({ type: 'stop' });
      else els.input.blur();
    }
  });

  els.modelSelect.addEventListener('change', function () {
    var val = els.modelSelect.value;
    if (!val) return;
    var sep = val.indexOf('::');
    if (sep > 0) {
      vscode.postMessage({ type: 'select-model', providerId: val.slice(0, sep), modelId: val.slice(sep + 2) });
    }
  });

  els.btnMode.addEventListener('click', function () {
    var next = state.prefs.workMode === 'grill' ? 'standard' : 'grill';
    vscode.postMessage({ type: 'update-prefs', patch: { workMode: next } });
  });
  els.btnPonytail.addEventListener('click', function () {
    vscode.postMessage({ type: 'update-prefs', patch: { ponytailActive: !state.prefs.ponytailActive } });
  });
  els.btnPerm.addEventListener('click', function () {
    var order = ['ask', 'auto-edit', 'full-auto'];
    var idx = order.indexOf(state.prefs.permissionMode);
    var next = order[(idx + 1) % order.length];
    vscode.postMessage({ type: 'update-prefs', patch: { permissionMode: next } });
  });

  els.btnAttach.addEventListener('click', function () { vscode.postMessage({ type: 'attach-active-file' }); });
  els.btnNew.addEventListener('click', function () { closeDrawers(); state.errors = []; vscode.postMessage({ type: 'new-session' }); });
  els.btnCompact.addEventListener('click', function () { vscode.postMessage({ type: 'send', text: '/compact' }); });
  els.btnSettings.addEventListener('click', function () {
    if (els.drawerSettings.classList.contains('open')) closeDrawers();
    else openDrawer('settings');
  });
  els.btnHistory.addEventListener('click', function () {
    if (els.drawerHistory.classList.contains('open')) closeDrawers();
    else openDrawer('history');
  });
  document.getElementById('close-settings').addEventListener('click', closeDrawers);
  document.getElementById('close-history').addEventListener('click', closeDrawers);
  document.getElementById('btn-reset-form').addEventListener('click', resetProviderForm);

  document.getElementById('btn-fetch-models').addEventListener('click', function () {
    vscode.postMessage({
      type: 'fetch-models',
      providerId: document.getElementById('edit-provider-id').value.trim(),
      protocol: document.getElementById('p-protocol').value,
      baseUrl: document.getElementById('p-url').value.trim(),
      apiKeysText: document.getElementById('p-keys').value,
    });
  });

  document.getElementById('btn-save-provider').addEventListener('click', function () {
    var editId = document.getElementById('edit-provider-id').value.trim();
    var models = document.getElementById('p-models').value
      .split(/[\\r\\n,]+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean)
      .map(function (id) { return { id: id, name: id }; });
    vscode.postMessage({
      type: 'save-provider',
      provider: {
        id: editId || undefined,
        name: document.getElementById('p-name').value.trim(),
        protocol: document.getElementById('p-protocol').value,
        baseUrl: document.getElementById('p-url').value.trim(),
        apiKeysText: document.getElementById('p-keys').value,
        keepExistingKeys: Boolean(editId),
        models: models,
      },
    });
  });

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'init' || msg.type === 'config-state') {
      state.providers = msg.providers || [];
      state.selection = msg.selection || null;
      state.prefs = msg.prefs || state.prefs;
      if (msg.session) state.session = msg.session;
      if (msg.sessions) state.sessions = msg.sessions;
      if (typeof msg.running === 'boolean') state.running = msg.running;
      renderControls();
      renderTranscript(false);
      if (els.drawerSettings.classList.contains('open')) renderProvidersDrawer();
      if (els.drawerHistory.classList.contains('open')) renderHistoryDrawer();
    } else if (msg.type === 'session-state') {
      state.session = msg.session;
      state.sessions = msg.sessions || state.sessions;
      state.running = Boolean(msg.running);
      state.streaming = null;
      state.pendingTools = {};
      renderControls();
      renderTranscript(true);
      if (els.drawerHistory.classList.contains('open')) renderHistoryDrawer();
    } else if (msg.type === 'run-state') {
      state.running = Boolean(msg.running);
      if (!state.running) {
        state.streaming = null;
        state.pendingTools = {};
        state.pendingApprovals = [];
      }
      renderControls();
      renderTranscript(false);
    } else if (msg.type === 'assistant-start') {
      state.streaming = { id: msg.id, text: '', reasoning: '' };
      renderTranscript(true);
    } else if (msg.type === 'assistant-delta') {
      if (!state.streaming) state.streaming = { id: msg.id, text: '', reasoning: '' };
      if (msg.deltaType === 'reasoning') state.streaming.reasoning += msg.text;
      else state.streaming.text += msg.text;
      renderTranscript(true);
    } else if (msg.type === 'assistant-end') {
      state.streaming = null;
      if (state.session && msg.message) {
        var exists = state.session.messages.some(function (x) { return x.id === msg.message.id; });
        if (!exists) state.session.messages.push(msg.message);
      }
      renderTranscript(true);
    } else if (msg.type === 'tool-start') {
      state.pendingTools[msg.toolCallId] = { summary: msg.summary, name: msg.name };
      renderTranscript(true);
    } else if (msg.type === 'tool-approval-request') {
      state.pendingApprovals.push(msg);
      renderTranscript(true);
    } else if (msg.type === 'tool-end') {
      if (msg.message && msg.message.toolCallId) delete state.pendingTools[msg.message.toolCallId];
      if (state.session && msg.message) {
        state.session.messages.push(msg.message);
      }
      renderTranscript(true);
    } else if (msg.type === 'live-selection') {
      state.liveSelection = msg.selection || null;
      renderChips();
    } else if (msg.type === 'attach-context') {
      if (msg.context) {
        state.attachedContexts.push(msg.context);
        renderChips();
        els.input.focus();
      }
    } else if (msg.type === 'prefill-prompt') {
      if (msg.autoSend) {
        state.errors = [];
        vscode.postMessage({ type: 'send', text: msg.text });
      } else {
        els.input.value = els.input.value ? els.input.value + '\\n\\n' + msg.text : msg.text;
        els.input.dispatchEvent(new Event('input'));
        els.input.focus();
      }
    } else if (msg.type === 'models-fetched') {
      document.getElementById('p-models').value = (msg.models || []).map(function (m) { return m.id; }).join('\\n');
      showToast('已拉取 ' + (msg.models || []).length + ' 个模型');
    } else if (msg.type === 'provider-saved') {
      resetProviderForm();
      showToast('供应商已保存');
    } else if (msg.type === 'toast') {
      showToast(msg.message);
    } else if (msg.type === 'error') {
      state.errors.push(msg.message);
      renderTranscript(true);
    }
  });

  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`
}

module.exports = { buildStandaloneWebviewHtml }
