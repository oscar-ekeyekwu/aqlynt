import { safeStorage } from 'electron';
import type { SecretBackend } from '../core/secrets/secret-store';

/**
 * Electron safeStorage: DPAPI (Windows), Keychain (macOS), libsecret/kwallet (Linux).
 * On Linux, the `basic_text` fallback is NOT treated as secure — Aqlynt refuses to persist secrets.
 */
export class SafeStorageBackend implements SecretBackend {
  isAvailable(): boolean {
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux') {
      const backend = safeStorage.getSelectedStorageBackend();
      if (backend === 'basic_text' || backend === 'unknown') return false;
    }
    return true;
  }

  backendName(): string {
    if (process.platform === 'win32') return 'Windows DPAPI';
    if (process.platform === 'darwin') return 'macOS Keychain';
    try {
      return `Linux ${safeStorage.getSelectedStorageBackend()}`;
    } catch {
      return 'Linux secret service';
    }
  }

  encrypt(plain: string): Buffer {
    return safeStorage.encryptString(plain);
  }

  decrypt(cipher: Buffer): string {
    return safeStorage.decryptString(cipher);
  }
}
