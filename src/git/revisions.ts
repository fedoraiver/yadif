import { Endpoint, ResolvedEndpoint, RevisionEntry } from '../comparison/types';
import { runGit } from '../utils/gitProcess';

export async function resolveEndpoint(root: string, endpoint: Endpoint, signal?: AbortSignal): Promise<ResolvedEndpoint> {
  if (endpoint.kind !== 'revision') return endpoint;
  if (!endpoint.ref || endpoint.ref.includes('\0')) throw new Error('Enter a valid commit, branch, or tag.');
  try {
    const output = await runGit(root, ['rev-parse', '--verify', '--end-of-options', `${endpoint.ref}^{commit}`], { signal });
    const sha = output.toString('utf8').trim();
    if (!/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Git did not return a valid commit.');
    return { ...endpoint, sha };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`Commit "${endpoint.label}" was not found. Please select another endpoint.${error instanceof Error ? ` ${error.message}` : ''}`);
  }
}

export async function listRevisions(root: string, query = '', signal?: AbortSignal): Promise<RevisionEntry[]> {
  const logArgs = ['log', '--all', 'HEAD', '--max-count=200', '--format=%H%x00%h%x00%s%x00%an%x00', '--no-show-signature'];
  if (query) logArgs.push('--regexp-ignore-case', '--fixed-strings', `--grep=${query}`);
  logArgs.push('--');
  const [refs, commits] = await Promise.all([
    runGit(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname)%00%(refname:short)%00%(objectname)%00%(subject)%00', 'refs/heads', 'refs/remotes', 'refs/tags'], { signal }),
    runGit(root, logArgs, { signal }).catch(async (error: unknown) => {
      if (error instanceof Error && error.name === 'AbortError') throw error;
      // An unborn HEAD is legitimate; --all can still provide other branches.
      return runGit(root, logArgs.filter((argument) => argument !== 'HEAD'), { signal });
    }),
  ]);
  const needle = query.toLocaleLowerCase();
  const entries: RevisionEntry[] = [];
  for (const record of refs.toString('utf8').split('\0\n')) {
    const [ref, label, sha, subject] = record.replace(/^\n/, '').split('\0');
    if (!ref || !label || !sha) continue;
    if (needle && !`${label} ${sha} ${subject ?? ''}`.toLocaleLowerCase().includes(needle)) continue;
    entries.push({ ref, label, description: `${ref.startsWith('refs/tags/') ? 'Tag' : 'Branch'} · ${sha.slice(0, 8)}`, detail: subject });
  }
  for (const record of commits.toString('utf8').split('\0\n')) {
    const [sha, short, subject, author] = record.replace(/^\n/, '').split('\0');
    if (!sha || !short) continue;
    entries.push({ ref: sha, label: `${short} ${subject ?? ''}`, description: author ?? '', detail: sha });
  }
  if (query && /^[a-f\d]{4,64}$/i.test(query)) {
    try {
      const resolved = await resolveEndpoint(root, { kind: 'revision', ref: query, label: query }, signal);
      if (resolved.kind === 'revision' && !entries.some((entry) => entry.ref === resolved.sha)) {
        entries.unshift({ ref: resolved.sha, label: query, description: 'Commit', detail: resolved.sha });
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error;
    }
  }
  return entries;
}
