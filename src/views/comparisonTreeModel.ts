import type { ChangeStatus, FileChange } from '../comparison/types';

export type ComparisonNode =
  | { kind: 'repository'; root: string }
  | { kind: 'endpoint'; root: string; side: 'base' | 'target' }
  | { kind: 'changes'; root: string }
  | { kind: 'folder'; root: string; path: string }
  | { kind: 'file'; root: string; change: FileChange }
  | { kind: 'message'; root: string; text: string };

export const statusNames: Record<ChangeStatus, string> = {
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  U: 'Untracked',
  T: 'Type changed',
  X: 'Unmerged',
};

export function filterChanges(changes: readonly FileChange[], filter: string): FileChange[] {
  const terms = filter.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return [...changes];
  }
  return changes.filter(change => {
    const text = `${change.status} ${statusNames[change.status]} ${change.path} ${change.oldPath ?? ''}`.toLocaleLowerCase();
    return terms.every(term => /^[madrcutx]$/.test(term) ? change.status.toLowerCase() === term : text.includes(term));
  });
}

export function buildFileNodes(
  root: string,
  changes: readonly FileChange[],
  layout: 'tree' | 'list',
  folder = '',
): ComparisonNode[] {
  const sorted = [...changes].sort((a, b) => a.path.localeCompare(b.path));
  if (layout === 'list') {
    return sorted.map(change => ({ kind: 'file', root, change }));
  }
  const prefix = folder ? `${folder}/` : '';
  const folders = new Set<string>();
  const files: ComparisonNode[] = [];
  for (const change of sorted) {
    if (!change.path.startsWith(prefix)) {
      continue;
    }
    const tail = change.path.slice(prefix.length);
    const slash = tail.indexOf('/');
    if (slash === -1) {
      files.push({ kind: 'file', root, change });
    } else {
      folders.add(`${prefix}${tail.slice(0, slash)}`);
    }
  }
  return [
    ...[...folders].sort((a, b) => a.localeCompare(b)).map(path => ({ kind: 'folder' as const, root, path })),
    ...files,
  ];
}
