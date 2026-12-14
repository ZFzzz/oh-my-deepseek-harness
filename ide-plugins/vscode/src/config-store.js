/**
 * Standalone model & provider configuration store for the Nous·Quest VS Code extension.
 *
 * - Completely self-contained (stores VS Code providers in globalState + API keys in SecretStorage).
 * - Automatically imports any existing Nous·Quest Desktop (`~/.nqh` / `~/.dsh`) providers and
 *   credentials (read-only) so users who already configured models in Desktop get zero-setup startup,
 *   while fresh machines work completely standalone without installing Desktop.
 */

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
let yaml = null
try {
  yaml = require('js-yaml')
} catch {
  yaml = null
}

const PROVIDERS_STATE_KEY = 'nousquest.standalone.providers.v1'
const SELECTION_STATE_KEY = 'nousquest.standalone.selection.v1'
const PREFS_STATE_KEY = 'nousquest.standalone.prefs.v1'
const SECRET_PREFIX = 'nousquest.standalone.apiKeys.'

const DEFAULT_BASE_URLS = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  deepseek: 'https://api.deepseek.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
  moonshot: 'https://api.moonshot.cn/v1',
  qwen: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  siliconflow: 'https://api.siliconflow.cn/v1',
  ollama: 'http://127.0.0.1:11434/v1',
}

/**
 * Split a string (comma / newline / semicolon separated) or array into deduplicated API keys.
 * @param {unknown} raw
 * @returns {string[]}
 */
function splitApiKeys(raw) {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\r\n,;]+/u)
      : []
  const seen = new Set()
  const out = []
  for (const item of items) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

/**
 * Normalize protocol identifier to one of the three supported wire dialects.
 * @param {unknown} api
 * @param {string} [providerId]
 * @returns {'openai-completions' | 'openai-responses' | 'anthropic-messages'}
 */
function normalizeProtocol(api, providerId) {
  const raw = typeof api === 'string' ? api.trim().toLowerCase() : ''
  if (raw === 'anthropic' || raw === 'anthropic-messages') return 'anthropic-messages'
  if (raw === 'openai-responses' || raw === 'responses') return 'openai-responses'
  if (raw === 'openai' || raw === 'openai-completions' || raw === 'openai-compatible') return 'openai-completions'
  if (providerId && providerId.toLowerCase().includes('anthropic')) return 'anthropic-messages'
  return 'openai-completions'
}

/**
 * Resolve credential references (`cred:NAME`, `${cred:NAME}`, env names, or literal keys).
 * @param {unknown} raw
 * @param {Record<string, string>} refs
 * @returns {string[]}
 */
function resolveKeySpec(raw, refs) {
  const out = []
  for (const token of splitApiKeys(raw)) {
    const credMatch = /^(?:\$\{)?cred:([A-Za-z0-9_.-]+)\}?$/u.exec(token)
    if (credMatch) {
      const val = refs[credMatch[1]] || process.env[credMatch[1]]
      if (val) out.push(...splitApiKeys(val))
      continue
    }
    const envMatch = /^\$\{?([A-Z][A-Z0-9_]+)\}?$/u.exec(token)
    if (envMatch) {
      const val = refs[envMatch[1]] || process.env[envMatch[1]]
      if (val) out.push(...splitApiKeys(val))
      continue
    }
    out.push(token)
  }
  return splitApiKeys(out)
}

/**
 * Normalize a model array from either cordis.patch.yml or VS Code settings.
 * @param {unknown} rawModels
 * @returns {Array<{ id: string, name: string, contextWindow: number, maxTokens?: number }>}
 */
function normalizeModels(rawModels) {
  if (!Array.isArray(rawModels)) return []
  const seen = new Set()
  const out = []
  for (const entry of rawModels) {
    if (typeof entry === 'string') {
      const id = entry.trim()
      if (id && !seen.has(id)) {
        seen.add(id)
        out.push({ id, name: id, contextWindow: 128000 })
      }
      continue
    }
    if (!entry || typeof entry !== 'object') continue
    const id = typeof entry.id === 'string' ? entry.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const name = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id
    const ctx = Number(entry.contextWindow ?? entry.context_window ?? entry.context_length ?? 128000)
    const maxTok = Number(entry.maxTokens ?? entry.max_tokens ?? entry.maxOutputTokens ?? 0)
    out.push({
      id,
      name,
      contextWindow: Number.isFinite(ctx) && ctx > 0 ? Math.floor(ctx) : 128000,
      ...(Number.isFinite(maxTok) && maxTok > 0 ? { maxTokens: Math.floor(maxTok) } : {}),
    })
  }
  return out
}

/**
 * Best-effort read of existing Nous·Quest (`~/.nqh` / `~/.dsh`) providers and credentials.
 * Never throws if Desktop is not installed or files do not exist.
 * @param {string} [overrideHome]
 * @returns {Array<{
 *   id: string,
 *   name: string,
 *   protocol: 'openai-completions' | 'openai-responses' | 'anthropic-messages',
 *   baseUrl: string,
 *   apiKeys: string[],
 *   models: Array<{ id: string, name: string, contextWindow: number, maxTokens?: number }>,
 *   source: 'nqh',
 *   readOnly: true
 * }>}
 */
function loadNousQuestHomeProviders(overrideHome) {
  if (!yaml) return []
  const candidates = []
  if (overrideHome) {
    candidates.push(overrideHome)
  } else {
    if (process.env.NQH_HOME && process.env.NQH_HOME.trim()) {
      candidates.push(process.env.NQH_HOME.trim())
    }
    if (process.env.DSH_HOME && process.env.DSH_HOME.trim()) {
      const resolvedDsh = path.resolve(process.env.DSH_HOME.trim())
      const legacyDsh = path.resolve(path.join(os.homedir(), '.dsh'))
      const sameAsLegacy = process.platform === 'win32'
        ? resolvedDsh.toLowerCase() === legacyDsh.toLowerCase()
        : resolvedDsh === legacyDsh
      if (!sameAsLegacy) candidates.push(resolvedDsh)
    }
    candidates.push(path.join(os.homedir(), '.nqh'))
  }

  let homeDir = null
  let patchPath = null
  for (const dir of candidates) {
    const desktopPatch = path.join(dir, 'profiles', 'desktop', 'cordis.patch.yml')
    const rootPatch = path.join(dir, 'cordis.patch.yml')
    if (fs.existsSync(desktopPatch)) {
      homeDir = dir
      patchPath = desktopPatch
      break
    }
    if (fs.existsSync(rootPatch)) {
      homeDir = dir
      patchPath = rootPatch
      break
    }
  }
  if (!homeDir || !patchPath) return []

  /** @type {Record<string, string>} */
  const refs = {}
  /** @type {Record<string, any>} */
  const records = {}
  const credPath = path.join(homeDir, '.credentials.yaml')
  if (fs.existsSync(credPath)) {
    try {
      const credDoc = yaml.load(fs.readFileSync(credPath, 'utf8'))
      if (credDoc && typeof credDoc === 'object') {
        if (credDoc.refs && typeof credDoc.refs === 'object') {
          for (const [k, v] of Object.entries(credDoc.refs)) {
            if (typeof v === 'string' && v.trim()) refs[k] = v.trim()
          }
        }
        if (credDoc.records && typeof credDoc.records === 'object') {
          Object.assign(records, credDoc.records)
        }
      }
    } catch {
      // Ignore malformed credentials file gracefully.
    }
  }

  let patchDoc
  try {
    patchDoc = yaml.load(fs.readFileSync(patchPath, 'utf8'))
  } catch {
    return []
  }
  const entries = Array.isArray(patchDoc) ? patchDoc : (patchDoc && typeof patchDoc === 'object' ? [patchDoc] : [])
  const piEntry = entries.find(
    item => item && typeof item === 'object' && (item.id === 'llm-pi-ai' || item.name === '@deepseek-ai/dsh-llm-pi-ai'),
  )
  const rawProviders = piEntry?.config?.providers
  if (!rawProviders || typeof rawProviders !== 'object') return []

  const providers = []
  for (const [id, profile] of Object.entries(rawProviders)) {
    if (!profile || typeof profile !== 'object') continue
    const baseUrl = String(profile.baseURL || profile.baseUrl || DEFAULT_BASE_URLS[id.toLowerCase()] || '').trim()
    if (!baseUrl) continue

    const keys = []
    if (profile.apiKey) keys.push(...resolveKeySpec(profile.apiKey, refs))
    if (profile.apiKeys) keys.push(...resolveKeySpec(profile.apiKeys, refs))
    if (typeof profile.apiKeyEnv === 'string' && profile.apiKeyEnv.trim()) {
      const envName = profile.apiKeyEnv.trim()
      if (refs[envName]) keys.push(...splitApiKeys(refs[envName]))
      if (process.env[envName]) keys.push(...splitApiKeys(process.env[envName]))
    }
    const recordKey = `llm-pi-ai/${id}`
    const rec = records[recordKey]
    if (rec && typeof rec === 'object' && rec.kind === 'api-key') {
      if (typeof rec.key === 'string') keys.push(...splitApiKeys(rec.key))
      if (rec.env && typeof rec.env === 'object') {
        for (const v of Object.values(rec.env)) {
          if (typeof v === 'string') keys.push(...splitApiKeys(v))
        }
      }
    }

    providers.push({
      id,
      name: typeof profile.displayName === 'string' && profile.displayName.trim() ? profile.displayName.trim() : id,
      protocol: normalizeProtocol(profile.api, id),
      baseUrl: baseUrl.replace(/\/+$/u, ''),
      apiKeys: splitApiKeys(keys),
      models: normalizeModels(profile.models),
      source: 'nqh',
      readOnly: true,
    })
  }
  return providers
}

/**
 * Fetch available models from a provider's `/models` endpoint (cache-bypassing, multi-key failover).
 * @param {{ baseUrl: string, protocol: string, apiKeys: string[] }} provider
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<Array<{ id: string, name: string, contextWindow: number }>>}
 */
async function fetchProviderModels(provider, fetchImpl = fetch) {
  const base = String(provider.baseUrl || '').trim().replace(/\/+$/u, '')
  if (!base) throw new Error('请先填写供应商 Base URL')
  const protocol = normalizeProtocol(provider.protocol)
  const keys = splitApiKeys(provider.apiKeys)
  const candidates = keys.length > 0 ? keys : ['']

  let modelsUrl
  if (protocol === 'anthropic-messages') {
    modelsUrl = /\/v1$/u.test(base) ? `${base}/models?limit=1000` : `${base}/v1/models?limit=1000`
  } else {
    modelsUrl = `${base}/models`
  }

  let lastError = null
  for (const apiKey of candidates) {
    const headers = {
      accept: 'application/json',
      'cache-control': 'no-cache',
    }
    if (protocol === 'anthropic-messages') {
      headers['anthropic-version'] = '2023-06-01'
      if (apiKey) headers['x-api-key'] = apiKey
    } else if (apiKey) {
      headers.authorization = `Bearer ${apiKey}`
    }

    try {
      const res = await fetchImpl(modelsUrl, { method: 'GET', headers, cache: 'no-store' })
      if (!res.ok) {
        const errText = await res.text().catch(() => '')
        lastError = new Error(`HTTP ${res.status}: ${errText.slice(0, 200) || res.statusText}`)
        continue
      }
      const json = await res.json()
      const rawList = Array.isArray(json?.data)
        ? json.data
        : Array.isArray(json?.models)
          ? json.models
          : Array.isArray(json)
            ? json
            : []
      const models = normalizeModels(rawList.map((item) => {
        if (typeof item === 'string') return { id: item, name: item }
        if (!item || typeof item !== 'object') return null
        const id = item.id || item.name
        return {
          id,
          name: item.display_name || item.displayName || item.name || id,
          contextWindow: item.contextWindow ?? item.context_window ?? item.context_length ?? item.limit?.context ?? 128000,
          maxTokens: item.maxOutputTokens ?? item.max_tokens ?? item.limit?.output,
        }
      }))
      if (models.length === 0) {
        throw new Error('接口返回成功，但模型列表为空')
      }
      return models
    } catch (error) {
      lastError = error
    }
  }
  throw lastError || new Error('拉取模型列表失败')
}

class ConfigStore {
  /**
   * @param {import('vscode').ExtensionContext} context
   */
  constructor(context) {
    this.context = context
  }

  /** @returns {Promise<Array<any>>} */
  async listProviders() {
    const customRaw = this.context.globalState.get(PROVIDERS_STATE_KEY, [])
    const custom = []
    const customIds = new Set()
    for (const item of Array.isArray(customRaw) ? customRaw : []) {
      if (!item || typeof item !== 'object' || !item.id) continue
      const secretRaw = await this.context.secrets.get(`${SECRET_PREFIX}${item.id}`)
      const apiKeys = splitApiKeys(secretRaw || '')
      customIds.add(item.id)
      custom.push({
        id: String(item.id),
        name: String(item.name || item.id),
        protocol: normalizeProtocol(item.protocol, item.id),
        baseUrl: String(item.baseUrl || '').replace(/\/+$/u, ''),
        apiKeys,
        models: normalizeModels(item.models),
        source: 'vscode',
        readOnly: false,
      })
    }

    const imported = loadNousQuestHomeProviders().filter(p => !customIds.has(p.id))
    return [...custom, ...imported]
  }

  /** @returns {Promise<Array<any>>} */
  async listProvidersForUi() {
    const all = await this.listProviders()
    return all.map(p => ({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      hasApiKey: p.apiKeys.length > 0,
      apiKeyCount: p.apiKeys.length,
      models: p.models,
      source: p.source,
      readOnly: p.readOnly,
    }))
  }

  /**
   * Save (create or update) a standalone VS Code provider.
   * @param {{ id?: string, name: string, protocol: string, baseUrl: string, apiKeysText?: string, keepExistingKeys?: boolean, models: any[] }} input
   */
  async saveProvider(input) {
    const name = String(input.name || '').trim()
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/u, '')
    if (!name) throw new Error('请填写供应商名称')
    if (!baseUrl) throw new Error('请填写 Base URL')
    const id = (input.id && String(input.id).trim()) || name.toLowerCase().replace(/[^a-z0-9_-]+/gu, '-').replace(/^-|-$/gu, '') || `provider-${Date.now()}`
    const protocol = normalizeProtocol(input.protocol, id)
    const models = normalizeModels(input.models)

    const existing = this.context.globalState.get(PROVIDERS_STATE_KEY, [])
    const nextList = Array.isArray(existing) ? existing.filter(p => p && p.id !== id) : []
    nextList.push({ id, name, protocol, baseUrl, models })
    await this.context.globalState.update(PROVIDERS_STATE_KEY, nextList)

    if (typeof input.apiKeysText === 'string' && input.apiKeysText.trim().length > 0) {
      const cleaned = splitApiKeys(input.apiKeysText).join('\n')
      await this.context.secrets.store(`${SECRET_PREFIX}${id}`, cleaned)
    } else if (!input.keepExistingKeys) {
      await this.context.secrets.delete(`${SECRET_PREFIX}${id}`)
    }
    return id
  }

  /** @param {string} id */
  async deleteProvider(id) {
    const existing = this.context.globalState.get(PROVIDERS_STATE_KEY, [])
    const nextList = Array.isArray(existing) ? existing.filter(p => p && p.id !== id) : []
    await this.context.globalState.update(PROVIDERS_STATE_KEY, nextList)
    await this.context.secrets.delete(`${SECRET_PREFIX}${id}`)
  }

  /** @returns {Promise<{ providerId: string, modelId: string } | null>} */
  async getSelection() {
    const providers = await this.listProviders()
    const saved = this.context.globalState.get(SELECTION_STATE_KEY, null)
    if (saved && saved.providerId && saved.modelId) {
      const found = providers.find(p => p.id === saved.providerId)
      if (found && (found.models.length === 0 || found.models.some(m => m.id === saved.modelId))) {
        return { providerId: saved.providerId, modelId: saved.modelId }
      }
    }
    for (const p of providers) {
      if (p.models.length > 0) {
        return { providerId: p.id, modelId: p.models[0].id }
      }
    }
    return null
  }

  /** @param {string} providerId @param {string} modelId */
  async setSelection(providerId, modelId) {
    await this.context.globalState.update(SELECTION_STATE_KEY, { providerId, modelId })
  }

  /** @returns {{ workMode: 'standard' | 'grill', ponytailActive: boolean, permissionMode: 'ask' | 'auto-edit' | 'full-auto' }} */
  getPrefs() {
    const saved = this.context.globalState.get(PREFS_STATE_KEY, null) || {}
    return {
      workMode: saved.workMode === 'grill' ? 'grill' : 'standard',
      ponytailActive: Boolean(saved.ponytailActive),
      permissionMode: saved.permissionMode === 'full-auto'
        ? 'full-auto'
        : saved.permissionMode === 'auto-edit'
          ? 'auto-edit'
          : 'ask',
    }
  }

  /** @param {Partial<{ workMode: string, ponytailActive: boolean, permissionMode: string }>} patch */
  async updatePrefs(patch) {
    const current = this.getPrefs()
    const next = { ...current, ...patch }
    await this.context.globalState.update(PREFS_STATE_KEY, next)
    return this.getPrefs()
  }
}

module.exports = {
  ConfigStore,
  splitApiKeys,
  normalizeProtocol,
  normalizeModels,
  loadNousQuestHomeProviders,
  fetchProviderModels,
}
