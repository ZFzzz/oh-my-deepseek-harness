/** Types for the pinned NSIS directory installation adapter. */

/** Pinned Windows 7-Zip archives and their SHA-256 checksums. */
export const WINDOWS_SEVEN_ZIP_CHECKSUMS: Readonly<Record<string, string>>

/**
 * Return the pinned builder archive that carries the Windows 7-Zip executable.
 * @param arch Electron builder architecture name.
 * @returns Archive filename for the requested architecture.
 */
export function windowsSevenZipArchive(arch: string): string

/**
 * Choose one Windows 7-Zip architecture for an installer payload set.
 * @param archs Electron builder architectures mapped to output directories.
 * @returns Architecture whose executable can serve every payload.
 */
export function installerSevenZipArch(archs: Map<number, string>): string

/**
 * Reject an extraction tool that Windows cannot start.
 * @param header Beginning of the candidate executable, including its PE header.
 * @param arch Expected Windows architecture.
 * @param file Path included in the failure message.
 * @returns Nothing; throws when the image is not a compatible Windows executable.
 */
export function assertWindowsSevenZipImage(header: Buffer, arch: string, file: string): void

/**
 * Replace payload installation while preserving registration and uninstall UI.
 * @param source Pinned electron-builder installSection.nsh contents.
 * @returns Section with staged directory replacement.
 */
export function directoryInstallSection(source: string): string

/**
 * Clean staged directories on upstream Quit paths, including silent installers.
 * @param source Pinned NSIS helper source.
 * @returns Helper with cleanup before installer exits.
 */
export function directoryInstallerExits(source: string): string

/**
 * Keep user-data removal in the native helper, which refuses unsafe roots and never follows links.
 * @param source - Pinned upstream uninstaller source.
 * @returns Uninstaller with long-path application removal and no upstream RMDir data removal.
 */
export function directoryUninstaller(source: string): string

/** Install the build-only adapter while retaining signed uninstaller generation. */
export function installWindowsDirectoryInstaller(): void
