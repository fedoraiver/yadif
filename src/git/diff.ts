import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { lstat, readlink } from 'node:fs/promises';
import * as path from 'node:path';
import { ComparisonResult, ComparisonSelection, FileChange, ResolvedEndpoint } from '../comparison/types';
import { runGit } from '../utils/gitProcess';
import { resolveEndpoint } from './revisions';

export function parseNameStatus(output: Buffer): FileChange[] {
  const fields = output.toString('utf8').split('\0');
  const changes: FileChange[] = [];
  for (let cursor = 0; cursor < fields.length - 1;) {
    const token = fields[cursor++];
    if (!token) continue;
    const status = token[0];
    const firstPath = fields[cursor++];
    if (!firstPath || !/^[MADRCUTX]\d*$/.test(token)) throw new Error('Unable to parse the Git file change list.');
    const score = token.length > 1 ? Number(token.slice(1)) : undefined;
    if (status === 'R' || status === 'C') {
      const newPath = fields[cursor++];
      if (!newPath) throw new Error('The Git rename record has no destination path.');
      changes.push({ status, path: newPath, oldPath: firstPath, score });
    } else {
      // U in git diff means unmerged; reserve U in our UI for untracked files.
      changes.push({ status: status === 'U' ? 'X' : status as FileChange['status'], path: firstPath, ...(score === undefined ? {} : { score }) });
    }
  }
  return changes;
}

function diffArguments(base: ResolvedEndpoint, target: ResolvedEndpoint): string[] {
  if (base.kind === 'revision' && target.kind === 'revision') return [base.sha, target.sha];
  if (base.kind === 'revision') return target.kind === 'index' ? ['--cached', base.sha] : [base.sha];
  if (target.kind === 'revision') return base.kind === 'index' ? ['--cached', '-R', target.sha] : ['-R', target.sha];
  return base.kind === 'workingTree' ? ['-R'] : [];
}

export async function compare(
  root: string,
  selection: ComparisonSelection,
  options: { includeUntracked: boolean; detectRenames: boolean; signal?: AbortSignal },
): Promise<ComparisonResult> {
  const [base, target] = await Promise.all([
    resolveEndpoint(root, selection.base, options.signal),
    resolveEndpoint(root, selection.target, options.signal),
  ]);
  if (base.kind === target.kind && (base.kind !== 'revision' || (target.kind === 'revision' && base.sha === target.sha))) {
    return { base, target, changes: [] };
  }
  const hasWorkingTree = base.kind === 'workingTree' || target.kind === 'workingTree';
  const [output, untracked] = await Promise.all([
    runGit(root, ['diff', '--no-ext-diff', '--no-textconv', '--name-status', '-z', options.detectRenames ? '-M' : '--no-renames', ...diffArguments(base, target), '--'], { signal: options.signal }),
    hasWorkingTree && options.includeUntracked
      ? runGit(root, ['ls-files', '--others', '--exclude-standard', '-z'], { signal: options.signal })
      : Promise.resolve(Buffer.alloc(0)),
  ]);
  const changes = parseNameStatus(output);
  const reverse = base.kind === 'workingTree';
  const byPath = new Map(changes.map((change) => [change.path, change]));
  const renames = new Map(changes.filter((change) => change.status === 'R').map((change) => [reverse ? change.path : change.oldPath, change]));
  for (const filePath of untracked.toString('utf8').split('\0').filter(Boolean)) {
    const rename = renames.get(filePath);
    if (rename) {
      // The untracked source still exists, so this is an addition/deletion rather than a move.
      const addedPath = reverse ? rename.oldPath! : rename.path;
      byPath.delete(rename.path);
      byPath.set(addedPath, { status: reverse ? 'D' : 'A', path: addedPath });
      if (!await matchesHistoricalContent(root, reverse ? target : base, filePath, options.signal)) {
        byPath.set(filePath, { status: 'M', path: filePath });
      }
      continue;
    }
    const existing = byPath.get(filePath);
    if (existing && existing.status === (reverse ? 'A' : 'D')) {
      // A file removed from the index may still exist on disk at the historical path.
      // Compare its actual bytes before deciding whether it remains a modification.
      const other = reverse ? target : base;
      if (await matchesHistoricalContent(root, other, filePath, options.signal)) {
        byPath.delete(filePath);
      } else {
        existing.status = 'M';
      }
    } else if (!existing) {
      byPath.set(filePath, { status: reverse ? 'D' : 'U', path: filePath });
    }
  }
  return { base, target, changes: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)) };
}

async function matchesHistoricalContent(root: string, endpoint: ResolvedEndpoint, filePath: string, signal?: AbortSignal): Promise<boolean> {
  if (endpoint.kind === 'workingTree') return true;
  const object = `${endpoint.kind === 'revision' ? endpoint.sha : ''}:${filePath}`;
  const expected = (await runGit(root, ['rev-parse', '--verify', '--end-of-options', object], { signal })).toString('utf8').trim();
  const absolute = path.resolve(root, ...filePath.split('/'));
  const info = await lstat(absolute);
  if (info.isDirectory()) return false;
  const hash = createHash(expected.length === 64 ? 'sha256' : 'sha1');
  if (info.isSymbolicLink()) {
    const content = Buffer.from(await readlink(absolute));
    hash.update(`blob ${content.length}\0`);
    hash.update(content);
  } else {
    hash.update(`blob ${info.size}\0`);
    for await (const chunk of createReadStream(absolute, { signal })) hash.update(chunk);
  }
  return hash.digest('hex') === expected;
}

const contentCache = new Map<string, Buffer>();
let cacheBytes = 0;
const CACHE_LIMIT = 16 * 1024 * 1024;

function validatePath(filePath: string): void {
  const parts = process.platform === 'win32' ? filePath.split(/[\\/]/) : filePath.split('/');
  if (!filePath || filePath.includes('\0') || path.isAbsolute(filePath) ||
    (process.platform === 'win32' && /^[a-z]:/i.test(filePath)) ||
    parts.some((part) => part === '..' || part === '.')) {
    throw new Error('The file path must be inside the current Git repository.');
  }
}

function workingPath(root: string, filePath: string): string {
  const absolute = path.resolve(root, ...filePath.split('/'));
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The file path is outside the repository.');
  }
  return absolute;
}

async function getContentSize(root: string, endpoint: ResolvedEndpoint, filePath: string, signal?: AbortSignal): Promise<number> {
  if (signal?.aborted) throw new DOMException('File read canceled.', 'AbortError');
  if (endpoint.kind === 'workingTree') {
    const absolute = workingPath(root, filePath);
    const info = await lstat(absolute);
    if (info.isDirectory()) throw new Error('This path is a directory or submodule. Compare it in its own repository.');
    return info.isSymbolicLink() ? Buffer.byteLength(await readlink(absolute)) : info.size;
  }
  const object = `${endpoint.kind === 'revision' ? endpoint.sha : ''}:${filePath}`;
  const size = Number((await runGit(root, ['cat-file', '-s', object], { signal })).toString('utf8').trim());
  if (!Number.isSafeInteger(size) || size < 0) throw new Error('Git did not return a valid file size.');
  return size;
}

export async function contentSize(root: string, endpoint: ResolvedEndpoint, filePath: string, signal?: AbortSignal): Promise<number> {
  validatePath(filePath);
  try {
    return await getContentSize(root, endpoint, filePath, signal);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`Unable to inspect "${filePath}" (${endpoint.label}): ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function readContent(
  root: string,
  endpoint: ResolvedEndpoint,
  filePath: string,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  validatePath(filePath);
  if (signal?.aborted) throw new DOMException('File read canceled.', 'AbortError');
  try {
    if (endpoint.kind === 'workingTree') {
      const absolute = workingPath(root, filePath);
      const info = await lstat(absolute);
      if (info.isDirectory()) throw new Error('This path is a directory or submodule. Compare it in its own repository.');
      if (await getContentSize(root, endpoint, filePath, signal) > maxBytes) throw new Error(`The file exceeds the read limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
      if (info.isSymbolicLink()) return Buffer.from(await readlink(absolute));
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of createReadStream(absolute, { signal })) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > maxBytes) throw new Error('The file exceeded the size limit while being read.');
        chunks.push(buffer);
      }
      return Buffer.concat(chunks);
    }
    const object = `${endpoint.kind === 'revision' ? endpoint.sha : ''}:${filePath}`;
    const cacheKey = `${root}\0${object}`;
    const cached = endpoint.kind === 'revision' ? contentCache.get(cacheKey) : undefined;
    if (cached) {
      if (cached.length > maxBytes) throw new Error('The file exceeds the read limit.');
      contentCache.delete(cacheKey);
      contentCache.set(cacheKey, cached);
      return cached;
    }
    const size = await getContentSize(root, endpoint, filePath, signal);
    if (size > maxBytes) throw new Error(`The file exceeds the read limit (${Math.round(maxBytes / 1024 / 1024)} MB).`);
    const content = await runGit(root, ['cat-file', 'blob', object], { signal, maxBytes });
    if (endpoint.kind === 'revision' && content.length <= CACHE_LIMIT) {
      const previous = contentCache.get(cacheKey);
      if (previous) {
        cacheBytes -= previous.length;
        contentCache.delete(cacheKey);
      }
      while ((cacheBytes + content.length > CACHE_LIMIT || contentCache.size >= 256) && contentCache.size) {
        const first = contentCache.keys().next().value as string;
        cacheBytes -= contentCache.get(first)!.length;
        contentCache.delete(first);
      }
      contentCache.set(cacheKey, content);
      cacheBytes += content.length;
    }
    return content;
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error;
    throw new Error(`Unable to read "${filePath}" (${endpoint.label}): ${error instanceof Error ? error.message : String(error)}`);
  }
}
