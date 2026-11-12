import assert from 'node:assert/strict';
import test from 'node:test';
import type { RepositoryComparison } from '../src/comparison/types';
import { formatComparisonSummary } from '../src/scm/comparisonSummary';

const sha = 'abcdef1234567890abcdef1234567890abcdef12';

function repository(): RepositoryComparison {
  return {
    root: 'C:\\repo', name: 'repo', loading: false,
    selection: {
      base: { kind: 'revision', ref: 'HEAD', label: 'HEAD' },
      target: { kind: 'workingTree', label: 'Working Tree' },
    },
  };
}

test('summary shows compact live endpoints and a readable repository tooltip', () => {
  assert.deepEqual(formatComparisonSummary(repository()), {
    title: 'HEAD → Working Tree',
    tooltip: 'Repository: C:\\repo\nBase: HEAD\nTarget: Working Tree',
  });
  const repo = repository();
  repo.selection!.base = { kind: 'index', label: 'Index' };
  assert.equal(formatComparisonSummary(repo).title, 'Index → Working Tree');
});

test('branch and tag summaries follow references while retaining full labels in tooltips', () => {
  const repo = repository();
  repo.selection = {
    base: { kind: 'revision', ref: 'refs/heads/feature/new-name', label: 'Feature branch display label' },
    target: { kind: 'revision', ref: 'refs/tags/v2.0.0', label: 'Release v2.0.0' },
  };
  assert.deepEqual(formatComparisonSummary(repo), {
    title: 'feature/new-name → v2.0.0',
    tooltip: 'Repository: C:\\repo\nBase: Feature branch display label [refs/heads/feature/new-name]\nTarget: Release v2.0.0 [refs/tags/v2.0.0]',
  });
  repo.selection.base = { kind: 'revision', ref: 'refs/remotes/origin/main', label: 'origin/main' };
  assert.equal(formatComparisonSummary(repo).title, 'origin/main → v2.0.0');
});

test('commit summaries shorten full SHA references but retain subjects and resolved SHAs in tooltips', () => {
  const repo = repository();
  repo.result = {
    base: { kind: 'revision', ref: sha, label: 'abcdef12 A full commit subject', sha },
    target: { kind: 'revision', ref: 'HEAD', label: 'HEAD', sha: '1'.repeat(40) },
    changes: [],
  };
  assert.deepEqual(formatComparisonSummary(repo), {
    title: 'abcdef12 → HEAD',
    tooltip: `Repository: C:\\repo\nBase: abcdef12 A full commit subject (${sha})\nTarget: HEAD (${'1'.repeat(40)})`,
  });
  repo.result.base = { kind: 'revision', ref: 'a'.repeat(64), label: 'a'.repeat(64), sha: 'a'.repeat(64) };
  assert.equal(formatComparisonSummary(repo).title, 'aaaaaaaa → HEAD');
  assert.equal(formatComparisonSummary(repo).tooltip.split('\n')[1], `Base: ${'a'.repeat(64)}`);
});

test('resolved branch endpoints keep readable references instead of replacing them with commit SHAs', () => {
  const repo = repository();
  repo.result = {
    base: { kind: 'revision', ref: 'refs/heads/main', label: 'main', sha },
    target: { kind: 'index', label: 'Index' }, changes: [],
  };
  assert.deepEqual(formatComparisonSummary(repo), {
    title: 'main → Index',
    tooltip: `Repository: C:\\repo\nBase: main [refs/heads/main] (${sha})\nTarget: Index`,
  });
});

test('control characters stay visible and endpoint text cannot inject toolbar icons', () => {
  const repo = repository();
  repo.root = '/repo\nnext\tpart';
  repo.selection!.base = { kind: 'revision', ref: 'refs/heads/feature/$(zap)\n\t\u001b\u0085\u2028', label: 'Display $(zap)\r\nlabel' };
  const summary = formatComparisonSummary(repo);
  assert.equal(summary.title, 'feature/\\$(zap)\\n\\t\\u001b\\u0085\\u2028 → Working Tree');
  assert.equal(summary.tooltip, 'Repository: /repo\\nnext\\tpart\nBase: Display $(zap)\\r\\nlabel [refs/heads/feature/$(zap)\\n\\t\\u001b\\u0085\\u2028]\nTarget: Working Tree');
  assert.doesNotMatch(summary.title, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
});

test('cleared comparisons expose explicit Base and Target selection prompts', () => {
  const repo = repository();
  repo.selection = undefined;
  assert.deepEqual(formatComparisonSummary(repo), {
    title: 'Select Base → Select Target',
    tooltip: 'Repository: C:\\repo\nBase: Select Base\nTarget: Select Target',
  });
});
