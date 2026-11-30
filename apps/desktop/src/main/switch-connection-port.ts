import type {
  SwitchConnectionSnapshot,
  SwitchDisconnectReason,
  SwitchLogEntry,
  SwitchLogSnapshot,
} from '../../../../packages/domain/src/switch-connection';

export interface SwitchConnectionLog {
  record(entry: SwitchLogEntry): void;
  snapshot(): SwitchLogSnapshot;
}

export interface SwitchConnectionPort {
  snapshot(): SwitchConnectionSnapshot;
  connect(request: {
    environment: 'QA';
    endpoint: { host: string; port: number };
    connectDeadlineMs: number;
  }): void;
  disconnect(reason: SwitchDisconnectReason): void;
}
