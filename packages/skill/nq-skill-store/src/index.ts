/**
 * NQ skill store: search ClawHub, statically vet downloaded skill archives,
 * and install only after an explicit confirmation bound to the vetting
 * report. Installs land in the managed user skill root where the existing
 * skill-filesystem provider discovers them; the store never executes fetched
 * content.
 * @module @deepseek-ai/dsh-nq-skill-store
 */

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { isSkillName } from '@deepseek-ai/dsh-skill'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { TypertRemoteService, Remote } from '@deepseek-ai/dsh-typert-protocol'
import { ClawHubError, createClawHubClient, type ClawHubClient, type FetchLike } from './clawhub.ts'
import { contentDigest, InstallError, SkillInstaller, unzipArchive } from './installer.ts'
import { vetEntries, type ArchiveEntry } from './vetting.ts'
import type {
  InstalledSkill, SkillStoreDetailRequest, SkillStoreDetailResult, SkillStoreInstallRequest, SkillStoreInstallResult,
  SkillStoreListResult, SkillStorePrepareRequest, SkillStorePrepareResult, SkillStoreSearchRequest, SkillStoreSearchResult,
  SkillStoreUninstallRequest, SkillStoreUninstallResult, VettingReport,
} from './types.ts'

export type * from './types.ts'
export { ClawHubError, createClawHubClient } from './clawhub.ts'
export { contentDigest, InstallError, SkillInstaller, unzipArchive } from './installer.ts'
export { skillNameOf, vetEntries } from './vetting.ts'

/** Validated plugin configuration. */
export interface Config {
  /** ClawHub API base URL. */
  baseUrl?: string
  /** When false the store mounts inert: no tools, no Remote. */
  enabled?: boolean
  /** Maximum compressed archive size accepted for download. */
  maxArchiveBytes?: number
  /** Maximum file count inside one archive. */
  maxFiles?: number
  /** Maximum uncompressed bytes per archived file. */
  maxFileBytes?: number
  /** Per-request network timeout in milliseconds. */
  requestTimeoutMs?: number
  /** Managed skill root override; defaults to `<dshHome>/skills`. */
  installRoot?: string
  /** Fetch implementation override for offline tests. */
  fetchImpl?: FetchLike
}

/** Schemastery configuration schema. */
export const Config: z<Config> = z.object({
  baseUrl: z.string().default('https://clawhub.ai/api/v1'),
  enabled: z.boolean().default(true),
  maxArchiveBytes: z.number().step(1).min(1_024).max(64 * 1_024 * 1_024).default(5 * 1_024 * 1_024),
  maxFiles: z.number().step(1).min(1).max(2_000).default(200),
  maxFileBytes: z.number().step(1).min(1_024).max(16 * 1_024 * 1_024).default(1 * 1_024 * 1_024),
  requestTimeoutMs: z.number().step(1).min(1_000).max(120_000).default(15_000),
  installRoot: z.string(),
}).default({})

/** How long a prepared report stays installable. */
const PENDING_TTL_MS = 10 * 60_000
/** Upper bound on retained pending reports. */
const MAX_PENDING = 16

interface PendingReport {
  readonly slug: string
  readonly version: string | null
  readonly entries: readonly ArchiveEntry[]
  readonly report: VettingReport
  readonly createdAt: number
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** NQ skill-store capability; lifecycle-owned by this plugin. */
    nqSkillStore: SkillStoreCapability
  }
}

/** Render a vetting report as bounded plain text for tool results. */
export function renderReport(report: VettingReport): string {
  const lines = [
    `Vetting verdict: ${report.verdict} (${String(report.files.length)} files, ${String(report.totalBytes)} bytes uncompressed).`,
  ]
  for (const finding of report.findings.slice(0, 20)) {
    lines.push(`- [${finding.severity}] ${finding.code}${finding.path === undefined ? '' : ` in ${finding.path}`}: ${finding.detail}`)
  }
  if (report.findings.length > 20) lines.push(`- … ${String(report.findings.length - 20)} more finding(s) omitted.`)
  if (report.findings.length === 0) lines.push('- No red flags found by the static scan.')
  return lines.join('\n')
}

/** Store capability shared by the model tools and the Host Remote. */
export class SkillStoreCapability {
  private readonly client: ClawHubClient
  private readonly installer: SkillInstaller
  private readonly limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number }
  private readonly pending = new Map<string, PendingReport>()

  /**
   * @param client - bounded read-only registry client.
   * @param installer - managed-root installer.
   * @param limits - decompression caps.
   */
  constructor(client: ClawHubClient, installer: SkillInstaller, limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number }) {
    this.client = client
    this.installer = installer
    this.limits = limits
  }

  /**
   * Search the registry.
   * @param request - query and limit.
   * @returns hits with source and fetch time.
   */
  async search(request: SkillStoreSearchRequest): Promise<SkillStoreSearchResult> {
    const limit = request.limit === undefined ? 8 : Math.max(1, Math.min(20, Math.trunc(request.limit)))
    const items = await this.client.search(request.query ?? '', limit)
    return { items, source: this.client.baseUrl, fetchedAt: Date.now() }
  }

  /**
   * Read one registry detail.
   * @param request - registry slug.
   * @returns detail with source and fetch time.
   */
  async detail(request: SkillStoreDetailRequest): Promise<SkillStoreDetailResult> {
    this.assertSlug(request.slug)
    const skill = await this.client.detail(request.slug)
    return { skill, source: this.client.baseUrl, fetchedAt: Date.now() }
  }

  /**
   * Download and statically vet one skill without installing it.
   * @param request - slug and optional version label.
   * @returns the report plus the content-bound install token, or a typed failure.
   */
  async prepare(request: SkillStorePrepareRequest): Promise<SkillStorePrepareResult> {
    const fetchedAt = Date.now()
    const base = { slug: request.slug, version: request.version ?? null, source: this.client.baseUrl, fetchedAt }
    try {
      this.assertSlug(request.slug)
    } catch {
      return { ok: false, code: 'invalid-archive', ...base }
    }
    let bytes: Uint8Array
    try {
      bytes = await this.client.download(request.slug)
    } catch (error: unknown) {
      if (error instanceof ClawHubError) return { ok: false, code: error.code, ...base }
      return { ok: false, code: 'network', ...base }
    }
    let entries: ArchiveEntry[]
    try {
      entries = unzipArchive(bytes, this.limits)
    } catch (error: unknown) {
      if (error instanceof InstallError) return { ok: false, code: error.code === 'too-large' ? 'too-large' : 'invalid-archive', ...base }
      return { ok: false, code: 'invalid-archive', ...base }
    }
    const report = vetEntries(entries, bytes.length)
    const version = request.version ?? null
    const token = createHash('sha256')
      .update(request.slug).update('\0')
      .update(version ?? '').update('\0')
      .update(contentDigest(entries))
      .digest('hex')
    this.pending.set(token, { slug: request.slug, version, entries, report, createdAt: fetchedAt })
    this.evictPending(fetchedAt)
    return { ok: true, report, reportToken: token, ...base }
  }

  /**
   * Install a prepared skill after explicit confirmation.
   * @param request - slug and the token from the matching prepare call.
   * @returns the installed record, or a typed failure that wrote nothing.
   */
  async install(request: SkillStoreInstallRequest): Promise<SkillStoreInstallResult> {
    this.evictPending(Date.now())
    const pending = this.pending.get(request.reportToken)
    if (pending === undefined || pending.slug !== request.slug) return { ok: false, code: 'token-mismatch' }
    if (pending.report.verdict === 'danger') return { ok: false, code: 'vetting-danger' }
    const record: InstalledSkill = {
      slug: pending.slug,
      version: pending.version,
      installedAt: Date.now(),
      files: pending.entries.length,
      totalBytes: pending.report.totalBytes,
      verdict: pending.report.verdict,
    }
    try {
      await this.installer.install(pending.slug, pending.entries, record)
    } catch (error: unknown) {
      if (error instanceof InstallError) return { ok: false, code: error.code === 'too-large' ? 'invalid-archive' : error.code }
      return { ok: false, code: 'io-error' }
    }
    this.pending.delete(request.reportToken)
    return { ok: true, skill: record }
  }

  /**
   * List store-managed skills.
   * @returns installed records and the managed root.
   */
  async list(): Promise<SkillStoreListResult> {
    return { skills: await this.installer.list(), root: this.installer.installRoot }
  }

  /**
   * Remove one store-managed skill.
   * @param request - registry slug recorded at install time.
   * @returns whether a managed skill was removed.
   */
  async uninstall(request: SkillStoreUninstallRequest): Promise<SkillStoreUninstallResult> {
    return { removed: await this.installer.uninstall(request.slug) }
  }

  private assertSlug(slug: string): void {
    if (!isSkillName(slug)) throw new Error(`nq-skill-store: invalid skill slug ${JSON.stringify(slug)}`)
  }

  private evictPending(now: number): void {
    for (const [token, pending] of this.pending) {
      if (now - pending.createdAt > PENDING_TTL_MS) this.pending.delete(token)
    }
    while (this.pending.size > MAX_PENDING) {
      const oldest = this.pending.keys().next().value
      if (oldest === undefined) break
      this.pending.delete(oldest)
    }
  }
}

/**
 * Host Remote through which the skill store panel searches, vets, confirms,
 * and manages installed skills. Every call acts on the deployment's own
 * managed root; the browser never supplies a filesystem path.
 */
export class NqSkillStoreRemoteService extends TypertRemoteService {
  static inject = ['nqSkillStore']

  /**
   * @param ctx - Host context carrying the live store capability.
   */
  constructor(ctx: Context) {
    super(ctx, 'nqSkillStoreRemote', { namespace: 'nqSkillStore' })
  }

  /**
   * Search the registry from the panel.
   * @param request - query and limit.
   * @returns hits with provenance.
   */
  @Remote('search')
  async search(request: SkillStoreSearchRequest): Promise<SkillStoreSearchResult> {
    return this.ctx.nqSkillStore.search(request)
  }

  /**
   * Read one registry detail from the panel.
   * @param request - registry slug.
   * @returns detail with provenance.
   */
  @Remote('detail')
  async detail(request: SkillStoreDetailRequest): Promise<SkillStoreDetailResult> {
    return this.ctx.nqSkillStore.detail(request)
  }

  /**
   * Download and vet one skill from the panel without installing.
   * @param request - slug and optional version label.
   * @returns the vetting report and install token, or a typed failure.
   */
  @Remote('prepare')
  async prepare(request: SkillStorePrepareRequest): Promise<SkillStorePrepareResult> {
    return this.ctx.nqSkillStore.prepare(request)
  }

  /**
   * Install a prepared skill after the panel user confirmed the report.
   * @param request - slug and matching report token.
   * @returns the installed record, or a typed failure.
   */
  /** Wire name avoids the gateway namespace service's own `install` member. */
  @Remote('place')
  async placeSkill(request: SkillStoreInstallRequest): Promise<SkillStoreInstallResult> {
    return this.ctx.nqSkillStore.install(request)
  }

  /**
   * List store-managed skills.
   * @returns installed records and the managed root.
   */
  @Remote('list')
  async list(): Promise<SkillStoreListResult> {
    return this.ctx.nqSkillStore.list()
  }

  /**
   * Remove one store-managed skill.
   * @param request - registry slug.
   * @returns whether a managed skill was removed.
   */
  /** Wire name avoids the gateway namespace service's own `remove` member. */
  @Remote('drop')
  async dropSkill(request: SkillStoreUninstallRequest): Promise<SkillStoreUninstallResult> {
    return this.ctx.nqSkillStore.uninstall(request)
  }
}

/** Plugin identity consumed by the Cordis loader. */
export const name = 'nq-skill-store'
/** Required shared-instance services. */
export const inject = ['tools']

/**
 * Mount the skill store. The fixed two-tool set registers once at mount and
 * never varies with session state, keeping request prefixes cache-stable.
 * @param ctx - host context providing the tool runtime.
 * @param config - optional store policy.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const resolved = Config(config) as Required<Omit<Config, 'installRoot' | 'fetchImpl'>> & Pick<Config, 'installRoot'>
  if (!resolved.enabled) return
  const fetchImpl = config.fetchImpl
  const dshHome = resolveDshHome()
  const root = resolved.installRoot ?? join(dshHome, 'skills')
  const client = createClawHubClient({
    baseUrl: resolved.baseUrl,
    timeoutMs: resolved.requestTimeoutMs,
    maxArchiveBytes: resolved.maxArchiveBytes,
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
  })
  const installer = new SkillInstaller(root, join(dshHome, 'skill-store', 'installed.json'))
  const store = new SkillStoreCapability(client, installer, {
    maxFiles: resolved.maxFiles,
    maxFileBytes: resolved.maxFileBytes,
    maxTotalBytes: resolved.maxArchiveBytes * 4,
  })
  ctx.effect(() => ctx.reflect.provide('nqSkillStore', store), 'nq-skill-store: capability service')
  ctx.plugin(NqSkillStoreRemoteService)

  ctx.tools.register(defineTool({
    name: 'skill_store_search',
    description:
      'Search the ClawHub skill registry for reusable agent skills. Returns slugs, summaries, versions, and popularity stats with the registry source and fetch time. '
      + 'Use skill_store_install to vet and install a chosen slug; installation always requires a separate confirmation step.',
    parameters: {
      query: { type: 'string', description: 'Free-text registry query; omit to list popular skills.' },
      limit: { type: 'integer', description: 'Maximum hits, 1 through 20; defaults to 8.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          items: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                slug: { type: 'string', required: true },
                displayName: { type: 'string', required: true },
                summary: { type: 'string', required: true },
                latestVersion: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
                downloads: { type: 'integer', required: true },
                installs: { type: 'integer', required: true },
                stars: { type: 'integer', required: true },
              },
            },
          },
          source: { type: 'string', required: true },
          fetchedAt: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.items.length === 0
          ? `No ClawHub skills matched (source: ${value.source}).`
          : `ClawHub hits (source: ${value.source}):\n${value.items.map(item => `- ${item.slug} (${item.latestVersion ?? 'unversioned'}): ${item.summary} [installs ${String(item.installs)}, stars ${String(item.stars)}]`).join('\n')}`,
      }],
    },
    async execute(args) {
      const result = await store.search(args)
      return {
        items: result.items.map(item => ({
          slug: item.slug,
          displayName: item.displayName,
          summary: item.summary,
          latestVersion: item.latestVersion,
          downloads: item.downloads,
          installs: item.installs,
          stars: item.stars,
        })),
        source: result.source,
        fetchedAt: result.fetchedAt,
      }
    },
    presentCall: args => ({
      card: 'generic',
      title: 'Search skill store',
      kind: 'other',
      rawInput: { query: args.query ?? '', ...(args.limit === undefined ? {} : { limit: args.limit }) },
    }),
  }))

  ctx.tools.register(defineTool({
    name: 'skill_store_install',
    description:
      'Vet and install one ClawHub skill into the managed skill root. Two phases: first call with confirm omitted downloads the archive, runs a static security scan, and returns a vetting report plus reportToken without installing. '
      + 'Show the report to the user; only after the user agrees, call again with confirm: true and the same reportToken. Archives with a danger verdict are refused. Downloaded content is never executed by the store.',
    parameters: {
      slug: { type: 'string', required: true, description: 'Registry slug from skill_store_search.' },
      confirm: { type: 'boolean', description: 'Omit or false to vet only; true installs the prepared archive after user approval.' },
      reportToken: { type: 'string', description: 'Token returned by the vetting call; required when confirm is true.' },
      version: { type: 'string', description: 'Optional version label recorded for pinning; the registry serves the latest archive.' },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          installed: { type: 'boolean', required: true },
          slug: { type: 'string', required: true },
          code: { type: 'string' },
          reportToken: { type: 'string' },
          verdict: { type: 'string', enum: ['clean', 'caution', 'danger'] },
          version: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          findings: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                severity: { type: 'string', enum: ['info', 'caution', 'danger'], required: true },
                code: { type: 'string', required: true },
                path: { type: 'string' },
                detail: { type: 'string', required: true },
              },
            },
          },
          skill: {
            type: 'object', additionalProperties: false,
            properties: {
              slug: { type: 'string', required: true },
              version: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
              installedAt: { type: 'integer', required: true },
              files: { type: 'integer', required: true },
              totalBytes: { type: 'integer', required: true },
              verdict: { type: 'string', enum: ['clean', 'caution'], required: true },
            },
          },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.installed
          ? `Installed skill "${value.slug}" into the managed skill root; it is discoverable in the next session.`
          : value.code !== undefined
            ? `Skill store refused (${value.code}); nothing was installed.`
            : `Vetting report for "${value.slug}" (${value.verdict ?? 'unknown'}):\n${(value.findings ?? []).map(finding => `- [${finding.severity}] ${finding.code}${finding.path === undefined ? '' : ` in ${finding.path}`}: ${finding.detail}`).join('\n') || '- No red flags found by the static scan.'}\nConfirm with the user, then call again with confirm: true and reportToken ${value.reportToken ?? ''}.`,
      }],
    },
    async execute(args) {
      if (args.confirm !== true) {
        const prepared = await store.prepare({ slug: args.slug, ...(args.version === undefined ? {} : { version: args.version }) })
        if (!prepared.ok || prepared.report === undefined) {
          return { installed: false, slug: args.slug, ...(prepared.code === undefined ? {} : { code: prepared.code }) }
        }
        return {
          installed: false,
          slug: args.slug,
          reportToken: prepared.reportToken ?? '',
          verdict: prepared.report.verdict,
          version: prepared.version,
          findings: prepared.report.findings.map(finding => ({
            severity: finding.severity,
            code: finding.code,
            ...(finding.path === undefined ? {} : { path: finding.path }),
            detail: finding.detail,
          })),
        }
      }
      if (args.reportToken === undefined || args.reportToken === '') {
        throw new Error('skill_store_install: confirm requires the reportToken from the vetting call')
      }
      const result = await store.install({ slug: args.slug, reportToken: args.reportToken })
      if (!result.ok || result.skill === undefined) {
        return { installed: false, slug: args.slug, ...(result.code === undefined ? {} : { code: result.code }) }
      }
      return { installed: true, slug: args.slug, skill: result.skill }
    },
    presentCall: args => ({
      card: 'generic',
      title: args.confirm === true ? 'Install skill' : 'Vet skill',
      kind: 'other',
      rawInput: { slug: args.slug, confirm: args.confirm === true },
    }),
  }))
}
