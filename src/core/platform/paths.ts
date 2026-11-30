import { join } from 'node:path';
import { homedir } from 'node:os';

/**
 * All filesystem locations Aqlynt uses. Injected (never derived from Electron inside core)
 * so the core runs identically under Electron, tests and future CLI hosts.
 */
export interface AppPaths {
  dataDir: string;
  logsDir: string;
  builtinSkillsDir: string;
  userSkillsDir: string;
  communitySkillsDir: string;
  worktreesDir: string;
}

export function createAppPaths(dataDir: string, builtinSkillsDir: string): AppPaths {
  return {
    dataDir,
    logsDir: join(dataDir, 'logs'),
    builtinSkillsDir,
    userSkillsDir: join(dataDir, 'skills'),
    communitySkillsDir: join(dataDir, 'skills-community'),
    worktreesDir: join(dataDir, 'worktrees'),
  };
}

export function projectDataDir(paths: AppPaths, projectId: string): string {
  return join(paths.dataDir, 'projects', projectId);
}

/** Replace the home directory with `~` (privacy option for tool output sent to agents). */
export function redactHome(text: string): string {
  const home = homedir();
  if (!home) return text;
  return text.split(home).join('~');
}

export const isWindows = process.platform === 'win32';
export const isMac = process.platform === 'darwin';
export const isLinux = process.platform === 'linux';
