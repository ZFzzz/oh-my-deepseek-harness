/**
 * Render the install icons of the Web application from the Nous·Quest
 * application tile.
 *
 * A browser installs a Web App only with a raster 192px and a 512px icon, masks
 * the icon it puts on the home screen, and has no manifest support for iOS,
 * which reads `apple-touch-icon` instead. The committed SVG is already a
 * launcher tile, so the normal variants render it edge to edge. The maskable
 * variant scales the rounded tile into the platform's safe zone and fills the
 * surrounding canvas with the same deep navy so a platform mask never meets a
 * seam.
 *
 * The committed PNGs are the output; rerun
 * `pnpm --filter @deepseek-ai/dsh-web-frontend run render:app-icons` after the
 * tile artwork changes.
 * @module render-app-icons
 */

import { readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Vector source committed with the Web application and reused by its icons. */
export const TILE_SOURCE = fileURLToPath(new URL('../public/logo.svg', import.meta.url))

/** Directory the generated PNGs are committed to. */
export const ICON_OUTPUT_DIRECTORY = fileURLToPath(new URL('../public/', import.meta.url))

/** Square edge of the source artwork. */
const SOURCE_EDGE = 512

/** Background shared by the source tile and the maskable canvas. */
export const ICON_BACKGROUND = '#0D1526'

/** Samples per output pixel along each axis before reduction. */
const RENDER_SCALE = 4

/**
 * Fraction of a maskable icon the artwork keeps: the platform may crop the
 * border outside it.
 */
export const MASKABLE_ARTWORK_SCALE = 0.82

/** Radius a platform mask is guaranteed to show, as a fraction of the icon edge. */
export const MASKABLE_SAFE_RADIUS_RATIO = 0.4

/** Root element of the source document. */
const SOURCE_ROOT = /^<svg\b[^>]*>/u

/** Root element shared by both rendered variants. */
const RENDERED_ROOT = `<svg width="${String(SOURCE_EDGE)}" height="${String(SOURCE_EDGE)}"`
  + ` viewBox="0 0 ${String(SOURCE_EDGE)} ${String(SOURCE_EDGE)}"`
  + ' fill="none" xmlns="http://www.w3.org/2000/svg">'

/** One committed install icon: the manifest or link member it serves and its edge in pixels. */
export interface AppIconVariant {
  /** File name inside `public/`. */
  readonly file: string
  /** Square edge in pixels. */
  readonly size: number
  /** Which rendering the platform receives. */
  readonly kind: 'tile' | 'maskable'
}

/**
 * Install icons the Web application ships. Chrome requires the 192px and 512px
 * raster pair to offer installation, prefers a maskable icon for the home
 * screen, and iOS reads the touch icon alone.
 */
export const APP_ICON_VARIANTS: readonly AppIconVariant[] = [
  { file: 'icon-192.png', size: 192, kind: 'tile' },
  { file: 'icon-512.png', size: 512, kind: 'tile' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, kind: 'tile' },
]

/** Split a complete SVG into its root tag and its inner document. */
function splitDocument(source: string): { readonly inner: string } {
  const root = SOURCE_ROOT.exec(source)
  if (root === null) throw new TypeError('Nous·Quest icon source has no root element')
  const close = source.lastIndexOf('</svg>')
  if (close < root.index + root[0].length) throw new TypeError('Nous·Quest icon source has no closing root element')
  return { inner: source.slice(root.index + root[0].length, close) }
}

/**
 * Rewrite the tile source so the icon canvas is exactly the 512-unit tile.
 * @param source - complete `logo.svg` document.
 * @returns an SVG document with a normalized square root.
 */
export function tileDocument(source: string): string {
  const { inner } = splitDocument(source)
  return `${RENDERED_ROOT}${inner}</svg>`
}

/**
 * Rewrite the tile source into a maskable icon. The rounded tile scales into
 * the safe zone while an opaque full-canvas background removes any mask seam.
 * @param source - complete `logo.svg` document.
 * @returns an SVG document whose artwork survives a circular mask whole.
 */
export function maskableDocument(source: string): string {
  const { inner } = splitDocument(source)
  const center = SOURCE_EDGE / 2
  return `${RENDERED_ROOT}`
    + `<rect width="${String(SOURCE_EDGE)}" height="${String(SOURCE_EDGE)}" fill="${ICON_BACKGROUND}"/>`
    + `<g transform="translate(${String(center)} ${String(center)}) scale(${String(MASKABLE_ARTWORK_SCALE)})`
    + ` translate(-${String(center)} -${String(center)})">${inner}</g></svg>`
}

/**
 * Rasterize one rewritten document at a square edge.
 * @param document - output of {@link tileDocument} or {@link maskableDocument}.
 * @param size - square edge in pixels.
 * @returns the PNG bytes.
 */
async function renderPng(document: string, size: number): Promise<Buffer> {
  const { default: sharp } = await import('sharp')
  const renderSize = Math.max(SOURCE_EDGE, size * RENDER_SCALE)
  const raster = await sharp(Buffer.from(document), { density: 72 * renderSize / SOURCE_EDGE })
    .png()
    .toBuffer()
  return sharp(raster)
    .resize(size, size, { kernel: 'lanczos3' })
    .png()
    .toBuffer()
}

function documentForVariant(source: string, kind: AppIconVariant['kind']): string {
  return kind === 'maskable' ? maskableDocument(source) : tileDocument(source)
}

/**
 * Render every install icon from the tile source.
 * @param source - complete `logo.svg` document.
 * @returns one PNG per {@link APP_ICON_VARIANTS} entry, in declaration order.
 */
export async function renderAppIcons(source: string): Promise<readonly { variant: AppIconVariant; png: Buffer }[]> {
  return Promise.all(APP_ICON_VARIANTS.map(async variant => ({
    variant,
    png: await renderPng(documentForVariant(source, variant.kind), variant.size),
  })))
}

async function main(): Promise<void> {
  const icons = await renderAppIcons(await readFile(TILE_SOURCE, 'utf8'))
  await Promise.all(icons.map(async ({ variant, png }) => {
    await writeFile(resolve(ICON_OUTPUT_DIRECTORY, variant.file), png)
  }))
  console.info(`app icons: wrote ${icons.map(icon => icon.variant.file).join(', ')} to ${ICON_OUTPUT_DIRECTORY}`)
}

if (process.argv[1] !== undefined && import.meta.filename === resolve(process.argv[1])) await main()
