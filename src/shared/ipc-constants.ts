/**
 * Dependency-free IPC constants. Imported by the sandboxed preload, which must stay tiny
 * and must not pull in validation libraries or domain logic.
 */
export const IPC_INVOKE_CHANNEL = 'aqlynt:invoke';
export const IPC_EVENT_CHANNEL = 'aqlynt:event';

export const IPC_EVENT_NAMES = [
  'approvals.changed',
  'session.event',
  'sessions.changed',
  'agents.changed',
  'changes.changed',
  'ledger.appended',
  'updates.status',
  'orchestration.changed',
  'knowledge.changed',
  'toast',
] as const;
