/**
 * EventTrigger — Fire-and-forget event bridge to OpenClaw Gateway
 *
 * Sends structured events to OpenClaw via sg-trigger.sh.
 * OpenClaw processes events per memory/sg-events.md rules
 * and responds to the Telegram channel.
 *
 * Events are non-blocking — failures here must never
 * impact trading execution.
 */

import { exec } from 'child_process';
import { logInfo, logWarn } from '../observation/logger';

const TRIGGER_SCRIPT = '~/.hermes/scripts/sg-trigger.sh';

export type EventType =
  | 'ENTRY_OPENED'
  | 'EMERGENCY_CLOSE'
  | 'BALANCE_DROP'
  | 'DAILY_REPORT'
  | 'SYSTEM_ERROR'
  | 'CUSTOM';

export interface EntryOpenedPayload {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  leverage: number;
  amount: number;
  stopLoss: number;
  score: number;
  confidence?: string;
}

/**
 * Fire a structured event to OpenClaw.
 * Non-blocking — returns immediately, logs failures only.
 */
export function triggerEvent(type: EventType, payload: Record<string, unknown>): void {
  // Build pipe-delimited message per sg-events.md format
  const fields = Object.values(payload).map(v => String(v ?? ''));
  const message = `SG_EVENT|${type}|${fields.join('|')}`;

  logInfo(`[EventTrigger] Firing ${type} → ${message.slice(0, 120)}`);

  exec(
    `bash ${TRIGGER_SCRIPT} "${message.replace(/"/g, '\\"')}"`,
    { timeout: 5000 },
    (err, stdout, stderr) => {
      if (err) {
        logWarn(`[EventTrigger] ${type} trigger failed: ${err.message}`);
        return;
      }
      if (stderr) {
        logWarn(`[EventTrigger] ${type} stderr: ${stderr.slice(0, 200)}`);
      }
      if (stdout) {
        logInfo(`[EventTrigger] ${type} stdout: ${stdout.slice(0, 200)}`);
      }
    },
  );
}

/**
 * Convenience: trigger ENTRY_OPENED event
 */
export function triggerEntryOpened(payload: EntryOpenedPayload): void {
  triggerEvent('ENTRY_OPENED', {
    symbol: payload.symbol,
    direction: payload.direction,
    entryPrice: payload.entryPrice.toFixed(4),
    leverage: payload.leverage,
    amount: payload.amount.toFixed(4),
    stopLoss: payload.stopLoss.toFixed(4),
    score: payload.score.toFixed(1),
    confidence: payload.confidence ?? 'MEDIUM',
  });
}
