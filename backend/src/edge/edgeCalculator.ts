/**
 * Edge Calculator — Core module for Probability-First pipeline
 *
 * Pure functions only (no DB, no network). Fully testable.
 * Defines how edge is computed and adjusted across all layers.
 *
 * Edge flow: baseEdge × factor_1 × factor_2 × ... = computedEdge
 * Decision: computedEdge >= MIN_EDGE (0.20) → proceed | < 0.20 → cancel/exit
 */

// ═══════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════

export interface EdgeFactor {
    name: string;       // e.g., "btc_4h_alignment", "price_zone", "time_decay"
    value: number;      // Multiplier: 0.0 - 1.0
    reason: string;     // Human-readable explanation
}

export interface EdgeResult {
    baseEdge: number;
    edgeRetention: number;  // Cumulative product of all factors
    computedEdge: number;   // baseEdge × edgeRetention
    factors: EdgeFactor[];
    decision: 'proceed' | 'cancel' | 'size_reduced';
    sizeRatio: number;      // 0.0 - 1.0, proportional to computedEdge
}

export interface EdgeContext {
    baseEdge: number;
    minEdge?: number;       // Default MIN_EDGE (0.20)
}

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

/**
 * Minimum edge required to proceed (entry or keep position).
 * Dynamic based on market regime:
 *   LOW_VOLATILITY: 0.15 (easier entry in calm markets)
 *   SIDEWAYS: 0.20 (standard)
 *   TREND: 0.25 (need stronger edge to fight trend noise)
 *   STRONG_TREND: 0.30 (highest bar in volatile conditions)
 */
export const MIN_EDGE = 0.20; // Reverted from 0.10 (2026-07-22): edge erosion at 0.169 was losing money, 0.197+ profitable

/**
 * Calculate dynamic MIN_EDGE based on market regime type and gate score.
 * Regime should come from MarketRegimeDetector output.
 * Gate score is used to filter low-quality predictions (Task 2.2).
 *
 * Gate score analysis (30 days):
 *   Gate 6: 14% win rate → need higher bar (+0.05 from regime)
 *   Gate 7-9: 38-48% win rate → standard thresholds
 *   Gate 10: 31% win rate → will be blocked separately (Task 2.3)
 */
export function calculateMinEdge(regimeType: string | undefined, gateScore?: number): number {
    // Base threshold by regime
    let baseThreshold: number;
    switch (regimeType?.toUpperCase()) {
        case 'LOW_VOLATILITY': baseThreshold = 0.15; break;
        case 'SIDEWAYS': baseThreshold = MIN_EDGE; break; // 0.20
        case 'TREND': baseThreshold = 0.25; break;
        case 'STRONG_TREND': baseThreshold = 0.30; break;
        default: baseThreshold = MIN_EDGE;
    }

    // Gate score adjustment (Task 2.2 + Task 3.1 findings)
    // Data analysis (30 days):
    //   Gate 10: 43.21% WR, 39.7% early exit rate → needs higher bar (min_edge 0.30)
    //   Gate 9: 49.74% WR → standard (best performer)
    //   Gate 8: 41.85% WR → needs slightly higher bar
    //   Gate 7: 44.12% WR → standard
    //   Gate 6: 38.71% WR (worst) → needs higher bar (min_edge 0.25)
    //   Gate ≤5: limited data → needs higher bar (min_edge 0.30)
    // Logic: Use floor value - if regime threshold already meets requirement, use it; otherwise use floor
    if (gateScore !== undefined) {
        if (gateScore <= 5 || gateScore === 10) {
            // Gate ≤ 5: limited data, needs high bar
            // Gate 10: high early exit rate (39.7%), needs high bar (Task 3.1)
            return Math.max(0.30, baseThreshold);
        } else if (gateScore === 6 || gateScore === 8) {
            // Gate 6: 38.71% WR (worst), gate 8: 41.85% WR
            return Math.max(0.25, baseThreshold);
        }
        // Gate 7, 9: best performers, use standard threshold
        return Math.max(MIN_EDGE, baseThreshold);
    }

    return baseThreshold;
}

/** Hard cancel threshold for edge = 0 */
export const HARD_CANCEL_EDGE = 0.0;

/** Minimum position size as % of balance — if edge-reduced size falls below this, cancel entry */
export const MIN_POSITION_PCT = 1.0;

// ═══════════════════════════════════════════════════════════════
// CONFIDENCE MAPPING
// ═══════════════════════════════════════════════════════════════

/**
 * Map Lead AI confidence text to numeric baseEdge.
 * If numericConfidence is provided (Lead AI outputs it directly), use that.
 * Otherwise fallback to midpoint of ranges:
 *   HIGH: 0.70-0.90 → 0.75
 *   MEDIUM: 0.55-0.70 → 0.62
 *   LOW: 0.50-0.55 → 0.52
 */
export function confidenceToBaseEdge(
    confidence: 'HIGH' | 'MEDIUM' | 'LOW',
    numericConfidence?: number,
): number {
    if (numericConfidence != null && !Number.isNaN(numericConfidence)) {
        const clamped = Math.max(0.50, Math.min(0.90, numericConfidence));
        return clamped;
    }
    switch (confidence) {
        case 'HIGH':   return 0.75;
        case 'MEDIUM': return 0.62;
        case 'LOW':    return 0.52;
    }
}

// ═══════════════════════════════════════════════════════════════
// CORE CALCULATION
// ═══════════════════════════════════════════════════════════════

/** Multiply factors onto running edgeRetention, compute final edge + decision */
export function computeEdge(
    context: EdgeContext,
    factors: EdgeFactor[],
): EdgeResult {
    const minEdge = context.minEdge ?? MIN_EDGE;
    const edgeRetention = factors.reduce((ret, f) => ret * f.value, 1.0);
    const computedEdge = context.baseEdge * edgeRetention;

    let decision: EdgeResult['decision'];
    if (computedEdge < minEdge) {
        decision = 'cancel';
    } else if (edgeRetention < 0.99) {
        decision = 'size_reduced';
    } else {
        decision = 'proceed';
    }

    return {
        baseEdge: context.baseEdge,
        edgeRetention,
        computedEdge,
        factors,
        decision,
        sizeRatio: Math.max(0, Math.min(1, computedEdge)),
    };
}

/** Create a hard-cancel result (edge = 0) */
export function hardCancel(
    baseEdge: number,
    reason: string,
    factorName: string = 'hard_cancel',
): EdgeResult {
    const factor: EdgeFactor = { name: factorName, value: 0, reason };
    return {
        baseEdge,
        edgeRetention: 0,
        computedEdge: 0,
        factors: [factor],
        decision: 'cancel',
        sizeRatio: 0,
    };
}

// ═══════════════════════════════════════════════════════════════
// LAYER-SPECIFIC FACTOR BUILDERS
// ═══════════════════════════════════════════════════════════════

/**
 * EntryWorker factors: BTC multi-TF alignment + price zone + invalidation + MFR
 * Called at entry time (5m cycle before placing order)
 */
export function buildEntryFactors(params: {
    btcRsi4h: number | null;
    btcRsi1h: number | null;
    btcRsi15m: number | null;
    direction: 'LONG' | 'SHORT';
    priceInZone: boolean;
    priceNearZone: boolean;
    invalidationProximity: number;  // % distance to invalidation (0 = at level, 1 = far)
    mfrScore: number | null;        // 0-1 MFR total risk (null = no data)
}): EdgeFactor[] {
    const factors: EdgeFactor[] = [];
    const isLong = params.direction === 'LONG';

    // BTC 4h trend alignment
    const f4h = btcTrendFactor('4h', params.btcRsi4h, isLong);
    factors.push(f4h);

    // BTC 1h trend alignment
    const f1h = btcTrendFactor('1h', params.btcRsi1h, isLong);
    factors.push(f1h);

    // BTC 15m pullback (short-term noise — minimal impact)
    const f15m = btcShortTermFactor('15m', params.btcRsi15m, isLong);
    factors.push(f15m);

    // Price zone alignment
    if (params.priceInZone) {
        factors.push({ name: 'price_zone', value: 1.0, reason: 'Price in entry zone' });
    } else if (params.priceNearZone) {
        factors.push({ name: 'price_zone', value: 0.85, reason: 'Price near entry zone (±0.5%)' });
    } else {
        factors.push({ name: 'price_zone', value: 0.75, reason: 'Price outside entry zone' });
    }

    // Invalidation proximity
    if (params.invalidationProximity < 0.01) {
        factors.push({ name: 'invalidation_proximity', value: 0.10, reason: 'Very close to invalidation (<1%)' });
    } else if (params.invalidationProximity < 0.03) {
        factors.push({ name: 'invalidation_proximity', value: 0.60, reason: 'Near invalidation (1-3%)' });
    } else {
        factors.push({ name: 'invalidation_proximity', value: 1.0, reason: 'Safe distance from invalidation' });
    }

    // MFR (Market Forward Risk)
    if (params.mfrScore != null) {
        // mfrScore 0-1: higher = more risk → lower factor
        const mfrFactor = Math.max(0.5, 1 - params.mfrScore);
        factors.push({ name: 'mfr_risk', value: mfrFactor, reason: `MFR risk score: ${params.mfrScore.toFixed(2)}` });
    }

    return factors;
}

/**
 * Executor factors: price delta + BTC sudden move + invalidation proximity
 * Called in milliseconds before order placement (real-time)
 */
export function buildExecutorFactors(params: {
    priceDelta: number;         // % delta from prediction price
    btcMove15m: number;         // % BTC move in last 15m
    invalidationProximity: number;
}): EdgeFactor[] {
    const factors: EdgeFactor[] = [];

    // Price delta from prediction
    if (params.priceDelta < 0.01) {
        factors.push({ name: 'price_delta', value: 1.0, reason: `Price delta ${params.priceDelta.toFixed(2)}% — stable` });
    } else if (params.priceDelta < 0.03) {
        factors.push({ name: 'price_delta', value: 0.85, reason: `Price delta ${params.priceDelta.toFixed(2)}% — slight shift` });
    } else {
        factors.push({ name: 'price_delta', value: 0.60, reason: `Price delta ${params.priceDelta.toFixed(2)}% — significant shift` });
    }

    // BTC sudden move
    if (params.btcMove15m < 0.01) {
        factors.push({ name: 'btc_sudden_move', value: 1.0, reason: 'BTC stable (<1% in 15m)' });
    } else if (params.btcMove15m < 0.02) {
        factors.push({ name: 'btc_sudden_move', value: 0.80, reason: `BTC moved ${params.btcMove15m.toFixed(2)}% in 15m` });
    } else {
        factors.push({ name: 'btc_sudden_move', value: 0.50, reason: `BTC sudden move ${params.btcMove15m.toFixed(2)}% in 15m` });
    }

    // Invalidation proximity (same as EntryWorker but stricter)
    if (params.invalidationProximity < 0.01) {
        factors.push({ name: 'invalidation_proximity', value: 0.10, reason: 'Critical — <1% to invalidation' });
    } else if (params.invalidationProximity < 0.03) {
        factors.push({ name: 'invalidation_proximity', value: 0.70, reason: 'Dangerous — 1-3% to invalidation' });
    } else {
        factors.push({ name: 'invalidation_proximity', value: 1.0, reason: 'Safe from invalidation' });
    }

    return factors;
}

/**
 * PositionWorker factors: thesis health + momentum + SL proximity + time decay + BTC alignment
 * Called every 2m cycle for open positions
 */
export function buildPositionFactors(params: {
    thesisIntact: boolean;
    macdDivergence: boolean;        // MACD diverging against position
    volumeDecline: boolean;         // Volume declining vs entry
    rsiDivergence: boolean;         // RSI diverging against position
    slProximity: number;            // % distance to stop loss (0 = at SL, 1 = far)
    btcReversed: boolean;           // BTC trend reversed against position
    hoursSinceEntry: number;
    pnlPercent: number;             // Current PnL %
}): EdgeFactor[] {
    const factors: EdgeFactor[] = [];

    // Thesis integrity
    if (params.thesisIntact) {
        factors.push({ name: 'thesis_health', value: 1.0, reason: 'Thesis still intact' });
    } else {
        factors.push({ name: 'thesis_health', value: 0.30, reason: 'Thesis broken or missing' });
    }

    // MACD divergence
    if (params.macdDivergence) {
        factors.push({ name: 'macd_divergence', value: 0.80, reason: 'MACD diverging against position' });
    }

    // Volume decline
    if (params.volumeDecline) {
        factors.push({ name: 'volume_decline', value: 0.85, reason: 'Volume declining — momentum weakening' });
    }

    // RSI divergence
    if (params.rsiDivergence) {
        factors.push({ name: 'rsi_divergence', value: 0.75, reason: 'RSI diverging against position' });
    }

    // SL proximity
    if (params.slProximity < 0.01) {
        factors.push({ name: 'sl_proximity', value: 0.40, reason: 'Very close to stop loss (<1%)' });
    } else if (params.slProximity < 0.03) {
        factors.push({ name: 'sl_proximity', value: 0.70, reason: 'Near stop loss (1-3%)' });
    } else {
        factors.push({ name: 'sl_proximity', value: 1.0, reason: 'Safe from stop loss' });
    }

    // BTC reversal
    if (params.btcReversed) {
        factors.push({ name: 'btc_reversal', value: 0.50, reason: 'BTC trend reversed against position' });
    }

    // Time decay — edge erodes over time
    const timeDecayFactor = Math.max(0.5, Math.pow(0.95, params.hoursSinceEntry));
    factors.push({ name: 'time_decay', value: timeDecayFactor, reason: `Time decay: ${params.hoursSinceEntry.toFixed(1)}h since entry` });

    // PnL confirmation (positive PnL = edge confirmed, negative = edge questioned)
    if (params.pnlPercent > 0) {
        factors.push({ name: 'pnl_confirm', value: 1.0, reason: `PnL positive: +${params.pnlPercent.toFixed(2)}%` });
    } else if (params.pnlPercent > -2) {
        factors.push({ name: 'pnl_confirm', value: 0.85, reason: `Small floating loss: ${params.pnlPercent.toFixed(2)}%` });
    } else {
        factors.push({ name: 'pnl_confirm', value: 0.70, reason: `Significant loss: ${params.pnlPercent.toFixed(2)}%` });
    }

    return factors;
}

// ═══════════════════════════════════════════════════════════════
// HELPER FUNCTIONS (internal)
// ═══════════════════════════════════════════════════════════════

/**
 * BTC multi-timeframe trend alignment factor.
 * RSI > 55 = bullish, RSI < 45 = bearish, 45-55 = neutral.
 * For LONG: bullish = 1.0, neutral = 0.85-0.90, bearish = 0.50-0.70
 * For SHORT: bearish = 1.0, neutral = 0.85-0.90, bullish = 0.50-0.70
 */
function btcTrendFactor(tf: string, rsi: number | null, isLong: boolean): EdgeFactor {
    if (rsi == null) {
        return { name: `btc_${tf}_trend`, value: 0.95, reason: `${tf.toUpperCase()} RSI unavailable — slight uncertainty` };
    }

    const isBullish = rsi > 55;
    const isBearish = rsi < 45;

    if (isLong) {
        if (isBullish) {
            return { name: `btc_${tf}_trend`, value: 1.0, reason: `BTC ${tf} bullish (RSI=${rsi.toFixed(0)}) — aligns with LONG` };
        } else if (isBearish) {
            return { name: `btc_${tf}_trend`, value: tf === '4h' ? 0.70 : 0.80, reason: `BTC ${tf} bearish (RSI=${rsi.toFixed(0)}) — counter to LONG` };
        } else {
            return { name: `btc_${tf}_trend`, value: tf === '4h' ? 0.90 : 0.95, reason: `BTC ${tf} neutral (RSI=${rsi.toFixed(0)}) — no strong signal` };
        }
    } else {
        // SHORT
        if (isBearish) {
            return { name: `btc_${tf}_trend`, value: 1.0, reason: `BTC ${tf} bearish (RSI=${rsi.toFixed(0)}) — aligns with SHORT` };
        } else if (isBullish) {
            return { name: `btc_${tf}_trend`, value: tf === '4h' ? 0.70 : 0.80, reason: `BTC ${tf} bullish (RSI=${rsi.toFixed(0)}) — counter to SHORT` };
        } else {
            return { name: `btc_${tf}_trend`, value: tf === '4h' ? 0.90 : 0.95, reason: `BTC ${tf} neutral (RSI=${rsi.toFixed(0)}) — no strong signal` };
        }
    }
}

/**
 * BTC short-term (15m) factor — minimal impact, just pullback detection.
 * Unlike btcTrendFactor, this has very low weight because 15m is noise.
 */
function btcShortTermFactor(tf: string, rsi: number | null, isLong: boolean): EdgeFactor {
    if (rsi == null) {
        return { name: `btc_${tf}_pullback`, value: 0.95, reason: `${tf.toUpperCase()} RSI unavailable — minimal impact` };
    }

    const isBullish = rsi > 55;
    const isBearish = rsi < 45;

    if (isLong) {
        if (isBearish) {
            return { name: `btc_${tf}_pullback`, value: 0.90, reason: `BTC ${tf} pullback (RSI=${rsi.toFixed(0)}) — short-term noise` };
        }
        return { name: `btc_${tf}_pullback`, value: 1.0, reason: `BTC ${tf} not bearish (RSI=${rsi.toFixed(0)})` };
    } else {
        if (isBullish) {
            return { name: `btc_${tf}_pullback`, value: 0.90, reason: `BTC ${tf} short-term bullish (RSI=${rsi.toFixed(0)}) — noise` };
        }
        return { name: `btc_${tf}_pullback`, value: 1.0, reason: `BTC ${tf} not bullish (RSI=${rsi.toFixed(0)})` };
    }
}

// ═══════════════════════════════════════════════════════════════
// Gate Score → Edge Mapping (2026-07-30 audit)
// ═══════════════════════════════════════════════════════════════

/**
 * Map gate_score to approximate edge (0.0-1.0).
 * Used as a hard guard at entry: if gate_score maps below MIN_EDGE, cancel.
 *
 * Handles BOTH 0-10 scale (from gateScoring.ts) and 0-100 scale (legacy).
 * Scale detection: if gateScore > 15, assume 0-100; otherwise assume 0-10 and multiply by 10.
 * Mirrors the same pattern in gateScoreGate.ts line 61.
 *
 * Mapping (on 0-100 scale):
 *   gate_score >= 95 → edge 0.30 (STRONG_TREND threshold)
 *   gate_score >= 85 → edge 0.25 (TREND threshold)
 *   gate_score >= 75 → edge 0.20 (MIN_EDGE / SIDEWAYS threshold)
 *   gate_score >= 65 → edge 0.15 (LOW_VOLATILITY threshold)
 *   gate_score <  65 → edge = gate_score / 400 (linear below threshold)
 *
 * Fixed 2026-08-03: Scale mismatch — gateScoring.ts returns 0-10 but
 * this function was designed for 0-100. Scores 5-9 were mapping to 
 * edge ~0.0125-0.0225, far below MIN_EDGE 0.20, causing all predictions
 * to be cancelled with "edge_below_floor".
 */
export function gateScoreToEdge(gateScore: number): number {
  // Handle 0-10 scale: gateScoring.ts returns 0-10,
  // but this function's thresholds are designed for 0-100.
  // Same pattern as gateScoreGate.ts line 61.
  const score = gateScore > 15 ? gateScore : gateScore * 10;

  if (score >= 95) return 0.30;
  if (score >= 85) return 0.25;
  if (score >= 75) return 0.20;
  if (score >= 65) return 0.15;
  // Below 65: linear mapping so that score 50→0.125, 25→0.0625, 0→0
  return score / 400;
}
