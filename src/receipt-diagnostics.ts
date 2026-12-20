import { ApiError } from './api';

const stages = ['reconcile_inventory', 'github_inventory', 'github_account', 'gitlab_account',
  'gitlab_group', 'source_visibility', 'local_state', 'preflight', 'transfer_verify'] as const;
const codes = ['provider_http', 'request_failed', 'account_mismatch', 'visibility_below_minimum',
  'retry_source_not_visible', 'isolated_source_unavailable', 'failed'] as const;
type Stage = typeof stages[number];
type Code = typeof codes[number];
type Diagnostic = { stage: Stage; code: Code; httpStatus?: number };

export function sanitizeDiagnostic(value: any): Diagnostic | undefined {
  if (!value || !stages.includes(value.stage) || !codes.includes(value.code)) return undefined;
  const { stage, code, httpStatus } = value;
  return { stage, code, ...(code === 'provider_http' && Number.isInteger(httpStatus) &&
    httpStatus >= 400 && httpStatus < 600 ? { httpStatus } : {}) };
}

export class BackupFailure extends Error {
  constructor(public readonly diagnostic: Diagnostic, message: string, cause?: unknown) {
    super(message, { cause });
  }
}

export async function inspectProvider<T>(stage: Stage, operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) {
    const diagnostic: Diagnostic = error instanceof ApiError ?
      { stage, code: 'provider_http', httpStatus: error.status } : { stage, code: 'request_failed' };
    throw new BackupFailure(diagnostic, error instanceof Error ? error.message : 'Backup provider failed', error);
  }
}

export function failureDiagnostic(error: unknown, fallback: Stage): Diagnostic {
  return error instanceof BackupFailure ? sanitizeDiagnostic(error.diagnostic)! : { stage: fallback, code: 'failed' };
}
