/**
 * Exit Cooldown System
 *
 * **@deprecated** — Migrated to UnifiedCircuitBreaker (src/defense/unifiedCircuitBreaker.ts)
 * which persists to DB and survives restarts. This in-memory module is kept
 * for backward compatibility but new integrations should use UnifiedCircuitBreaker.
 *
 * Prevents re-entry into a symbol immediately after exit.
 * - 15 minutes after non-SL exit
 * - 30 minutes after SL exit
 * - 60 minutes after EMERGENCY_SL_GUARD exit (high score positions)
 *
 * In-memory cache for fast lookups; persisted via CooldownRepository
 * in PositionWorkerV3.
 *
 * Shared between PositionWorker (sets cooldown on exit)
 * and EntryWorker (checks cooldown before entry).
 */

const exitCooldowns = new Map<string, Date>();

const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;      // 60 minutes (tăng từ 15 → 60)
const SL_EXIT_COOLDOWN_MS = 60 * 60 * 1000;       // 60 minutes (tăng từ 30 → 60)
const EMERGENCY_SL_COOLDOWN_MS = 120 * 60 * 1000; // 120 minutes (tăng từ 60 → 120)

/** Normalize symbol for cooldown key: 'BTC/USDT:USDT' → 'BTCUSDT' */
function normalizeCooldownSymbol(symbol: string): string {
  return symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase();
}

/** Set cooldown after a position exit */
export function setExitCooldown(symbol: string, reason: string, durationMs?: number): Date {
  const key = normalizeCooldownSymbol(symbol);
  const now = new Date();
  let expiry: Date;

  if (durationMs) {
    expiry = new Date(now.getTime() + durationMs);
  } else if (reason?.includes('EMERGENCY_SL') || reason?.includes('DRAWDOWN_EXIT') || reason?.includes('RECOVERY_EMERGENCY_PNL')) {
    expiry = new Date(now.getTime() + EMERGENCY_SL_COOLDOWN_MS);  // 120 min for emergency/drawdown exits
  } else if (reason === 'STOP_LOSS') {
    expiry = new Date(now.getTime() + SL_EXIT_COOLDOWN_MS);
  } else {
    expiry = new Date(now.getTime() + DEFAULT_COOLDOWN_MS);
  }

  exitCooldowns.set(key, expiry);
  return expiry;
}

/** Restore a cooldown from a known expiry (used for DB-loaded cooldowns) */
export function setExitCooldownFromExpiry(symbol: string, expiry: Date): void {
  const key = normalizeCooldownSymbol(symbol);
  exitCooldowns.set(key, expiry);
}

/** Check if symbol is on exit cooldown */
export function isOnExitCooldown(symbol: string): boolean {
  const key = normalizeCooldownSymbol(symbol);
  const expiry = exitCooldowns.get(key);
  if (!expiry) return false;
  if (Date.now() >= expiry.getTime()) {
    exitCooldowns.delete(key); // Expired
    return false;
  }
  return true;
}

/** Get remaining cooldown time in seconds (0 if none) */
export function getCooldownRemainingSeconds(symbol: string): number {
  const key = normalizeCooldownSymbol(symbol);
  const expiry = exitCooldowns.get(key);
  if (!expiry) return 0;
  const remaining = expiry.getTime() - Date.now();
  return Math.max(0, Math.round(remaining / 1000));
}

/** Clear all cooldowns (for testing/reset) */
export function clearAllCooldowns(): void {
  exitCooldowns.clear();
}
