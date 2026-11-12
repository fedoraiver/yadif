import type { LogEntry } from './logger';

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {};
}

function text(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, character => {
    if (character === '\n') { return '\\n'; }
    if (character === '\r') { return '\\r'; }
    if (character === '\t') { return '\\t'; }
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;
  });
}

function quoted(value: unknown): string {
  return `"${text(value).replace(/"/g, '\\"')}"`;
}

function list(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }

function endpoint(value: unknown, full = false): string {
  const item = fields(value);
  const label = text(item.label || item.ref || (item.kind === 'workingTree' ? 'Working Tree' : item.kind === 'index' ? 'Index' : 'Unknown'));
  const reference = full ? item.sha || item.ref : undefined;
  return reference && reference !== item.label ? `${label} (${text(reference)})` : label;
}

function endpoints(data: Fields): string[] {
  return [`  Base: ${endpoint(data.base, true)}`, `  Target: ${endpoint(data.target, true)}`];
}

function changes(value: unknown): string[] {
  return list(value).map(value => {
    const change = fields(value);
    const location = change.oldPath ? `${text(change.oldPath)} -> ${text(change.path)}` : text(change.path);
    return `  ${text(change.status)} ${location}${typeof change.score === 'number' ? ` (${change.score}%)` : ''}`;
  });
}

function errors(data: Fields): string[] {
  const lines = data.stderr ? [`  Details: ${text(data.stderr)}`] : [];
  if (typeof data.stack === 'string') {
    lines.push(...data.stack.split(/\r?\n/).map(line => `  ${text(line)}`));
  }
  return lines;
}

function detailFields(value: unknown, prefix = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => detailFields(item, `${prefix}[${index}]`));
  }
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).filter(([key]) => !['timestamp', 'level', 'durationMs'].includes(key))
      .flatMap(([key, item]) => detailFields(item, prefix ? `${prefix}.${text(key)}` : text(key)));
  }
  return value === undefined ? [] : [`  ${prefix || 'Value'}: ${text(value)}`];
}

export function formatLogEntry(entry: LogEntry): string[] {
  const data = fields(entry.data);
  const root = text(data.root);
  const duration = typeof data.durationMs === 'number' && Number.isFinite(data.durationMs) && data.durationMs >= 0
    ? ` [${Math.round(data.durationMs)}ms]` : '';
  const output = (summary: string, details: string[] = []): string[] => [summary + duration, ...details];
  const failed = (scope: string, action: string, details: string[] = []): string[] =>
    output(`[${scope}] ${root ? `${root} | ` : ''}${action}: ${text(data.message || data.reason || 'Unknown error')}`, [...details, ...errors(data)]);

  switch (entry.event) {
    case 'extension.activating':
      return output(`[Extension] Activating yadif ${text(data.version)} (VS Code ${text(data.vscode)}, ${text(data.platform)})`);
    case 'extension.activated':
      return output(`[Extension] Activated yadif; Output channel: ${text(data.outputChannel)}`,
        list(data.repositories).map(root => `  Repository: ${text(root)}`));
    case 'extension.activation.failed': return failed('Extension', 'Activation failed');
    case 'scm.registered': return output(`[SCM] ${root} | Registered ${text(data.label)}; commit input hidden${data.parentRoot ? `; parent: ${text(data.parentRoot)}` : ''}`);
    case 'scm.parent.unavailable': return failed('SCM', 'Git parent association unavailable');
    case 'scm.parent.waiting': return output(`[SCM] ${root} | Waiting for the original Git repository`);
    case 'scm.disposed': return output(`[SCM] ${root} | Removed comparison provider`);
    case 'scm.failed': return failed('SCM', 'Could not update comparison provider');
    case 'scm.updated':
      return output(`[SCM] ${root} | ${data.loading ? 'Comparing' : data.error ? `Comparison failed: ${text(data.error)}` : `${list(data.changes).length} visible files`}${data.filter ? `; filter: ${quoted(data.filter)}` : ''}`,
        [...endpoints(data), ...changes(data.changes)]);
    case 'graph.endpoint.selected': return output(`[Graph] ${root} | Set ${text(data.side)}: ${endpoint(data.endpoint, true)}`);
    case 'graph.history.ready':
      return output(`[Graph] ${root} | Connected to the original Git history`, [
        `  Current: ${text(fields(data.parentRef).name || fields(data.parentRef).id || 'Pending')}${fields(data.parentRef).revision ? ` (${text(fields(data.parentRef).revision)})` : ''}`,
      ]);
    case 'graph.history.loaded': return output(`[Graph] ${root} | Read ${text(data.count)} history items`, list(data.refs).map(ref => `  Reference: ${text(ref)}`));
    case 'graph.history.pending': return output(`[Graph] ${root} | Waiting for the original Git history`);
    case 'graph.history.canceled': return output(`[Graph] ${root} | History query canceled`);
    case 'graph.history.failed': return failed('Graph', 'History query failed');
    case 'repository.gitApi.connected': return output(`[Repository] Connected to the built-in Git API: ${text(data.gitPath)}`);
    case 'repository.gitApi.unavailable': return failed('Repository', 'Built-in Git API unavailable');
    case 'repository.discovery.started':
      return output('[Repository] Discovering repositories', list(data.folders).map(folder => `  Folder: ${text(folder)}`));
    case 'repository.discovery.cancelled': return output('[Repository] Discovery canceled');
    case 'repository.discovery.completed':
      return output(`[Repository] Discovered ${list(data.roots).length} repositories`, [
        ...list(data.roots).map(root => `  Repository: ${text(root)}`),
        ...list(data.errors).map(error => `  Error: ${text(error)}`),
      ]);
    case 'state.initialized':
    case 'state.restored': {
      const selection = fields(data.selection);
      return output(`[State] ${entry.event === 'state.restored' ? 'Restored' : 'Initialized'} comparison for ${root}`, endpoints(selection));
    }
    case 'state.saved': return output('[State] Saved comparisons', list(data.roots).map(root => `  Repository: ${text(root)}`));
    case 'state.save.failed': return failed('State', 'Could not save comparisons');
    case 'watch.error': return failed('Watch', 'Repository watch failed');
    case 'comparison.refresh.scheduled': return output(`[Comparison] ${root} | Refresh scheduled after ${text(data.debounceMs)}ms`);
    case 'comparison.selection': {
      if (data.clear) { return output(`[Comparison] ${root} | Cleared comparison`); }
      const selection = fields(data.selection);
      return output(`[Comparison] ${root} | Selected ${endpoint(selection.base)} -> ${endpoint(selection.target)}`, endpoints(selection));
    }
    case 'comparison.started':
      return output(`[Comparison] ${root} | Comparing ${endpoint(data.base)} -> ${endpoint(data.target)}`, endpoints(data));
    case 'comparison.completed':
      return output(`[Comparison] ${root} | ${endpoint(data.base)} -> ${endpoint(data.target)} | ${text(data.count)} changed files`,
        [...endpoints(data), ...changes(data.changes)]);
    case 'comparison.cancelled': return output(`[Comparison] ${root} | Canceled: ${text(data.reason)}`);
    case 'comparison.failed': return failed('Comparison', 'Comparison failed');
    case 'command.started': return output(`[Command] Running ${text(data.command)}${root ? ` in ${root}` : ''}`);
    case 'command.completed': return output(`[Command] Completed ${text(data.command)}`);
    case 'command.failed': return failed('Command', `${text(data.command)} failed`);
    case 'diff.open':
      return output(`[Diff] ${root} | Opening ${text(fields(data.change).path)}`, changes([data.change]));
    case 'diff.opened': return output(`[Diff] ${root} | Opened ${text(data.path)}`);
    case 'diff.reused': return output(`[Diff] ${root} | Reused ${text(data.path)}`);
    case 'multidiff.open': return output(`[Multi Diff] ${root} | Opening ${text(data.count)} changed files`, changes(data.changes));
    case 'multidiff.opened': return output(`[Multi Diff] ${root} | Opened ${text(data.count)} changed files`);
    case 'content.read.started':
      return output(`[Content] ${root} | Reading ${text(data.path)} from ${endpoint(data.endpoint, true)}${data.empty ? ' (empty side)' : ''}`);
    case 'content.read.completed':
      return output(`[Content] ${root} | Read ${text(data.path)} from ${endpoint(data.endpoint, true)} (${text(data.bytes)} bytes${data.empty ? ', empty side' : ''})`);
    case 'content.read.failed': return failed('Content', `Could not read ${quoted(data.path)} from ${endpoint(data.endpoint, true)}`);
    case 'content.stat.completed':
      return output(`[Content] ${root} | Inspected ${text(data.path)} from ${endpoint(data.endpoint, true)} (${text(data.size)} bytes${data.empty ? ', empty side' : ''})`);
    case 'content.stat.failed': return failed('Content', `Could not inspect ${quoted(data.path)} from ${endpoint(data.endpoint, true)}`);
    case 'git.started':
    case 'git.completed':
    case 'git.cancelled':
    case 'git.failed': {
      const command = list(data.args).map(arg => /[\s"]/.test(String(arg)) || arg === '' ? quoted(arg) : text(arg)).join(' ');
      const action = entry.event === 'git.failed' ? `Git command failed: ${text(data.message)}`
        : entry.event === 'git.cancelled' ? 'Git command canceled' : undefined;
      const details = [
        `  Repository: ${root}`,
        `  Query: ${text(data.queryId)}${data.exitCode !== undefined ? `; exit code: ${text(data.exitCode)}` : ''}${data.bytes !== undefined ? `; output: ${text(data.bytes)} bytes` : ''}`,
        ...(action ? [`  ${action}`] : []), ...errors(data),
      ];
      return output(`> git ${command}`, details);
    }
    case 'validation.completed': return output(`[Validation] Passed ${text(data.checks)} checks`);
    case 'validation.failed': return failed('Validation', 'Validation failed');
    default: {
      const [scope, ...action] = entry.event.split('.');
      const title = (value: string): string => text(value.charAt(0).toUpperCase() + value.slice(1));
      return output(`[${title(scope)}] ${action.map(title).join(' ') || 'Event'}`, detailFields(entry.data));
    }
  }
}
