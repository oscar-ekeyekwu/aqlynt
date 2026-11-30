import { constants, promises as fsp } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

/**
 * Resolve an executable on PATH (honouring PATHEXT on Windows). Returns null when not found.
 * Never executes anything.
 */
export async function which(command: string, envPath = process.env.PATH ?? process.env.Path ?? ''): Promise<string | null> {
  const isWin = process.platform === 'win32';
  const exts = isWin
    ? ['', ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').map((e) => e.toLowerCase())]
    : [''];

  const candidates: string[] = [];
  if (isAbsolute(command) || command.includes('/') || (isWin && command.includes('\\'))) {
    for (const ext of exts) candidates.push(command + ext);
  } else {
    for (const dir of envPath.split(delimiter).filter(Boolean)) {
      for (const ext of exts) candidates.push(join(dir.replace(/^"|"$/g, ''), command + ext));
    }
  }

  for (const candidate of candidates) {
    try {
      const st = await fsp.stat(candidate);
      if (!st.isFile()) continue;
      if (!isWin) await fsp.access(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return null;
}
