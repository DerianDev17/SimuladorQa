import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  parseLoadRunRequest,
  parseLoadRunDraft,
  loadRunDraftIssues,
  loadRunMetrics,
  loadRunBelowTarget,
} from '../../packages/domain/src/load-run';
import type { LoadTestDraft } from '../../packages/domain/src/load-test';
import { LoadPinSession } from '../../apps/desktop/src/main/adapters/load-pin-session';
import { validLoadRunSnapshot } from '../../apps/desktop/src/main/infrastructure/load-run-store';
import type { LoadRunSnapshot } from '../../packages/domain/src/load-run';

export const loadRequest = () => ({
  requestId: randomUUID(),
  cardReadId: randomUUID(),
  draft: {
    environment: 'QA' as const,
    operation: 'BALANCE' as const,
    mode: 'LOAD' as const,
    atmId: randomUUID(),
    atmRevision: 1,
    targetTps: 5,
    concurrency: 1,
    maxTransactions: 3,
    durationSeconds: 10,
    rampUpSeconds: 0,
  },
});
describe('corrida QA acotada', () => {
  it.each<[Partial<LoadTestDraft>, string]>([
    [{ targetTps: 0.09 }, 'TARGET_TPS'],
    [{ targetTps: 5.01 }, 'TARGET_TPS'],
    [{ targetTps: NaN }, 'TARGET_TPS'],
    [{ targetTps: Infinity }, 'TARGET_TPS'],
    [{ concurrency: 0 }, 'CONCURRENCY'],
    [{ concurrency: 1.5 }, 'CONCURRENCY'],
    [{ concurrency: 6 }, 'CONCURRENCY'],
    [{ maxTransactions: 0 }, 'TRANSACTION_COUNT'],
    [{ maxTransactions: 101 }, 'TRANSACTION_COUNT'],
    [{ maxTransactions: 1 }, 'ATM_COUNT'],
    [{ durationSeconds: 301 }, 'DURATION'],
    [{ durationSeconds: 0 }, 'DURATION'],
    [{ rampUpSeconds: 10 }, 'RAMP'],
    [{ mode: 'STRESS', rampUpSeconds: 0 }, 'RAMP'],
    [{ operation: 'WITHDRAWAL', amount: '0.00' }, 'WITHDRAWAL_AMOUNT'],
    [{ operation: 'WITHDRAWAL', amount: '20' }, 'WITHDRAWAL_AMOUNT'],
  ])('la validación del borrador rechaza %j (%s)', (patch) => {
    const request = loadRequest();
    const draft = {
      ...request.draft,
      additionalAtms: [{ atmId: randomUUID(), atmRevision: 1 }],
      ...patch,
    };
    expect(parseLoadRunDraft(draft)).toBeUndefined();
    expect(loadRunDraftIssues(draft).length).toBeGreaterThan(0);
    expect(parseLoadRunRequest({ ...request, draft })).toBeUndefined();
  });
  it.each([4, 4.5, 5])('acepta %s TPS en carga y estrés para saldo y retiro', (targetTps) => {
    for (const operation of ['BALANCE', 'WITHDRAWAL'] as const) {
      for (const mode of ['LOAD', 'STRESS'] as const) {
        const draft = {
          ...loadRequest().draft,
          targetTps,
          operation,
          mode,
          rampUpSeconds: mode === 'STRESS' ? 2 : 0,
          ...(operation === 'WITHDRAWAL' ? { amount: '10.00' } : {}),
        };
        expect(parseLoadRunDraft(draft)).toEqual(draft);
        expect(loadRunDraftIssues(draft)).toEqual([]);
      }
    }
  });
  it('atribuye errores al campo correcto y no expone entradas desconocidas', () => {
    const draft = loadRequest().draft;
    expect(loadRunDraftIssues({ ...draft, targetTps: 6 }).map((issue) => issue.field)).toEqual([
      'targetTps',
    ]);
    expect(
      loadRunDraftIssues({ ...draft, maxTransactions: 101 }).map((issue) => issue.field),
    ).toEqual(['maxTransactions']);
    expect(loadRunDraftIssues({ ...draft, extra: 'PRIVATE_INPUT' })).toEqual([
      {
        field: 'draft',
        message: 'Revisa el tipo de corrida, los perfiles ATM y los campos admitidos.',
      },
    ]);
    expect(loadRunDraftIssues(null)).toHaveLength(1);
    expect(
      loadRunDraftIssues({ ...draft, operation: { toString: null, valueOf: null } }).map(
        (issue) => issue.field,
      ),
    ).toEqual(['operation']);
    expect(
      loadRunDraftIssues({ ...draft, operation: 'WITHDRAWAL', amount: '0.00', concurrency: 5 }).map(
        (issue) => issue.field,
      ),
    ).toEqual(['amount', 'concurrency']);
  });
  it.each(['BALANCE', 'WITHDRAWAL'] as const)(
    'acepta los límites inclusivos en UI y Main para %s',
    (operation) => {
      const request = loadRequest();
      for (const boundary of [
        { targetTps: 0.1, durationSeconds: 1, concurrency: 1, maxTransactions: 1 },
        { targetTps: 5, durationSeconds: 300, concurrency: 5, maxTransactions: 100 },
      ]) {
        const draft = {
          ...request.draft,
          ...boundary,
          concurrency: operation === 'WITHDRAWAL' ? 1 : boundary.concurrency,
          operation,
          ...(operation === 'WITHDRAWAL' ? { amount: '75.25' } : {}),
        };
        expect(parseLoadRunDraft(draft)).toBeDefined();
        expect(parseLoadRunRequest({ ...request, draft })).toBeDefined();
      }
    },
  );
  it('separa cancelaciones locales, conserva incertidumbre y valida registros nuevos y anteriores', () => {
    const run: LoadRunSnapshot = {
      runId: randomUUID(),
      requestId: randomUUID(),
      draft: loadRequest().draft,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      state: 'FAILED',
      message: '',
      active: 0,
      elapsedMs: 1000,
      items: ['PEER_CLOSED', 'CONTEXT_ERROR', 'TRANSPORT_ERROR'].map((outcome, index) => ({
        requestId: randomUUID(),
        transactionId: null,
        outcome: outcome as 'PEER_CLOSED' | 'CONTEXT_ERROR' | 'TRANSPORT_ERROR',
        sent: index !== 1,
        received: false,
        elapsedMs: 0,
        responseCode: null,
        correlation: null,
        ...(index ? { cancelled: true as const } : {}),
      })),
    };
    expect(validLoadRunSnapshot(run)).toBe(true);
    expect(loadRunMetrics(run)).toMatchObject({
      sent: 2,
      received: 0,
      errors: 1,
      cancelled: 2,
      unconfirmed: 2,
    });
    const old = structuredClone(run);
    for (const item of old.items) delete item.cancelled;
    expect(validLoadRunSnapshot(old)).toBe(true);
    expect(loadRunMetrics(old)).toMatchObject({ errors: 3, cancelled: 0 });
    for (const patch of [
      { cancelled: false },
      { cancelled: 'true' },
      { outcome: 'APPROVED' },
      { received: true },
    ]) {
      const invalid = structuredClone(run);
      Object.assign(invalid.items[1]!, patch);
      expect(validLoadRunSnapshot(invalid)).toBe(false);
    }
  });
  it('no confunde completar 8 envíos en 91 segundos con alcanzar 3 TPS', () => {
    const run = {
      runId: randomUUID(),
      requestId: randomUUID(),
      draft: { ...loadRequest().draft, targetTps: 3 },
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
      state: 'COMPLETED' as const,
      message: '',
      active: 0,
      elapsedMs: 91000,
      items: Array.from({ length: 8 }, () => ({
        requestId: randomUUID(),
        transactionId: randomUUID(),
        outcome: 'APPROVED' as const,
        sent: true,
        received: true,
        elapsedMs: 1357,
        responseCode: '00',
        correlation: null,
      })),
    };
    expect(loadRunBelowTarget(run)).toBe(true);
    expect(loadRunBelowTarget({ ...run, elapsedMs: 2000 })).toBe(false);
    expect(loadRunBelowTarget({ ...run, items: [], elapsedMs: 0 })).toBe(true);
    expect(loadRunBelowTarget({ ...run, state: 'FAILED' })).toBe(false);
    expect(loadRunBelowTarget({ ...run, state: 'RUNNING' })).toBe(false);
    expect(
      loadRunBelowTarget({ ...run, draft: { ...run.draft, mode: 'STRESS', rampUpSeconds: 5 } }),
    ).toBe(false);
  });
  it('reparte el presupuesto total entre ATM con concurrencia acotada', () => {
    const request = loadRequest();
    const draft = { ...request.draft, additionalAtms: [{ atmId: randomUUID(), atmRevision: 1 }] };
    expect(parseLoadRunRequest({ ...request, draft })).toBeDefined();
    for (const concurrency of [1, 2, 4, 5])
      expect(parseLoadRunRequest({ ...request, draft: { ...draft, concurrency } })).toBeDefined();
    for (const patch of [{ maxTransactions: 1 }, { concurrency: 6 }, { targetTps: 10 }])
      expect(parseLoadRunRequest({ ...request, draft: { ...draft, ...patch } })).toBeUndefined();
  });
  it('respeta el mínimo de la UI y rechaza tasas que desbordan el temporizador', () => {
    const request = loadRequest();
    expect(
      parseLoadRunRequest({ ...request, draft: { ...request.draft, targetTps: 0.1 } }),
    ).toBeDefined();
    for (const targetTps of [0.09, 1e-10, NaN, Infinity, 0, -1])
      expect(
        parseLoadRunRequest({ ...request, draft: { ...request.draft, targetTps } }),
      ).toBeUndefined();
  });
  it('valida límites, fuente, ambiente y rampa sin aceptar secretos', () => {
    const request = loadRequest();
    expect(parseLoadRunRequest(request)).toEqual(request);
    for (const override of [
      { targetTps: 6 },
      { concurrency: 6 },
      { concurrency: 0 },
      { concurrency: 1.5 },
      { maxTransactions: 101 },
      { durationSeconds: 301 },
      { environment: 'PREPROD' },
      { rampUpSeconds: 10 },
    ])
      expect(
        parseLoadRunRequest({ ...request, draft: { ...request.draft, ...override } }),
      ).toBeUndefined();
    expect(parseLoadRunRequest({ ...request, pin: 'secret' })).toBeUndefined();
    expect(parseLoadRunRequest({ ...request, cardReadId: 'invalid' })).toBeUndefined();
  });
  it('calcula métricas de respuestas sin contar errores previos como envíos', () => {
    const run = {
      runId: randomUUID(),
      requestId: randomUUID(),
      draft: loadRequest().draft,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      state: 'RUNNING' as const,
      message: '',
      active: 0,
      elapsedMs: 2000,
      items: [100, 200, 300].map((elapsedMs) => ({
        requestId: randomUUID(),
        transactionId: randomUUID(),
        outcome: 'APPROVED' as const,
        sent: true,
        received: true,
        elapsedMs,
        responseCode: '00',
        correlation: null,
      })),
    };
    expect(loadRunMetrics(run)).toMatchObject({
      sent: 3,
      received: 3,
      tps: 1.5,
      p50: 200,
      p95: 300,
      p99: 300,
      avg: 200,
    });
  });
});
describe('PIN limitado a la corrida', () => {
  it('pide una vez, devuelve copias independientes y borra al cerrar', async () => {
    const original = Uint8Array.of(1, 2, 3, 4);
    const request = vi.fn(async () => original);
    const session = new LoadPinSession({ request });
    session.begin();
    const first = await session.request(new AbortController().signal);
    first!.fill(0);
    expect(await session.request(new AbortController().signal)).toEqual(Uint8Array.of(1, 2, 3, 4));
    expect(request).toHaveBeenCalledTimes(1);
    session.end();
    expect(original).toEqual(new Uint8Array(4));
  });
  it('descarta una respuesta tardía tras cancelar y conserva el modo individual fuera de carga', async () => {
    let resolve!: (pin: Uint8Array) => void;
    const session = new LoadPinSession({
      request: () =>
        new Promise((done) => {
          resolve = done;
        }),
    });
    session.begin();
    const pending = session.request(new AbortController().signal);
    session.end();
    const late = Uint8Array.of(1, 2, 3, 4);
    resolve(late);
    await expect(pending).rejects.toThrow('QA_PIN_CANCELLED');
    expect(late).toEqual(new Uint8Array(4));
    const delegate = vi.fn(async () => null);
    expect(
      await new LoadPinSession({ request: delegate }).request(new AbortController().signal),
    ).toBeNull();
    expect(delegate).toHaveBeenCalledOnce();
  });
});
