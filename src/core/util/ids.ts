import { randomBytes, randomUUID } from 'node:crypto';

/** Sortable, collision-resistant identifier: `<prefix>_<time36><random>`. */
export function newId(prefix: string): string {
  const time = Date.now().toString(36).padStart(9, '0');
  const rand = randomBytes(6).toString('hex');
  return `${prefix}_${time}${rand}`;
}

export function newUuid(): string {
  return randomUUID();
}

/** 256-bit secret token, hex encoded. */
export function newToken(): string {
  return randomBytes(32).toString('hex');
}

export function nowIso(): string {
  return new Date().toISOString();
}
