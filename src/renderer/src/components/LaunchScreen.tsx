import { useId } from 'react';
import { SYMBOL } from './brandPaths';
import { Wordmark } from './Icon';

/** Length of the launch sequence. The workspace is revealed when both this and start-up are done. */
export const LAUNCH_MS = 1150;

/**
 * Start-up screen. The two piers rise from the ground line, then the keystone is set and the arch
 * stands: the brand idea, played once per launch. With reduced motion it is shown still.
 * `leaving` fades it out over the workspace that has rendered underneath.
 */
export function LaunchScreen({ status, leaving = false }: { status: string; leaving?: boolean }) {
  const clipId = `launch-ground-${useId().replace(/[^\w-]/g, '')}`;
  return (
    <div className={`launch${leaving ? ' leaving' : ''}`} role="status" aria-live="polite">
      <div className="launch-inner">
        <svg className="launch-mark" width="88" height="88" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
          <defs>
            <clipPath id={clipId}>
              <rect x="0" y="-40" width="96" height="132" />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <path className="launch-pier" d={SYMBOL.left} />
            <path className="launch-pier right" d={SYMBOL.right} />
          </g>
          <path className="launch-key" d={SYMBOL.keystone} />
        </svg>
        <span className="launch-word">
          <Wordmark capHeight={15} />
        </span>
        <span className="launch-status">{status}</span>
      </div>
    </div>
  );
}
