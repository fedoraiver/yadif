import { ComparisonSelection, Endpoint, head, index, workingTree } from './types';

export function isEndpoint(value: unknown): value is Endpoint {
  if (!value || typeof value !== 'object') { return false; }
  const endpoint = value as Partial<Endpoint>;
  return typeof endpoint.label === 'string' && (
    endpoint.kind === 'workingTree' || endpoint.kind === 'index' ||
    (endpoint.kind === 'revision' && typeof endpoint.ref === 'string' && endpoint.ref.length > 0)
  );
}

export function isSelection(value: unknown): value is ComparisonSelection {
  if (!value || typeof value !== 'object') { return false; }
  const selection = value as Partial<ComparisonSelection>;
  return isEndpoint(selection.base) && isEndpoint(selection.target);
}

export function initialSelection(saved: unknown, persist: boolean): ComparisonSelection {
  return persist && isSelection(saved) ? saved : { base: head(), target: workingTree() };
}

export function defaultTarget(setting: string): Endpoint {
  return setting === 'HEAD' ? head() : setting === 'index' ? index() : workingTree();
}

export function selectEndpoint(
  current: ComparisonSelection | undefined,
  side: 'base' | 'target',
  endpoint: Endpoint,
  target: Endpoint,
): ComparisonSelection {
  return { ...(current ?? { base: head(), target }), [side]: endpoint };
}

export function swapSelection(selection: ComparisonSelection): ComparisonSelection {
  return { base: selection.target, target: selection.base };
}
