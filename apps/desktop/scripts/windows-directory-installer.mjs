/** Adapt the pinned NSIS template to stage and rename complete application directories. */
import { copyFile, mkdir, open, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, isAbsolute, join } from 'node:path'

const require = createRequire(import.meta.url)
// builder-util is not a direct dependency; resolve it from the pinned builder that owns the enum.
const { Arch } = createRequire(require.resolve('app-builder-lib/package.json'))('builder-util')
const templates = join(dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis')
const patched = Symbol.for('@deepseek-ai/dsh-desktop/directory-installer')

/**
 * Pinned Windows 7-Zip archives and their SHA-256 checksums.
 * app-builder-lib resolves its 7-Zip toolset for the build host, which cannot run on Windows;
 * the spec checks these entries against the pinned builder module.
 */
export const WINDOWS_SEVEN_ZIP_CHECKSUMS = {
  '7zip-win-arm64.tar.gz': 'ac3f38f96ce7498096a123bb0862dd6db863a7353c9e9e1c15f73c183adf6620',
  '7zip-win-ia32.tar.gz': 'ac3f38f96ce7498096a123bb0862dd6db863a7353c9e9e1c15f73c183adf6620',
  '7zip-win-x64.tar.gz': 'be071f15bd6da2f78fe81c6ddef2009b0c4d8a51f36b780cb806c7e6df95e1b3',
}
// The pinned Windows toolset ships a 32-bit executable that also runs under WoW64 and Windows on ARM.
const COMPATIBLE_MACHINES = {
  ia32: new Set([0x014c]),
  x64: new Set([0x014c, 0x8664]),
  arm64: new Set([0x014c, 0x8664, 0xaa64]),
}

/**
 * Return the pinned builder archive that carries the Windows 7-Zip executable.
 * @param {string} arch - Electron builder architecture name.
 * @returns {string} Archive filename for the requested architecture.
 */
export function windowsSevenZipArchive(arch) {
  if (!Object.hasOwn(COMPATIBLE_MACHINES, arch)) throw new Error(`Unsupported Windows 7-Zip architecture: ${arch}`)
  return `7zip-win-${arch}.tar.gz`
}

/**
 * Choose one Windows 7-Zip architecture for an installer payload set.
 * @param {Map<number, string>} archs - Electron builder architectures mapped to output directories.
 * @returns {string} Architecture whose executable can serve every payload.
 */
export function installerSevenZipArch(archs) {
  const names = new Set(Array.from(archs.keys(), (arch) => Arch[arch]))
  if (names.has('x64')) return 'x64'
  if (names.has('arm64')) return 'arm64'
  if (names.has('ia32')) return 'ia32'
  throw new Error(`Unsupported Windows installer architecture: ${Array.from(names).join(', ')}`)
}

/**
 * Reject an extraction tool that Windows cannot start.
 * @param {Buffer} header - Beginning of the candidate executable, including its PE header.
 * @param {string} arch - Expected Windows architecture.
 * @param {string} file - Path included in the failure message.
 * @returns {void}
 */
export function assertWindowsSevenZipImage(header, arch, file) {
  const compatible = COMPATIBLE_MACHINES[arch]
  if (compatible === undefined) throw new Error(`Unsupported Windows 7-Zip architecture: ${arch}`)
  if (header.length < 64 || header[0] !== 0x4d || header[1] !== 0x5a) {
    throw new Error(`Windows 7-Zip tool is not a PE executable (magic ${header.subarray(0, 4).toString('hex')}): ${file}`)
  }
  const pe = header.readUInt32LE(0x3c)
  if (pe + 6 > header.length || header.toString('latin1', pe, pe + 4) !== 'PE\0\0') {
    throw new Error(`Windows 7-Zip tool has no PE header: ${file}`)
  }
  const machine = header.readUInt16LE(pe + 4)
  if (!compatible.has(machine)) {
    throw new Error(`Windows 7-Zip tool targets machine 0x${machine.toString(16)}, cannot run on ${arch}: ${file}`)
  }
}

const windowsTools = new Map()

async function assertWindowsSevenZipFile(file, arch) {
  const handle = await open(file, 'r')
  try {
    const header = Buffer.alloc(4096)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    assertWindowsSevenZipImage(header.subarray(0, bytesRead), arch, file)
  } finally {
    await handle.close()
  }
}

async function resolveWindowsSevenZip(arch) {
  const override = process.env.DSH_WINDOWS_7ZIP_PATH
  let tool
  if (override != null && override !== '') {
    if (!isAbsolute(override)) throw new Error(`DSH_WINDOWS_7ZIP_PATH must be absolute: ${override}`)
    tool = override
  } else {
    const { downloadBuilderToolset } = require('app-builder-lib/out/util/electronGet')
    const directory = await downloadBuilderToolset({
      releaseName: '7zip@1.0.0',
      filenameWithExt: windowsSevenZipArchive(arch),
      checksums: WINDOWS_SEVEN_ZIP_CHECKSUMS,
    })
    tool = join(directory, 'bin', '7za.exe')
  }
  await assertWindowsSevenZipFile(tool, arch)
  return tool
}

function windowsSevenZipTool(arch) {
  let pending = windowsTools.get(arch)
  if (pending == null) {
    pending = resolveWindowsSevenZip(arch).catch((error) => {
      windowsTools.delete(arch)
      throw error
    })
    windowsTools.set(arch, pending)
  }
  return pending
}

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`Desktop NSIS template changed: ${before}`)
  return source.replace(before, after)
}

/**
 * Preserve upstream registration and uninstall UI while replacing payload installation.
 * @param {string} source - Pinned electron-builder installSection.nsh contents.
 * @returns {string} Section with staging before shutdown and directory promotion before registration.
 */
export function directoryInstallSection(source) {
  let result = source.replaceAll('\r\n', '\n')
  result = replaceOnce(result, '!include installer.nsh', `!include installer.nsh
!macroundef extractUsing7za
!macro extractUsing7za FILE
  !insertmacro dshExtractPayload "\${FILE}"
!macroend
!macroundef uninstallOldVersion
!macro uninstallOldVersion ROOT_KEY
  !insertmacro readReg $R4 "\${ROOT_KEY}" "\${INSTALL_REGISTRY_KEY}" InstallLocation
  \${If} $R4 == $INSTDIR
    StrCpy $R0 0
    ClearErrors
  \${Else}
    Push "\${ROOT_KEY}"
    Call uninstallOldVersion
  \${EndIf}
!macroend`)
  result = replaceOnce(result, '!insertmacro setLinkVars', `!insertmacro setLinkVars
!insertmacro dshStageApplication`)
  result = replaceOnce(result, '!insertmacro installApplicationFiles', 'Call dshPromoteDirectories\nIfErrors 0 +3\n  SetErrorLevel 2\n  Quit')
  result = replaceOnce(result, '!ifdef UNINSTALLER_ICON\n  File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"\n!endif\n', '')
  // The staging macro uses the upstream installer macro, including its signed uninstaller.
  return result
}

/**
 * Clean staged directories on upstream Quit paths, including silent installers.
 * @param {string} source - Pinned NSIS helper source.
 * @returns {string} Helper with cleanup before installer exits.
 */
export function directoryInstallerExits(source) {
  return source.replaceAll(/^(\s*)Quit\s*$/gm, '$1!ifndef BUILD_UNINSTALLER\n$1Call dshCleanupDirectories\n$1!endif\n$1Quit')
}

/** Install the build-only NSIS adapter without replacing electron-builder's signed bootstrap path. */
export function installWindowsDirectoryInstaller() {
  // The package entry initializes the platform classes before their mutually dependent leaves.
  require('app-builder-lib')
  const { NsisTarget } = require('app-builder-lib/out/targets/nsis/NsisTarget.js')
  const prototype = NsisTarget.prototype
  if (prototype[patched]) return
  prototype[patched] = true
  const compute = prototype.computeFinalScript
  prototype.computeFinalScript = async function (source, ...args) {
    const directory = join(this.outDir, '.nsis-directory-installer')
    await mkdir(directory, { recursive: true })
    const section = join(directory, 'installSection.nsh')
    await writeFile(section, directoryInstallSection(await readFile(join(templates, 'installSection.nsh'), 'utf8')))
    const sourceTool = await windowsSevenZipTool(installerSevenZipArch(this.archs))
    const tool = join(directory, '7za.exe')
    await copyFile(sourceTool, tool)
    await this.packager.signIf(tool)
    let adapted = replaceOnce(source, '!include "installSection.nsh"', `!include "${section}"`)
    for (const helper of ['allowOnlyOneInstallerInstance.nsh', 'installUtil.nsh']) {
      const path = join(directory, helper)
      await writeFile(path, directoryInstallerExits(await readFile(join(templates, 'include', helper), 'utf8')))
      adapted = replaceOnce(adapted, `!include "${helper}"`, `!include "${path}"`)
    }
    const uninstaller = join(directory, 'uninstaller.nsh')
    await writeFile(uninstaller, directoryUninstaller(await readFile(join(templates, 'uninstaller.nsh'), 'utf8')))
    adapted = replaceOnce(adapted, '!include "uninstaller.nsh"', `!include "${uninstaller}"`)
    return `!define DSH_UPDATER_CACHE_NAME "${this.packager.appInfo.updaterCacheDirName}"\n!define DSH_SEVENZIP_PATH "${tool}"\n!define DSH_SEVENZIP_LICENSE_DIR "${dirname(dirname(sourceTool))}"\n${await compute.call(this, adapted, ...args)}`
  }
}

/**
 * Keep user-data removal in the native helper, which refuses unsafe roots and never follows links.
 * @param {string} source - Pinned upstream uninstaller source.
 * @returns {string} Uninstaller with long-path application removal and no upstream RMDir data removal.
 */
export function directoryUninstaller(source) {
  const normalized = source.replaceAll('\r\n', '\n')
  const start = normalized.indexOf('  Var /GLOBAL isDeleteAppData\n')
  const end = normalized.indexOf('  DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"', start)
  if (start < 0 || end < 0) throw new Error('NSIS uninstaller data removal template changed')
  return replaceOnce(normalized.slice(0, start) + normalized.slice(end), 'RMDir /r $INSTDIR', 'RMDir /r "\\\\?\\$INSTDIR"')
}
