import type { AgentDescriptor } from './types';

/**
 * Known external coding agents. Nothing here is bundled: each agent is an optional,
 * separately licensed external program that the user installs and authenticates themselves.
 * Launch commands are editable in the UI because agents change their CLIs over time.
 */
export const BUILTIN_AGENTS: AgentDescriptor[] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    description:
      "Runs your installed Claude Code CLI, unmodified, under your own sign-in: a Claude Pro, Max, Team or Enterprise subscription, or an API key. Its built-in shell and file tools are switched off, so it works only through AQLYNT's tools, permissions and change proposals.",
    runtime: 'claude-code',
    vendor: 'Anthropic',
    homepage: 'https://code.claude.com/docs',
    source: 'builtin',
    enabled: true,
    // Only --model, --effort and --fallback-model may be added (for example `--model opus`).
    launch: { command: 'claude', args: [] },
    install: {
      instructions: 'Install Claude Code (https://code.claude.com/docs/en/setup), then run `claude` once in a terminal and sign in with your Claude account. AQLYNT never sees your Claude credentials.',
      command: { command: 'npm', args: ['install', '-g', '@anthropic-ai/claude-code'] },
      homepage: 'https://code.claude.com/docs/en/setup',
      license: "Proprietary (© Anthropic PBC; use is subject to Anthropic's terms)",
    },
    profile: { strengths: ['implement', 'refactor', 'debug', 'review', 'architecture'], canEditFiles: true, canRunCommands: true, supportsMcp: true, locality: 'remote', costTier: 'unknown' },
  },
  {
    id: 'claude-agent',
    name: 'Claude Agent (ACP adapter)',
    // Anthropic does not allow third-party products built on its Agent SDK (which this adapter uses) to
    // offer claude.ai sign-in, so subscription users are pointed at the Claude Code agent instead.
    description: "Anthropic's Claude coding agent via the ACP adapter, billed to an Anthropic API key (ANTHROPIC_API_KEY). To use a Claude subscription, use the Claude Code agent instead.",
    runtime: 'acp',
    vendor: 'Anthropic',
    homepage: 'https://github.com/agentclientprotocol/claude-agent-acp',
    source: 'builtin',
    enabled: true,
    launch: { command: 'claude-agent-acp', args: [] },
    fallbackLaunches: [{ command: 'npx', args: ['-y', '@agentclientprotocol/claude-agent-acp'] }],
    install: {
      instructions: 'Install the adapter with `npm install -g @agentclientprotocol/claude-agent-acp` (requires Node.js), then set ANTHROPIC_API_KEY. To use a Claude subscription, use the Claude Code agent instead.',
      command: { command: 'npm', args: ['install', '-g', '@agentclientprotocol/claude-agent-acp'] },
      homepage: 'https://github.com/agentclientprotocol/claude-agent-acp',
    },
    profile: { strengths: ['implement', 'refactor', 'debug', 'review', 'architecture'], canEditFiles: true, canRunCommands: true, supportsMcp: true, contextWindow: 1_000_000, locality: 'remote', costTier: 'medium' },
  },
  {
    id: 'codex',
    name: 'Codex (ACP adapter)',
    description: "OpenAI's Codex agent via the ACP adapter. Uses your Codex login or OPENAI_API_KEY.",
    runtime: 'acp',
    vendor: 'OpenAI',
    homepage: 'https://github.com/agentclientprotocol/codex-acp',
    source: 'builtin',
    enabled: true,
    launch: { command: 'codex-acp', args: [] },
    fallbackLaunches: [{ command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp'] }],
    install: {
      instructions: 'Install with `npm install -g @agentclientprotocol/codex-acp` (requires Node.js) and sign in to Codex or set OPENAI_API_KEY.',
      command: { command: 'npm', args: ['install', '-g', '@agentclientprotocol/codex-acp'] },
      homepage: 'https://github.com/agentclientprotocol/codex-acp',
    },
    profile: { strengths: ['implement', 'debug', 'test', 'refactor'], canEditFiles: true, canRunCommands: true, supportsMcp: true, locality: 'remote', costTier: 'medium' },
  },
  {
    id: 'gemini-cli',
    name: 'Gemini CLI',
    description: "Google's Gemini CLI in ACP mode. The ACP flag has changed between releases — adjust the arguments if your version differs.",
    runtime: 'acp',
    vendor: 'Google',
    homepage: 'https://github.com/google-gemini/gemini-cli',
    source: 'builtin',
    enabled: true,
    launch: { command: 'gemini', args: ['--experimental-acp'] },
    install: {
      instructions: 'Install with `npm install -g @google/gemini-cli` and sign in. Check `gemini --help` for the ACP flag supported by your version.',
      homepage: 'https://github.com/google-gemini/gemini-cli',
    },
    profile: { strengths: ['understand', 'architecture', 'implement'], canEditFiles: true, canRunCommands: true, supportsMcp: true, contextWindow: 1_000_000, locality: 'remote', costTier: 'low' },
  },
  {
    id: 'goose',
    name: 'Goose',
    description: 'Block’s open-source agent in ACP mode (works with many model providers, including local models).',
    runtime: 'acp',
    vendor: 'Block',
    homepage: 'https://github.com/block/goose',
    source: 'builtin',
    enabled: true,
    launch: { command: 'goose', args: ['acp'] },
    install: { instructions: 'Install Goose from https://block.github.io/goose and configure a provider. Verify the ACP subcommand with `goose --help`.', homepage: 'https://github.com/block/goose' },
    profile: { strengths: ['implement', 'general'], canEditFiles: true, canRunCommands: true, supportsMcp: true, locality: 'remote', costTier: 'unknown' },
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    description: 'Open-source terminal coding agent in ACP mode (provider-agnostic).',
    runtime: 'acp',
    vendor: 'SST',
    homepage: 'https://github.com/sst/opencode',
    source: 'builtin',
    enabled: true,
    launch: { command: 'opencode', args: ['acp'] },
    install: { instructions: 'Install OpenCode from https://opencode.ai and configure a provider. Verify the ACP subcommand with `opencode --help`.', homepage: 'https://opencode.ai' },
    profile: { strengths: ['implement', 'general'], canEditFiles: true, canRunCommands: true, supportsMcp: true, locality: 'remote', costTier: 'unknown' },
  },
];
