export type RefMap = Record<string, string>;

export interface OwnerConfig {
  name: string;
  kind: 'user' | 'org';
  minVisible: number;
}

export interface GuardConfig {
  version: 1;
  source: {
    github: {
      owners: OwnerConfig[];
      excludeForks: true;
      exclude: string[];
    };
  };
  destination: { gitlab: { visibility: 'private'; isolatedRepositoryIds?: number[] } };
  sync: { activityHours: number };
}

export interface GithubRepo {
  id?: number;
  full_name: string;
  name: string;
  clone_url: string;
  pushed_at: string | null;
  fork: boolean;
  owner: { login: string };
}

export interface PlannedItem {
  repositoryId?: number;
  name: string;
  repo: string;
  owner: string;
  target: string;
  refs: RefMap;
  pushedAt: string | null;
  carriedFromPrevious: boolean;
}

export interface PlanError { name: string; reason: string; kind?: 'destination_missing' | 'refs_mismatch' }
export interface TransferOutcome { failed: boolean; rateLimited: string[] }
export type TransferPort = (owner: string, namespace: string, names: string[], excludes: string[],
  workspace: string, ghToken: string, glToken: string, timeoutMs: number, items: ReadonlyArray<PlannedItem>) => TransferOutcome | Promise<TransferOutcome>;
export interface Plan {
  version: 1;
  startedAt: string;
  examined: number;
  matched: number;
  cached: number;
  empty: number;
  queued: PlannedItem[];
  errors: PlanError[];
}

export interface VerifiedRepo {
  target: string;
  fingerprint: string;
  verifiedAt: string;
}
export type VerifiedRepos = Record<string, VerifiedRepo>;

export interface Pending {
  version: 1;
  names: string[];
  verified?: VerifiedRepos;
}

export interface PostResult {
  version: 1;
  verified: string[];
  pending: PlanError[];
}
