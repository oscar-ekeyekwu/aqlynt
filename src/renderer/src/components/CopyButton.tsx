import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { Tooltip } from './Tooltip';

/** Copies text to the clipboard and confirms in place (no toast for a routine action). */
export function CopyButton({ text, label = 'Copy', size = 'sm' }: { text: string; label?: string; size?: 'sm' | 'md' }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return undefined;
    const id = window.setTimeout(() => setState('idle'), 1600);
    return () => window.clearTimeout(id);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      setState('failed');
    }
  };

  const tip = state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed — select and press Ctrl+C' : label;
  return (
    <Tooltip label={tip} side="top">
      <button
        type="button"
        className={`btn ghost ${size === 'sm' ? 'sm' : ''} icon-only`}
        onClick={() => void copy()}
        aria-label={label}
      >
        <Icon name={state === 'copied' ? 'check' : 'copy'} size={size === 'sm' ? 13 : 15} />
      </button>
    </Tooltip>
  );
}
