import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon';
import type { IconName } from '../components/Icon';
import { Kbd } from '../components/Kbd';

export interface Command {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: IconName;
  shortcut?: string;
  keywords?: string;
  run: () => void;
}

/**
 * Ranks a command against a query: prefix > word start > substring > all words present (any
 * order, so "toggle activity" finds "Show activity panel") > subsequence. 0 = no match.
 */
export function scoreCommand(cmd: Command, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const label = cmd.label.toLowerCase();
  const hay = `${label} ${cmd.keywords ?? ''} ${cmd.group} ${cmd.hint ?? ''}`.toLowerCase();
  if (label.startsWith(q)) return 100 - label.length / 100;
  if (label.split(/[\s/:·-]+/).some((w) => w.startsWith(q))) return 80;
  if (label.includes(q)) return 60;
  if (hay.includes(q)) return 40;
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1 && words.every((w) => hay.includes(w))) return 35 + (words.filter((w) => label.includes(w)).length / words.length) * 10;
  // Loose subsequence matching only against the label, so descriptions do not add noise.
  let i = 0;
  for (const ch of label) {
    if (ch === q[i]) i += 1;
    if (i === q.length) return 20 - Math.min(10, label.length / 10);
  }
  return 0;
}

const GROUP_LIMIT = 7;

export function CommandPalette({ open, commands, onClose }: { open: boolean; commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<Element | null>(null);

  // Focus in a layout effect (synchronously on open) so keystrokes typed right after the
  // shortcut land in the search field instead of being lost.
  useLayoutEffect(() => {
    if (!open) return undefined;
    restoreFocus.current = document.activeElement;
    setQuery('');
    setActive(0);
    inputRef.current?.focus();
    return () => {
      const prev = restoreFocus.current;
      if (prev instanceof HTMLElement && document.contains(prev)) prev.focus();
    };
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) {
      const groups = new Map<string, Command[]>();
      for (const c of commands) {
        const list = groups.get(c.group) ?? [];
        if (list.length < GROUP_LIMIT) list.push(c);
        groups.set(c.group, list);
      }
      return Array.from(groups.entries()).flatMap(([group, items]) => items.map((c, i) => ({ c, header: i === 0 ? group : null })));
    }
    return commands
      .map((c) => ({ c, s: scoreCommand(c, q) }))
      .filter((r) => r.s > 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 50)
      .map((r) => ({ c: r.c, header: null as string | null }));
  }, [commands, query]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const runAt = (i: number) => {
    const r = results[i];
    if (!r) return;
    onClose();
    // Let the palette unmount (and restore focus) before the command moves focus elsewhere.
    window.setTimeout(() => r.c.run(), 0);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(results.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Home' && e.ctrlKey) {
      setActive(0);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      runAt(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      e.preventDefault();
    }
  };

  const activeId = results[active] ? `cmd-${results[active].c.id}` : undefined;

  return createPortal(
    <div className="palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette" onKeyDown={onKeyDown}>
        <div className="palette-search">
          <Icon name="search" size={17} />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            placeholder="Search views, sessions, projects and actions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          <Kbd keys="escape" />
        </div>
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef} aria-label="Commands">
          {results.length === 0 ? <div className="palette-empty">No matching command. Try a view name, a session title or “theme”.</div> : null}
          {results.map((r, i) => (
            <div key={r.c.id} role="presentation">
              {r.header ? (
                <div className="palette-group eyebrow" role="presentation">
                  {r.header}
                </div>
              ) : null}
              <button
                type="button"
                id={`cmd-${r.c.id}`}
                role="option"
                aria-selected={i === active}
                data-index={i}
                className="palette-item"
                tabIndex={-1}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => runAt(i)}
              >
                <Icon name={r.c.icon} size={16} />
                <span className="grow truncate">{r.c.label}</span>
                {query.trim() ? <span className="palette-hint">{r.c.group}</span> : r.c.hint ? <span className="palette-hint">{r.c.hint}</span> : null}
                {r.c.shortcut ? <Kbd keys={r.c.shortcut} /> : null}
              </button>
            </div>
          ))}
        </div>
        <div className="palette-footer">
          <span className="row tight">
            <Kbd keys="up" />
            <Kbd keys="down" /> navigate
          </span>
          <span className="row tight">
            <Kbd keys="enter" /> run
          </span>
          <span className="grow" />
          <span className="row tight">
            <Kbd keys="mod+k" /> toggle
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
