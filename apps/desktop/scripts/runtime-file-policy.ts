/** Desktop-only omissions from already installed production npm packages. */

/**
 * Identify local copies of the vendored intro client that are not runtime inputs.
 * @param name - Installed package name.
 * @param entry - Slash-separated package-relative path.
 * @returns Whether the entry is an intro client backup.
 */
export function isIntroClientBackup(name: string, entry: string): boolean {
  return name === 'dsh-boot-animation' && /^lib\/client\.js\.bak-\d{8}$/u.test(entry)
}

/**
 * Identify build, diagnostic and other-platform files omitted from the immutable Desktop runtime.
 * Unrecognized assets and target runtime binaries are retained. Paths name the copied
 * node_modules tree, including nested package containers.
 * @param path - Path relative to the production node_modules directory.
 * @param target - Platform and architecture of the Electron Node runtime.
 * @param officeEngine - Engine selected from the installed kit manifest.
 * @returns Omission reason, or undefined when the entry must be copied.
 */
export function desktopRuntimeFileExclusion(
  path: string, target: { platform: NodeJS.Platform; arch: string }, officeEngine: string,
): string | undefined {
  const parts = path.split(/[\\/]/u)
  if (parts.some(part => ['.bin', '.pnpm', '.modules.yaml', '.pnpm-workspace-state-v1.json'].includes(part))) {
    return 'package-manager metadata'
  }
  const file = parts.at(-1)!
  if (file === '.gitkeep') return 'empty-directory placeholder'
  if (/\.(?:[cm]?[jt]s|css)\.map$/u.test(file)) return 'source map'
  if (/\.d\.[cm]?ts$/u.test(file)) return 'TypeScript declaration'
  if (/\.tsbuildinfo$/u.test(file)) return 'TypeScript build cache'
  const packageParts = parts.slice(parts.lastIndexOf('node_modules') + 1)
  const nameParts = packageParts[0]?.startsWith('@') ? 2 : 1
  const name = packageParts.slice(0, nameParts).join('/')
  const entry = packageParts.slice(nameParts).join('/')
  if (isIntroClientBackup(name, entry)) return 'intro client backup'
  if (name.startsWith('@alibaba-group/ocr-') && name !== `@alibaba-group/ocr-${target.platform}-${target.arch}`) return 'review tool other platform'
  if (name.startsWith('@deepseek-ai/libreoffice-kit-')) {
    if (name !== `@deepseek-ai/libreoffice-kit-${officeEngine}`) return 'LibreOffice other platform'
  }
  if (name === 'fs-ext' && /^build\/(?:Release|Debug)\/(?:obj(?:\/|$)|fs_ext\.(?:exp|lib|pdb|iobj|ipdb)$)/u.test(entry)) {
    return 'fs-ext compiler output'
  }
  if (name === 'fs-ext' && /^build\/(?:binding\.sln|config\.gypi|fs_ext\.vcxproj(?:\.filters)?)$/u.test(entry)) {
    return 'fs-ext build configuration'
  }
  if (name === '@mixmark-io/domino' && (entry === 'test' || entry.startsWith('test/'))) return 'Domino test fixtures'
  if (name === '@mixmark-io/domino' && (entry === '.yarn' || entry.startsWith('.yarn/'))) return 'Domino development tooling'
  // SDK src/ trees are TypeScript sources reached only through the @zod/source export condition
  // or direct deep imports; no runtime consumer enables the condition or imports them.
  if (name === 'zod' && (entry === 'src' || entry.startsWith('src/'))) return 'zod TypeScript sources'
  if (name === 'openai' && (entry === 'src' || entry.startsWith('src/'))) return 'openai TypeScript sources'
  if (name === '@anthropic-ai/sdk' && (entry === 'src' || entry.startsWith('src/'))) return 'Anthropic SDK TypeScript sources'
  // node-pty install scripts consume third_party; the packaged runtime loads prebuilds or build/Release only.
  if (name === 'node-pty' && (entry === 'third_party' || entry.startsWith('third_party/'))) {
    return 'node-pty Windows ConPTY sources'
  }
  if (name === 'node-pty' && entry.startsWith('prebuilds/')) {
    const platform = packageParts[nameParts + 1]
    if (platform !== undefined && platform !== `${target.platform}-${target.arch}`) return 'node-pty other platform'
    if (file.endsWith('.pdb')) return 'node-pty debug symbols'
  }
  // The napi-rs loader requires one platform binding: darwin universal, win32 msvc (gnu first
  // on x64 but never published), linux gnu or musl detected at runtime.
  if (name === '@electron-internal/extract-zip' && /^index\..+\.node$/u.test(file)) {
    const bindings = target.platform === 'darwin' ? ['index.darwin-universal.node', `index.darwin-${target.arch}.node`]
      : target.platform === 'win32' ? [`index.win32-${target.arch}-msvc.node`, `index.win32-${target.arch}-gnu.node`]
        : target.platform === 'linux' ? [`index.linux-${target.arch}-gnu.node`, `index.linux-${target.arch}-musl.node`]
          : undefined
    if (bindings !== undefined && !bindings.includes(file)) return 'extract-zip other platform'
  }
  // dsh-nq-docs reads legacy/build/pdf.mjs; the legacy viewer has no runtime consumer.
  if (name === 'pdfjs-dist' && (entry === 'legacy/web' || entry.startsWith('legacy/web/'))) return 'pdf.js legacy viewer'
  // The Node entry loads pdf.worker.mjs, not the minified or scripting builds.
  if (name === 'pdfjs-dist' && /^legacy\/build\/pdf\.(?:min|worker\.min|sandbox(?:\.min)?)\.mjs$/u.test(entry)) {
    return 'pdf.js unused legacy builds'
  }
  // Client document previews inline the modern build and viewer at bundle time; the runtime
  // tree only serves the Node legacy build.
  if (name === 'pdfjs-dist' && (entry === 'build' || entry.startsWith('build/') || entry === 'web' || entry.startsWith('web/'))) {
    return 'pdf.js modern build and viewer'
  }
  // excel.js resolves lib/exceljs.nodejs.js; dist/ only serves the browser manifest field.
  if (name === 'exceljs' && (entry === 'dist' || entry.startsWith('dist/'))) return 'exceljs browser bundles'
  // xlsx.js requires dist/cpexcel.js and client builds inline dist/cpexcel.full.mjs; the rest of
  // dist/ is browser-only bundles behind export subpaths no runtime consumer imports.
  if (name === 'xlsx' && entry.startsWith('dist/') && entry !== 'dist/cpexcel.js' && entry !== 'dist/cpexcel.full.mjs' && entry !== 'dist/LICENSE') {
    return 'SheetJS browser bundles'
  }
  // Node resolution selects dist/node through the exports node condition; dist/web and the
  // isomorphic dist/index.* fallbacks have no runtime consumer.
  if (name === '@google/genai' && (entry === 'dist/web' || entry.startsWith('dist/web/') || entry === 'dist/index.cjs' || entry === 'dist/index.mjs')) {
    return 'GenAI browser and isomorphic bundles'
  }
  // css-to-tailwindcss resolves tailwindcss/resolveConfig through lib/ and stubs/; peers/
  // bundles the standalone CLI dependencies and src/ is the pre-compilation source.
  if (name === 'tailwindcss' && (entry === 'peers' || entry.startsWith('peers/') || entry === 'src' || entry.startsWith('src/'))) {
    return 'tailwindcss CLI peers and sources'
  }
  // Both Koffi entry points need their respective static loaders for the prebuilt native module.
  if (name === 'koffi' && entry.startsWith('src/koffi/src/')
    && entry !== 'src/koffi/src/static.cjs' && entry !== 'src/koffi/src/static.js') return 'koffi native build inputs'
  // fontkit and MiniSearch resolve dist/ through their export maps; src/ is never imported.
  if (name === 'fontkit' && (entry === 'src' || entry.startsWith('src/'))) return 'fontkit sources'
  if (name === 'minisearch' && (entry === 'src' || entry.startsWith('src/'))) return 'MiniSearch sources and tests'
  // sharp resolves dist/ and prebuilt libvips; src/ holds the C++ binding sources.
  if (name === 'sharp' && (entry === 'src' || entry.startsWith('src/'))) return 'sharp C++ sources'
  if (name === '@koromix/koffi-win32-x64' && entry === 'win32_x64/koffi.lib') return 'Koffi import library'
  // agent-desktop ships binaries for every OS/arch in one bin/ directory; retain only the target platform.
  if (name === 'agent-desktop' && entry.startsWith('bin/')) {
    const platformArch = /-(darwin|linux|win32)-(arm64|x64)(?:\.exe)?(?:\.sha256)?$/u.exec(file)
    if (platformArch !== null && `${platformArch[1]}-${platformArch[2]}` !== `${target.platform}-${target.arch}`) {
      return 'agent-desktop other platform'
    }
  }
  // pdfjs-dist declares @napi-rs/canvas as an optional dependency for server-side PDF rendering,
  // but nq-docs only extracts text/metadata and the browser document preview uses native <canvas>.
  if (name === '@napi-rs/canvas' || name.startsWith('@napi-rs/canvas-')) {
    return 'unused optional pdf.js canvas binding'
  }
  // playwright-core/lib/vite bundles the Trace Viewer and Recorder SPAs, unused by @playwright/mcp or SSO skills.
  if (name === 'playwright-core' && (entry === 'lib/vite' || entry.startsWith('lib/vite/'))) {
    return 'playwright-core trace viewer SPA'
  }
  // @playwright/mcp only consumes playwright-core bundles; the playwright test runner/Babel bundles are unused.
  if (name === 'playwright' && (
    entry === 'lib/transform' || entry.startsWith('lib/transform/')
    || entry === 'lib/matchers' || entry.startsWith('lib/matchers/')
    || entry === 'lib/runner' || entry.startsWith('lib/runner/')
    || entry === 'lib/reporters' || entry.startsWith('lib/reporters/')
  )) {
    return 'playwright test-runner bundles'
  }
  // Third-party release histories and undici static docs are never read at runtime (preserve skills/ and README/LICENSE).
  if (/^(?:changelog|history)\.md$/iu.test(file) && !entry.startsWith('skills/')) {
    return 'package changelog'
  }
  if (name === 'undici' && (entry === 'docs' || entry.startsWith('docs/'))) {
    return 'undici static docs'
  }
  return undefined
}
