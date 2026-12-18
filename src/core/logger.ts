import type { LogEntry } from './types';

export class LoggingSystem {
  private entries: LogEntry[] = [];
  private maxEntries: number;

  constructor(maxEntries = 500) {
    this.maxEntries = maxEntries;
  }

  log(
    level: LogEntry['level'],
    module: string,
    message: string,
    projectSlug?: string,
  ): LogEntry {
    const entry: LogEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      level,
      module,
      message,
      projectSlug,
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries = this.entries.slice(this.entries.length - this.maxEntries);
    }
    return entry;
  }

  info(module: string, message: string, projectSlug?: string): LogEntry {
    return this.log('info', module, message, projectSlug);
  }

  warn(module: string, message: string, projectSlug?: string): LogEntry {
    return this.log('warn', module, message, projectSlug);
  }

  error(module: string, message: string, projectSlug?: string): LogEntry {
    return this.log('error', module, message, projectSlug);
  }

  getEntries(projectSlug?: string): LogEntry[] {
    if (!projectSlug) {
      return [...this.entries];
    }
    return this.entries.filter((entry) => entry.projectSlug === projectSlug);
  }

  clear(projectSlug?: string): void {
    if (!projectSlug) {
      this.entries = [];
      return;
    }
    this.entries = this.entries.filter((entry) => entry.projectSlug !== projectSlug);
  }

  formatAsText(projectSlug?: string): string {
    return this.getEntries(projectSlug)
      .map(
        (e) =>
          `[${e.timestamp}] [${e.level.toUpperCase()}] [${e.module}] ${e.message}`,
      )
      .join('\n');
  }
}
