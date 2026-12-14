/** Cross-compile the x86 installer helper and raster assets on a non-Windows host. */
import { execFile } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const require = createRequire(import.meta.url)
const sharp = require('sharp')
const INSTALLER_ROOT = fileURLToPath(new URL('../installer/', import.meta.url))
const ASSETS = ['brand', 'brand-2x', 'brand-dark', 'brand-dark-2x', 'uninstaller-sidebar']

/** Encode raw RGB pixels as a bottom-up 24bpp BMP, matching System.Drawing's installer output. */
function bmp24(width, height, rgb) {
  const stride = (width * 3 + 3) & ~3
  const pixelBytes = stride * height
  const buffer = Buffer.alloc(14 + 40 + pixelBytes)
  buffer.write('BM', 0, 'ascii')
  buffer.writeUInt32LE(buffer.length, 2)
  buffer.writeUInt32LE(54, 10)
  buffer.writeUInt32LE(40, 14)
  buffer.writeInt32LE(width, 18)
  buffer.writeInt32LE(height, 22)
  buffer.writeUInt16LE(1, 26)
  buffer.writeUInt16LE(24, 28)
  buffer.writeUInt32LE(0, 30)
  buffer.writeUInt32LE(pixelBytes, 34)
  for (let y = 0; y < height; y += 1) {
    const source = y * width * 3
    const destination = 54 + (height - 1 - y) * stride
    for (let x = 0; x < width; x += 1) {
      buffer[destination + x * 3] = rgb[source + x * 3 + 2]
      buffer[destination + x * 3 + 1] = rgb[source + x * 3 + 1]
      buffer[destination + x * 3 + 2] = rgb[source + x * 3]
    }
  }
  return buffer
}

/**
 * Produce the same installer-ui payload as prepare-windows-installer.ps1 without Windows tooling.
 * @param {string} outputDirectory - Target-owned installer-ui directory.
 */
export async function prepareWindowsInstallerCross(outputDirectory) {
  const output = resolve(outputDirectory)
  mkdirSync(output, { recursive: true })
  // NSIS is 32-bit, so the helper DLL must be x86 even for the x64 application payload.
  await promisify(execFile)('i686-w64-mingw32-g++', [
    '-std=c++17', '-O1', '-shared', '-static', '-static-libgcc', '-static-libstdc++',
    '-o', join(output, 'window-frame.dll'), join(INSTALLER_ROOT, 'window-frame.cpp'),
    '-luser32', '-lgdi32', '-lcomctl32', '-ldwmapi', '-lgdiplus', '-lole32', '-lshell32', '-luuid', '-ladvapi32',
  ], { timeout: 180_000 })
  for (const asset of ASSETS) {
    const background = asset.includes('dark') ? { r: 21, g: 21, b: 23 } : { r: 255, g: 255, b: 255 }
    const { data, info } = await sharp(join(INSTALLER_ROOT, 'assets', `${asset}.png`))
      .flatten({ background }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    await writeFile(join(output, `${asset}.bmp`), bmp24(info.width, info.height, data))
  }
  console.log(`Prepared native installer resources (cross): ${output}`)
}
