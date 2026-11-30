/** Error with a stable machine-readable code, safe to surface to the renderer. */
export class AqlyntError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'AqlyntError';
  }
}

export const ErrorCodes = {
  NotFound: 'not_found',
  InvalidInput: 'invalid_input',
  PermissionDenied: 'permission_denied',
  ApprovalRejected: 'approval_rejected',
  ApprovalExpired: 'approval_expired',
  PathOutsideProject: 'path_outside_project',
  Conflict: 'conflict',
  Unavailable: 'unavailable',
  Timeout: 'timeout',
  ProviderError: 'provider_error',
  AgentError: 'agent_error',
  Internal: 'internal',
} as const;

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function isAqlyntError(err: unknown): err is AqlyntError {
  return err instanceof AqlyntError;
}
