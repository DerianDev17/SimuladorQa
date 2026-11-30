import { isUuid } from './validation';
import { isRecord } from './index';
import {
  LOAD_TEST_LOCAL_MIN_TPS,
  LOAD_TEST_LOCAL_MAX_TPS,
  parseLoadTestDraft,
  loadTestAtms,
} from './load-test';
import { isWithdrawalAmount } from './withdrawal';
import type { LoadTestDraft } from './load-test';
import type { BalanceExecution } from './balance-inquiry';

// Local pilot limits, not a statement of switch capacity.
export const LOAD_RUN_MAX_OPERATIONS = 100;
export const LOAD_RUN_MAX_SECONDS = 300;
export const LOAD_RUN_MAX_CONCURRENCY = 5;
export interface LoadRunRequest {
  requestId: string;
  cardReadId: string;
  draft: LoadTestDraft;
}
export type LoadRunState =
  'RUNNING' | 'STOPPING' | 'COMPLETED' | 'STOPPED' | 'FAILED' | 'INTERRUPTED';
export interface LoadRunItem {
  requestId: string;
  atmId?: string;
  transactionId: string | null;
  outcome: BalanceExecution['outcome'];
  sent: boolean;
  received: boolean;
  elapsedMs: number;
  responseCode: string | null;
  correlation: BalanceExecution['correlation'];
  finishedAt?: string;
  // Monotonic offset within the run; UTC remains available for correlation.
  finishedElapsedMs?: number;
  timings?: LoadRunTimings;
  // Explicit local cancellation; historical outcomes are not reclassified.
  cancelled?: true;
}
export interface LoadRunTimings {
  queueWaitMs?: number;
  rateLimitMs?: number;
  connectionWaitMs?: number;
  cardReadMs: number;
  inspectMs: number;
  contextMs: number;
  validationMs: number;
  journalMs: number;
  transportMs: number;
  otherMs: number;
  totalMs: number;
}
export interface LoadRunSnapshot {
  runId: string;
  requestId: string;
  draft: LoadTestDraft;
  startedAt: string;
  finishedAt: string | null;
  state: LoadRunState;
  message: string;
  items: LoadRunItem[];
  active: number;
  elapsedMs: number;
}
export function parseLoadRunRequest(value: unknown): LoadRunRequest | undefined {
  if (
    !isRecord(value) ||
    Object.keys(value).length !== 3 ||
    !isUuid(value.requestId) ||
    !isUuid(value.cardReadId)
  )
    return;
  const draft = parseLoadRunDraft(value.draft);
  return draft ? { requestId: value.requestId, cardReadId: value.cardReadId, draft } : undefined;
}
// The same local limits apply to executable runs and reusable configurations.
export function parseLoadRunDraft(value: unknown): LoadTestDraft | undefined {
  const draft = parseLoadTestDraft(value);
  if (
    !draft ||
    draft.targetTps < LOAD_TEST_LOCAL_MIN_TPS ||
    draft.concurrency > LOAD_RUN_MAX_CONCURRENCY ||
    draft.maxTransactions < loadTestAtms(draft).length ||
    draft.maxTransactions > LOAD_RUN_MAX_OPERATIONS ||
    draft.durationSeconds > LOAD_RUN_MAX_SECONDS ||
    draft.rampUpSeconds >= draft.durationSeconds
  )
    return;
  return draft;
}

export interface LoadDraftIssue {
  field:
    | 'environment'
    | 'atm'
    | 'operation'
    | 'amount'
    | 'targetTps'
    | 'concurrency'
    | 'maxTransactions'
    | 'durationSeconds'
    | 'rampUpSeconds'
    | 'draft';
  message: string;
}

// UI and Main explain the same executable contract. Never echo untrusted input.
// The strict parser remains authoritative for shape, extra properties and IDs.
export function loadRunDraftIssues(value: unknown): LoadDraftIssue[] {
  if (parseLoadRunDraft(value)) return [];
  if (!isRecord(value)) return [{ field: 'draft', message: 'Revisa los parámetros de la prueba.' }];
  const issues: LoadDraftIssue[] = [];
  const integerIn = (number: unknown, max: number) =>
    typeof number === 'number' && Number.isSafeInteger(number) && number >= 1 && number <= max;
  if (value.environment !== 'QA')
    issues.push({ field: 'environment', message: 'La prueba requiere el ambiente QA.' });
  if (!isUuid(value.atmId) || !integerIn(value.atmRevision, Number.MAX_SAFE_INTEGER))
    issues.push({ field: 'atm', message: 'Selecciona un ATM QA vigente.' });
  if (value.operation !== 'BALANCE' && value.operation !== 'WITHDRAWAL')
    issues.push({ field: 'operation', message: 'Selecciona consulta de saldo o retiro.' });
  if (value.operation === 'WITHDRAWAL' && !isWithdrawalAmount(value.amount))
    issues.push({
      field: 'amount',
      message:
        'Ingresa un monto de retiro entre 0.01 y 9999999999.99 USD, con punto y dos decimales.',
    });
  if (
    typeof value.targetTps !== 'number' ||
    !Number.isFinite(value.targetTps) ||
    value.targetTps < LOAD_TEST_LOCAL_MIN_TPS ||
    value.targetTps > LOAD_TEST_LOCAL_MAX_TPS
  )
    issues.push({
      field: 'targetTps',
      message: 'El objetivo debe estar entre 0,1 y 5 TPS. Se admiten 4 y 5 TPS.',
    });
  if (
    !integerIn(value.concurrency, LOAD_RUN_MAX_CONCURRENCY) ||
    (value.operation === 'WITHDRAWAL' && value.concurrency !== 1)
  )
    issues.push({
      field: 'concurrency',
      message:
        value.operation === 'WITHDRAWAL'
          ? 'Los retiros requieren una operación en curso.'
          : 'La concurrencia debe estar entre 1 y 5 operaciones.',
    });
  if (!integerIn(value.maxTransactions, LOAD_RUN_MAX_OPERATIONS))
    issues.push({
      field: 'maxTransactions',
      message: 'La cantidad debe estar entre 1 y 100 operaciones.',
    });
  else if (
    Array.isArray(value.additionalAtms) &&
    (value.maxTransactions as number) < value.additionalAtms.length + 1
  )
    issues.push({
      field: 'maxTransactions',
      message: 'La cantidad debe permitir al menos una operación por ATM seleccionado.',
    });
  if (!integerIn(value.durationSeconds, LOAD_RUN_MAX_SECONDS))
    issues.push({
      field: 'durationSeconds',
      message: 'La duración debe estar entre 1 y 300 segundos.',
    });
  if (
    typeof value.rampUpSeconds !== 'number' ||
    !Number.isSafeInteger(value.rampUpSeconds) ||
    value.rampUpSeconds < 0 ||
    (value.mode === 'STRESS' && value.rampUpSeconds === 0) ||
    (typeof value.durationSeconds === 'number' && value.rampUpSeconds >= value.durationSeconds)
  )
    issues.push({
      field: 'rampUpSeconds',
      message: 'El aumento gradual debe ser un entero positivo y durar menos que la prueba.',
    });
  return issues.length
    ? issues
    : [
        {
          field: 'draft',
          message: 'Revisa el tipo de corrida, los perfiles ATM y los campos admitidos.',
        },
      ];
}

export function loadRunMetrics(run: LoadRunSnapshot) {
  const sent = run.items.filter((item) => item.sent).length;
  const received = run.items.filter((item) => item.received).length;
  const latencies = run.items
    .filter((item) => item.received)
    .map((item) => item.elapsedMs)
    .sort((a, b) => a - b);
  const percentile = (p: number) =>
    latencies.length ? latencies[Math.ceil(latencies.length * p) - 1]! : null;
  return {
    sent,
    received,
    approved: run.items.filter((item) => item.outcome === 'APPROVED').length,
    declined: run.items.filter((item) => item.outcome === 'NOT_APPROVED').length,
    timeouts: run.items.filter((item) =>
      ['CONNECT_TIMEOUT', 'RESPONSE_TIMEOUT'].includes(item.outcome),
    ).length,
    errors: run.items.filter(
      (item) => !item.cancelled && !['APPROVED', 'NOT_APPROVED'].includes(item.outcome),
    ).length,
    cancelled: run.items.filter((item) => item.cancelled).length,
    unconfirmed: run.items.filter((item) => item.sent && !item.received).length,
    tps: run.elapsedMs > 0 ? (sent * 1000) / run.elapsedMs : 0,
    min: latencies[0] ?? null,
    max: latencies.at(-1) ?? null,
    avg: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null,
    p50: percentile(0.5),
    p90: percentile(0.9),
    p95: percentile(0.95),
    p99: percentile(0.99),
  };
}

// Completion is a scheduling outcome, not proof of the requested throughput.
// A stress ramp has variable targets and cannot be judged against its peak.
export function loadRunBelowTarget(run: LoadRunSnapshot): boolean {
  return (
    run.state === 'COMPLETED' &&
    run.draft.mode === 'LOAD' &&
    loadRunMetrics(run).tps < run.draft.targetTps
  );
}

// A completed send without a response must never appear in the response curve.
// Omit the future part of a live run instead of plotting invented zeroes.
export function loadResponseSeries(run: LoadRunSnapshot) {
  const start = Date.parse(run.startedAt);
  const events = run.items
    .filter((item) => item.received && (item.finishedElapsedMs !== undefined || item.finishedAt))
    .map((item) => item.finishedElapsedMs ?? Date.parse(item.finishedAt!) - start)
    .filter((time) => Number.isFinite(time) && time >= 0 && time <= run.elapsedMs);
  return Array.from({ length: 41 }, (_, index) => {
    const elapsedMs = (run.elapsedMs * index) / 40;
    const from = Math.max(0, elapsedMs - 10000);
    const span = Math.max(1000, elapsedMs - from);
    const count = events.filter(
      (time) => time <= elapsedMs && (from === 0 ? time >= 0 : time > from),
    ).length;
    return { elapsedMs, tps: (count * 1000) / span };
  });
}
