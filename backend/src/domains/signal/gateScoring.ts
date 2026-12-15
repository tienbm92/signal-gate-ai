/**
 * Gate Scoring — Pure Functions (extracted from ScannerWorkerV3)
 *
 * Layer 3: Signal Quality Scoring per docs/architecture/scoring-system/layer3-signal-quality.md
 * Method: Weighted Sum → score ∈ [0,10]
 *
 * Extracted 2026-07-13 for unit testability. Pure functions, no side effects, no DB/network.
 */

// ─── Types ────────────────────────────────────────────────────────────────

export type GateSignalType = 'OVERSOLD' | 'OVERBOUGHT' | 'VOLUME_SPIKE' | 'BREAKOUT' | 'NONE';

export interface GateEvidenceBreakdown {
  type: string;
  rawValue: number;
  score: number;
  points: number;
}

export interface MarketBriefIndicators {
  rsi?: number;
  adx?: number;
  volumeRatio?: number;
}

export interface MarketBrief {
  indicators?: MarketBriefIndicators;
  triggersMatched?: string[];
}

export interface GateScoreResult {
  score: number;
  evidenceBreakdown: GateEvidenceBreakdown[];
}

// ─── Constants ────────────────────────────────────────────────────────────

/** Score cap — prevents FOMO entries at extreme values (score 10 WR 42% vs score 9 WR 56%) */
const MAX_SCORE = 10;

/** Signal detection thresholds (relaxed 2026-07-13: was 35/65/2.0) */
const OVERSOLD_RSI_THRESHOLD = 45;
const OVERBOUGHT_RSI_THRESHOLD = 60;
const VOLUME_SPIKE_RATIO_THRESHOLD = 1.8;

// ─── detectSignalType ─────────────────────────────────────────────────────

/**
 * Detect signal type from market indicators.
 *
 * Priority order (first match wins):
 *   1. OVERSOLD — RSI < threshold (bounce potential)
 *   2. OVERBOUGHT — RSI > threshold (pullback potential)
 *   3. VOLUME_SPIKE — volume > threshold (momentum play)
 *   4. NONE — no clear signal
 *
 * @param brief — MarketBrief with RSI and volumeRatio indicators
 * @returns Signal type classification
 */
export function detectSignalType(brief: MarketBrief): GateSignalType {
  const rsi = brief.indicators?.rsi ?? 50;
  const volumeRatio = brief.indicators?.volumeRatio ?? 1;

  // Priority: OVERSOLD > OVERBOUGHT > VOLUME_SPIKE > NONE
  if (rsi < OVERSOLD_RSI_THRESHOLD) return 'OVERSOLD';
  if (rsi > OVERBOUGHT_RSI_THRESHOLD) return 'OVERBOUGHT';
  if (volumeRatio > VOLUME_SPIKE_RATIO_THRESHOLD) return 'VOLUME_SPIKE';
  return 'NONE';
}

// ─── calculateGateScoreWithBreakdown ──────────────────────────────────────

/**
 * Calculate gate score with per-evidence breakdown for audit trail.
 *
 * Evidence sources:
 *   - RSI (extreme or near-extreme levels)
 *   - ADX (trend strength)
 *   - Volume (capped at 1pt — WR 36.6%, toxic at high levels)
 *   - Triggers (scanner triggers matched)
 *   - BTC trend bonus (directional alignment)
 *   - Fear & Greed extreme (contrarian signal)
 *
 * Max possible score: 10 (capped)
 * Min possible score: 0
 *
 * @param brief — MarketBrief with indicator values
 * @param btcTrend — BULLISH / BEARISH / SIDEWAYS
 * @param fearGreed — Fear & Greed Index (0-100)
 * @returns Gate score (0-10) + evidence breakdown
 */
export function calculateGateScoreWithBreakdown(
  brief: MarketBrief,
  btcTrend: string,
  fearGreed: number,
  regime?: string,
): GateScoreResult {
  const rsi = brief.indicators?.rsi ?? 50;
  const adx = brief.indicators?.adx ?? 0;
  const volumeRatio = brief.indicators?.volumeRatio ?? 1;
  const allTriggers = brief.triggersMatched ?? [];
  const isSideways = regime === 'SIDEWAYS' || regime === 'LOW_VOLATILITY';
  // Detect signal type for penalty assessment
  const signalType = detectSignalType(brief);
  // SIDEWAYS: exclude SIDEWAYS-specific triggers from generic count (counted separately)
  // Non-SIDEWAYS: all triggers count normally
  const genericTriggers = isSideways
    ? allTriggers.filter(t => !['ema_proximity', 'bollinger_squeeze'].includes(t))
    : allTriggers;
  const triggersCount = genericTriggers.length;
  const triggers = allTriggers;
  const evidenceBreakdown: GateEvidenceBreakdown[] = [];

  let score = 0;

  // ── RSI score ──────────────────────────────────────────────────────
  const rsiExtreme = rsi < 30 || rsi > 70;
  const rsiNearExtreme = (rsi >= 30 && rsi < 40) || (rsi > 60 && rsi <= 70);
  const rsiScore = rsiExtreme ? 10 : rsiNearExtreme ? 6 : 0;
  const rsiPoints = rsiExtreme ? 3 : rsiNearExtreme ? 2 : 0;

  if (rsiPoints > 0) {
    evidenceBreakdown.push({ type: 'rsi', rawValue: rsi, score: rsiScore, points: rsiPoints });
  }
  score += rsiPoints;

  // ── ADX score (trend strength) ─────────────────────────────────────
  const adxStrong = adx > 40;
  const adxModerate = adx > 25 && adx <= 40;
  const adxScore = adxStrong ? 10 : adxModerate ? 6 : 0;
  const adxPoints = adxStrong ? 2 : adxModerate ? 1 : 0;

  if (adxPoints > 0) {
    evidenceBreakdown.push({ type: 'adx', rawValue: adx, score: adxScore, points: adxPoints });
  }
  score += adxPoints;

  // ── Volume score (capped at 1pt — toxic evidence) ──────────────────
  const volumeHigh = volumeRatio > 2.0;
  const volumeModerate = volumeRatio > 1.5 && volumeRatio <= 2.0;
  const volumeScore = volumeHigh || volumeModerate ? (volumeHigh ? 10 : 6) : 0;
  const volumePoints = (volumeHigh || volumeModerate) ? 1 : 0; // Capped at 1pt

  if (volumePoints > 0) {
    evidenceBreakdown.push({ type: 'volume', rawValue: volumeRatio, score: volumeScore, points: volumePoints });
  }
  score += volumePoints;

  // ── Triggers score (scanner triggers matched) ──────────────────────
  const triggersPoints = Math.min(triggersCount * 2, 4);

  if (triggersPoints > 0) {
    evidenceBreakdown.push({
      type: 'triggers',
      rawValue: triggersCount,
      score: Math.min(triggersCount * 2.5, 10),
      points: triggersPoints,
    });
  }
  score += triggersPoints;

  // ── BTC trend bonus ────────────────────────────────────────────────
  if (btcTrend === 'BULLISH' || btcTrend === 'BEARISH') {
    evidenceBreakdown.push({
      type: 'btc_trend',
      rawValue: btcTrend === 'BULLISH' ? 1 : -1,
      score: 6,
      points: 1,
    });
    score += 1;
  }

  // ── Fear & Greed extreme (contrarian) ──────────────────────────────
  if (fearGreed < 25 || fearGreed > 75) {
    evidenceBreakdown.push({
      type: 'fear_greed',
      rawValue: fearGreed,
      score: 8,
      points: 1,
    });
    score += 1;
  }

  // ═══════════════════════════════════════════════════════════════════
  // SIDEWAYS Evidence (regime-aware — Option B)
  // Chỉ active khi regime ∈ {SIDEWAYS, LOW_VOLATILITY}
  // ═══════════════════════════════════════════════════════════════════
  if (isSideways) {
    // ── EMA Proximity (trigger: ema_proximity) ───────────────────────
    if (triggers.includes('ema_proximity')) {
      evidenceBreakdown.push({
        type: 'ema_proximity',
        rawValue: 1,
        score: 6,
        points: 2,
      });
      score += 2;
    }

    // ── Bollinger Squeeze (trigger: bollinger_squeeze) ───────────────
    if (triggers.includes('bollinger_squeeze')) {
      evidenceBreakdown.push({
        type: 'bollinger_squeeze',
        rawValue: 1,
        score: 6,
        points: 2,
      });
      score += 2;
    }

    // ── RSI Mean Reversion (RSI 40-45 oversold, 55-60 overbought) ──
    if ((rsi > 40 && rsi < 45) || (rsi > 55 && rsi < 60)) {
      evidenceBreakdown.push({
        type: 'rsi_mean_reversion',
        rawValue: rsi,
        score: 3,
        points: 1,
      });
      score += 1;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // Signal Quality Penalty (2026-08-05: ZECUSDT 36-loss audit)
  // Penalize entries with no clear directional signal (RSI neutral, no volume spike)
  // Without this, noise signals with SIDEWAYS triggers can pass gate at score 8
  // ═══════════════════════════════════════════════════════════════
  if (signalType === 'NONE') {
    const penalty = 3;
    evidenceBreakdown.push({
      type: 'penalty_no_signal',
      rawValue: 0,
      score: 0,
      points: -penalty,
    });
    score -= penalty;
  }

  return { score: Math.min(score, MAX_SCORE), evidenceBreakdown };
}
