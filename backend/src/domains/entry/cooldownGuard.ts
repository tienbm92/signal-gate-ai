/**
 * Cooldown Guard — Pre-entry safety checks
 *
 * Extracted from entryWorker.ts processPrediction().
 * Pure functions: nhận input → trả kết quả, không side effect, không DB query.
 *
 * Pattern: Pipeline / Chain of Responsibility — mỗi check return { blocked, reason }.
 * Early exit: check đầu tiên blocked → dừng, không chạy check sau.
 */

// TradFi-Perps symbols requiring manual agreement on Binance — skip entry
export const TRADEFI_SYMBOLS = new Set([
  'BZUSDT', 'CBRSUSDT', 'CLUSDT', 'CRCLUSDT', 'DRAMUSDT',
  'EWYUSDT', 'FLNCUSDT', 'INTCUSDT', 'KORUUSDT', 'MRVLUSDT',
  'MSTRUSDT', 'MUUSDT', 'RKLBUSDT', 'SAMSUNGUSDT', 'SKHYNIXUSDT',
  'SNDKUSDT', 'SOXLUSDT', 'SPCXUSDT', 'XAGUSDT'
]);

// ─── Types ────────────────────────────────────────────────────────────────

export interface GuardResult {
  blocked: boolean;
  reason: GuardReason | null;
}

export type GuardReason =
  | 'tradfi_blocked'
  | 'expired'
  | 'circuit_breaker_daily_loss'
  | 'api_latency_circuit_breaker'
  | 'exit_cooldown'
  | 'consecutive_loss_cooldown'
  | 'blacklisted'
  | 'recovery_banned'
  | 'symbol_freeze'
  | 'duplicate_entry_blocked'
  | 'stale_invalidated'
  | 'has_open_position'
  | 'circuit_breaker_symbol'
  | 'circuit_breaker_test_trade'
  | 'counter_trend'
  | 'not_in_zone'
  | 'chasing_detected';

// ─── Guards ────────────────────────────────────────────────────────────────

/** Check if symbol is TradFi-Perps (blocked on Binance) */
export function checkTradFi(symbol: string): GuardResult {
  const blocked = TRADEFI_SYMBOLS.has(symbol.toUpperCase());
  return { blocked, reason: blocked ? 'tradfi_blocked' : null };
}

/** Check if prediction has expired based on TTL */
export function checkExpiry(
  createdAt: string,
  thesisTtl: string | null,
  parseTtlToMs: (ttl: string) => number,
  regimeType?: string,
): GuardResult {
  const created = new Date(createdAt + 'Z');
  const now = new Date();
  const ageMs = now.getTime() - created.getTime();

  if (thesisTtl) {
    let ttlMs = parseTtlToMs(thesisTtl);
    // Extend TTL for sideways/low-vol regimes
    if ((regimeType === 'SIDEWAYS' || regimeType === 'LOW_VOLATILITY') && ttlMs < 120 * 60 * 1000) {
      ttlMs = 120 * 60 * 1000;
    }
    if (ageMs > ttlMs) {
      return { blocked: true, reason: 'expired' };
    }
  } else {
    // Legacy: 30-minute hard limit
    if (ageMs / (1000 * 60) > 30) {
      return { blocked: true, reason: 'expired' };
    }
  }

  return { blocked: false, reason: null };
}

/** Check if price has drifted past invalidation level */
export function checkInvalidation(
  direction: 'LONG' | 'SHORT',
  currentPrice: number,
  invalidationLevel: number | null,
): { blocked: boolean; reason: GuardReason | null; repairedInvalidation?: number } {
  if (!invalidationLevel) return { blocked: false, reason: null };

  const driftPastInvalidation = direction === 'SHORT'
    ? (currentPrice - invalidationLevel) / invalidationLevel
    : (invalidationLevel - currentPrice) / invalidationLevel;

  // Extreme drift (>100%) — repair rather than cancel
  if (driftPastInvalidation > 1.0) {
    const repaired = direction === 'LONG'
      ? currentPrice * 0.90
      : currentPrice * 1.10;
    return { blocked: false, reason: null, repairedInvalidation: repaired };
  }

  // Moderate drift (5-100%) — stale, cancel
  if (driftPastInvalidation > 0.05) {
    return { blocked: true, reason: 'stale_invalidated' };
  }

  return { blocked: false, reason: null };
}

/** Check if price is in entry zone */
export function checkEntryZone(
  currentPrice: number,
  entryZoneHigh: number | null,
  entryZoneLow: number | null,
  predictionAgeMs: number,
  zoneBuffer: number = 0.005,
): GuardResult {
  if (entryZoneHigh == null || entryZoneLow == null) return { blocked: false, reason: null };

  const inZone = currentPrice >= entryZoneLow && currentPrice <= entryZoneHigh;
  const nearZone = currentPrice >= entryZoneLow * (1 - zoneBuffer) && currentPrice <= entryZoneHigh;

  if (!inZone && !nearZone) {
    const maxWaitMs = 30 * 60 * 1000;
    if (predictionAgeMs > maxWaitMs) {
      return { blocked: true, reason: 'not_in_zone' };
    }
    return { blocked: true, reason: 'not_in_zone' };
  }

  return { blocked: false, reason: null };
}

/** Check chasing detection — price above zone high */
export function checkChasing(
  currentPrice: number,
  entryZoneHigh: number | null,
): GuardResult {
  if (entryZoneHigh && currentPrice > entryZoneHigh * 1.01) {
    return { blocked: true, reason: 'chasing_detected' };
  }
  return { blocked: false, reason: null };
}