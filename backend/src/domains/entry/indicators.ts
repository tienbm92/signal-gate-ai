/**
 * Technical Indicators — Pure calculation functions
 *
 * Extracted from entryWorker.ts.
 * All functions are pure: input → output, no side effects, no DB, no exchange.
 *
 * Pattern: Strategy — per-indicator logic, testable independently.
 */

import type { CandleData } from '../../types/market';

// ─── ATR (Average True Range) ──────────────────────────────────────────────

export function calculateAtr(candles: CandleData[], period: number = 14): number {
  if (candles.length < period + 1) {
    return 0;
  }

  const trueRanges: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const prev = candles[i - 1];
    const curr = candles[i];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close),
    );
    trueRanges.push(tr);
  }

  // Simple average of first N true ranges
  const atr = trueRanges.slice(0, period).reduce((sum, tr) => sum + tr, 0) / period;
  return atr;
}

// ─── RSI (Relative Strength Index) ─────────────────────────────────────────

export function calculateRSI(candles: CandleData[], period: number = 14): number {
  if (candles.length < period + 1) return 50;

  let gains = 0, losses = 0;
  const slice = candles.slice(-(period + 1));

  for (let i = 1; i < slice.length; i++) {
    const change = slice[i].close - slice[i - 1].close;
    if (change > 0) gains += change;
    else losses -= change;
  }

  if (losses === 0) return 100;
  const rs = (gains / period) / (losses / period);
  return 100 - (100 / (1 + rs));
}

// ─── EMA (Exponential Moving Average) ──────────────────────────────────────

export function calculateEMA(prices: number[], period: number): number | null {
  if (prices.length < period) return null;

  const multiplier = 2 / (period + 1);
  let ema = prices.slice(0, period).reduce((a, b) => a + b, 0) / period;

  for (let i = period; i < prices.length; i++) {
    ema = (prices[i] - ema) * multiplier + ema;
  }

  return ema;
}

// ─── MACD ──────────────────────────────────────────────────────────────────

export interface MACDResult {
  line: number;
  signal: number;
  histogram: number;
}

export function calculateMACD(
  candles: CandleData[],
  fast: number = 12,
  slow: number = 26,
  signalPeriod: number = 9,
): MACDResult | null {
  if (candles.length < slow + signalPeriod) return null;

  const closes = candles.map(c => c.close);

  const emaFast = calculateEMA(closes, fast);
  const emaSlow = calculateEMA(closes, slow);

  if (emaFast === null || emaSlow === null) return null;

  const macdLine = emaFast - emaSlow;

  // Proper MACD: compute MACD line for each candle, then EMA of MACD = signal line
  const macdValues: number[] = [];
  for (let i = slow - 1; i < closes.length; i++) {
    const fastEMA = calculateEMA(closes.slice(0, i + 1), fast);
    const slowEMA = calculateEMA(closes.slice(0, i + 1), slow);
    if (fastEMA !== null && slowEMA !== null) {
      macdValues.push(fastEMA - slowEMA);
    }
  }

  const signalLine = macdValues.length >= signalPeriod
    ? calculateEMA(macdValues, signalPeriod)
    : macdLine * 0.8; // Fallback if not enough data

  return {
    line: macdLine,
    signal: signalLine ?? macdLine * 0.8,
    histogram: macdLine - (signalLine ?? macdLine * 0.8),
  };
}

// ─── TTL Parsing ───────────────────────────────────────────────────────────

const MAX_TTL_MS = 4 * 60 * 60 * 1000; // 4h hard cap — crypto market shifts invalidate thesis beyond this

export function parseTtlToMs(ttl: string): number {
  const ttlLower = ttl.toLowerCase();

  // Try pure number first (minutes)
  const pureNum = parseInt(ttl, 10);
  if (!isNaN(pureNum) && pureNum > 0 && !ttlLower.includes('h') && !ttlLower.includes('m') && !ttlLower.includes('d') && !ttlLower.includes('s')) {
    return Math.min(pureNum * 60 * 1000, MAX_TTL_MS);
  }

  // Try with unit
  const match = ttl.match(/^(\d+)([smhd])$/i);
  if (match) {
    const value = parseInt(match[1], 10);
    const unit = match[2].toLowerCase();
    switch (unit) {
      case 's': return Math.min(value * 1000, MAX_TTL_MS);
      case 'm': return Math.min(value * 60 * 1000, MAX_TTL_MS);
      case 'h': return Math.min(value * 60 * 60 * 1000, MAX_TTL_MS);
      case 'd': return Math.min(value * 24 * 60 * 60 * 1000, MAX_TTL_MS);
    }
  }

  // Default 60 minutes
  return 60 * 60 * 1000;
}