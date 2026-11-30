import type { ReactNode } from 'react';
import { CopyButton } from './CopyButton';

/**
 * A deliberately small Markdown renderer for agent output. It builds React elements only —
 * nothing is ever interpreted as HTML — and tolerates partial input while a message streams
 * (an unclosed code fence renders as code until it closes).
 *
 * Supported: fenced code, headings, bullet/numbered lists, block quotes, paragraphs,
 * inline code, bold, and https links (opened through the main process).
 */

type Block =
  | { kind: 'code'; lang: string; text: string; closed: boolean }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'para'; text: string };

const FENCE = /^\s{0,3}(```|~~~)\s*([\w.+#-]*)\s*$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*)$/;
const LIST = /^\s{0,6}([-*+]|\d{1,3}[.)])\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let quote: string[] = [];

  const flush = () => {
    if (para.length) blocks.push({ kind: 'para', text: para.join('\n') });
    if (list) blocks.push({ kind: 'list', ...list });
    if (quote.length) blocks.push({ kind: 'quote', text: quote.join('\n') });
    para = [];
    list = null;
    quote = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line);
    if (fence) {
      flush();
      const marker = fence[1] ?? '```';
      const body: string[] = [];
      let closed = false;
      i += 1;
      for (; i < lines.length; i++) {
        const l = lines[i] ?? '';
        if (l.trim().startsWith(marker)) {
          closed = true;
          break;
        }
        body.push(l);
      }
      blocks.push({ kind: 'code', lang: fence[2] ?? '', text: body.join('\n'), closed });
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' });
      continue;
    }
    const item = LIST.exec(line);
    if (item) {
      const ordered = /\d/.test(item[1] ?? '');
      if (para.length || quote.length || (list && list.ordered !== ordered)) flush();
      if (!list) list = { ordered, items: [] };
      list.items.push(item[2] ?? '');
      continue;
    }
    const q = QUOTE.exec(line);
    if (q) {
      if (para.length || list) flush();
      quote.push(q[1] ?? '');
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      const last = list.items.length - 1;
      list.items[last] = `${list.items[last] ?? ''}\n${line.trim()}`;
      continue;
    }
    if (list || quote.length) flush();
    para.push(line);
  }
  flush();
  return blocks;
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\[[^\]\n]+\]\(https:\/\/[^)\s]+\))/g;

function renderInline(text: string, onLink?: (url: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(INLINE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(...withBreaks(text.slice(last, idx), key++));
    const token = m[0];
    if (m[1]) out.push(<code key={key++}>{token.slice(1, -1)}</code>);
    else if (m[2]) out.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    else if (m[3]) {
      const close = token.indexOf('](');
      const label = token.slice(1, close);
      const url = token.slice(close + 2, -1);
      out.push(
        onLink ? (
          <button key={key++} type="button" className="link" title={url} onClick={() => onLink(url)}>
            {label}
          </button>
        ) : (
          <span key={key++} title={url}>
            {label}
          </span>
        ),
      );
    }
    last = idx + token.length;
  }
  if (last < text.length) out.push(...withBreaks(text.slice(last), key++));
  return out;
}

function withBreaks(text: string, key: number): ReactNode[] {
  const parts = text.split('\n');
  return parts.flatMap((p, i) => (i === 0 ? [p] : [<br key={`${key}-br-${i}`} />, p]));
}

export function CodeBlock({ code, lang, terminal = false, wrap = false }: { code: string; lang?: string; terminal?: boolean; wrap?: boolean }) {
  return (
    <div className={['codeblock', terminal ? 'terminal' : '', wrap ? 'wrap' : ''].filter(Boolean).join(' ')}>
      <div className="codeblock-head">
        <span className="grow">{lang || (terminal ? 'output' : 'code')}</span>
        <CopyButton text={code} label="Copy code" />
      </div>
      <pre>{code}</pre>
    </div>
  );
}

export function Markdown({ text, onLink }: { text: string; onLink?: (url: string) => void }) {
  const blocks = parseBlocks(text);
  return (
    <div className="md">
      {blocks.map((b, i) => {
        switch (b.kind) {
          case 'code':
            return <CodeBlock key={i} code={b.text} lang={b.lang} terminal={/^(sh|bash|shell|console|powershell|ps1|cmd|zsh)$/i.test(b.lang)} />;
          case 'heading':
            return b.level <= 2 ? <h3 key={i}>{renderInline(b.text, onLink)}</h3> : <h4 key={i}>{renderInline(b.text, onLink)}</h4>;
          case 'list': {
            const items = b.items.map((it, j) => <li key={j}>{renderInline(it, onLink)}</li>);
            return b.ordered ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
          }
          case 'quote':
            return <blockquote key={i}>{renderInline(b.text, onLink)}</blockquote>;
          default:
            return <p key={i}>{renderInline(b.text, onLink)}</p>;
        }
      })}
    </div>
  );
}
