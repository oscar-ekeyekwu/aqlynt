import type { CapabilityId } from '../../shared/capabilities';
import type { ActorDTO } from '../../shared/models';
import type { LedgerService } from '../ledger/ledger';
import { AqlyntError, ErrorCodes } from '../util/errors';
import type { ApprovalBroker } from './approvals';
import type { PermissionService } from './policy';

export interface AuthorizeInput {
  projectId: string;
  capability: CapabilityId;
  actor: ActorDTO;
  title: string;
  detail: string;
  diff?: string;
  sessionId?: string;
  taskId?: string;
  grantKey?: string;
  destinationLocal?: boolean;
  signal?: AbortSignal;
}

export interface Authorization {
  via: 'policy' | 'grant' | 'user';
  reason: string;
}

/**
 * The single authorization path for every agent- or tool-initiated operation:
 * policy decision → (optional) human approval → remembered grant → audit record.
 */
export class Guard {
  constructor(
    private readonly permissions: PermissionService,
    private readonly approvals: ApprovalBroker,
    private readonly ledger: LedgerService,
    private readonly approvalTimeoutMs: () => Promise<number>,
  ) {}

  async authorize(input: AuthorizeInput): Promise<Authorization> {
    const { decision, reason } = await this.permissions.decide({
      projectId: input.projectId,
      capability: input.capability,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.grantKey ? { grantKey: input.grantKey } : {}),
      ...(input.destinationLocal !== undefined ? { destinationLocal: input.destinationLocal } : {}),
    });

    if (decision === 'allow') return { via: reason.includes('session') ? 'grant' : 'policy', reason };

    const base = {
      actor: input.actor,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
    };

    if (decision === 'deny') {
      await this.ledger.append(input.projectId, {
        ...base,
        type: 'permission.denied',
        summary: `Denied: ${input.title}`,
        data: { capability: input.capability, reason, detail: input.detail },
      });
      throw new AqlyntError(ErrorCodes.PermissionDenied, `Permission denied by ${reason}: ${input.title}`, { capability: input.capability });
    }

    await this.ledger.append(input.projectId, {
      ...base,
      type: 'approval.requested',
      summary: `Approval requested: ${input.title}`,
      data: { capability: input.capability, detail: input.detail },
    });
    const outcome = await this.approvals.request({
      projectId: input.projectId,
      capability: input.capability,
      actor: { ...input.actor, ...(input.sessionId ? { sessionId: input.sessionId } : {}) },
      title: input.title,
      detail: input.detail,
      ...(input.diff ? { diff: input.diff } : {}),
      ...(input.taskId ? { taskId: input.taskId } : {}),
      timeoutMs: await this.approvalTimeoutMs(),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    await this.ledger.append(input.projectId, {
      ...base,
      type: 'approval.resolved',
      summary: `${outcome.approved ? 'Approved' : 'Rejected'}: ${input.title}`,
      data: { capability: input.capability, approved: outcome.approved, reason: outcome.reason, remember: outcome.remember },
    });

    if (!outcome.approved) {
      throw new AqlyntError(
        outcome.reason === 'expired' ? ErrorCodes.ApprovalExpired : ErrorCodes.ApprovalRejected,
        outcome.reason === 'expired' ? `Approval expired: ${input.title}` : outcome.reason === 'cancelled' ? `Cancelled: ${input.title}` : `Rejected by user: ${input.title}`,
      );
    }
    if (outcome.remember === 'session' && input.sessionId) {
      this.permissions.grantForSession(input.sessionId, input.grantKey ?? input.capability);
    } else if (outcome.remember === 'project') {
      await this.permissions.setRule(input.projectId, input.capability, 'allow');
    }
    return { via: 'user', reason: 'approved by user' };
  }
}
