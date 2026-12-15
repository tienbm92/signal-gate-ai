/**
 * Entry Configuration — Hybrid Trading System Parameters
 *
 * Centralized configuration for Entry Worker scoring and thresholds
 */

export interface EntryConfig {
  /** Total score required to trigger entry */
  weightedEntryThreshold: number; // 50 (tăng từ 35 → 50 để chặn low-quality entries, AGTUSDT score=36 phải FAIL)
  /** BẮT BUỘC phải có S/R (40 điểm) mới được enter */
  mustHaveSupportResistance: boolean; // true (dynamic threshold overrides this)
  /** Price within 15% of S/R level (tăng từ 3% → 15% để cover predictions ở vùng giá xa S/R) */
  srThreshold: number; // 0.15 (was 0.03)
  /** Merge S/R levels within 1% */
  srClusterThreshold: number; // 0.01
  /** Volume spike = 1.2x average (nới từ 1.5x → 1.2x) */
  volumeRatioThreshold: number; // 1.2 (was 1.5)
  /** RSI < 50 = favorable for LONG (asset not overbought, room to grow) */
  rsiOversold: number; // 50 (tăng từ 40 → 50 để RSI check hoạt động như trend confirmation)
  /** RSI > 50 = favorable for SHORT (asset not oversold, room to drop) */
  rsiOverbought: number; // 50 (tăng từ 55 → 50 để đối xứng, RSI check hoạt động như trend confirmation)
  /** Worker cycles (ms) */
  scannerCycle: number; // 15 minutes = 900000
  entryCycle: number; // 5 minutes = 300000
  positionCycle: number; // 2 minutes = 120000
  /** Concurrency limits */
  maxConcurrentPositions: number; // 10
  maxConcurrentPerSymbol: number; // 1
  optimisticLockMaxRetries: number; // 3
  optimisticLockBaseDelay: number; // 100
  /** Circuit breaker */
  circuitBreakerThreshold: number; // 5
  circuitBreakerResetMs: number; // 60000
  /** Time-based exit */
  maxHoldTimeMinutes: number; // 45
  timeExitPnlThreshold: number; // 0
}

/** Default Entry Configuration */
export const DEFAULT_ENTRY_CONFIG: EntryConfig = {
  weightedEntryThreshold: 40,      // P2-2: Reduced from 50 → 40 for sideways market (was blocking 90% of signals)
  mustHaveSupportResistance: false, // FIX: S/R không còn hard-require — dynamic threshold đã đủ
  srThreshold: 0.15,       // 15% (tăng từ 3% để cover predictions ở vùng giá xa S/R)
  srClusterThreshold: 0.01, // 1%
  volumeRatioThreshold: 1.2, // 1.2x (nới từ 1.5x)
  rsiOversold: 50,         // 50 (tăng từ 40 → 50 để RSI check hoạt động như trend confirmation)
  rsiOverbought: 50,       // 50 (giảm từ 55 → 50 để đối xứng, RSI check hoạt động như trend confirmation)
  scannerCycle: 15 * 60 * 1000,    // 15 minutes
  entryCycle: 5 * 60 * 1000,       // 5 minutes
  positionCycle: 2 * 60 * 1000,    // 2 minutes
  maxConcurrentPositions: 10,
  maxConcurrentPerSymbol: 1,
  optimisticLockMaxRetries: 3,
  optimisticLockBaseDelay: 100,
  circuitBreakerThreshold: 10,     // P2-1: Increased from 5 → 10 for more entry opportunities
  circuitBreakerResetMs: 60000,
  maxHoldTimeMinutes: 45,
  timeExitPnlThreshold: 0,
};

/**
 * Load entry config from environment variables
 * Override defaults with env vars if set
 */
export function loadEntryConfig(): EntryConfig {
  const config: EntryConfig = { ...DEFAULT_ENTRY_CONFIG };

  if (process.env.WEIGHTED_ENTRY_THRESHOLD) {
    const v = parseInt(process.env.WEIGHTED_ENTRY_THRESHOLD, 10);
    if (!isNaN(v)) config.weightedEntryThreshold = v;
  }
  if (process.env.MUST_HAVE_SR) {
    config.mustHaveSupportResistance = process.env.MUST_HAVE_SR === 'true';
  }
  if (process.env.SR_THRESHOLD) {
    const v = parseFloat(process.env.SR_THRESHOLD);
    if (!isNaN(v)) config.srThreshold = v;
  }
  if (process.env.VOLUME_RATIO_THRESHOLD) {
    const v = parseFloat(process.env.VOLUME_RATIO_THRESHOLD);
    if (!isNaN(v)) config.volumeRatioThreshold = v;
  }
  if (process.env.SCANNER_CYCLE_MS) {
    const v = parseInt(process.env.SCANNER_CYCLE_MS, 10);
    if (!isNaN(v)) config.scannerCycle = v;
  }
  if (process.env.ENTRY_CYCLE_MS) {
    const v = parseInt(process.env.ENTRY_CYCLE_MS, 10);
    if (!isNaN(v)) config.entryCycle = v;
  }
  if (process.env.POSITION_CYCLE_MS) {
    const v = parseInt(process.env.POSITION_CYCLE_MS, 10);
    if (!isNaN(v)) config.positionCycle = v;
  }
  if (process.env.MAX_CONCURRENT_POSITIONS) {
    const v = parseInt(process.env.MAX_CONCURRENT_POSITIONS, 10);
    if (!isNaN(v)) config.maxConcurrentPositions = v;
  }
  if (process.env.CIRCUIT_BREAKER_THRESHOLD) {
    const v = parseInt(process.env.CIRCUIT_BREAKER_THRESHOLD, 10);
    if (!isNaN(v)) config.circuitBreakerThreshold = v;
  }
  if (process.env.CIRCUIT_BREAKER_RESET_MS) {
    const v = parseInt(process.env.CIRCUIT_BREAKER_RESET_MS, 10);
    if (!isNaN(v)) config.circuitBreakerResetMs = v;
  }

  return config;
}

/** Singleton entry config instance */
let entryConfigInstance: EntryConfig | null = null;

export function getEntryConfig(): EntryConfig {
  if (!entryConfigInstance) {
    entryConfigInstance = loadEntryConfig();
  }
  return entryConfigInstance;
}

/** Reset config (for testing) */
export function resetEntryConfig(): void {
  entryConfigInstance = null;
}
