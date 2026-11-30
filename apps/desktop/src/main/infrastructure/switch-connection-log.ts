import { appendFile, open } from 'node:fs/promises';
import { isSwitchLogEntry } from '../../../../../packages/domain/src/switch-connection';
import type { SwitchLogEntry } from '../../../../../packages/domain/src/switch-connection';
import type { SwitchConnectionLog } from '../switch-connection-port';
import { SerialTaskQueue } from '../serial-task-queue';

const recentLimit = 50;
const tailBytes = 64 * 1024;

export class FileSwitchConnectionLog implements SwitchConnectionLog {
  private entries: SwitchLogEntry[] = [];
  private storageError = false;
  private needsNewline = false;
  private readonly queue = new SerialTaskQueue();

  constructor(private readonly file: string) {}

  async initialize(): Promise<void> {
    let handle;
    try {
      handle = await open(this.file, 'r');
      const { size } = await handle.stat();
      const offset = Math.max(0, size - tailBytes);
      const buffer = Buffer.alloc(size - offset);
      let used = 0;
      while (used < buffer.length) {
        const { bytesRead } = await handle.read(buffer, used, buffer.length - used, offset + used);
        if (!bytesRead) break;
        used += bytesRead;
      }
      const tail = buffer.toString('utf8', 0, used);
      this.needsNewline = tail.length > 0 && !tail.endsWith('\n');
      const lines = tail.split('\n');
      if (offset) lines.shift();
      for (const line of lines) {
        if (!line) continue;
        try {
          const entry: unknown = JSON.parse(line);
          if (isSwitchLogEntry(entry)) this.entries.push(entry);
        } catch {
          // A partial line left by an interrupted write cannot be used as evidence.
        }
      }
      this.entries = this.entries.slice(-recentLimit);
    } catch (error) {
      this.storageError = (error as NodeJS.ErrnoException).code !== 'ENOENT';
    } finally {
      await handle?.close().catch(() => {
        this.storageError = true;
      });
    }
  }

  record(entry: SwitchLogEntry): void {
    if (!isSwitchLogEntry(entry)) return;
    const copy = structuredClone(entry);
    this.entries = [...this.entries, copy].slice(-recentLimit);
    void this.queue.run(async () => {
      try {
        await appendFile(this.file, (this.needsNewline ? '\n' : '') + JSON.stringify(copy) + '\n', {
          mode: 0o600,
        });
        this.needsNewline = false;
        this.storageError = false;
      } catch {
        this.needsNewline = true;
        this.storageError = true;
      }
    });
  }

  snapshot() {
    return { entries: structuredClone(this.entries), storageError: this.storageError };
  }

  flush(): Promise<void> {
    return this.queue.run(async () => {});
  }
}
