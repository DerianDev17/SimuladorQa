import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DesktopApplication } from '../../apps/desktop/src/main/application';
import { SendConfigurationService } from '../../apps/desktop/src/main/send-configuration-service';
import { QaSwitchConnection } from '../../apps/desktop/src/main/adapters/qa-switch-connection';
import type { Preferences } from '../../apps/desktop/src/main/ports';
import type { SendConfigurationFile } from '../../packages/domain/src/send-configuration';
import type { SwitchLogEntry } from '../../packages/domain/src/switch-connection';
import { networkEvidence } from '../helpers/network-evidence';

async function fixture() {
  let preferences: Preferences = { version: 1, environment: 'QA', audit: [] };
  let file: SendConfigurationFile = { version: 1, configurations: [], audit: [] };
  const evidence = networkEvidence();
  const catalog = { forEnvironment: () => ({ status: 'DOCUMENTED' as const, evidence }) };
  const runtime = {
    agentId: randomUUID(),
    hostname: 'test',
    user: 'test',
    version: 'test',
    uuid: randomUUID,
    now: () => new Date().toISOString(),
  };
  const setup = new SendConfigurationService(
    {
      read: async () => structuredClone(file),
      write: async (value) => {
        file = structuredClone(value);
      },
    },
    catalog,
    runtime,
  );
  await setup.initializeDocumentedQa();
  const configure = () =>
    setup.save({
      environment: 'QA',
      revision: 1,
      values: {
        evidenceId: evidence.id,
        trigger: 'ON_CLICK',
        connectDeadlineMs: 5000,
        observationWindowMs: null,
      },
    });
  const connection = new QaSwitchConnection();
  const entries: SwitchLogEntry[] = [];
  const log = {
    record: (entry: SwitchLogEntry) => {
      entries.push(entry);
    },
    snapshot: () => ({ entries: structuredClone(entries), storageError: false }),
  };
  const connect = vi.spyOn(connection, 'connect').mockImplementation(() => {});
  const disconnect = vi.spyOn(connection, 'disconnect').mockImplementation(() => {});
  const app = new DesktopApplication(
    {
      read: async () => structuredClone(preferences),
      write: async (value) => {
        preferences = structuredClone(value);
      },
    },
    runtime,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    catalog,
    undefined,
    setup,
    undefined,
    connection,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    log,
  );
  return { app, evidence, connect, disconnect, configure, setup, connection };
}
describe('conexión por Main con destino derivado de configuración', () => {
  it('aplica el destino y plazo guardados y cierra el enlace solo después de guardar', async () => {
    const { app, connect, disconnect } = await fixture();
    const endpoint = { host: '127.0.0.1', port: 16102 };
    const request = {
      environment: 'QA',
      revision: 1,
      endpoint,
      values: {
        evidenceId: null,
        trigger: 'ON_CLICK',
        connectDeadlineMs: 1200,
        observationWindowMs: 2400,
      },
    };
    expect(await app.saveSendConfiguration(request)).toMatchObject({ ok: true });
    expect(connect).not.toHaveBeenCalled();
    expect(disconnect).toHaveBeenCalledExactlyOnceWith('CONFIGURATION_CHANGED');
    expect(await app.switchConnectionAction('connect', { environment: 'QA' })).toMatchObject({
      ok: true,
    });
    expect(connect).toHaveBeenCalledExactlyOnceWith({
      environment: 'QA',
      endpoint,
      connectDeadlineMs: 1200,
    });
    expect(await app.saveSendConfiguration(request)).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it('conecta sin llave/lector/perfil financiero y solo usa el endpoint documentado', async () => {
    const { app, configure, evidence, connect, disconnect } = await fixture();
    await configure();
    expect(await app.switchConnectionAction('connect', { environment: 'QA' })).toMatchObject({
      ok: true,
    });
    expect(connect).toHaveBeenCalledExactlyOnceWith({
      environment: 'QA',
      endpoint: evidence.ingress,
      connectDeadlineMs: 5000,
    });
    expect(await app.switchConnectionAction('disconnect', { environment: 'QA' })).toMatchObject({
      ok: true,
    });
    expect(disconnect).toHaveBeenCalledWith('USER_DISCONNECTED');
  });
  it('consultar estado no abre red; exige plazo/configuración vigente para conectar', async () => {
    const { app, configure, evidence, connect } = await fixture();
    expect(await app.switchConnectionAction('status', { environment: 'QA' })).toMatchObject({
      ok: true,
      value: { state: 'DISCONNECTED' },
    });
    expect(await app.switchConnectionAction('connect', { environment: 'QA' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    await configure();
    evidence.ingress.port++;
    expect(await app.switchConnectionAction('connect', { environment: 'QA' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(connect).not.toHaveBeenCalled();
    const status = await app.switchConnectionAction('status', { environment: 'QA' });
    expect(status.ok && status.value.log?.entries.map((entry) => entry.event)).toEqual([
      'DEADLINE_MISSING',
      'DESTINATION_CHANGED',
    ]);
  });
  it('rechaza producción, destino arbitrario y ambiente obsoleto antes de abrir socket', async () => {
    const { app, configure, connect, disconnect } = await fixture();
    await configure();
    for (const payload of [
      null,
      { environment: 'PROD' },
      { environment: 'PREPROD' },
      { environment: 'QA', endpoint: { host: '127.0.0.1', port: 1 } },
    ])
      expect(await app.switchConnectionAction('connect', payload)).toMatchObject({
        ok: false,
        error: { code: 'FORBIDDEN' },
      });
    await app.setEnvironment({ environment: 'PREPROD' });
    expect(disconnect).toHaveBeenCalledWith('ENVIRONMENT_CHANGED');
    expect(await app.switchConnectionAction('connect', { environment: 'QA' })).toMatchObject({
      ok: false,
      error: { code: 'CONFLICT' },
    });
    expect(connect).not.toHaveBeenCalled();
  });
  it('devuelve error seguro cuando el adaptador no está disponible', async () => {
    const { app, configure, connect } = await fixture();
    await configure();
    connect.mockImplementation(() => {
      throw Error('PRIVATE_ADAPTER_DETAILS');
    });
    const result = await app.switchConnectionAction('connect', { environment: 'QA' });
    expect(result).toMatchObject({ ok: false, error: { code: 'SERVICE_UNAVAILABLE' } });
    expect(JSON.stringify(result)).not.toContain('PRIVATE_ADAPTER_DETAILS');
  });
});
