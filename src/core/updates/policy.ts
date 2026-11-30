import type { InstallKind, UpdateStrategy } from '../../shared/models';

export interface InstallProbe {
  packaged: boolean;
  platform: NodeJS.Platform;
  execPath: string;
  env: Record<string, string | undefined>;
  exists: (path: string) => boolean;
}

/** Determine how this copy of Aqlynt was installed (decides the update strategy). */
export function detectInstallKind(p: InstallProbe): InstallKind {
  if (!p.packaged) return 'development';
  if (p.platform === 'win32') {
    if (p.env.PORTABLE_EXECUTABLE_DIR || p.env.PORTABLE_EXECUTABLE_FILE) return 'portable';
    const exe = p.execPath.toLowerCase();
    const local = (p.env.LOCALAPPDATA ?? '').toLowerCase();
    if (local && exe.startsWith(local)) return 'nsis'; // per-user NSIS installs under %LOCALAPPDATA%\Programs
    if (exe.includes('\\program files')) return 'msi'; // only the MSI target installs per-machine
    return 'unknown';
  }
  if (p.platform === 'darwin') return 'dmg';
  if (p.platform === 'linux') {
    if (p.env.APPIMAGE) return 'appimage';
    if (p.exists('/etc/debian_version')) return 'deb';
    if (p.exists('/etc/redhat-release') || p.exists('/etc/fedora-release') || p.exists('/etc/SuSE-release')) return 'rpm';
    return 'unknown';
  }
  return 'unknown';
}

/**
 * Update strategy per install kind. Package-manager and enterprise-managed installs are never
 * self-modified: Aqlynt only tells the user a newer version exists.
 */
export function updateStrategy(kind: InstallKind): { strategy: UpdateStrategy; reason: string } {
  switch (kind) {
    case 'development':
      return { strategy: 'disabled', reason: 'Development build — updates are disabled.' };
    case 'nsis':
      return { strategy: 'auto', reason: 'Per-user Windows installer: updates download and install when you choose.' };
    case 'dmg':
      return { strategy: 'auto', reason: 'macOS app: signed updates download and install when you choose.' };
    case 'appimage':
      return { strategy: 'auto', reason: 'AppImage: the image is replaced in place when you choose to install.' };
    case 'deb':
    case 'rpm':
      return { strategy: 'notify-only', reason: 'Installed with your system package manager — update through it (Aqlynt only notifies you).' };
    case 'portable':
      return { strategy: 'notify-only', reason: 'Portable build — download the new version manually.' };
    case 'msi':
      return { strategy: 'notify-only', reason: 'Managed (MSI) deployment — updates are rolled out by your administrator.' };
    default:
      return { strategy: 'notify-only', reason: 'Unknown installation type — Aqlynt will only notify you about updates.' };
  }
}
