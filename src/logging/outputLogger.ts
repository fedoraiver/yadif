import * as vscode from 'vscode';
import { LogEntry, Logger, LogLevel } from './logger';
import { formatLogEntry } from './formatLogEntry';

export class OutputLogger implements Logger, vscode.Disposable {
  readonly channel = vscode.window.createOutputChannel('yadif', { log: true });
  private readonly history: LogEntry[] = [];
  private disposed = false;

  get entries(): readonly LogEntry[] { return this.history.slice(); }
  trace(event: string, data?: unknown): void { this.write('trace', event, data); }
  debug(event: string, data?: unknown): void { this.write('debug', event, data); }
  info(event: string, data?: unknown): void { this.write('info', event, data); }
  warn(event: string, data?: unknown): void { this.write('warn', event, data); }
  error(event: string, data?: unknown): void { this.write('error', event, data); }
  show(): void { this.channel.show(true); }

  private write(level: LogLevel, event: string, data?: unknown): void {
    if (this.disposed) { return; }
    const entry: LogEntry = { timestamp: new Date().toISOString(), level, event, ...(data === undefined ? {} : { data }) };
    this.history.push(entry);
    if (this.history.length > 1000) { this.history.shift(); }
    for (const line of formatLogEntry(entry)) { this.channel[level](line); }
  }

  dispose(): void { this.disposed = true; this.channel.dispose(); }
}
