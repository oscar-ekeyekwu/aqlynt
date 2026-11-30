import type { CapabilityId } from '../../shared/capabilities';
import { CAPABILITIES } from '../../shared/capabilities';
import type { ActorDTO, ApprovalDecision, ApprovalRequestDTO } from '../../shared/models';
import { TypedEmitter } from '../util/emitter';
import { newId, nowIso } from '../util/ids';

export type RememberScope = 'once' | 'session' | 'project';

export interface ApprovalOutcome {
  approved: boolean;
  reason: 'user' | 'expired' | 'cancelled';
  remember: RememberScope;
}

export interface ApprovalInput {
  projectId: string;
  capability: CapabilityId;
  actor: ActorDTO;
  title: string;
  detail: string;
  diff?: string;
  taskId?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

interface Pending {
  dto: ApprovalRequestDTO;
  resolve: (o: ApprovalOutcome) => void;
  timer: NodeJS.Timeout;
}

/**
 * Human-in-the-loop approval queue. Requests block the caller until the user decides,
 * the request expires (treated as rejection) or the originating operation is cancelled.
 */
export class ApprovalBroker {
  private readonly pending = new Map<string, Pending>();
  readonly events = new TypedEmitter<{ changed: ApprovalRequestDTO[] }>();

  list(): ApprovalRequestDTO[] {
    return [...this.pending.values()].map((p) => p.dto);
  }

  request(input: ApprovalInput): Promise<ApprovalOutcome> {
    const info = CAPABILITIES[input.capability];
    const rememberOptions: ApprovalRequestDTO['rememberOptions'] = ['once'];
    if (input.actor.sessionId) rememberOptions.push('session');
    if (info.allowedDecisions.includes('allow') && info.risk !== 'critical') rememberOptions.push('project');

    const dto: ApprovalRequestDTO = {
      id: newId('apr'),
      projectId: input.projectId,
      capability: input.capability,
      risk: info.risk,
      actor: input.actor,
      title: input.title,
      detail: input.detail,
      ...(input.diff ? { diff: input.diff } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      createdAt: nowIso(),
      expiresAt: new Date(Date.now() + input.timeoutMs).toISOString(),
      rememberOptions,
    };

    return new Promise<ApprovalOutcome>((resolve) => {
      const finish = (o: ApprovalOutcome): void => {
        const p = this.pending.get(dto.id);
        if (!p) return;
        clearTimeout(p.timer);
        this.pending.delete(dto.id);
        input.signal?.removeEventListener('abort', onAbort);
        this.events.emit('changed', this.list());
        resolve(o);
      };
      const onAbort = (): void => finish({ approved: false, reason: 'cancelled', remember: 'once' });
      if (input.signal?.aborted) {
        resolve({ approved: false, reason: 'cancelled', remember: 'once' });
        return;
      }
      input.signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => finish({ approved: false, reason: 'expired', remember: 'once' }), input.timeoutMs);
      this.pending.set(dto.id, { dto, resolve: finish, timer });
      this.events.emit('changed', this.list());
    });
  }

  resolve(id: string, decision: ApprovalDecision, remember: RememberScope = 'once'): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    const allowedRemember = p.dto.rememberOptions.includes(remember) ? remember : 'once';
    p.resolve({ approved: decision === 'approve', reason: 'user', remember: allowedRemember });
    return true;
  }

  cancelWhere(predicate: (dto: ApprovalRequestDTO) => boolean): void {
    for (const p of [...this.pending.values()]) {
      if (predicate(p.dto)) p.resolve({ approved: false, reason: 'cancelled', remember: 'once' });
    }
  }
}
