export type LogLevel = 'info' | 'warn' | 'error';
export interface LogEntry { t: number; level: LogLevel; source: string; message: string; }
class Logger {
  entries: LogEntry[] = [];
  private subs = new Set<() => void>();
  log(level: LogLevel, source: string, message: string): void {
    this.entries.push({ t: Date.now(), level, source, message });
    if (this.entries.length > 1000) this.entries.shift();
    this.subs.forEach((s) => s());
  }
  info = (s: string, m: string) => this.log('info', s, m);
  warn = (s: string, m: string) => this.log('warn', s, m);
  error = (s: string, m: string) => this.log('error', s, m);
  subscribe(fn: () => void): () => void { this.subs.add(fn); return () => this.subs.delete(fn); }
}
export const logger = new Logger();
