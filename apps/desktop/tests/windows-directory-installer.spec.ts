/** The pinned builder template keeps its registration flow around staged directory replacement. */
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import {
  WINDOWS_SEVEN_ZIP_CHECKSUMS,
  assertWindowsSevenZipImage,
  directoryInstallerExits,
  directoryInstallSection,
  directoryUninstaller,
  installerSevenZipArch,
  windowsSevenZipArchive,
} from '../scripts/windows-directory-installer.mjs'

const require = createRequire(import.meta.url)
const section = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')),
  'templates/nsis/installSection.nsh'), 'utf8')

it('keeps data cleanup out of the upstream template while retaining application removal and registration cleanup', () => {
  const source = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis/uninstaller.nsh'), 'utf8')
  const adapted = directoryUninstaller(source)
  expect(adapted).not.toContain('--delete-app-data')
  expect(adapted).not.toContain('RMDir /r "$APPDATA')
  expect(adapted).toContain('!insertmacro customUnInstall')
  expect(adapted).toContain('DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"')
  expect(adapted).toContain('DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}"')
  expect(directoryUninstaller(source.replaceAll('\n', '\r\n'))).toBe(adapted)
  expect(adapted).toContain('RMDir /r "\\\\?\\$INSTDIR"')
  expect(() => directoryUninstaller(source.replace('  Var /GLOBAL isDeleteAppData\n', ''))).toThrow('template changed')
  expect(() => directoryUninstaller(source.replace('  DeleteRegKey SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}"', ''))).toThrow('template changed')
})

it.each(['allowOnlyOneInstallerInstance.nsh', 'installUtil.nsh'])('cleans staged files before %s exits', (helper) => {
  const source = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis/include', helper), 'utf8')
  const exits = source.match(/^\s*Quit\s*$/gm) ?? []
  expect(exits.length).toBeGreaterThan(0)
  const adapted = directoryInstallerExits(source)
  expect(adapted.match(/Call dshCleanupDirectories/g)).toHaveLength(exits.length)
  expect(adapted).toContain('!ifndef BUILD_UNINSTALLER')
})

it('stages before stopping the application and promotes before registering the installation', () => {
  const result = directoryInstallSection(section)
  expect(result.indexOf('!insertmacro dshStageApplication')).toBeLessThan(result.indexOf('!insertmacro CHECK_APP_RUNNING'))
  expect(result.indexOf('Call dshPromoteDirectories')).toBeLessThan(result.indexOf('!insertmacro registryAddInstallInfo'))
  expect(result).toContain('!insertmacro addStartMenuLink $keepShortcuts')
  expect(result).toContain('!insertmacro addDesktopLink $keepShortcuts')
  expect(result).toContain('!insertmacro handleUninstallResult HKEY_CURRENT_USER')
  expect(result).not.toContain('!insertmacro installApplicationFiles')
  expect(result).not.toContain('File /oname=uninstallerIcon.ico')
})

it.each(['!include installer.nsh', '!insertmacro setLinkVars', '!insertmacro installApplicationFiles'])(
  'rejects a missing or duplicate upstream insertion point: %s', (point) => {
    expect(() => directoryInstallSection(section.replace(point, ''))).toThrow('Desktop NSIS template changed')
    expect(() => directoryInstallSection(`${section}\n${point}`)).toThrow('Desktop NSIS template changed')
  },
)

function peImage(machine: number): Buffer {
  const header = Buffer.alloc(0x100)
  header.write('MZ', 0, 'latin1')
  header.writeUInt32LE(0x80, 0x3c)
  header.write('PE\0\0', 0x80, 'latin1')
  header.writeUInt16LE(machine, 0x84)
  return header
}

it.each([
  { arch: 'x64', machine: 0x8664 },
  { arch: 'x64', machine: 0x014c },
  { arch: 'arm64', machine: 0xaa64 },
  { arch: 'arm64', machine: 0x8664 },
  { arch: 'arm64', machine: 0x014c },
  { arch: 'ia32', machine: 0x014c },
])('accepts a $arch 7-Zip image for machine 0x$machine', ({ arch, machine }) => {
  expect(() => assertWindowsSevenZipImage(peImage(machine), arch, '7za.exe')).not.toThrow()
  expect(windowsSevenZipArchive(arch)).toBe(`7zip-win-${arch}.tar.gz`)
})

it('rejects a host executable or the wrong machine', () => {
  const mac = Buffer.concat([Buffer.from('cafebabe', 'hex'), Buffer.alloc(0xfc)])
  expect(() => assertWindowsSevenZipImage(mac, 'x64', '7za.exe')).toThrow(/not a PE executable.*cafebabe/)
  expect(() => assertWindowsSevenZipImage(peImage(0xaa64), 'x64', '7za.exe')).toThrow(/machine 0xaa64, cannot run on x64/)
  expect(() => assertWindowsSevenZipImage(peImage(0x8664), 'ia32', '7za.exe')).toThrow(/machine 0x8664, cannot run on ia32/)
  const stub = Buffer.alloc(64)
  stub.write('MZ', 0, 'latin1')
  expect(() => assertWindowsSevenZipImage(stub, 'x64', '7za.exe')).toThrow(/no PE header/)
  expect(() => assertWindowsSevenZipImage(peImage(0x8664), 'mips', '7za.exe')).toThrow(/Unsupported Windows 7-Zip/)
  expect(() => windowsSevenZipArchive('mips')).toThrow(/Unsupported Windows 7-Zip/)
})

it('pins the Windows 7-Zip archives to the checksums in app-builder-lib', () => {
  const source = readFileSync(join(dirname(require.resolve('app-builder-lib/package.json')),
    'out/toolsets/7zip.js'), 'utf8')
  for (const [file, checksum] of Object.entries(WINDOWS_SEVEN_ZIP_CHECKSUMS)) {
    expect(source).toContain(`"${file}": "${checksum}"`)
  }
})

it('selects a Windows 7-Zip architecture that can serve every payload', () => {
  // builder-util Arch values: ia32 = 0, x64 = 1, arm64 = 3.
  expect(installerSevenZipArch(new Map([[1, 'x64'], [3, 'arm64']]))).toBe('x64')
  expect(installerSevenZipArch(new Map([[3, 'arm64']]))).toBe('arm64')
  expect(installerSevenZipArch(new Map([[0, 'ia32']]))).toBe('ia32')
  expect(() => installerSevenZipArch(new Map())).toThrow(/Unsupported Windows installer architecture/)
})
