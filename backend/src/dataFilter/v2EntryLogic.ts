/**
 * V2 Entry Logic — Weighted Scoring System
 *
 * Implements entry scoring algorithm from docs/architecture/v2/v2-entry-logic.md
 *
 * Score Components:
 * - S/R Check: 25 points (important but not required)
 * - RSI Divergence/Oversold: 35 points
 * - Candle Pattern: 20 points
 * - Volume Spike: 20 points
 * - Maximum: 100 points
 *
 * Entry Rule: Total >= threshold (S/R not hard-required when dynamic threshold used)
 */

import type { CandleData } from '../types/market';
import { calculateIndicators } from './indicators';
import { getEntryConfig } from '../config/entryConfig';
import { logInfo } from '../observation/logger';

export interface SRLevel {
  type: 'support' | 'resistance';
  price: number;
  strength: number;
  lastTestedAt: Date;
}

export interface EntryScoreResult {
  totalScore: number;
  hasSupportResistance: boolean;
  hasRsiSignal: boolean;
  hasPattern: boolean;
  hasVolume: boolean;
  srScore: number;
  rsiScore: number;
  patternScore: number;
  volumeScore: number;
  emaBounceScore: number; // Sideways: EMA bounce score (0 or 15)
  breakdown: {
    atSR: boolean;
    rsiOversold: boolean;
    patternName: string;
    volumeRatio: number;
  };
}

export type CandlePattern =
  | 'hammer'
  | 'shooting_star'
  | 'bullish_engulfing'
  | 'bearish_engulfing'
  | 'morning_star'
  | 'evening_star'
  | 'none';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SIDEWAYS MARKET ENTRY LOGIC — Logic riêng cho thị trường sideways
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Khi regime === 'SIDEWAYS', KHÔNG dùng swing S/R (vì không có swing).
 * Thay vào đó dùng 3 nguồn evidence độc lập:
 * 1. detectRangeLevels — Tìm biên trên/dưới của vùng consolidation
 * 2. checkEmaBounce — Kiểm tra giá bị reject ở EMA 20/50
 * 3. checkRsiExtreme — RSI cực trị (overbought/oversold mạnh)
 */

export interface RangeLevels {
  support: number;
  resistance: number;
  rangeWidth: number; // (resistance - support) / support
}

/**
 * Find consolidation range from recent klines — NOT swing points.
 *
 * Logic:
 * - Lấy highest high / lowest low trong rangeWindow candles gần nhất
 * - Range width quá rộng (>15%) → không phải sideways thật → return null
 * - Range width hợp lý (3-15%) → return { support, resistance }
 */
export function detectRangeLevels(
  candles: CandleData[],
  rangeWindow: number = 20,
): RangeLevels | null {
  if (candles.length < rangeWindow) return null;

  const recent = candles.slice(0, rangeWindow);
  const highestHigh = Math.max(...recent.map(c => c.high));
  const lowestLow = Math.min(...recent.map(c => c.low));
  const rangeWidth = (highestHigh - lowestLow) / lowestLow;

  // Range quá rộng → market không consolidation → không phải sideways
  if (rangeWidth > 0.15 || rangeWidth < 0.02) {
    logInfo(`[v2EntryLogic] detectRangeLevels: rangeWidth=${(rangeWidth * 100).toFixed(1)}% → not a valid sideways range`);
    return null;
  }

  logInfo(`[v2EntryLogic] detectRangeLevels: support=${lowestLow.toFixed(6)}, resistance=${highestHigh.toFixed(6)}, width=${(rangeWidth * 100).toFixed(1)}%`);

  return {
    support: lowestLow,
    resistance: highestHigh,
    rangeWidth,
  };
}

/**
 * Check if price is bouncing off EMA 20 or EMA 50 with rejection.
 *
 * SHORT: giá chạm EMA từ dưới → candle close dưới EMA → bị reject ✅
 * LONG: giá chạm EMA từ trên → candle close trên EMA → được support ✅
 *
 * Returns: { bounced: boolean; emaTouched: number | null }
 */
export function checkEmaBounce(
  candles: CandleData[],
  currentPrice: number,
  direction: 'LONG' | 'SHORT',
  emaPeriods: number[] = [20, 50],
): { bounced: boolean; emaTouched: number | null } {
  if (candles.length < Math.max(...emaPeriods)) {
    return { bounced: false, emaTouched: null };
  }

  const closes = candles.slice(0, Math.max(...emaPeriods) + 10).map(c => c.close);

  for (const period of emaPeriods) {
    const ema = calculateEMAFromCloses(closes, period);
    if (ema === null) continue;

    const distancePct = Math.abs(currentPrice - ema) / ema;

    // Giá phải chạm gần EMA (trong 1%)
    if (distancePct > 0.01) continue;

    // Check rejection từ 2-3 candles gần nhất
    const recentCandles = candles.slice(0, 3);
    let bounced = false;

    if (direction === 'SHORT') {
      // SHORT: giá phải bị đẩy XUỐNG từ EMA
      // Ít nhất 1 trong 3 candles gần nhất close dưới EMA sau khi chạm
      bounced = recentCandles.some(c => c.high >= ema && c.close < ema);
    } else {
      // LONG: giá phải được đẩy LÊN từ EMA
      // Ít nhất 1 trong 3 candles gần nhất close trên EMA sau khi chạm
      bounced = recentCandles.some(c => c.low <= ema && c.close > ema);
    }

    if (bounced) {
      logInfo(`[v2EntryLogic] checkEmaBounce: EMA${period}=${ema.toFixed(6)}, price=${currentPrice.toFixed(6)}, direction=${direction} → BOUNCED`);
      return { bounced: true, emaTouched: period };
    }
  }

  return { bounced: false, emaTouched: null };
}

/**
 * Calculate EMA from array of closes.
 */
function calculateEMAFromCloses(prices: number[], period: number): number | null {
  if (prices.length < period) return null;

  // candles[0] = newest → reverse để EMA tính từ oldest → newest (đúng thứ tự thời gian)
  const reversed = [...prices].reverse();
  const multiplier = 2 / (period + 1);
  let ema = reversed.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < reversed.length; i++) {
    ema = (reversed[i] - ema) * multiplier + ema;
  }

  return ema;
}

/**
 * Check for extreme RSI readings — stronger signal than normal RSI check.
 *
 * SHORT: RSI > 75 (overbought mạnh → khả năng cao giảm)
 * LONG: RSI < 25 (oversold mạnh → khả năng cao hồi)
 *
 * Đây là bonus score, không phải điều kiện bắt buộc.
 */
export function checkRsiExtreme(
  rsi: number,
  direction: 'LONG' | 'SHORT',
): boolean {
  if (direction === 'LONG') {
    return rsi < 25; // Oversold cực mạnh
  } else {
    return rsi > 75; // Overbought cực mạnh
  }
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * SIDEWAYS SCORING — Bộ tính điểm riêng cho sideways market
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Score components:
 * - Range boundary touch: 25 pts (giá chạm biên trên/dưới của range)
 * - EMA bounce: 15 pts (giá bị reject ở EMA)
 * - RSI extreme bonus: 10 pts (RSI cực trị)
 * - Pattern: 20 pts (giữ nguyên logic trending)
 * - Volume: 20 pts (giữ nguyên logic trending)
 * - Maximum: 90 pts (thấp hơn trending 100 pts vì không có swing SR)
 */

export function calculateSidewaysScore(
  candles: CandleData[],
  direction: 'LONG' | 'SHORT',
  currentPrice: number,
  rsi: number,
): EntryScoreResult {
  const result: EntryScoreResult = {
    totalScore: 0,
    hasSupportResistance: false,
    hasRsiSignal: false,
    hasPattern: false,
    hasVolume: false,
    srScore: 0,
    rsiScore: 0,
    patternScore: 0,
    volumeScore: 0,
    emaBounceScore: 0,
    breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
  };

  if (candles.length < 20) {
    logInfo(`[v2EntryLogic] [Sideways] Not enough candles (${candles.length} < 20) → score=0`);
    return result;
  }

  // 1. Range boundary check (25 pts — thay thế swing S/R)
  const range = detectRangeLevels(candles);
  if (range) {
    const distToSupport = Math.abs(currentPrice - range.support) / range.support;
    const distToResistance = Math.abs(currentPrice - range.resistance) / range.resistance;

    const nearBoundary = (direction === 'LONG' && distToSupport <= 0.01) ||
                         (direction === 'SHORT' && distToResistance <= 0.01);

    if (nearBoundary) {
      result.srScore = 25;
      result.hasSupportResistance = true;
      result.breakdown.atSR = true;
      logInfo(`[v2EntryLogic] [Sideways] Price near range boundary → 25 pts`);
    }
  }

  // 2. EMA bounce check (15 pts)
  const emaBounce = checkEmaBounce(candles, currentPrice, direction);
  if (emaBounce.bounced) {
    result.emaBounceScore = 15;
    result.hasRsiSignal = true; // Reuse flag: có signal phụ (EMA)
    logInfo(`[v2EntryLogic] [Sideways] EMA${emaBounce.emaTouched} bounce → 15 pts`);
  }

  // 3. RSI extreme bonus (10 pts)
  const rsiExtreme = checkRsiExtreme(rsi, direction);
  if (rsiExtreme) {
    result.rsiScore += 10;
    result.breakdown.rsiOversold = true;
    logInfo(`[v2EntryLogic] [Sideways] RSI extreme (${rsi.toFixed(1)}) → +10 pts`);
  }

  // 4. Candle pattern (20 pts — giữ nguyên)
  const pattern = detectReversalPattern(candles, direction);
  if (pattern !== 'none') {
    result.patternScore = 20;
    result.hasPattern = true;
    result.breakdown.patternName = pattern;
  }

  // 5. Volume spike (20 pts — giữ nguyên)
  const volumeRatio = calculateVolumeRatio(candles);
  result.breakdown.volumeRatio = volumeRatio; // Always log volume ratio
  if (volumeRatio > 1.5) {
    result.volumeScore = 20;
    result.hasVolume = true;
    result.breakdown.volumeRatio = volumeRatio;
  }

  result.totalScore = result.srScore + result.rsiScore + result.emaBounceScore + result.patternScore + result.volumeScore;

  logInfo(`[v2EntryLogic] [Sideways] Total=${result.totalScore} (Range=${result.srScore}, EMA=${result.emaBounceScore}, RSI=${result.rsiScore}, Pattern=${result.patternScore}, Vol=${result.volumeScore})`);

  return result;
}

/**
 * Calculate volume ratio (recent 5 vs avg 20).
 */
function calculateVolumeRatio(candles: CandleData[]): number {
  if (candles.length < 20) return 1;
  const recent = candles.slice(0, 5).reduce((s, c) => s + c.volume, 0) / 5;
  const avg = candles.slice(0, 20).reduce((s, c) => s + c.volume, 0) / 20;
  return avg > 0 ? recent / avg : 1;
}

/**
 * Main entry point: Calculate entry score for a prediction
 */
export function calculateEntryScore(
  candles: CandleData[],
  direction: 'LONG' | 'SHORT',
  currentPrice: number,
  marketContext?: { btcTrend: string; fearGreed: number; regime?: string; directionProb?: { probBullish: number; probBearish: number } },
): EntryScoreResult {
  const config = getEntryConfig();
  const regime = marketContext?.regime?.toUpperCase();
  const isSideways = regime === 'SIDEWAYS' || regime === 'LOW_VOLATILITY';

  if (isSideways) {
    // ═══════════════════════════════════════════════════════════════════════
    // SIDEWAYS PATH — Logic riêng cho thị trường sideways
    // KHÔNG dùng swing S/R, KHÔNG fallback từ trending
    // ═══════════════════════════════════════════════════════════════════════
    logInfo(`[v2EntryLogic] Regime=${regime} → using SIDEWAYS entry logic`);

    const indicators = calculateIndicators(candles);
    const rsi = indicators.rsi ?? 50;

    return calculateSidewaysScore(candles, direction, currentPrice, rsi);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // TRENDING PATH — Logic hiện tại (swing S/R + RSI + Pattern + Volume)
  // Không có swing SR → atSR=false → SKIP (đúng thiết kế)
  // ═══════════════════════════════════════════════════════════════════════
  logInfo(`[v2EntryLogic] Regime=${regime || 'UNKNOWN'} → using TRENDING entry logic`);

  const result: EntryScoreResult = {
    totalScore: 0,
    hasSupportResistance: false,
    hasRsiSignal: false,
    hasPattern: false,
    hasVolume: false,
    srScore: 0,
    rsiScore: 0,
    patternScore: 0,
    volumeScore: 0,
    emaBounceScore: 0,
    breakdown: {
      atSR: false,
      rsiOversold: false,
      patternName: 'none',
      volumeRatio: 0,
    },
  };

  if (candles.length < 50) {
    return result;
  }

  const indicators = calculateIndicators(candles);
  logInfo(`[v2EntryLogic] Indicators: RSI=${indicators.rsi?.toFixed(2)}, ATR=${indicators.atrPercent?.toFixed(4)}, Vol=${indicators.volumeRatio?.toFixed(2)}`);

  // 1. S/R Check (40 points — REQUIRED)
  const srLevels = detectSupportResistance(candles);
  logInfo(`[v2EntryLogic] S/R levels found: ${srLevels.length}`);
  const atSR = checkPriceAtSRLevel(currentPrice, srLevels, direction, config.srThreshold);
  logInfo(`[v2EntryLogic] atSR=${atSR}, price=${currentPrice}, direction=${direction}, threshold=${config.srThreshold}`);
  if (atSR) {
    result.srScore = 25;
    result.hasSupportResistance = true;
    result.breakdown.atSR = true;
  }

  // 2. RSI Divergence/Oversold (25 points)
  const rsiSignal = detectRSISignal(indicators.rsi, direction, config);
  logInfo(`[v2EntryLogic] RSI Check: RSI=${indicators.rsi?.toFixed(2)}, direction=${direction}, threshold=${direction === 'LONG' ? config.rsiOversold : config.rsiOverbought}, passed=${rsiSignal}`);
  if (rsiSignal) {
    result.rsiScore = 35;
    result.hasRsiSignal = true;
    result.breakdown.rsiOversold = true;
  }

  // 3. Candle Pattern (20 points)
  const pattern = detectReversalPattern(candles, direction);
  if (pattern !== 'none') {
    result.patternScore = 20;
    result.hasPattern = true;
    result.breakdown.patternName = pattern;
  }

  // 4. Volume Spike (15 points)
  if (indicators.volumeRatio > config.volumeRatioThreshold) {
    result.volumeScore = 20;
    result.hasVolume = true;
    result.breakdown.volumeRatio = indicators.volumeRatio;
  }

  result.totalScore = result.srScore + result.rsiScore + result.patternScore + result.volumeScore;

  // Counter-trend penalty — continuous multiplier from direction probability
  // Khi marketContext có direction probabilities → dùng multiplier thay vì fixed penalty
  if (marketContext) {
    const directionProb = marketContext?.directionProb;
    if (directionProb && directionProb.probBullish !== undefined && directionProb.probBearish !== undefined) {
      // Continuous multiplier: aligned with direction → ×1.0-1.15, against → ×0.7-1.0
      const netDir = directionProb.probBullish - directionProb.probBearish;
      const alignment = direction === 'LONG' ? netDir : -netDir;
      const multiplier = 1.0 + alignment * 0.3; // [-0.3, +0.3] → [0.7, 1.3]
      const clampedMultiplier = Math.max(0.7, Math.min(1.15, multiplier));
      result.totalScore = Math.round(result.totalScore * clampedMultiplier);
      logInfo(`[v2EntryLogic] Direction multiplier: net=${netDir.toFixed(2)}, alignment=${(alignment * 100).toFixed(0)}%, ×${clampedMultiplier.toFixed(2)}`);
    } else {
      // Fallback: old binary penalty (backward compat)
      const isCounterTrend = (
        (marketContext.btcTrend === 'BEARISH' && direction === 'LONG') ||
        (marketContext.btcTrend === 'BULLISH' && direction === 'SHORT')
      );
      if (isCounterTrend) {
        const penalty = isSideways ? 3 : marketContext.fearGreed < 30 ? 10 : 5;
        result.totalScore = Math.max(0, result.totalScore - penalty);
        logInfo(`[v2EntryLogic] Counter-trend penalty (fallback): -${penalty}pts`);
      }
    }
  }

  return result;
}

/**
 * Check if should trigger entry based on score
 * @param scoreResult - Entry score result
 * @param dynamicThreshold - Optional dynamic threshold from ThresholdAgent (40-70)
 *                         - If not provided, uses config.weightedEntryThreshold (default 65)
 */
export function shouldTriggerEntry(
  scoreResult: EntryScoreResult,
  dynamicThreshold?: number,
): boolean {
  const config = getEntryConfig();

  // Use dynamic threshold if provided, otherwise fallback to config
  const threshold = dynamicThreshold ?? config.weightedEntryThreshold;

  // Rule: Total >= threshold AND must have S/R
  // Note: mustHaveSupportResistance can be overridden by dynamic threshold logic
  // If dynamicThreshold is provided, we trust the AI decision and relax S/R requirement
  const mustHaveSR = dynamicThreshold !== undefined ? false : config.mustHaveSupportResistance;

  if (mustHaveSR) {
    return scoreResult.totalScore >= threshold && scoreResult.hasSupportResistance;
  } else {
    return scoreResult.totalScore >= threshold;
  }
}

/**
 * Detect S/R levels from swing highs/lows
 */
export function detectSupportResistance(candles: CandleData[], lookback: number = 10): SRLevel[] {
  const levels: SRLevel[] = [];
  const epsilon = 0.001; // Tolerance for floating-point comparison (tăng từ 0.0001 → 0.001)

  for (let i = lookback; i < candles.length - lookback; i++) {
    // Swing High = Resistance
    const recentHighs = candles.slice(i - lookback, i + lookback + 1).map((c) => c.high);
    const isSwingHigh = Math.abs(candles[i].high - Math.max(...recentHighs)) < epsilon;

    if (isSwingHigh) {
      levels.push({
        type: 'resistance',
        price: candles[i].high,
        strength: 1,
        lastTestedAt: new Date(candles[i].timestamp),
      });
    }

    // Swing Low = Support
    const recentLows = candles.slice(i - lookback, i + lookback + 1).map((c) => c.low);
    const isSwingLow = Math.abs(candles[i].low - Math.min(...recentLows)) < epsilon;

    if (isSwingLow) {
      levels.push({
        type: 'support',
        price: candles[i].low,
        strength: 1,
        lastTestedAt: new Date(candles[i].timestamp),
      });
    }
  }

  logInfo(`[v2EntryLogic] detectSupportResistance: found ${levels.length} levels with lookback=${lookback}`);

  // Merge nearby levels
  const config = getEntryConfig();
  return mergeClusterLevels(levels, config.srClusterThreshold);
}

/**
 * Merge S/R levels within threshold
 */
export function mergeClusterLevels(levels: SRLevel[], threshold: number): SRLevel[] {
  if (levels.length === 0) return [];

  const sorted = [...levels].sort((a, b) => a.price - b.price);
  const merged: SRLevel[] = [];
  let cluster: SRLevel[] = [sorted[0]];

  for (let i = 1; i < sorted.length; i++) {
    const prev = cluster[cluster.length - 1];
    const distance = Math.abs(sorted[i].price - prev.price) / prev.price;

    if (distance <= threshold) {
      cluster.push(sorted[i]);
    } else {
      merged.push(createMergedLevel(cluster));
      cluster = [sorted[i]];
    }
  }

  merged.push(createMergedLevel(cluster));
  return merged;
}

function createMergedLevel(cluster: SRLevel[]): SRLevel {
  const totalStrength = cluster.reduce((sum, l) => sum + l.strength, 0);
  const avgPrice = cluster.reduce((sum, l) => sum + l.price * l.strength, 0) / totalStrength;
  return {
    type: cluster[0].type,
    price: avgPrice,
    strength: totalStrength,
    lastTestedAt: new Date(Math.max(...cluster.map((l) => l.lastTestedAt.getTime()))),
  };
}

/**
 * Check if price is at S/R level (within threshold)
 */
export function checkPriceAtSRLevel(
  currentPrice: number,
  srLevels: SRLevel[],
  direction: 'LONG' | 'SHORT',
  threshold: number = 0.01,
): boolean {
  logInfo(`[v2EntryLogic] checkPriceAtSRLevel: price=${currentPrice}, direction=${direction}, threshold=${threshold}, levels=${srLevels.length}`);
  for (const level of srLevels) {
    const distance = Math.abs(currentPrice - level.price) / level.price;
    logInfo(`[v2EntryLogic]   Level: ${level.type} @ ${level.price.toFixed(2)}, distance=${(distance * 100).toFixed(2)}%`);

    // For LONG: check support OR resistance (breakout)
    // For SHORT: check resistance OR support (breakdown)
    if (direction === 'LONG') {
      // Near support = bounce play
      if (level.type === 'support' && distance <= threshold) {
        logInfo(`[v2EntryLogic]   ✅ Price at support!`);
        return true;
      }
      // Near resistance = breakout play (放宽 threshold cho breakout)
      if (level.type === 'resistance' && distance <= threshold * 1.5) {
        logInfo(`[v2EntryLogic]   ✅ Price at resistance (breakout setup)!`);
        return true;
      }
    } else if (direction === 'SHORT') {
      // Near resistance = bounce play
      if (level.type === 'resistance' && distance <= threshold) {
        logInfo(`[v2EntryLogic]   ✅ Price at resistance!`);
        return true;
      }
      // Near support = breakdown play
      if (level.type === 'support' && distance <= threshold * 1.5) {
        logInfo(`[v2EntryLogic]   ✅ Price at support (breakdown setup)!`);
        return true;
      }
    }
  }
  logInfo(`[v2EntryLogic]   ❌ No matching S/R level found`);
  return false;
}

/**
 * Detect RSI signal (oversold/overbought)
 */
export function detectRSISignal(
  rsi: number,
  direction: 'LONG' | 'SHORT',
  config: ReturnType<typeof getEntryConfig>,
): boolean {
  if (direction === 'LONG') {
    // Bullish: RSI < 50 means asset not overbought, favorable for LONG entry
    return rsi < config.rsiOversold;
  } else {
    // Bearish: RSI > 50 means asset not oversold, favorable for SHORT entry
    return rsi > config.rsiOverbought;
  }
}

/**
 * Detect bullish/bearish reversal patterns
 */
export function detectReversalPattern(candles: CandleData[], direction: 'LONG' | 'SHORT'): CandlePattern {
  if (candles.length < 1) return 'none';

  const current = candles[0];
  const prev = candles[1];

  const bodySize = Math.abs(current.close - current.open);
  const lowerShadow = Math.min(current.open, current.close) - current.low;
  const upperShadow = current.high - Math.max(current.open, current.close);
  const range = current.high - current.low;

  if (direction === 'LONG') {
    // Bullish Hammer (3 criteria)
    if (lowerShadow > bodySize * 2 && upperShadow < bodySize * 0.5 && current.close > current.open && range > 0) {
      return 'hammer';
    }

    // Bullish Engulfing
    if (candles.length >= 2) {
      if (
        prev.close < prev.open && // Prev bearish
        current.close > current.open && // Current bullish
        current.open <= prev.close && // Crypto 24/7: no gap
        current.close > prev.open
      ) {
        return 'bullish_engulfing';
      }
    }

    // Morning Star (3 candles)
    if (candles.length >= 3) {
      const c1 = candles[2]; // Oldest - bearish
      const c2 = candles[1]; // Star - small body
      const c3 = candles[0]; // Newest - bullish

      if (
        c1.close < c1.open &&
        Math.abs(c2.close - c2.open) < (c2.high - c2.low) * 0.3 &&
        c3.close > c3.open &&
        c3.close > (c1.open + c1.close) / 2
      ) {
        return 'morning_star';
      }
    }
  } else {
    // Bearish Shooting Star (3 criteria)
    if (upperShadow > bodySize * 2 && lowerShadow < bodySize * 0.5 && current.close < current.open && range > 0) {
      return 'shooting_star';
    }

    // Bearish Engulfing
    if (candles.length >= 2) {
      if (
        prev.close > prev.open && // Prev bullish
        current.close < current.open && // Current bearish
        current.open >= prev.close && // Crypto 24/7: no gap
        current.close < prev.open
      ) {
        return 'bearish_engulfing';
      }
    }

    // Evening Star (3 candles)
    if (candles.length >= 3) {
      const c1 = candles[2]; // Oldest - bullish
      const c2 = candles[1]; // Star - small body
      const c3 = candles[0]; // Newest - bearish

      if (
        c1.close > c1.open &&
        Math.abs(c2.close - c2.open) < (c2.high - c2.low) * 0.3 &&
        c3.close < c3.open &&
        c3.close < (c1.open + c1.close) / 2
      ) {
        return 'evening_star';
      }
    }
  }

  return 'none';
}
