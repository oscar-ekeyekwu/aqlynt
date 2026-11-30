import { join } from 'node:path';
import { z } from 'zod';
import { JsonStore } from '../util/json-store';
import { AqlyntError, ErrorCodes } from '../util/errors';

/**
 * OS-backed encryption. In the Electron host this is implemented with `safeStorage`
 * (DPAPI on Windows, Keychain on macOS, libsecret/kwallet on Linux).
 */
export interface SecretBackend {
  isAvailable(): boolean;
  backendName(): string;
  encrypt(plain: string): Buffer;
  decrypt(cipher: Buffer): string;
}

/**
 * Credential vault. Values are encrypted by the OS backend and stored base64-encoded on disk.
 * Plaintext is never persisted: if no secure backend is available, writes fail loudly.
 * Secrets never cross the IPC boundary — the renderer only learns whether one exists.
 */
export class SecretStore {
  private readonly store: JsonStore<Record<string, string>>;

  constructor(
    dataDir: string,
    private readonly backend: SecretBackend,
  ) {
    this.store = new JsonStore(join(dataDir, 'secrets.json'), z.record(z.string(), z.string()), () => ({}), 0o600);
  }

  available(): { available: boolean; backend: string } {
    return { available: this.backend.isAvailable(), backend: this.backend.backendName() };
  }

  async has(key: string): Promise<boolean> {
    return key in (await this.store.get());
  }

  async get(key: string): Promise<string | undefined> {
    const value = (await this.store.get())[key];
    if (value === undefined) return undefined;
    if (!this.backend.isAvailable()) {
      throw new AqlyntError(ErrorCodes.Unavailable, 'Secure credential storage is unavailable on this system.');
    }
    return this.backend.decrypt(Buffer.from(value, 'base64'));
  }

  async set(key: string, value: string): Promise<void> {
    if (!this.backend.isAvailable()) {
      throw new AqlyntError(
        ErrorCodes.Unavailable,
        'Secure credential storage is unavailable (no OS keychain / secret service). Aqlynt will not store credentials in plaintext.',
      );
    }
    const encrypted = this.backend.encrypt(value).toString('base64');
    await this.store.update((s) => {
      s[key] = encrypted;
    });
  }

  async delete(key: string): Promise<void> {
    await this.store.update((s) => {
      delete s[key];
    });
  }
}

/** Test-only backend. Clearly not secure; never used by the Electron host. */
export class InsecureTestBackend implements SecretBackend {
  isAvailable(): boolean {
    return true;
  }
  backendName(): string {
    return 'insecure-test';
  }
  encrypt(plain: string): Buffer {
    return Buffer.from(plain, 'utf8').reverse();
  }
  decrypt(cipher: Buffer): string {
    return Buffer.from(cipher).reverse().toString('utf8');
  }
}
