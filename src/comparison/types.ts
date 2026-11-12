export type Endpoint =
  | { kind: 'revision'; ref: string; label: string }
  | { kind: 'workingTree'; label: string }
  | { kind: 'index'; label: string };

export type ResolvedEndpoint =
  | { kind: 'revision'; ref: string; label: string; sha: string }
  | { kind: 'workingTree'; label: string }
  | { kind: 'index'; label: string };

export interface ComparisonSelection {
  base: Endpoint;
  target: Endpoint;
}

export type ChangeStatus = 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | 'T' | 'X';

export interface FileChange {
  status: ChangeStatus;
  path: string;
  oldPath?: string;
  score?: number;
}

export interface ComparisonResult {
  base: ResolvedEndpoint;
  target: ResolvedEndpoint;
  changes: FileChange[];
}

export interface RepositoryComparison {
  root: string;
  name: string;
  selection?: ComparisonSelection;
  result?: ComparisonResult;
  loading: boolean;
  error?: string;
}

export interface RevisionEntry {
  ref: string;
  label: string;
  description: string;
  detail?: string;
}

export const workingTree = (): Endpoint => ({ kind: 'workingTree', label: 'Working Tree' });
export const index = (): Endpoint => ({ kind: 'index', label: 'Index' });
export const head = (): Endpoint => ({ kind: 'revision', ref: 'HEAD', label: 'HEAD' });
