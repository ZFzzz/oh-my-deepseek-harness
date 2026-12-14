/**
 * The Nous·Quest launcher contract: argument parsing, state paths, forwarded
 * flag reading, display URL composition, and the source-plane dsh invocation.
 */
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  dshInvocation,
  forwardedFlag,
  nqStatePaths,
  parseNqArguments,
  stopProcess,
  webDisplayUrl,
} from './nq.ts'

describe('parseNqArguments', () => {
  it('defaults to starting the web mode', () => {
    expect(parseNqArguments([])).toEqual({ command: 'start', mode: 'web', build: false, background: false, rest: [] })
  })

  it('treats a bare mode as an implicit start', () => {
    expect(parseNqArguments(['web', '--port', '8080'])).toEqual({
      command: 'start', mode: 'web', build: false, background: false, rest: ['--port', '8080'],
    })
  })

  it('consumes only --build and --background, forwarding the rest', () => {
    const parsed = parseNqArguments(['start', 'web', '--build', '--background', '--no-open', '--port', '9000'])
    expect(parsed.build).toBe(true)
    expect(parsed.background).toBe(true)
    expect(parsed.rest).toEqual(['--no-open', '--port', '9000'])
  })

  it('accepts -d as the background shorthand', () => {
    expect(parseNqArguments(['web', '-d']).background).toBe(true)
  })

  it('forwards headless task words untouched', () => {
    expect(parseNqArguments(['headless', '列出', '当前目录']).rest).toEqual(['列出', '当前目录'])
  })

  it('parses stop and status without forwarded arguments', () => {
    expect(parseNqArguments(['stop'])).toEqual({ command: 'stop', mode: 'web', build: false, background: false, rest: [] })
    expect(parseNqArguments(['status']).command).toBe('status')
  })

  it('rejects an unknown mode', () => {
    expect(() => parseNqArguments(['tui'])).toThrow(/unknown mode/)
  })

  it('rejects web-only flags on other modes', () => {
    expect(() => parseNqArguments(['headless', '--background'])).toThrow(/web mode only/)
  })

  it('rejects trailing arguments on stop', () => {
    expect(() => parseNqArguments(['stop', 'web', 'extra'])).toThrow(/unexpected arguments/)
  })
})

describe('nqStatePaths', () => {
  it('places PID and log files under .nq per mode', () => {
    const paths = nqStatePaths('/repo', 'web')
    expect(paths.dir).toBe(join('/repo', '.nq'))
    expect(paths.pidFile).toBe(join('/repo', '.nq', 'web.pid'))
    expect(paths.logFile).toBe(join('/repo', '.nq', 'web.log'))
  })
})

describe('forwardedFlag and webDisplayUrl', () => {
  it('reads space and equals forms', () => {
    expect(forwardedFlag(['--port', '8080'], '--port')).toBe('8080')
    expect(forwardedFlag(['--port=8080'], '--port')).toBe('8080')
    expect(forwardedFlag(['--no-open'], '--port')).toBeUndefined()
  })

  it('defaults to the composed local address', () => {
    expect(webDisplayUrl([])).toBe('http://127.0.0.1:3080')
  })

  it('honors forwarded host and port, bracketing IPv6', () => {
    expect(webDisplayUrl(['--host', '10.0.0.7', '--port', '9000'])).toBe('http://10.0.0.7:9000')
    expect(webDisplayUrl(['--host', '::1'])).toBe('http://[::1]:3080')
  })
})

describe('dshInvocation', () => {
  it('boots the CLI from source through tsx', () => {
    const { command, args } = dshInvocation('/repo', ['web', '--no-open'])
    expect(command).toBe(process.execPath)
    expect(args).toEqual(['--import', 'tsx/esm', join('/repo', 'apps/cli/src/bin.ts'), 'web', '--no-open'])
  })
})

describe('stopProcess', () => {
  it('refuses non-positive or non-integer pids', () => {
    expect(stopProcess(0)).toBe(false)
    expect(stopProcess(-1)).toBe(false)
    expect(stopProcess(1.5)).toBe(false)
  })
})
