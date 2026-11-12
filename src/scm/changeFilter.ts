import type { ChangeStatus, FileChange } from '../comparison/types';

export const statusNames: Record<ChangeStatus, string> = {
  M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed',
  C: 'Copied', U: 'Untracked', T: 'Type changed', X: 'Unmerged',
};

export function filterChanges(changes: readonly FileChange[], filter: string): FileChange[] {
  const terms = filter.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) { return [...changes]; }
  return changes.filter(change => {
    const text = `${change.status} ${statusNames[change.status]} ${change.path} ${change.oldPath ?? ''}`.toLocaleLowerCase();
    return terms.every(term => /^[madrcutx]$/.test(term) ? change.status.toLowerCase() === term : text.includes(term));
  });
}
