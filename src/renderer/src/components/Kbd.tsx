const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

const LABELS: Record<string, string> = IS_MAC
  ? { mod: '⌘', shift: '⇧', alt: '⌥', enter: '↩', escape: 'Esc', up: '↑', down: '↓' }
  : { mod: 'Ctrl', shift: 'Shift', alt: 'Alt', enter: 'Enter', escape: 'Esc', up: '↑', down: '↓' };

/** Formats a shortcut such as "mod+shift+k" for the current platform ("Ctrl+Shift+K" / "⌘⇧K"). */
export function formatShortcut(keys: string): string {
  const parts = keys.split('+').map((k) => LABELS[k] ?? (k.length === 1 ? k.toUpperCase() : k));
  return parts.join(IS_MAC ? '' : '+');
}

export function Kbd({ keys }: { keys: string }) {
  const parts = keys.split('+').map((k) => LABELS[k] ?? (k.length === 1 ? k.toUpperCase() : k));
  return (
    <kbd className="kbd" aria-label={formatShortcut(keys)}>
      {parts.map((p, i) => (
        <span key={i}>{p}</span>
      ))}
    </kbd>
  );
}

/** True when a keyboard event matches a shortcut string like "mod+k" or "mod+shift+p". */
export function matchesShortcut(e: KeyboardEvent, keys: string): boolean {
  const parts = keys.toLowerCase().split('+');
  const key = parts[parts.length - 1];
  const wantMod = parts.includes('mod');
  const wantShift = parts.includes('shift');
  const wantAlt = parts.includes('alt');
  const mod = IS_MAC ? e.metaKey : e.ctrlKey;
  if (wantMod !== mod || wantShift !== e.shiftKey || wantAlt !== e.altKey) return false;
  if (!IS_MAC && e.metaKey) return false;
  const pressed = e.key.toLowerCase();
  if (key === ',') return pressed === ',' || e.code === 'Comma';
  if (key && /^[0-9]$/.test(key)) return e.code === `Digit${key}`;
  return pressed === key || e.code === `Key${(key ?? '').toUpperCase()}`;
}
