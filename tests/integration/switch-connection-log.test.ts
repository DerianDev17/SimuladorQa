import { randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { FileSwitchConnectionLog } from '../../apps/desktop/src/main/infrastructure/switch-connection-log';
import type { SwitchLogEntry } from '../../packages/domain/src/switch-connection';
import { removeTestDirectory } from '../helpers/temporary-directory';

const prefix = 'coonecta-switch-log-';
let directory: string;
async function logFile() {
  directory = await mkdtemp(join(tmpdir(), prefix));
  return join(directory, 'switch-connection.jsonl');
}
afterEach(async () => {
  if (directory) await removeTestDirectory(directory, prefix);
});
function entry(): SwitchLogEntry {
  return {
    at: new Date().toISOString(),
    connectionId: randomUUID(),
    event: 'REFUSED',
    endpoint: { host: '127.0.0.1', port: 16100 },
    origin: null,
    deadlineMs: 5000,
    elapsedMs: 6,
    osCode: 'ECONNREFUSED',
  };
}
it('guarda en orden, recupera los últimos 50 eventos y conserva el archivo completo', async () => {
  const file = await logFile();
  const log = new FileSwitchConnectionLog(file);
  await log.initialize();
  const entries = Array.from({ length: 52 }, entry);
  entries.forEach((value) => log.record(value));
  await log.flush();
  expect((await readFile(file, 'utf8')).trim().split('\n')).toHaveLength(52);
  const reopened = new FileSwitchConnectionLog(file);
  await reopened.initialize();
  expect(reopened.snapshot()).toEqual({ entries: entries.slice(-50), storageError: false });
});
it('descarta campos extra y códigos no permitidos, y recupera un registro parcial', async () => {
  const file = await logFile();
  const original = entry();
  await writeFile(file, JSON.stringify(original) + '\n');
  await appendFile(file, JSON.stringify({ ...entry(), secret: 'PRIVATE' }) + '\n{"partial":');
  const log = new FileSwitchConnectionLog(file);
  await log.initialize();
  expect(log.snapshot().entries).toEqual([original]);
  log.record({ ...entry(), osCode: 'PRIVATE' } as unknown as SwitchLogEntry);
  const next = entry();
  log.record(next);
  await log.flush();
  const reopened = new FileSwitchConnectionLog(file);
  await reopened.initialize();
  expect(reopened.snapshot().entries).toEqual([original, next]);
});
it('mantiene los eventos en memoria cuando falla el almacenamiento', async () => {
  const file = await logFile();
  const log = new FileSwitchConnectionLog(join(file, 'absent', 'log'));
  await log.initialize();
  const next = entry();
  log.record(next);
  await log.flush();
  expect(log.snapshot()).toEqual({ entries: [next], storageError: true });
});
