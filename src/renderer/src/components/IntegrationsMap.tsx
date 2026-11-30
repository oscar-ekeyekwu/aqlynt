import { Icon } from './Icon';
import type { IconName } from './Icon';
import { useNav } from '../workspace/nav';
import type { SectionId } from '../workspace/nav';

const PARTS: Array<{ id: SectionId; icon: IconName; title: string; text: string }> = [
  { id: 'agents', icon: 'cpu', title: 'Agents', text: 'Who does the work — external coding agents (ACP) or AQLYNT’s native agent.' },
  { id: 'providers', icon: 'layers', title: 'Model providers', text: 'The models behind native agents. External agents bring their own.' },
  { id: 'mcp', icon: 'plug', title: 'MCP', text: 'The controlled tools every agent uses to read, search, test and propose changes.' },
  { id: 'tools', icon: 'package', title: 'Toolchain', text: 'Git, test runners and build systems on this machine that those tools rely on.' },
];

/** Shows how agents, providers, MCP and the toolchain relate, highlighting the current page. */
export function IntegrationsMap({ current }: { current: SectionId }) {
  const { navigate } = useNav();
  return (
    <nav className="how cols-4" aria-label="How integrations fit together">
      {PARTS.map((p) => {
        const active = p.id === current;
        return (
          <button
            key={p.id}
            type="button"
            className="how-step"
            aria-current={active ? 'page' : undefined}
            onClick={() => !active && navigate(p.id)}
          >
            <span className="how-num">
              <Icon name={p.icon} size={15} />
            </span>
            <strong>{p.title}</strong>
            <span>{p.text}</span>
          </button>
        );
      })}
    </nav>
  );
}
