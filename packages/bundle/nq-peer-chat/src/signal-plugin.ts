/** Cordis entry for an independently deployed signaling listener. */
import { readFile } from 'node:fs/promises'
import { isIP } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { startSignalServer } from './signal/index.ts'

/** Signaling listener scope and certificate paths. */
export interface Config {
  /** Concrete address of a local network interface. */
  host: string
  /** Local port. Zero requests an ephemeral test port. */
  port: number
  /** Exact browser origins allowed to open the WebSocket. */
  allowedOrigins: string[]
  /** CIDR ranges of allowed socket addresses. */
  allowedNetworks?: string[]
  /** Fingerprints admitted to this signaling listener. */
  allowedPeerIds?: string[]
  /** PEM certificate chain. */
  certFile?: string
  /** PEM private key corresponding to the certificate. */
  keyFile?: string
}

/** Signaling listener configuration. */
export const Config = z.object({
  host: z.string().default('127.0.0.1'),
  port: z.number().default(8783),
  allowedOrigins: z.array(z.string()).default(['dsh-app://app']),
  allowedNetworks: z.union([z.array(z.string()), z.const(undefined)]),
  allowedPeerIds: z.union([z.array(z.string()), z.const(undefined)]),
  certFile: z.string(),
  keyFile: z.string(),
})

/** Start a separate listener and release it when the profile unloads.
 * @param ctx - Owning profile context.
 * @param config - Signaling listener settings.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const { host, port, allowedOrigins, allowedNetworks, allowedPeerIds, certFile, keyFile } = config
  const ipVersion = isIP(host)
  const address = ipVersion === 6 ? URL.parse(`http://[${host}]`)?.hostname : host
  if (ipVersion === 0 || address === undefined || address === '0.0.0.0' || address === '[::]' || address.startsWith('[::ffff:')) {
    throw new Error('Peer chat signaling requires a concrete interface IP address')
  }
  if (Boolean(certFile) !== Boolean(keyFile)) throw new Error('Configure both peer chat TLS files')
  const tls = certFile && keyFile
    ? { cert: await readFile(certFile), key: await readFile(keyFile) }
    : undefined
  const server = await startSignalServer({ host, port, allowedOrigins, ...(tls ? { tls } : {}),
    ...(allowedNetworks === undefined ? {} : { allowedNetworks }),
    ...(allowedPeerIds === undefined ? {} : { allowedPeerIds }),
  })
  ctx.effect(() => () => { void server.close() })
}
