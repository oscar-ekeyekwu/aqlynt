const EXT_LANG: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  pyi: 'Python',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  kts: 'Kotlin',
  scala: 'Scala',
  cs: 'C#',
  fs: 'F#',
  vb: 'Visual Basic',
  c: 'C',
  h: 'C/C++ Header',
  cc: 'C++',
  cpp: 'C++',
  cxx: 'C++',
  hpp: 'C++',
  hh: 'C++',
  m: 'Objective-C',
  mm: 'Objective-C++',
  swift: 'Swift',
  rb: 'Ruby',
  php: 'PHP',
  dart: 'Dart',
  lua: 'Lua',
  r: 'R',
  jl: 'Julia',
  ex: 'Elixir',
  exs: 'Elixir',
  erl: 'Erlang',
  hs: 'Haskell',
  clj: 'Clojure',
  zig: 'Zig',
  nim: 'Nim',
  sql: 'SQL',
  sh: 'Shell',
  bash: 'Shell',
  zsh: 'Shell',
  ps1: 'PowerShell',
  psm1: 'PowerShell',
  html: 'HTML',
  htm: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  sass: 'Sass',
  less: 'Less',
  vue: 'Vue',
  svelte: 'Svelte',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  xml: 'XML',
  md: 'Markdown',
  mdx: 'Markdown',
  proto: 'Protocol Buffers',
  graphql: 'GraphQL',
  gql: 'GraphQL',
  tf: 'Terraform',
  hcl: 'HCL',
  dockerfile: 'Dockerfile',
  gradle: 'Gradle',
  cmake: 'CMake',
  sol: 'Solidity',
};

const NAME_LANG: Record<string, string> = {
  Dockerfile: 'Dockerfile',
  Makefile: 'Makefile',
  'CMakeLists.txt': 'CMake',
  Jenkinsfile: 'Groovy',
  Gemfile: 'Ruby',
  Rakefile: 'Ruby',
};

export function detectLanguage(relPath: string): string | null {
  const name = relPath.split('/').pop() ?? relPath;
  if (NAME_LANG[name]) return NAME_LANG[name]!;
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  return EXT_LANG[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** Languages considered "source code" for symbol extraction and stats emphasis. */
export const CODE_LANGUAGES = new Set([
  'TypeScript',
  'JavaScript',
  'Python',
  'Go',
  'Rust',
  'Java',
  'Kotlin',
  'Scala',
  'C#',
  'C',
  'C++',
  'C/C++ Header',
  'Swift',
  'Ruby',
  'PHP',
  'Dart',
  'Elixir',
  'Vue',
  'Svelte',
  'Shell',
  'PowerShell',
  'SQL',
  'Lua',
  'Zig',
  'Solidity',
]);

export type SymbolKind = 'function' | 'class' | 'interface' | 'type' | 'enum' | 'method' | 'struct' | 'trait' | 'module' | 'constant' | 'variable';

export interface CodeSymbol {
  name: string;
  kind: SymbolKind;
  line: number;
  path: string;
  language: string;
  signature: string;
}

type Extractor = Array<{ re: RegExp; kind: SymbolKind }>;

const TS_JS: Extractor = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: 'function' },
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: 'class' },
  { re: /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: 'interface' },
  { re: /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/, kind: 'type' },
  { re: /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: 'enum' },
  { re: /^\s*(?:export\s+)?const\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*(?::[^=]+)?=>/, kind: 'function' },
  { re: /^\s*(?:export\s+)?const\s+([A-Z][A-Z0-9_]+)\s*=/, kind: 'constant' },
  { re: /^\s+(?:public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+|override\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/, kind: 'method' },
];

const EXTRACTORS: Record<string, Extractor> = {
  TypeScript: TS_JS,
  JavaScript: TS_JS,
  Vue: TS_JS,
  Svelte: TS_JS,
  Python: [
    { re: /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^\s*class\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^([A-Z][A-Z0-9_]+)\s*(?::[^=]+)?=/, kind: 'constant' },
  ],
  Go: [
    { re: /^func\s+\([^)]*\)\s*([A-Za-z_]\w*)/, kind: 'method' },
    { re: /^func\s+([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^type\s+([A-Za-z_]\w*)\s+struct/, kind: 'struct' },
    { re: /^type\s+([A-Za-z_]\w*)\s+interface/, kind: 'interface' },
    { re: /^type\s+([A-Za-z_]\w*)\s+/, kind: 'type' },
  ],
  Rust: [
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:const\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)/, kind: 'struct' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)/, kind: 'enum' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_]\w*)/, kind: 'trait' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_]\w*)/, kind: 'type' },
    { re: /^\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+([A-Za-z_]\w*)/, kind: 'module' },
  ],
  Java: [
    { re: /^\s*(?:public|private|protected)?\s*(?:abstract\s+|final\s+|static\s+)*(?:class|record)\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*(?:public|private|protected)?\s*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
    { re: /^\s*(?:public|private|protected)?\s*enum\s+([A-Za-z_]\w*)/, kind: 'enum' },
    { re: /^\s*(?:public|private|protected)\s+(?:static\s+|final\s+|abstract\s+|synchronized\s+)*[\w<>[\],\s]+\s+([A-Za-z_]\w*)\s*\(/, kind: 'method' },
  ],
  Kotlin: [
    { re: /^\s*(?:\w+\s+)*fun\s+(?:<[^>]*>\s*)?(?:[\w.]+\.)?([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^\s*(?:\w+\s+)*(?:class|object)\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*(?:\w+\s+)*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
  ],
  'C#': [
    { re: /^\s*(?:\w+\s+)*(?:class|record)\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*(?:\w+\s+)*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
    { re: /^\s*(?:\w+\s+)*struct\s+([A-Za-z_]\w*)/, kind: 'struct' },
    { re: /^\s*(?:\w+\s+)*enum\s+([A-Za-z_]\w*)/, kind: 'enum' },
    { re: /^\s*(?:public|private|protected|internal)\s+(?:static\s+|async\s+|virtual\s+|override\s+|abstract\s+)*[\w<>[\],.?\s]+\s+([A-Za-z_]\w*)\s*\(/, kind: 'method' },
  ],
  C: [{ re: /^[A-Za-z_][\w\s*]*\s\**([A-Za-z_]\w*)\s*\([^;]*$/, kind: 'function' }, { re: /^(?:typedef\s+)?struct\s+([A-Za-z_]\w*)/, kind: 'struct' }],
  'C++': [
    { re: /^\s*(?:class|struct)\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^[A-Za-z_][\w\s*&:<>,]*\s[*&]*([A-Za-z_][\w:]*)\s*\([^;]*$/, kind: 'function' },
  ],
  Swift: [
    { re: /^\s*(?:\w+\s+)*func\s+([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^\s*(?:\w+\s+)*(?:class|struct|actor)\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*(?:\w+\s+)*protocol\s+([A-Za-z_]\w*)/, kind: 'interface' },
    { re: /^\s*(?:\w+\s+)*enum\s+([A-Za-z_]\w*)/, kind: 'enum' },
  ],
  Ruby: [
    { re: /^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/, kind: 'method' },
    { re: /^\s*class\s+([A-Z]\w*)/, kind: 'class' },
    { re: /^\s*module\s+([A-Z]\w*)/, kind: 'module' },
  ],
  PHP: [
    { re: /^\s*(?:\w+\s+)*function\s+([A-Za-z_]\w*)/, kind: 'function' },
    { re: /^\s*(?:abstract\s+|final\s+)?class\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*interface\s+([A-Za-z_]\w*)/, kind: 'interface' },
    { re: /^\s*trait\s+([A-Za-z_]\w*)/, kind: 'trait' },
  ],
  Dart: [
    { re: /^\s*(?:abstract\s+)?class\s+([A-Za-z_]\w*)/, kind: 'class' },
    { re: /^\s*(?:[\w<>?]+\s+)+([A-Za-z_]\w*)\s*\([^;]*\)\s*(?:async\s*)?\{/, kind: 'function' },
  ],
  Elixir: [
    { re: /^\s*defmodule\s+([\w.]+)/, kind: 'module' },
    { re: /^\s*defp?\s+([a-z_]\w*[?!]?)/, kind: 'function' },
  ],
  Shell: [{ re: /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{/, kind: 'function' }],
  SQL: [{ re: /^\s*create\s+(?:or\s+replace\s+)?(?:table|view|function|procedure|index)\s+(?:if\s+not\s+exists\s+)?([\w."]+)/i, kind: 'type' }],
};
EXTRACTORS['C/C++ Header'] = EXTRACTORS['C++']!;

const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'else', 'do', 'try', 'new', 'constructor']);

export function extractSymbols(path: string, language: string, content: string): CodeSymbol[] {
  const extractor = EXTRACTORS[language];
  if (!extractor) return [];
  const out: CodeSymbol[] = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.length > 400) continue;
    for (const { re, kind } of extractor) {
      const m = re.exec(line);
      if (m?.[1] && !KEYWORDS.has(m[1])) {
        out.push({ name: m[1], kind, line: i + 1, path, language, signature: line.trim().slice(0, 200) });
        break;
      }
    }
  }
  return out;
}
