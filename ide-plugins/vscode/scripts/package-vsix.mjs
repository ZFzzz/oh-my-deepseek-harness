#!/usr/bin/env node
/**
 * Zero-network offline builder & VSIX packager for Nous·Quest VS Code Extension.
 * Bundles `src/extension.js` via workspace esbuild (if available, else copies CommonJS modules)
 * and emits a standards-compliant `.vsix` archive installable via "Install from VSIX...".
 */

import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const extRoot = resolve(__dirname, '..')
const repoRoot = resolve(extRoot, '../..')
const pkg = JSON.parse(readFileSync(join(extRoot, 'package.json'), 'utf8'))
const distDir = join(extRoot, 'dist')
const outDir = join(extRoot, 'out')
const bundleOnly = process.argv.includes('--bundle-only')

function escapeXml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

// 1. Copy PNG brand logo from desktop assets if present so the VSIX Marketplace card looks crisp.
const desktopIconCandidates = [
  join(repoRoot, 'apps/desktop/build/icon.png'),
  join(repoRoot, 'apps/desktop/resources/icon.png'),
]
const logoTarget = join(extRoot, 'media', 'nousquest-logo.png')
if (!existsSync(logoTarget)) {
  const sourceIcon = desktopIconCandidates.find(p => existsSync(p))
  if (sourceIcon) {
    cpSync(sourceIcon, logoTarget)
  } else {
    // Strip icon field if no PNG icon exists.
    delete pkg.icon
  }
}

// 2. Bundle `src/extension.js` -> `dist/extension.js` using workspace esbuild (including js-yaml).
rmSync(distDir, { recursive: true, force: true })
mkdirSync(distDir, { recursive: true })
const require = createRequire(join(repoRoot, 'package.json'))
let esbuild = null
try {
  esbuild = require('esbuild')
} catch {
  const pnpmDir = join(repoRoot, 'node_modules', '.pnpm')
  if (existsSync(pnpmDir)) {
    const match = readdirSync(pnpmDir)
      .filter(name => name.startsWith('esbuild@'))
      .sort()
      .at(-1)
    if (match) {
      try {
        esbuild = require(join(pnpmDir, match, 'node_modules', 'esbuild'))
      } catch {}
    }
  }
}

let jsYamlPath
try {
  jsYamlPath = require.resolve('js-yaml')
} catch {
  jsYamlPath = undefined
}

if (esbuild) {
  await esbuild.build({
    entryPoints: [join(extRoot, 'src', 'extension.js')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    external: ['vscode'],
    nodePaths: [join(repoRoot, 'node_modules')],
    ...(jsYamlPath ? { alias: { 'js-yaml': jsYamlPath } } : {}),
    outfile: join(distDir, 'extension.js'),
    sourcemap: false,
    minify: false,
  })
} else {
  // Pure CommonJS fallback without bundler.
  cpSync(join(extRoot, 'src'), distDir, { recursive: true })
}

console.log(`Bundled VS Code extension -> ${join(distDir, 'extension.js')}`)
if (bundleOnly) process.exit(0)

// 3. Assemble standards-compliant VSIX staging directory and zip it.
const stageDir = join(outDir, '.vsix-stage')
const extStage = join(stageDir, 'extension')
rmSync(stageDir, { recursive: true, force: true })
mkdirSync(join(extStage, 'dist'), { recursive: true })
mkdirSync(join(extStage, 'media'), { recursive: true })

const packedManifest = { ...pkg }
delete packedManifest.scripts
writeFileSync(join(extStage, 'package.json'), `${JSON.stringify(packedManifest, null, 2)}\n`, 'utf8')
cpSync(distDir, join(extStage, 'dist'), { recursive: true })
cpSync(join(extRoot, 'media'), join(extStage, 'media'), { recursive: true })
if (existsSync(join(extRoot, 'README.md'))) {
  cpSync(join(extRoot, 'README.md'), join(extStage, 'README.md'))
}

const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".svg" ContentType="image/svg+xml"/>
  <Default Extension=".png" ContentType="image/png"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
`

const iconAsset = packedManifest.icon
  ? `\n    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/${escapeXml(packedManifest.icon)}" Addressable="true" />`
  : ''
const readmeAsset = existsSync(join(extStage, 'README.md'))
  ? '\n    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />'
  : ''

const vsixManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="${escapeXml(packedManifest.name)}" Version="${escapeXml(packedManifest.version)}" Publisher="${escapeXml(packedManifest.publisher)}" />
    <DisplayName>${escapeXml(packedManifest.displayName)}</DisplayName>
    <Description xml:space="preserve">${escapeXml(packedManifest.description)}</Description>
    <Categories>${escapeXml((packedManifest.categories || []).join(','))}</Categories>
    <Tags>${escapeXml((packedManifest.keywords || []).join(','))}</Tags>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />${readmeAsset}${iconAsset}
  </Assets>
</PackageManifest>
`

writeFileSync(join(stageDir, '[Content_Types].xml'), contentTypesXml, 'utf8')
writeFileSync(join(stageDir, 'extension.vsixmanifest'), vsixManifestXml, 'utf8')

mkdirSync(outDir, { recursive: true })
const vsixName = `${packedManifest.name}-${packedManifest.version}.vsix`
const vsixPath = join(outDir, vsixName)
rmSync(vsixPath, { force: true })

execFileSync('zip', ['-qr', vsixPath, '[Content_Types].xml', 'extension.vsixmanifest', 'extension'], {
  cwd: stageDir,
  stdio: 'inherit',
})
rmSync(stageDir, { recursive: true, force: true })

console.log(`Packaged VSIX -> ${vsixPath}`)
