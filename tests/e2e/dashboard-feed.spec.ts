import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchTestDesktop } from '../helpers/electron-launch';
import { removeTestDirectory } from '../helpers/temporary-directory';

let directory: string;
let app: ElectronApplication | undefined;
let window: Page;

test.beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'coonecta-dashboard-'));
  app = await launchTestDesktop(directory);
  window = await app.firstWindow();
  await expect(window.getByRole('heading', { name: 'Estación de pruebas' })).toBeVisible();
  await window.getByRole('button', { name: 'Configuración', exact: true }).click();
});

test.afterEach(async () => {
  await app?.close();
  app = undefined;
  await removeTestDirectory(directory, 'coonecta-dashboard-');
});

async function seedTerminal(terminalId: string) {
  await app!.evaluate(({ ipcMain }, terminalId) => {
    ipcMain.removeHandler('mediator:live');
    ipcMain.handle('mediator:live', () => ({
      ok: true,
      value: {
        rows: [{ traceId: 'TRACE-' + terminalId, terminalId }],
        hasMore: false,
        queriedAt: '2026-11-28T12:00:00.000Z',
      },
    }));
  }, terminalId);
}

test('Inicio conserva visible el filtro cuando su terminal sale de la ventana de filas', async () => {
  await seedTerminal('ATM-A');
  await window.getByRole('button', { name: 'Inicio', exact: true }).click();
  const feed = window.getByRole('region', { name: 'Transacciones en vivo', exact: true });
  await expect(feed).toContainText('TRACE-ATM-A');
  const terminal = feed.getByLabel('Filtrar por terminal');
  await terminal.selectOption('ATM-A');
  await feed.getByRole('button', { name: 'Pausar', exact: true }).click();
  await seedTerminal('ATM-B');
  await feed.getByRole('button', { name: 'Reanudar', exact: true }).click();
  await expect(feed).toContainText('No hay filas que coincidan con los filtros.');
  await expect(terminal).toHaveValue('ATM-A');
  await expect(terminal.locator('option:checked')).toHaveText('ATM-A (sin filas en esta ventana)');
  await terminal.selectOption('');
  await expect(feed).toContainText('TRACE-ATM-B');
  await expect(terminal.locator('option[value="ATM-A"]')).toHaveCount(0);
});

test('Inicio pausa una consulta pendiente sin mostrar carga ni anunciar reintentos', async () => {
  await app!.evaluate(({ ipcMain }) => {
    const state = globalThis as typeof globalThis & { finishDashboardFeed?: () => void };
    ipcMain.removeHandler('mediator:live');
    ipcMain.handle(
      'mediator:live',
      () =>
        new Promise((resolve) => {
          state.finishDashboardFeed = () =>
            resolve({
              ok: true,
              value: {
                rows: [{ traceId: 'LATE-PAUSED', terminalId: 'ATM-A' }],
                hasMore: false,
                queriedAt: '2026-11-28T12:00:00.000Z',
              },
            });
        }),
    );
  });
  await window.getByRole('button', { name: 'Inicio', exact: true }).click();
  const feed = window.getByRole('region', { name: 'Transacciones en vivo', exact: true });
  await expect(feed.locator('tbody')).toContainText('Consultando Mediator…');
  await feed.getByRole('button', { name: 'Pausar', exact: true }).click();
  await expect(feed.locator('tbody')).toContainText(
    'Consulta pausada. Reanuda para obtener transacciones.',
  );
  await expect(feed.getByRole('region', { name: 'Filas de Mediator' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await app!.evaluate(() =>
    (
      globalThis as typeof globalThis & { finishDashboardFeed?: () => void }
    ).finishDashboardFeed?.(),
  );
  await expect(feed).not.toContainText('LATE-PAUSED');
  await app!.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('mediator:live');
    ipcMain.handle('mediator:live', () => ({
      ok: false,
      error: { code: 'TIMEOUT', message: 'Tiempo de consulta agotado.' },
    }));
  });
  await feed.getByRole('button', { name: 'Reanudar', exact: true }).click();
  await expect(feed.getByRole('alert')).toContainText('Se volverá a intentar automáticamente.');
  await feed.getByRole('button', { name: 'Pausar', exact: true }).click();
  await expect(feed.getByRole('alert')).toContainText('Reanuda para volver a intentar.');
  await expect(feed.getByRole('alert')).not.toContainText('automáticamente');
  await seedTerminal('ATM-RECOVERED');
  await feed.getByRole('button', { name: 'Reanudar', exact: true }).click();
  await expect(feed).toContainText('TRACE-ATM-RECOVERED');
  await expect(feed.getByRole('alert')).toHaveCount(0);
});
