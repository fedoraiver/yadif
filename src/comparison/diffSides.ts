import type { FileChange } from './types';

export interface DiffSide {
  path: string;
  empty: boolean;
}

export function diffSides(change: FileChange): { base: DiffSide; target: DiffSide } {
  return {
    base: {
      path: (change.status === 'R' || change.status === 'C') ? change.oldPath ?? change.path : change.path,
      empty: change.status === 'A' || change.status === 'U',
    },
    target: {
      path: change.path,
      empty: change.status === 'D',
    },
  };
}
