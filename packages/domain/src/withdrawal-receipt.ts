import type { BalanceExecution, BalanceValue } from './balance-inquiry';
import { reversalOutcomeLabels } from './withdrawal-reversal';

export type ReceiptPreference = 'WITHOUT_PRINT' | 'WITH_PRINT';
export type ReceiptPrintStatus = 'SUBMITTED' | 'CANCELLED';
export interface WithdrawalReceiptRequest {
  environment: 'QA';
  requestId: string;
}
interface WithdrawalSummary {
  amounts: readonly WithdrawalAmountRow[];
  otherBalances: readonly BalanceValue[];
}
export interface WithdrawalReceipt extends WithdrawalSummary {
  requestId: string;
  transactionId: string;
  runId: string;
  timestamp: string;
  terminalId: string;
  stan: string;
  rrn: string;
  reversal?: { status: string; transactionId: string };
}

export function hostMoney(currency: string, amount: string): string {
  return `${currency === '840' ? 'USD' : currency} ${amount}`;
}

interface WithdrawalAmountRow {
  label: string;
  value: string | null;
}

export const withdrawalFinancialNotes = {
  debit:
    'El débito autorizado corresponde al importe del retiro. Las comisiones se verifican en Core.',
  missingBalance: 'El host no devolvió saldos en esta respuesta.',
  receipt: 'Comprobante local de simulación QA. No acredita entrega de efectivo ni débito en Core.',
} as const;

export function withdrawalSummary(execution: BalanceExecution): WithdrawalSummary | null {
  if (
    !execution.withdrawal ||
    execution.environment !== 'QA' ||
    execution.outcome !== 'APPROVED' ||
    execution.responseCode !== '00' ||
    !execution.transmissionAttempted ||
    !execution.correlation
  )
    return null;
  const { amount, currency } = execution.withdrawal;
  // The local savings profile maps F54 type 02 to Disponible (ATMIso8583).
  const available = execution.balances.filter(
    (entry) => entry.type === '02' && entry.accountCode === '10' && entry.currency === currency,
  );
  const balance =
    execution.scenario === 'LOCAL' && available.length === 1 ? available[0] : undefined;
  return {
    amounts: [
      { label: 'Débito autorizado', value: hostMoney(currency, amount) },
      {
        label: execution.reversal
          ? 'Saldo disponible antes del reverso'
          : 'Saldo disponible tras el retiro',
        value: balance ? hostMoney(balance.currency, balance.amount) : null,
      },
    ],
    otherBalances: execution.balances
      .filter((entry) => entry !== balance)
      .map(({ accountCode, type, currency, amount }) => ({
        accountCode,
        type,
        currency,
        amount,
      })),
  };
}

export function createWithdrawalReceipt(execution: BalanceExecution): WithdrawalReceipt | null {
  const summary = withdrawalSummary(execution);
  if (!summary || !execution.finishedAt || !execution.correlation) return null;
  return {
    requestId: execution.requestId,
    transactionId: execution.transactionId,
    runId: execution.runId,
    timestamp: execution.finishedAt,
    terminalId: execution.correlation.terminalId,
    stan: execution.correlation.stan,
    rrn: execution.correlation.rrn,
    ...summary,
    ...(execution.reversal
      ? {
          reversal: {
            status: reversalOutcomeLabels[execution.reversal.outcome],
            transactionId: execution.reversal.transactionId,
          },
        }
      : {}),
  };
}

export function withdrawalReceiptRows(receipt: WithdrawalReceipt): readonly [string, string][] {
  return [
    ['Estado', 'Retiro autorizado por el host · 00'],
    ...(receipt.reversal
      ? ([
          ['Reverso', receipt.reversal.status],
          ['Referencia de reverso', receipt.reversal.transactionId],
          ['Saldos', 'Recibidos antes del reverso'],
        ] as [string, string][])
      : []),
    ['Cuenta', 'Ahorros'],
    ...receipt.amounts.map(({ label, value }): [string, string] => [
      label,
      value ?? 'No informado',
    ]),
    ...receipt.otherBalances.map((balance): [string, string] => [
      `Saldo recibido · tipo ${balance.type} · cuenta ${balance.accountCode}`,
      hostMoney(balance.currency, balance.amount),
    ]),
    ['Terminal', receipt.terminalId],
    ['STAN', receipt.stan],
    ['RRN', receipt.rrn],
    ['Transacción', receipt.transactionId],
    ['Ejecución', receipt.runId],
  ];
}
