import type { Endpoint, RepositoryComparison, ResolvedEndpoint } from '../comparison/types';

interface ComparisonSummary {
  title: string;
  tooltip: string;
}

function visibleText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, character => {
    if (character === '\n') { return '\\n'; }
    if (character === '\r') { return '\\r'; }
    if (character === '\t') { return '\\t'; }
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

function compactEndpoint(endpoint: Endpoint | undefined, side: 'Base' | 'Target'): string {
  if (!endpoint) { return `Select ${side}`; }
  if (endpoint.kind === 'workingTree') { return 'Working Tree'; }
  if (endpoint.kind === 'index') { return 'Index'; }
  const reference = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(endpoint.ref)
    ? endpoint.ref.slice(0, 8) : endpoint.ref.replace(/^refs\/(?:heads|tags|remotes)\//, '');
  return visibleText(reference).replace(/\$\(/g, '\\$(');
}

function fullEndpoint(endpoint: Endpoint | ResolvedEndpoint | undefined, side: 'Base' | 'Target'): string {
  if (!endpoint) { return `Select ${side}`; }
  const label = visibleText(endpoint.label);
  if (endpoint.kind !== 'revision') { return label; }
  const sha = 'sha' in endpoint ? endpoint.sha : undefined;
  const reference = endpoint.ref !== endpoint.label && endpoint.ref !== sha ? ` [${visibleText(endpoint.ref)}]` : '';
  const commit = sha && sha !== endpoint.label ? ` (${visibleText(sha)})` : '';
  return label + reference + commit;
}

export function formatComparisonSummary(repository: RepositoryComparison): ComparisonSummary {
  const base = repository.result?.base ?? repository.selection?.base;
  const target = repository.result?.target ?? repository.selection?.target;
  return {
    title: `${compactEndpoint(base, 'Base')} → ${compactEndpoint(target, 'Target')}`,
    tooltip: `Repository: ${visibleText(repository.root)}\nBase: ${fullEndpoint(base, 'Base')}\nTarget: ${fullEndpoint(target, 'Target')}`,
  };
}
