import { isUtcTimestamp, isUuid } from './catalogs';
import { isRecord } from './index';
import { isSendEndpoint } from './send-configuration';

const disconnectReasons = [
  'USER_DISCONNECTED',
  'ENVIRONMENT_CHANGED',
  'CONFIGURATION_CHANGED',
  'APP_CLOSED',
  'TRANSACTION_STARTED',
  'PEER_CLOSED',
  'CONNECT_TIMEOUT',
  'REFUSED',
  'UNREACHABLE',
  'PERMISSION',
  'SOCKET_ERROR',
  'ADMISSION_DENIED',
  'UNSUPPORTED_FRAME',
  'RECEIVE_LIMIT',
] as const;
export type SwitchDisconnectReason = (typeof disconnectReasons)[number];
const connectionEvents = [
  ...disconnectReasons,
  'CONNECTING',
  'CONNECTED',
  'SETUP_UNAVAILABLE',
  'SETUP_MISSING',
  'DESTINATION_CHANGED',
  'DEADLINE_MISSING',
  'CONNECTION_BUSY',
  'WRONG_ENVIRONMENT',
] as const;
export type SwitchConnectionEvent = (typeof connectionEvents)[number];
const socketCodes = [
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'EACCES',
  'EPERM',
  'ECONNRESET',
  'EPIPE',
  'EADDRNOTAVAIL',
  'EADDRINUSE',
  'ENETDOWN',
  'ENOBUFS',
] as const;
export function switchSocketCode(value: unknown) {
  return socketCodes.find((code) => code === value) ?? null;
}

export interface SwitchLogEntry {
  at: string;
  connectionId: string;
  event: SwitchConnectionEvent;
  endpoint: { host: string; port: number } | null;
  origin: { host: string; port: number } | null;
  deadlineMs: number | null;
  elapsedMs: number;
  osCode: (typeof socketCodes)[number] | null;
}
export interface SwitchLogSnapshot {
  entries: SwitchLogEntry[];
  storageError: boolean;
}

export function isSwitchLogEntry(value: unknown): value is SwitchLogEntry {
  return (
    isRecord(value) &&
    Object.keys(value).length === 8 &&
    isUtcTimestamp(value.at) &&
    isUuid(value.connectionId) &&
    connectionEvents.some((event) => event === value.event) &&
    (value.endpoint === null || isSendEndpoint(value.endpoint)) &&
    (value.origin === null || isSendEndpoint(value.origin)) &&
    (value.deadlineMs === null ||
      (typeof value.deadlineMs === 'number' &&
        Number.isInteger(value.deadlineMs) &&
        value.deadlineMs >= 1 &&
        value.deadlineMs <= 30000)) &&
    typeof value.elapsedMs === 'number' &&
    Number.isSafeInteger(value.elapsedMs) &&
    value.elapsedMs >= 0 &&
    (value.osCode === null || switchSocketCode(value.osCode) !== null)
  );
}

// Technical TCP state only. No PIN, card data, raw frames or financial readiness.
export interface SwitchConnectionSnapshot {
  environment: 'QA';
  connectionId: string | null;
  state: 'DISCONNECTED' | 'CONNECTING' | 'CONNECTED';
  endpoint: { host: string; port: number } | null;
  localEndpoint: { address: string; port: number } | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  observedAt: string;
  reason: SwitchDisconnectReason | null;
  bytesReceived: number;
  networkMessage: { mti: '0800'; code: '071' | '072'; receivedAt: string } | null;
  log?: SwitchLogSnapshot;
}
