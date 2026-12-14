import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'
import { desktopRuntimeFileExclusion } from '../scripts/runtime-file-policy.ts'
import { verifyDesktopRuntime, writeDesktopRuntime } from '../src/runtime-tree.ts'
import { runtimeFixture } from './runtime-fixture.ts'

const windows = { platform: 'win32' as const, arch: 'x64' }

it('omits development artifacts while preserving executable modules, assets and license files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-file-policy-'))
  const source = join(root, 'source')
  const output = join(root, 'output')
  const removed = [
    'example/empty/.gitkeep',
    'example/index.d.ts', 'example/index.d.mts', 'example/index.d.cts',
    'example/index.js.map', 'example/index.mjs.map', 'example/index.cjs.map',
    'example/style.css.map', 'example/index.d.ts.map', 'example/index.d.mts.map',
    'example/index.d.cts.map', 'example/tsconfig.tsbuildinfo',
    'fs-ext/build/Release/obj/fs_ext/native.obj', 'fs-ext/build/Release/fs_ext.pdb',
    'fs-ext/build/Release/fs_ext.lib', 'fs-ext/build/Release/fs_ext.exp',
    'fs-ext/build/Release/fs_ext.iobj', 'fs-ext/build/Release/fs_ext.ipdb',
    'fs-ext/build/binding.sln', 'fs-ext/build/config.gypi',
    'fs-ext/build/fs_ext.vcxproj', 'fs-ext/build/fs_ext.vcxproj.filters',
    'node-pty/prebuilds/win32-arm64/conpty.node',
    'node-pty/prebuilds/linux-x64/pty.node', 'node-pty/prebuilds/darwin-x64/pty.node',
    'node-pty/prebuilds/win32-x64/conpty.pdb',
    '@koromix/koffi-win32-x64/win32_x64/koffi.lib',
    '@mixmark-io/domino/test/entities.html',
    '@mixmark-io/domino/.yarn/plugins/@yarnpkg/plugin-version.cjs',
    '@mixmark-io/domino/.yarn/versions/release.yml',
    'zod/src/index.ts', 'zod/src/v4/core/index.ts',
    'openai/src/index.ts', '@anthropic-ai/sdk/src/index.ts',
    'node-pty/third_party/conpty/win10-x64/OpenConsole.exe',
    'pdfjs-dist/legacy/web/pdf_viewer.mjs',
    'pdfjs-dist/legacy/build/pdf.min.mjs', 'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
    'pdfjs-dist/legacy/build/pdf.sandbox.mjs', 'pdfjs-dist/legacy/build/pdf.sandbox.min.mjs',
    'pdfjs-dist/build/pdf.mjs', 'pdfjs-dist/build/pdf.worker.mjs', 'pdfjs-dist/web/pdf_viewer.mjs',
    'dsh-boot-animation/lib/client.js.bak-20261115',
    '@electron-internal/extract-zip/index.darwin-universal.node',
    '@electron-internal/extract-zip/index.linux-x64-gnu.node',
    '@electron-internal/extract-zip/index.linux-x64-musl.node',
    '@electron-internal/extract-zip/index.win32-arm64-msvc.node',
    'tailwindcss/peers/index.js', 'tailwindcss/src/index.js',
    'koffi/src/koffi/src/ffi.cc', 'koffi/src/koffi/src/trampolines.cjs', 'koffi/src/koffi/src/abi/x64sysv.cc',
    'fontkit/src/DFont.js', 'minisearch/src/MiniSearch.ts', 'sharp/src/common.cc',
    'exceljs/dist/exceljs.js', 'exceljs/dist/exceljs.min.js',
    'xlsx/dist/xlsx.full.min.js', 'xlsx/dist/xlsx.zahl.js',
    '@google/genai/dist/web/index.mjs', '@google/genai/dist/index.mjs', '@google/genai/dist/index.cjs',
    '@deepseek-ai/libreoffice-kit-wasm/assets/soffice.data',
    '@deepseek-ai/libreoffice-kit-darwin-arm64/bin/libreoffice-kit',
    'agent-desktop/bin/agent-desktop-darwin-arm64',
    'agent-desktop/bin/agent-desktop-linux-x64',
    'agent-desktop/bin/agent-desktop-win32-arm64.exe',
    '@napi-rs/canvas/index.js',
    '@napi-rs/canvas-win32-x64-msvc/skia.win32-x64-msvc.node',
    'playwright-core/lib/vite/traceViewer/index.html',
    'playwright/lib/transform/babelBundle.js',
    'playwright/lib/runner/index.js',
    'openai/CHANGELOG.md',
    'undici/docs/docs/api/Client.md',
    '.modules.yaml', '.pnpm-workspace-state-v1.json', '.bin/tool', '.pnpm/cache',
  ]
  const retained = [
    'example/index.js', 'example/index.cjs', 'example/index.mjs', 'example/worker.js',
    'example/source.ts', 'example/src/entry.ts', 'example/test/runtime-fixture.json',
    'example/locale.json', 'example/data.map', 'example/module.wasm',
    'example/package.json', 'example/LICENSE', 'example/NOTICE', 'example/README.md',
    'example/native.lib', 'example/native.obj', 'example/symbols.pdb',
    'fs-ext/build/Release/fs_ext.node', 'fs-ext/build/Release/runtime.dll',
    'node-pty/prebuilds/win32-x64/conpty.node',
    'node-pty/prebuilds/win32-x64/conpty_console_list.node',
    'node-pty/prebuilds/win32-x64/conpty/conpty.dll',
    'node-pty/prebuilds/win32-x64/conpty/OpenConsole.exe',
    '@koromix/koffi-win32-x64/win32_x64/koffi.node',
    'zod/index.js', 'zod/v4/index.js', 'zod/package.json',
    'openai/index.mjs', '@anthropic-ai/sdk/index.mjs',
    'pdfjs-dist/legacy/build/pdf.mjs', 'pdfjs-dist/legacy/build/pdf.worker.mjs',
    'pdfjs-dist/legacy/image_decoders/jpeg_decoder.mjs',
    'pdfjs-dist/cmaps/UniJIS-UTF16-H.bcmap', 'pdfjs-dist/wasm/openjpeg.wasm',
    'pdfjs-dist/standard_fonts/FoxitSans.pfb', 'pdfjs-dist/LICENSE',
    'dsh-boot-animation/lib/client.js', 'dsh-boot-animation/lib/host/index.js',
    'dsh-pet/assets/webm/睡觉-循环.webm', 'dsh-pet/assets/config.jsonc',
    'dsh-pet/assets/pet/lulu-config.json', 'dsh-pet/assets/pet/lumei-animation/待机呼吸.webm',
    'dsh-boot-animation/lib/clips.data.js', 'dsh-boot-animation/lib/clips.meta.js',
    '@deepseek-ai/dsh-agent-preset/skills/diagram-design/SKILL.md',
    '@deepseek-ai/dsh-agent-preset/skills/private-code-review/SKILL.md',
    '@deepseek-ai/dsh-agent-preset/skills/private-code-review/references/common.md',
    '@deepseek-ai/dsh-agent-preset/skills/private-code-review/scripts/render_report.py',
    'dsh-boot-animation/LICENSE', 'example/lib/client.js.bak-20261115',
    '@electron-internal/extract-zip/index.win32-x64-msvc.node',
    '@electron-internal/extract-zip/binding.js', '@electron-internal/extract-zip/index.js',
    'tailwindcss/lib/index.js', 'tailwindcss/stubs/config.full.js', 'tailwindcss/resolveConfig.js',
    'koffi/src/koffi/index.js', 'koffi/index.js', 'koffi/src/koffi/src/static.cjs', 'koffi/src/koffi/src/static.js',
    'fontkit/dist/main.cjs', 'minisearch/dist/es/index.js', 'sharp/lib/index.js',
    'exceljs/excel.js', 'exceljs/lib/exceljs.nodejs.js',
    'xlsx/xlsx.js', 'xlsx/xlsx.mjs', 'xlsx/dist/cpexcel.js', 'xlsx/dist/cpexcel.full.mjs', 'xlsx/dist/LICENSE',
    '@google/genai/dist/node/index.mjs', '@google/genai/dist/node/index.cjs',
    '@google/genai/dist/tokenizer/node.mjs', '@google/genai/dist/vertex_internal/index.js',
    '@mixmark-io/domino/lib/HTMLParser.js', '@mixmark-io/domino/lib/EntityParser.js',
    '@mixmark-io/domino/LICENSE', '@mixmark-io/domino/package.json',
    'example/.yarn/runtime.cjs', '@mixmark-io/domino/.yarn-data.json',
    '@img/sharp-win32-x64/lib/libvips-42.dll',
    '@deepseek-ai/libreoffice-kit-win32-x64/bin/libreoffice-kit.exe',
    '@deepseek-ai/libreoffice-kit-win32-x64/sources/core-source.json',
    '@deepseek-ai/libreoffice-kit-win32-x64/licenses/MPL-2.0.txt',
    'agent-desktop/bin/agent-desktop-win32-x64.exe',
    'agent-desktop/bin/agent-desktop-win32-x64.exe.sha256',
    'playwright-core/lib/coreBundle.js',
    'playwright-core/lib/utilsBundle.js',
    '@deepseek-ai/dsh-agent-preset/skills/private-code-review/CHANGELOG.md',
  ]
  try {
    const runtime = runtimeFixture(source)
    const modules = join(source, 'node_modules')
    for (const path of [...removed, ...retained]) {
      mkdirSync(join(modules, path, '..'), { recursive: true })
      writeFileSync(join(modules, path), `payload:${path}`)
    }
    cpSync(modules, join(output, 'node_modules'), {
      recursive: true, dereference: true,
      filter: path => desktopRuntimeFileExclusion(relative(modules, path), windows, 'win32-x64') === undefined,
    })
    for (const path of removed) expect(existsSync(join(output, 'node_modules', path)), path).toBe(false)
    for (const path of retained) expect(readFileSync(join(output, 'node_modules', path), 'utf8'), path).toBe(`payload:${path}`)
    const sealed = writeDesktopRuntime(output, runtime.release, runtime.sharedPackages.map(entry => entry.name))
    expect(await verifyDesktopRuntime(output, runtime.release.version)).toEqual(sealed)
    expect(readFileSync(join(modules, removed[0]!), 'utf8')).toBe(`payload:${removed[0]}`)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('applies package-specific rules inside scoped and nested dependency containers', () => {
  expect(desktopRuntimeFileExclusion('outer/node_modules/@mixmark-io/domino/test/data.html', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/@mixmark-io/domino/.yarn/plugin.cjs', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('@mixmark-io/domino/.yarn', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer\\node_modules\\node-pty\\prebuilds\\win32-arm64\\conpty.node', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/zod/src/index.ts', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/dsh-pet/node_modules/openai/src/index.ts', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/dsh-pet/node_modules/@anthropic-ai/sdk/src/index.ts', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/zod/index.js', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/other/src/index.ts', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/xlsx/dist/cpexcel.js', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/xlsx/dist/xlsx.full.min.js', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/unrelated/test/data.html', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/fs-ext/build/Release/fs_ext.lib', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/pdfjs-dist/build/pdf.mjs', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/pdfjs-dist/web/pdf_viewer.mjs', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/pdfjs-dist/legacy/build/pdf.mjs', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/tailwindcss/peers/index.js', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/tailwindcss/lib/index.js', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/koffi/src/koffi/index.js', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/koffi/src/koffi/src/ffi.cc', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/koffi/src/koffi/src/static.cjs', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer\\node_modules\\koffi\\src\\koffi\\src\\static.js', windows, 'win32-x64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/fontkit/src/DFont.js', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/minisearch/src/MiniSearch.ts', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/sharp/src/common.cc', windows, 'win32-x64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('outer/node_modules/sharp/lib/index.js', windows, 'win32-x64')).toBeUndefined()
})

// The napi-rs loader in binding.js may require exactly these candidates per platform.
it.each([
  ['darwin', 'arm64'], ['darwin', 'x64'],
  ['win32', 'x64'], ['win32', 'arm64'],
  ['linux', 'x64'], ['linux', 'arm64'],
] as const)('retains only extract-zip bindings for the %s/%s target', (platform, arch) => {
  const kept = new Set(platform === 'darwin'
    ? ['index.darwin-universal.node', `index.darwin-${arch}.node`]
    : platform === 'win32'
      ? [`index.win32-${arch}-msvc.node`, `index.win32-${arch}-gnu.node`]
      : [`index.linux-${arch}-gnu.node`, `index.linux-${arch}-musl.node`])
  const candidates = [
    'index.darwin-universal.node', 'index.darwin-arm64.node', 'index.darwin-x64.node',
    'index.win32-x64-msvc.node', 'index.win32-arm64-msvc.node',
    'index.linux-x64-gnu.node', 'index.linux-x64-musl.node',
    'index.linux-arm64-gnu.node', 'index.linux-arm64-musl.node',
    'index.linux-arm-gnueabihf.node', 'index.linux-ia32-gnu.node',
  ]
  for (const file of candidates) {
    const omitted = desktopRuntimeFileExclusion(`outer/node_modules/@electron-internal/extract-zip/${file}`, { platform, arch }, `${platform}-${arch}`)
    expect(omitted === undefined, file).toBe(kept.has(file))
  }
  expect(desktopRuntimeFileExclusion('@electron-internal/extract-zip/binding.js', { platform, arch }, `${platform}-${arch}`)).toBeUndefined()
})

it('retains native prebuilds for the selected macOS architecture', () => {
  const mac = { platform: 'darwin' as const, arch: 'arm64' }
  expect(desktopRuntimeFileExclusion('node-pty/prebuilds/darwin-arm64/pty.node', mac, 'darwin-arm64')).toBeUndefined()
  expect(desktopRuntimeFileExclusion('node-pty/prebuilds/darwin-x64/pty.node', mac, 'darwin-arm64')).toBeDefined()
  expect(desktopRuntimeFileExclusion('node-pty/prebuilds/win32-x64/conpty.node', mac, 'darwin-arm64')).toBeDefined()
})

it.each([
  ['darwin', 'arm64'], ['darwin', 'x64'],
  ['linux', 'arm64'], ['linux', 'x64'],
  ['win32', 'arm64'], ['win32', 'x64'],
] as const)('omits ConPTY sources on every target (%s/%s)', (platform, arch) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-conpty-policy-'))
  try {
    const source = join(root, 'source')
    const output = join(root, 'output')
    const prefixes = ['', '@example/outer/node_modules/']
    const conpty = ['arm64', 'x64'].flatMap(cpu => ['conpty.dll', 'OpenConsole.exe'].map(
      file => `node-pty/third_party/conpty/1.25.260303002/win10-${cpu}/${file}`,
    ))
    const native = platform === 'win32'
      ? ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe']
      : ['pty.node', 'spawn-helper']
    const removed = [
      ...conpty,
      'node-pty/third_party/conpty-notes/README.md', 'node-pty/third_party/conpty.dll',
    ]
    const retained = [
      ...native.map(file => `node-pty/prebuilds/${platform}-${arch}/${file}`),
      ...native.map(file => `node-pty/build/Release/${file}`),
      'node-pty/lib/index.js', 'node-pty/LICENSE',
      'other/third_party/conpty/conpty.dll',
    ]
    for (const prefix of prefixes) {
      for (const path of [...removed, ...retained]) {
        mkdirSync(join(source, prefix, path, '..'), { recursive: true })
        writeFileSync(join(source, prefix, path), `payload:${prefix}${path}`)
      }
    }
    cpSync(source, output, {
      recursive: true, dereference: true,
      filter: (path) => {
        const entry = relative(source, path)
        return desktopRuntimeFileExclusion(
          platform === 'win32' ? entry.replaceAll('/', '\\') : entry,
          { platform, arch }, `${platform}-${arch}`,
        ) === undefined
      },
    })
    for (const prefix of prefixes) {
      expect(existsSync(join(output, prefix, 'node-pty/third_party'))).toBe(false)
      for (const path of removed) {
        expect(existsSync(join(output, prefix, path)), `${prefix}${path}`).toBe(false)
      }
      for (const path of retained) {
        expect(readFileSync(join(output, prefix, path), 'utf8')).toBe(`payload:${prefix}${path}`)
      }
      for (const path of removed) {
        expect(readFileSync(join(source, prefix, path), 'utf8')).toBe(`payload:${prefix}${path}`)
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it.each([
  ['linux', 'x64', 'linux-x64'],
  ['linux', 'arm64', 'wasm'],
  ['freebsd', 'x64', 'wasm'],
] as const)('retains only the selected Office engine for %s/%s', (platform, arch, engine) => {
  for (const candidate of ['linux-x64', 'darwin-arm64', 'wasm']) {
    const omitted = desktopRuntimeFileExclusion(
      `@deepseek-ai/libreoffice-kit-${candidate}/prebuilds.json`, { platform, arch }, engine,
    )
    expect(omitted === undefined).toBe(candidate === engine)
  }
})

it.each([
  ['darwin', 'arm64', '@agent-browser/cli-darwin-arm64/bin/agent-browser', 'agent-desktop/bin/agent-desktop-darwin-arm64'],
  ['darwin', 'x64', '@agent-browser/cli-darwin-x64/bin/agent-browser', 'agent-desktop/bin/agent-desktop-darwin-x64'],
  ['win32', 'x64', '@agent-browser/cli-win32-x64-msvc/bin/agent-browser.exe', 'agent-desktop/bin/agent-desktop-win32-x64.exe'],
] as const)('retains native browser and desktop CLI payloads for %s/%s', (platform, arch, browserBin, desktopBin) => {
  const target = { platform, arch } as const
  expect(desktopRuntimeFileExclusion(`node_modules/${browserBin}`, target, `${platform}-${arch}`)).toBeUndefined()
  expect(desktopRuntimeFileExclusion(`node_modules/${desktopBin}`, target, `${platform}-${arch}`)).toBeUndefined()
  expect(desktopRuntimeFileExclusion(`node_modules/${desktopBin}.sha256`, target, `${platform}-${arch}`)).toBeUndefined()
  if (platform === 'darwin') {
    expect(desktopRuntimeFileExclusion(`node_modules/agent-desktop/bin/agent-desktop-macos-helper-darwin-${arch}`, target, `${platform}-${arch}`)).toBeUndefined()
    expect(desktopRuntimeFileExclusion('node_modules/agent-desktop/bin/agent-desktop-linux-x64', target, `${platform}-${arch}`)).toBeDefined()
    expect(desktopRuntimeFileExclusion('node_modules/agent-desktop/bin/agent-desktop-win32-x64.exe', target, `${platform}-${arch}`)).toBeDefined()
  } else {
    expect(desktopRuntimeFileExclusion('node_modules/agent-desktop/bin/agent-desktop-darwin-arm64', target, `${platform}-${arch}`)).toBeDefined()
    expect(desktopRuntimeFileExclusion('node_modules/agent-desktop/bin/agent-desktop-win32-arm64.exe', target, `${platform}-${arch}`)).toBeDefined()
  }
  expect(desktopRuntimeFileExclusion('node_modules/agent-desktop/package.json', target, `${platform}-${arch}`)).toBeUndefined()
})
