/**
 * SymbolTrendFilter — preventative defense against counter-trend entries.
 *
 * Before entering SHORT, verifies the symbol is NOT in a confirmed uptrend.
 * Before entering LONG, verifies the symbol is NOT in a confirmed downtrend.
 * Both directions allowed in SIDEWAYS markets.
 *
 * Trend detection uses:
 *  - Price vs EMA20 (is price above/below the moving average?)
 *  - Swing high/low pattern (higher highs/lows = uptrend, lower highs/lows = downtrend)
 *  - EMA slope direction (is the short-term trend accelerating?)
 */

import { CandleData } from '../types/market';

// ─── Types ────────────────────────────────────────────────────────────

export interface TrendFilterResult {
  blocked: boolean;
  reason?: string;
  trend: 'UP' | 'DOWN' | 'SIDEWAYS';
  /** 0-1 confidence in the trend detection */
  confidence: number;
}

// ─── Constants ────────────────────────────────────────────────────────

const EMA_PERIOD = 20;
const MIN_CANDLES = 10;
const PRICE_VS_EMA_THRESHOLD = 0.005; // 0.5% — price must be meaningfully above/below EMA
const EMA_SLOPE_THRESHOLD = 0.001; // 0.1% — minimum slope to confirm trend
const SWING_LOOKBACK = 15;

// ─── Public API ───────────────────────────────────────────────────────

/**
 * Check if an entry direction goes against the current symbol trend.
 *
 * @param direction - 'LONG' or 'SHORT'
 * @param candles - OHLCV candles sorted oldest→newest
 * @param _timeframe - timeframe label for logging (e.g., '15m')
 * @returns TrendFilterResult with blocked flag and reason
 */
export function isCounterTrend(
  direction: 'LONG' | 'SHORT',
  candles: CandleData[],
  _timeframe: string = '15m',
): TrendFilterResult {
  if (candles.length < MIN_CANDLES) {
    return { blocked: false, trend: 'SIDEWAYS', confidence: 0 };
  }

  const trend = detectTrend(candles);

  const blocked =
    (direction === 'SHORT' && trend === 'UP') ||
    (direction === 'LONG' && trend === 'DOWN');

  return {
    blocked,
    trend,
    confidence: trend === 'SIDEWAYS' ? 0.3 : 0.7,
    reason: blocked
      ? `${direction} would be counter-trend (market in ${trend}trend on ${_timeframe})`
      : undefined,
  };
}

// ─── Trend Detection ──────────────────────────────────────────────────

function detectTrend(candles: CandleData[]): 'UP' | 'DOWN' | 'SIDEWAYS' {
  const closes = candles.map((c) => c.close);

  // EMA20
  const ema = calcEma(closes, EMA_PERIOD);
  const currentPrice = closes[closes.length - 1];
  const priceVsEma = ema > 0 ? (currentPrice - ema) / ema : 0;

  // EMA slope over last 3 candles
  const emaSlope = calculateEmaSlope(closes, EMA_PERIOD);

  // Swing highs and lows
  const recentHighs = findSwingHighs(candles.slice(-SWING_LOOKBACK));
  const recentLows = findSwingLows(candles.slice(-SWING_LOOKBACK));

  const higherHighs =
    recentHighs.length >= 2 &&
    recentHighs[recentHighs.length - 1] > recentHighs[recentHighs.length - 2];
  const higherLows =
    recentLows.length >= 2 &&
    recentLows[recentLows.length - 1] > recentLows[recentLows.length - 2];
  const lowerHighs =
    recentHighs.length >= 2 &&
    recentHighs[recentHighs.length - 1] < recentHighs[recentHighs.length - 2];
  const lowerLows =
    recentLows.length >= 2 &&
    recentLows[recentLows.length - 1] < recentLows[recentLows.length - 2];

  // Uptrend: price > EMA AND (higher highs OR higher lows) AND positive EMA slope
  if (
    priceVsEma > PRICE_VS_EMA_THRESHOLD &&
    (higherHighs || higherLows) &&
    emaSlope > EMA_SLOPE_THRESHOLD
  ) {
    return 'UP';
  }

  // Downtrend: price < EMA AND (lower highs OR lower lows) AND negative EMA slope
  if (
    priceVsEma < -PRICE_VS_EMA_THRESHOLD &&
    (lowerHighs || lowerLows) &&
    emaSlope < -EMA_SLOPE_THRESHOLD
  ) {
    return 'DOWN';
  }

  return 'SIDEWAYS';
}

// ─── Math Helpers ─────────────────────────────────────────────────────

function calcEma(data: number[], period: number): number {
  if (data.length === 0) return 0;
  const multiplier = 2 / (period + 1);
  let ema = data[0];
  for (let i = 1; i < data.length; i++) {
    ema = (data[i] - ema) * multiplier + ema;
  }
  return ema;
}

function calculateEmaSlope(closes: number[], period: number): number {
  if (closes.length < period + 3) return 0;
  const recentEma = calcEma(closes.slice(-period), period);
  const prevEma = calcEma(closes.slice(-(period + 3), -3), period);
  if (prevEma === 0) return 0;
  return (recentEma - prevEma) / prevEma;
}

// ─── Swing Detection ──────────────────────────────────────────────────

/**
 * Find swing highs — candles where the high is higher than 2 neighbors on each side.
 */
function findSwingHighs(candles: CandleData[]): number[] {
  const highs: number[] = [];
  for (let i = 2; i < candles.length - 2; i++) {
    if (
      candles[i].high > candles[i - 1].high &&
      candles[i].high > candles[i - 2].high &&
      candles[i].high > candles[i + 1].high &&
      candles[i].high > candles[i + 2].high
    ) {
      highs.push(candles[i].high);
    }
  }
  return highs;
}

/**
 * Find swing lows — candles where the low is lower than 2 neighbors on each side.
 */
function findSwingLows(candles: CandleData[]): number[] {
  const lows: number[] = [];
  for (let i = 2; i < candles.length - 2; i++) {
    if (
      candles[i].low < candles[i - 1].low &&
      candles[i].low < candles[i - 2].low &&
      candles[i].low < candles[i + 1].low &&
      candles[i].low < candles[i + 2].low
    ) {
      lows.push(candles[i].low);
    }
  }
  return lows;
}
