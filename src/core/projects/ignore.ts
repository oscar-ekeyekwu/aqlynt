/**
 * A pragmatic .gitignore implementation (comments, negation, anchoring, dir-only rules, *, **, ?, [...]).
 * Rules are evaluated in order; the last matching rule wins.
 */

export const DEFAULT_IGNORED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'bower_components',
  '.venv',
  'venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.ruff_cache',
  '.tox',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.parcel-cache',
  '.cache',
  '.gradle',
  '.idea',
  '.vs',
  'coverage',
  '.terraform',
  'Pods',
  'DerivedData',
  '.dart_tool',
  'target',
  'dist',
  'build',
  'out',
  'obj',
]);

interface Rule {
  base: string; // directory (posix, '' = root) where the .gitignore lives
  regex: RegExp;
  negate: boolean;
  dirOnly: boolean;
}

function globToRegexSource(pattern: string): string {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!;
    if (c === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else if (c === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end > i) {
        re += pattern.slice(i, end + 1).replace(/^\[!/, '[^');
        i = end;
      } else {
        re += '\\[';
      }
    } else if (c === '\\' && i + 1 < pattern.length) {
      re += pattern[i + 1]!.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
      i += 1;
    } else {
      re += c.replace(/[.+^${}()|\\]/g, '\\$&');
    }
  }
  return re;
}

/** Glob → RegExp. Patterns without a slash match the basename at any depth. */
export function globToRegExp(pattern: string): RegExp {
  const p = pattern.replace(/^\.\//, '');
  const body = globToRegexSource(p);
  return new RegExp(p.includes('/') ? `^${body}$` : `(?:^|/)${body}$`, process.platform === 'win32' ? 'i' : '');
}

export class IgnoreMatcher {
  private rules: Rule[] = [];

  add(base: string, content: string): void {
    for (let line of content.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      line = line.replace(/(?<!\\)\s+$/, '');
      if (!line) continue;
      let negate = false;
      if (line.startsWith('!')) {
        negate = true;
        line = line.slice(1);
      }
      let dirOnly = false;
      if (line.endsWith('/')) {
        dirOnly = true;
        line = line.slice(0, -1);
      }
      const anchored = line.includes('/');
      if (line.startsWith('/')) line = line.slice(1);
      if (!line) continue;
      const body = globToRegexSource(line);
      const source = anchored ? `^${body}$` : `(?:^|/)${body}$`;
      this.rules.push({ base, regex: new RegExp(source), negate, dirOnly });
    }
  }

  /** `relPath` is posix, relative to project root. */
  ignores(relPath: string, isDir: boolean): boolean {
    let ignored = false;
    for (const rule of this.rules) {
      if (rule.dirOnly && !isDir) continue;
      let candidate = relPath;
      if (rule.base) {
        if (!relPath.startsWith(`${rule.base}/`)) continue;
        candidate = relPath.slice(rule.base.length + 1);
      }
      if (rule.regex.test(candidate)) ignored = !rule.negate;
    }
    return ignored;
  }
}

const SENSITIVE_PATTERNS: RegExp[] = [
  /(^|\/)\.env$/i,
  /(^|\/)\.env\.(?!example$|sample$|template$|defaults$)[^/]+$/i,
  /\.(pem|key|p12|pfx|jks|keystore|ppk|asc|gpg|kdbx)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /(^|\/)\.(npmrc|pypirc|netrc|git-credentials|pgpass)$/i,
  /(^|\/)\.(ssh|aws|gnupg|docker)\//i,
  /(^|\/)credentials(\.[a-z0-9]+)?$/i,
  /(^|\/)secrets?\.(json|ya?ml|toml|ini|env|txt)$/i,
  /(^|\/)service[-_]?account[^/]*\.json$/i,
  /\.tfvars(\.json)?$/i,
  /(^|\/)terraform\.tfstate(\.backup)?$/i,
];

export function isSensitivePath(relPath: string): boolean {
  return SENSITIVE_PATTERNS.some((re) => re.test(relPath));
}
