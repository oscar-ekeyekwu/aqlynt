import { promises as fsp } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../util/hash';
import { writeFileAtomic } from '../util/fs';

/** Content-addressed, deduplicated blob storage (sha256). Used for file snapshots and large outputs. */
export class BlobStore {
  constructor(private readonly dir: string) {}

  private pathFor(hash: string): string {
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error(`Invalid blob hash: ${hash}`);
    return join(this.dir, hash.slice(0, 2), hash.slice(2));
  }

  async put(data: string | Uint8Array): Promise<string> {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
    const hash = sha256(buf);
    const p = this.pathFor(hash);
    try {
      await fsp.access(p);
    } catch {
      await writeFileAtomic(p, buf);
    }
    return hash;
  }

  async get(hash: string): Promise<Buffer> {
    return fsp.readFile(this.pathFor(hash));
  }

  async getText(hash: string): Promise<string> {
    return (await this.get(hash)).toString('utf8');
  }

  async has(hash: string): Promise<boolean> {
    try {
      await fsp.access(this.pathFor(hash));
      return true;
    } catch {
      return false;
    }
  }
}
