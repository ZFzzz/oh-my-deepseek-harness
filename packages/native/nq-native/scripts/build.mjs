import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const pkgRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const cargoBin = join(process.env.HOME ?? '', '.cargo', 'bin')
const env = {
  ...process.env,
  PATH: `${cargoBin}:${process.env.PATH ?? ''}`,
}

execFileSync('cargo', ['build', '--release'], { cwd: pkgRoot, stdio: 'inherit', env })

const libName = process.platform === 'darwin'
  ? 'libnq_native.dylib'
  : process.platform === 'win32'
    ? 'nq_native.dll'
    : 'libnq_native.so'
const built = join(pkgRoot, 'target', 'release', libName)
if (!existsSync(built)) {
  throw new Error(`nq-native: expected compiled cdylib at ${built}`)
}

const outDir = join(pkgRoot, 'native')
mkdirSync(outDir, { recursive: true })
const targetName = `nq-native.${process.platform}-${process.arch}.node`
const dest = join(outDir, targetName)
copyFileSync(built, dest)
console.log(`nq-native: wrote ${dest}`)
