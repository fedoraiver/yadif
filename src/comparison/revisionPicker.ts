import * as vscode from 'vscode';
import { listRevisions, resolveEndpoint } from '../git/revisions';
import { Endpoint, head, index, workingTree } from './types';

interface PickItem extends vscode.QuickPickItem { endpoint?: Endpoint; }

export function pickEndpoint(root: string, side: 'base' | 'target', current?: string): Promise<Endpoint | undefined> {
  const picker = vscode.window.createQuickPick<PickItem>();
  picker.title = `yadif: Select ${side === 'base' ? 'Base' : 'Target'}${current ? ` · ${current}` : ''}`;
  picker.placeholder = 'Search commit message, SHA, branch or tag; enter any Git revision';
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.ignoreFocusOut = true;
  let request = 0;
  let controller: AbortController | undefined;
  let validation: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const fixed = (): PickItem[] => [
    { label: '$(git-commit) HEAD', description: 'Current commit', endpoint: head(), alwaysShow: true },
    { label: '$(files) Working Tree', description: 'Saved files, including staged and unstaged changes', endpoint: workingTree(), alwaysShow: true },
    { label: '$(git-pull-request-create) Index', description: 'Staged snapshot', endpoint: index(), alwaysShow: true },
  ];
  const initialItems = (query: string): PickItem[] => [
    ...(query.trim() ? [{
      label: `Use reference: ${query.trim()}`,
      description: 'Resolve a full / short SHA, branch, tag, or revision expression',
      endpoint: { kind: 'revision' as const, ref: query.trim(), label: query.trim() },
      alwaysShow: true,
    }] : []),
    ...fixed(),
  ];
  const update = async (query: string): Promise<void> => {
    const generation = ++request;
    controller?.abort();
    controller = new AbortController();
    picker.busy = true;
    const initial = initialItems(query);
    picker.items = initial;
    try {
      const entries = await listRevisions(root, query, controller.signal);
      if (disposed || generation !== request) { return; }
      picker.items = [...initial, ...entries.map(entry => ({
        label: entry.label,
        description: entry.description,
        detail: entry.detail,
        endpoint: { kind: 'revision' as const, ref: entry.ref, label: entry.label },
      }))];
    } catch (error) {
      if (disposed || generation !== request || controller.signal.aborted) { return; }
      picker.items = [...initial, { label: error instanceof Error ? error.message : String(error), alwaysShow: true }];
    } finally {
      if (!disposed && generation === request && !validation) { picker.busy = false; }
    }
  };
  return new Promise(resolve => {
    const subscriptions: vscode.Disposable[] = [];
    const finish = (endpoint?: Endpoint): void => {
      if (disposed) { return; }
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
      validation?.abort();
      subscriptions.forEach(subscription => subscription.dispose());
      picker.dispose();
      resolve(endpoint);
    };
    subscriptions.push(
      picker.onDidHide(() => finish()),
      picker.onDidChangeValue(value => {
        clearTimeout(timer);
        // Invalidate pending results immediately, before the debounce interval.
        ++request;
        controller?.abort();
        validation?.abort();
        picker.items = initialItems(value);
        timer = setTimeout(() => { void update(value); }, 180);
      }),
      picker.onDidAccept(async () => {
        const item = picker.selectedItems[0];
        const endpoint = item?.endpoint;
        if (!endpoint || !picker.items.includes(item) || validation) { return; }
        clearTimeout(timer);
        controller?.abort();
        const acceptedRequest = request;
        const acceptedValue = picker.value;
        validation = new AbortController();
        picker.enabled = false;
        picker.busy = true;
        try {
          await resolveEndpoint(root, endpoint, validation.signal);
          if (!disposed && acceptedRequest === request && acceptedValue === picker.value) { finish(endpoint); }
        } catch (error) {
          if (!disposed && !validation.signal.aborted) {
            void vscode.window.showWarningMessage(error instanceof Error ? error.message : String(error));
          }
        } finally {
          validation = undefined;
          if (!disposed) { picker.enabled = true; picker.busy = false; }
        }
      }),
    );
    picker.show();
    void update('');
  });
}
