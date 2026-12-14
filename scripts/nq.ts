/**
 * Nous·Quest local launcher: start and stop the shipped app modes without
 * memorizing the underlying `dsh` invocations.
 *
 * Modes:
 * - `web` boots the composed NQ Web profile (`dsh web`) in the foreground, or
 *   detached with `--background` (PID + log under `.nq/`). `--build` runs the
 *   artifact build first. Every other flag forwards to `dsh web` verbatim.
 * - `headless` forwards its arguments to the one-shot `dsh nq-headless` task.
 * - `desktop` forwards to the packaged desktop start script.
 * - `stop [mode]` terminates a backgrounded mode through its PID file.
 * - `status` reports the recorded background processes.
 *
 * The launcher never edits user data: profiles, sessions, and memory stay under
 * `$DSH_HOME` (default `~/.dsh`). `.nq/` holds only this script's runtime state.
 *
 * @module scripts/nq
 */
import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pnpmInvocation } from './pnpm-invocation.ts'

/** App modes the launcher can start. */
export type NqMode = 'web' | 'headless' | 'desktop'

/** Launcher commands. */
export type NqCommand = 'start' | 'stop' | 'status'

/** Parsed launcher invocation. */
export interface NqInvocation {
  readonly command: NqCommand
  readonly mode: NqMode
  /** Run the artifact build before starting (web only). */
  readonly build: boolean
  /** Detach the started process and record its PID (web only). */
  readonly background: boolean
  /** Arguments forwarded to the underlying app after NQ flags are removed. */
  readonly rest: readonly string[]
}

/** Runtime state files for one backgrounded mode. */
export interface NqStatePaths {
  readonly dir: string
  readonly pidFile: string
  readonly logFile: string
}

const MODES: readonly NqMode[] = ['web', 'headless', 'desktop']
const DEFAULT_WEB_HOST = '127.0.0.1'
const DEFAULT_WEB_PORT = 3080

/**
 * Parse launcher arguments into a command, mode, NQ flags, and forwarded rest.
 *
 * `start` is implicit: `nq web …` means `nq start web …`. Only `--build` and
 * `--background` are consumed by the launcher; every other token (including
 * `--port`, `--host`, `--no-open`, and headless task words) forwards untouched.
 * @param argv - Arguments after the script name.
 * @returns The parsed invocation.
 * @throws When the command or mode is unknown, or a flag is used on a mode that
 * does not support it.
 */
export function parseNqArguments(argv: readonly string[]): NqInvocation {
  const tokens = [...argv]
  let command: NqCommand = 'start'
  const first = tokens[0]
  if (first === 'stop' || first === 'status' || first === 'start') {
    command = first
    tokens.shift()
  }
  const modeToken = tokens.shift()
  const mode: NqMode = modeToken === undefined ? 'web' : modeToken as NqMode
  if (!MODES.includes(mode)) {
    throw new Error(`nq: unknown mode ${JSON.stringify(modeToken)}; expected one of ${MODES.join(', ')}`)
  }
  if (command === 'stop' || command === 'status') {
    if (tokens.length > 0) throw new Error(`nq ${command}: unexpected arguments ${tokens.join(' ')}`)
    return { command, mode, build: false, background: false, rest: [] }
  }
  let build = false
  let background = false
  const rest: string[] = []
  for (const token of tokens) {
    if (token === '--build') build = true
    else if (token === '--background' || token === '-d') background = true
    else rest.push(token)
  }
  if (mode !== 'web' && (build || background)) {
    throw new Error('nq: --build and --background apply to the web mode only')
  }
  return { command, mode, build, background, rest }
}

/**
 * Resolve the runtime state directory and files for one mode.
 * @param root - Repository root.
 * @param mode - Backgrounded mode.
 * @returns The state directory, PID file, and log file paths.
 */
export function nqStatePaths(root: string, mode: NqMode): NqStatePaths {
  const dir = join(root, '.nq')
  return { dir, pidFile: join(dir, `${mode}.pid`), logFile: join(dir, `${mode}.log`) }
}

/**
 * Read a forwarded flag's value (`--port 8080` or `--port=8080`).
 * @param rest - Forwarded arguments.
 * @param flag - Flag name including the leading dashes.
 * @returns The value, or undefined when the flag is absent.
 */
export function forwardedFlag(rest: readonly string[], flag: string): string | undefined {
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (token === flag) return rest[index + 1]
    if (token !== undefined && token.startsWith(`${flag}=`)) return token.slice(flag.length + 1)
  }
  return undefined
}

/**
 * Compose the URL a started Web mode will serve on, for display only.
 * @param rest - Forwarded `dsh web` arguments.
 * @returns The best-effort local URL.
 */
export function webDisplayUrl(rest: readonly string[]): string {
  const host = forwardedFlag(rest, '--host') ?? DEFAULT_WEB_HOST
  const port = forwardedFlag(rest, '--port') ?? String(DEFAULT_WEB_PORT)
  const displayHost = host.includes(':') ? `[${host}]` : host
  return `http://${displayHost}:${port}`
}

/**
 * Resolve the shell-free invocation that boots a `dsh` profile from source.
 * @param root - Repository root.
 * @param profileArgs - Arguments after the launcher (profile name + app args).
 * @returns A command and argument array for `spawn`.
 */
export function dshInvocation(root: string, profileArgs: readonly string[]): { command: string; args: string[] } {
  return { command: process.execPath, args: ['--import', 'tsx/esm', join(root, 'apps/cli/src/bin.ts'), ...profileArgs] }
}

/**
 * Terminate a recorded background process and its children, cross-platform.
 * @param pid - Process id read from the PID file.
 * @returns True when a termination signal was delivered.
 */
export function stopProcess(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' })
      return true
    }
    // A detached spawn leads its own process group; negative pid signals the group.
    try {
      process.kill(-pid, 'SIGTERM')
    } catch (_noGroup) {
      process.kill(pid, 'SIGTERM')
    }
    return true
  } catch (_alreadyGone) {
    return false
  }
}

/** Repository root, resolved from this script's location. */
const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Print the launcher usage and exit. */
function usage(): never {
  console.log(`Nous·Quest local launcher

Usage: tsx scripts/nq.ts <command> [mode] [args...]

Commands:
  start web [--build] [--background] [dsh web args...]   boot the NQ Web UI (default)
  start headless [task...]                               one-shot nq-headless task
  start desktop [args...]                                packaged desktop app
  stop [web]                                             stop a backgrounded mode
  status                                                 show background processes

Examples:
  pnpm run nq:web                       start the Web UI in the foreground
  pnpm run nq:web:bg                    start it detached (log: .nq/web.log)
  pnpm run nq:stop                      stop the detached Web UI
  pnpm run nq:headless "列出当前目录"    run one headless task
`)
  process.exit(0)
}

/** Run one foreground child, forwarding signals and propagating its exit code. */
function runForeground(command: string, args: readonly string[]): Promise<number> {
  const child = spawn(command, args, { cwd: root, stdio: 'inherit', env: process.env })
  const forward = (signal: NodeJS.Signals): void => { child.kill(signal) }
  process.on('SIGINT', forward)
  process.on('SIGTERM', forward)
  return new Promise((resolveExit) => {
    child.on('exit', (code, signal) => {
      process.off('SIGINT', forward)
      process.off('SIGTERM', forward)
      resolveExit(code ?? (signal === 'SIGINT' ? 130 : 1))
    })
    child.on('error', (error) => {
      console.error(`nq: failed to start ${command}: ${error.message}`)
      resolveExit(1)
    })
  })
}

/** Start the Web mode, foreground or detached. */
async function startWeb(invocation: NqInvocation): Promise<number> {
  if (invocation.build) {
    const build = pnpmInvocation(['run', 'build:artifacts'])
    const code = await runForeground(build.command, build.args)
    if (code !== 0) return code
  }
  const { command, args } = dshInvocation(root, ['web', ...invocation.rest])
  if (!invocation.background) return runForeground(command, args)

  const state = nqStatePaths(root, 'web')
  if (existsSync(state.pidFile)) {
    const existing = Number(readFileSync(state.pidFile, 'utf8').trim())
    if (Number.isInteger(existing) && existing > 0) {
      try {
        process.kill(existing, 0)
        console.error(`nq: web already running (pid ${existing}); run 'pnpm run nq:stop' first`)
        return 1
      } catch (_notRunning) {
        // Stale PID file: the recorded process is gone, so replace it.
      }
    }
  }
  mkdirSync(state.dir, { recursive: true })
  const log = openSync(state.logFile, 'a')
  const child = spawn(command, args, { cwd: root, detached: true, stdio: ['ignore', log, log], env: process.env })
  closeSync(log)
  if (child.pid === undefined) {
    console.error('nq: failed to detach the web process')
    return 1
  }
  writeFileSync(state.pidFile, `${child.pid}\n`)
  child.unref()
  console.log(`Nous·Quest Web UI starting in the background (pid ${child.pid})`)
  console.log(`  URL: ${webDisplayUrl(invocation.rest)}`)
  console.log(`  Log: ${state.logFile}`)
  console.log('  Stop: pnpm run nq:stop')
  return 0
}

/** Stop a backgrounded mode through its PID file. */
function stopMode(mode: NqMode): number {
  const state = nqStatePaths(root, mode)
  if (!existsSync(state.pidFile)) {
    console.log(`nq: no recorded ${mode} process`)
    return 0
  }
  const pid = Number(readFileSync(state.pidFile, 'utf8').trim())
  const stopped = stopProcess(pid)
  rmSync(state.pidFile, { force: true })
  console.log(stopped ? `nq: stopped ${mode} (pid ${pid})` : `nq: ${mode} (pid ${pid}) was not running; cleared the PID file`)
  return 0
}

/** Report recorded background processes. */
function status(): number {
  for (const mode of MODES) {
    const state = nqStatePaths(root, mode)
    if (!existsSync(state.pidFile)) continue
    const pid = Number(readFileSync(state.pidFile, 'utf8').trim())
    let alive = false
    try {
      process.kill(pid, 0)
      alive = true
    } catch (_gone) {
      alive = false
    }
    console.log(`${mode}: pid ${pid} ${alive ? 'running' : 'stale'} (${state.logFile})`)
  }
  return 0
}

/** Launcher entry point. */
async function main(): Promise<void> {
  const argv = process.argv.slice(2)
  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') usage()
  let invocation: NqInvocation
  try {
    invocation = parseNqArguments(argv)
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  if (invocation.command === 'stop') process.exit(stopMode(invocation.mode))
  if (invocation.command === 'status') process.exit(status())
  if (invocation.mode === 'web') process.exit(await startWeb(invocation))
  if (invocation.mode === 'headless') {
    const { command, args } = dshInvocation(root, ['nq-headless', ...invocation.rest])
    process.exit(await runForeground(command, args))
  }
  const desktop = pnpmInvocation(['run', 'start:desktop'])
  process.exit(await runForeground(desktop.command, desktop.args))
}

if (import.meta.main) await main()
