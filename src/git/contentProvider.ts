import * as vscode from 'vscode';
import { ResolvedEndpoint } from '../comparison/types';
import { contentSize, readContent } from './diff';
import { errorDetails, Logger, silentLogger } from '../logging/logger';

export interface ContentDescriptor {
  root: string;
  endpoint: ResolvedEndpoint;
  path: string;
  empty?: boolean;
}

export class ContentProvider implements vscode.FileSystemProvider, vscode.Disposable {
  static readonly scheme = 'yadif';
  private readonly events = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.events.event;

  constructor(
    private readonly maxBytes: (root: string) => number,
    private readonly logger: Logger = silentLogger,
  ) {}

  uri(descriptor: ContentDescriptor, generation = 0): vscode.Uri {
    return vscode.Uri.from({
      scheme: ContentProvider.scheme,
      path: `/${descriptor.path}`,
      query: JSON.stringify({ ...descriptor, generation }),
    });
  }

  private descriptor(uri: vscode.Uri): ContentDescriptor {
    try {
      const value = JSON.parse(uri.query) as ContentDescriptor;
      if (!value.root || !value.path || !value.endpoint) { throw new Error('Missing file descriptor'); }
      return value;
    } catch { throw vscode.FileSystemError.Unavailable('Invalid yadif file URI. Open the comparison again.'); }
  }

  async readFile(uri: vscode.Uri): Promise<Uint8Array> {
    const descriptor = this.descriptor(uri);
    const details = { root: descriptor.root, endpoint: descriptor.endpoint, path: descriptor.path, empty: descriptor.empty === true };
    this.logger.debug('content.read.started', details);
    try {
      const content = descriptor.empty ? Buffer.alloc(0)
        : await readContent(descriptor.root, descriptor.endpoint, descriptor.path, this.maxBytes(descriptor.root));
      this.logger.info('content.read.completed', { ...details, bytes: content.byteLength });
      return content;
    } catch (error) {
      this.logger.error('content.read.failed', { ...details, ...errorDetails(error) });
      throw vscode.FileSystemError.Unavailable(error instanceof Error ? error.message : String(error));
    }
  }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    const descriptor = this.descriptor(uri);
    try {
      const size = descriptor.empty ? 0 : await contentSize(descriptor.root, descriptor.endpoint, descriptor.path);
      this.logger.trace('content.stat.completed', { root: descriptor.root, endpoint: descriptor.endpoint, path: descriptor.path, empty: descriptor.empty === true, size });
      return { type: vscode.FileType.File, ctime: 0, mtime: 0, size, permissions: vscode.FilePermission.Readonly };
    } catch (error) {
      this.logger.warn('content.stat.failed', { root: descriptor.root, endpoint: descriptor.endpoint, path: descriptor.path, ...errorDetails(error) });
      throw vscode.FileSystemError.Unavailable(error instanceof Error ? error.message : String(error));
    }
  }

  watch(): vscode.Disposable { return new vscode.Disposable(() => {}); }
  readDirectory(): [string, vscode.FileType][] { throw vscode.FileSystemError.NoPermissions('Read-only comparison files'); }
  createDirectory(): void { throw vscode.FileSystemError.NoPermissions('Read-only comparison files'); }
  writeFile(): void { throw vscode.FileSystemError.NoPermissions('Read-only comparison files'); }
  delete(): void { throw vscode.FileSystemError.NoPermissions('Read-only comparison files'); }
  rename(): void { throw vscode.FileSystemError.NoPermissions('Read-only comparison files'); }
  dispose(): void { this.events.dispose(); }
}
