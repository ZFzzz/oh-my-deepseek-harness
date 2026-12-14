/**
 * Generates the self-contained browser bootstrap script injected into Nous·Quest
 * `index.html` when embedded inside VS Code (Webview iframe) or Android Studio (JCEF).
 *
 * Responsibilities:
 * 1. Attach the ephemeral loopback IDE token to same-origin `fetch`, `WebSocket`,
 *    and `EventSource` requests so cross-site iframes (VS Code) work without cookies.
 * 2. Receive IDE context pushes (`insert-prompt`, `sync-context`, `focus-input`)
 *    over both SSE (`/ide-api/workbench-events`) and `window.postMessage`.
 * 3. Intercept clicks on local `file://` links / file-path references and relay
 *    `open-file` actions back to the IDE (via `window.parent.postMessage` + `/ide-api/action`).
 */

/**
 * Build an inline `<script>` tag that safely embeds the IDE bridge runtime.
 * @param token - 64-character hex bearer token scoped to the running IDE bridge.
 * @returns Inline HTML script tag ready to splice after `<head>`.
 */
export function buildIdeClientScript(token: string): string {
  // Escape `<` so no payload can prematurely close the script tag.
  const safeToken = JSON.stringify(token).replaceAll('<', '\\u003c')
  return `<script data-nq-ide-bridge="1">
(function () {
  var TOKEN = ${safeToken};
  if (typeof window === 'undefined' || window.__NQ_IDE_BRIDGE_INSTALLED__) return;
  window.__NQ_IDE_BRIDGE_INSTALLED__ = true;

  var origin = window.location.origin;
  var params = new URLSearchParams(window.location.search);
  var initialClient = params.get('client') || 'ide';
  var initialWorkspace = params.get('workspace') || '';
  if (params.has('ideToken')) {
    try { window.history.replaceState(null, '', '/'); } catch (_) {}
  }

  function isSameOriginUrl(input) {
    try {
      var u = new URL(String(input), window.location.href);
      return u.origin === origin;
    } catch (_) {
      return false;
    }
  }

  function appendTokenParam(rawUrl) {
    try {
      var u = new URL(String(rawUrl), window.location.href);
      if (u.origin === origin || u.host === window.location.host) {
        u.searchParams.set('__nq_ide_token', TOKEN);
        return u.toString();
      }
    } catch (_) {}
    return rawUrl;
  }

  // 1. Patch fetch for cookie-less iframe auth (VS Code Webview).
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' || input instanceof URL ? String(input) : (input && input.url ? input.url : '');
    if (url && isSameOriginUrl(url)) {
      var headers = new Headers(init && init.headers ? init.headers : (input instanceof Request ? input.headers : undefined));
      if (!headers.has('x-nq-ide-token')) headers.set('x-nq-ide-token', TOKEN);
      if (input instanceof Request) {
        return nativeFetch(new Request(input, Object.assign({}, init || {}, { headers: headers })));
      }
      return nativeFetch(input, Object.assign({}, init || {}, { headers: headers }));
    }
    return nativeFetch(input, init);
  };

  // 2. Patch WebSocket for cookie-less iframe auth.
  var NativeWebSocket = window.WebSocket;
  if (typeof NativeWebSocket === 'function') {
    var PatchedWebSocket = function (url, protocols) {
      var target = appendTokenParam(url);
      return protocols === undefined ? new NativeWebSocket(target) : new NativeWebSocket(target, protocols);
    };
    PatchedWebSocket.prototype = NativeWebSocket.prototype;
    PatchedWebSocket.CONNECTING = NativeWebSocket.CONNECTING;
    PatchedWebSocket.OPEN = NativeWebSocket.OPEN;
    PatchedWebSocket.CLOSING = NativeWebSocket.CLOSING;
    PatchedWebSocket.CLOSED = NativeWebSocket.CLOSED;
    window.WebSocket = PatchedWebSocket;
  }

  // 3. Patch EventSource for cookie-less iframe auth.
  var NativeEventSource = window.EventSource;
  if (typeof NativeEventSource === 'function') {
    var PatchedEventSource = function (url, eventSourceInitDict) {
      return new NativeEventSource(appendTokenParam(url), eventSourceInitDict);
    };
    PatchedEventSource.prototype = NativeEventSource.prototype;
    PatchedEventSource.CONNECTING = NativeEventSource.CONNECTING;
    PatchedEventSource.OPEN = NativeEventSource.OPEN;
    PatchedEventSource.CLOSED = NativeEventSource.CLOSED;
    window.EventSource = PatchedEventSource;
  }

  var ideContext = {
    client: initialClient,
    workspacePath: initialWorkspace,
    activeFile: '',
    language: '',
  };
  window.__NQ_IDE_CONTEXT__ = ideContext;

  // Lightweight toast notification for IDE handoffs.
  var toastTimer = null;
  function showToast(message) {
    try {
      var el = document.getElementById('nq-ide-bridge-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'nq-ide-bridge-toast';
        el.style.cssText = 'position:fixed;top:12px;right:12px;z-index:2147483646;padding:8px 14px;border-radius:10px;background:rgba(15,23,42,0.92);color:#f8fafc;font:500 12px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.22);border:1px solid rgba(148,163,184,0.28);pointer-events:none;transition:opacity 0.2s ease;opacity:0;';
        document.body.appendChild(el);
      }
      el.textContent = message;
      el.style.opacity = '1';
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(function () { el.style.opacity = '0'; }, 2800);
    } catch (_) {}
  }

  function findComposerElement() {
    var selectors = [
      '[data-lexical-editor="true"][contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      '[contenteditable="true"]',
      'textarea',
    ];
    for (var i = 0; i < selectors.length; i++) {
      var nodes = document.querySelectorAll(selectors[i]);
      for (var j = nodes.length - 1; j >= 0; j--) {
        var node = nodes[j];
        var rect = node.getBoundingClientRect();
        if (rect.width > 40 && rect.height > 16) return node;
      }
    }
    return null;
  }

  function insertTextIntoComposer(text, autoSend) {
    var target = findComposerElement();
    if (!target) return false;
    target.focus();

    if (target.tagName === 'TEXTAREA') {
      var proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      var next = target.value ? target.value + '\\n\\n' + text : text;
      if (proto && proto.set) proto.set.call(target, next);
      else target.value = next;
      target.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      try {
        var selection = window.getSelection();
        if (selection) {
          var range = document.createRange();
          range.selectNodeContents(target);
          range.collapse(false);
          selection.removeAllRanges();
          selection.addRange(range);
        }
      } catch (_) {}

      var existingText = (target.textContent || '').trim();
      var payload = existingText.length > 0 ? '\\n\\n' + text : text;
      var inserted = false;
      try {
        if (typeof DataTransfer === 'function' && typeof ClipboardEvent === 'function') {
          var dt = new DataTransfer();
          dt.setData('text/plain', payload);
          var pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          target.dispatchEvent(pasteEvt);
          if ((target.textContent || '').indexOf(text.slice(0, Math.min(24, text.length))) !== -1) {
            inserted = true;
          }
        }
      } catch (_) {}

      if (!inserted) {
        try {
          inserted = document.execCommand('insertText', false, payload);
        } catch (_) {}
      }
      if (!inserted) {
        target.textContent = (existingText ? existingText + '\\n\\n' : '') + text;
        target.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: payload }));
      }
    }

    if (autoSend) {
      setTimeout(function () {
        var sendBtn = document.querySelector('button[data-testid*="send"], button[aria-label*="发送"], button[aria-label*="Send"], button[type="submit"]');
        if (sendBtn && !sendBtn.disabled) {
          sendBtn.click();
          return;
        }
        target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
      }, 120);
    }
    return true;
  }

  // Deduplicate commands delivered via both SSE and postMessage.
  var seenIds = [];
  var seenSet = Object.create(null);
  function markSeen(id) {
    if (!id) return false;
    if (seenSet[id]) return true;
    seenSet[id] = true;
    seenIds.push(id);
    if (seenIds.length > 200) {
      var oldest = seenIds.shift();
      delete seenSet[oldest];
    }
    return false;
  }

  function handleIdeCommand(cmd) {
    if (!cmd || typeof cmd !== 'object') return;
    if (cmd.id && markSeen(cmd.id)) return;
    if (cmd.type === 'sync-context') {
      if (typeof cmd.source === 'string') ideContext.client = cmd.source;
      if (typeof cmd.workspacePath === 'string') ideContext.workspacePath = cmd.workspacePath;
      if (typeof cmd.activeFile === 'string') ideContext.activeFile = cmd.activeFile;
      if (typeof cmd.language === 'string') ideContext.language = cmd.language;
      return;
    }
    if (cmd.type === 'focus-input') {
      var target = findComposerElement();
      if (target) target.focus();
      return;
    }
    if (cmd.type === 'insert-prompt' && typeof cmd.text === 'string' && cmd.text.trim()) {
      var sourceLabel = cmd.source === 'android-studio' ? 'Android Studio' : (cmd.source === 'vscode' ? 'VS Code' : 'IDE');
      var attempt = 0;
      var tryInsert = function () {
        if (insertTextIntoComposer(cmd.text, cmd.autoSend === true)) {
          showToast('已接收来自 ' + sourceLabel + ' 的上下文');
        } else if (attempt < 20) {
          attempt += 1;
          setTimeout(tryInsert, 300);
        }
      };
      tryInsert();
    }
  }

  function sendActionToIde(action) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(Object.assign({ source: 'nousquest-workbench' }, action), '*');
      }
    } catch (_) {}
    try {
      nativeFetch('/ide-api/action', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-nq-ide-token': TOKEN },
        body: JSON.stringify(action),
      }).catch(function () {});
    } catch (_) {}
  }

  window.__NQ_IDE_BRIDGE__ = {
    sendToIde: sendActionToIde,
    getContext: function () { return ideContext; },
  };

  // Listen to VS Code Webview postMessage bridge.
  window.addEventListener('message', function (event) {
    var data = event && event.data;
    if (data && data.source === 'nousquest-ide') {
      handleIdeCommand(data);
    }
  });

  // Connect to SSE stream for Android Studio & VS Code push commands.
  function connectCommandStream() {
    if (typeof NativeEventSource !== 'function') return;
    var es = new NativeEventSource('/ide-api/workbench-events?__nq_ide_token=' + encodeURIComponent(TOKEN));
    es.onmessage = function (evt) {
      try { handleIdeCommand(JSON.parse(evt.data)); } catch (_) {}
    };
    es.onerror = function () {
      try { es.close(); } catch (_) {}
      setTimeout(connectCommandStream, 2500);
    };
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', connectCommandStream, { once: true });
  } else {
    connectCommandStream();
  }

  // Parse local file:// URLs or path:line strings and jump back to IDE.
  function parseFileLink(href) {
    if (!href || typeof href !== 'string') return null;
    if (href.indexOf('file://') === 0) {
      try {
        var u = new URL(href);
        var filePath = decodeURIComponent(u.pathname);
        if (/^\\/[A-Za-z]:\\//.test(filePath)) filePath = filePath.slice(1);
        var line = undefined;
        var col = undefined;
        var hashMatch = (u.hash || '').match(/^#L(\\d+)(?:C(\\d+))?/i);
        if (hashMatch) {
          line = parseInt(hashMatch[1], 10);
          if (hashMatch[2]) col = parseInt(hashMatch[2], 10);
        }
        return { path: filePath, line: line, column: col };
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  document.addEventListener('click', function (event) {
    var el = event.target;
    if (!el || typeof el.closest !== 'function') return;
    var anchor = el.closest('a[href]');
    if (!anchor) return;
    var parsed = parseFileLink(anchor.getAttribute('href'));
    if (!parsed) return;
    event.preventDefault();
    event.stopPropagation();
    sendActionToIde({
      type: 'open-file',
      path: parsed.path,
      line: parsed.line,
      column: parsed.column,
      workspacePath: ideContext.workspacePath || undefined,
    });
  }, true);
})();
</script>`
}
