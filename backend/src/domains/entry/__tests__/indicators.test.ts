/**
 * indicators.ts — Unit Tests (100% coverage)
 *
 * Pure functions: ATR, RSI, EMA, MACD, parseTtlToMs
 */

import {
  calculateAtr,
  calculateRSI,
  calculateEMA,
  calculateMACD,
  parseTtlToMs,
  type MACDResult,
} from '../indicators';
import type { CandleData } from '../../../types/market';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function makeCandle(overrides: Partial<CandleData> = {}): CandleData {
  return {
    open: overrides.open ?? 100,
    high: overrides.high ?? 105,
    low: overrides.low ?? 95,
    close: overrides.close ?? 102,
    volume: overrides.volume ?? 1000,
    timestamp: overrides.timestamp ?? Date.now(),
  };
}

function makeCandles(count: number, base: number = 100, step: number = 1): CandleData[] {
  const candles: CandleData[] = [];
  for (let i = 0; i < count; i++) {
    const price = base + i * step;
    candles.push(makeCandle({
      open: price,
      high: price + 5,
      low: price - 5,
      close: price + 2,
    }));
  }
  return candles;
}

// ═══════════════════════════════════════════════════════════════════════════
// calculateAtr
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateAtr', () => {
  it('should return 0 when candles < period + 1', () => {
    expect(calculateAtr([makeCandle()], 14)).toBe(0);
    expect(calculateAtr(makeCandles(14), 14)).toBe(0);
  });

  it('should calculate ATR for minimum candles', () => {
    const candles = makeCandles(15, 100, 1);
    const result = calculateAtr(candles, 14);
    expect(result).toBeGreaterThan(0);
    expect(typeof result).toBe('number');
  });

  it('should calculate ATR with default period=14', () => {
    const candles = makeCandles(20, 100, 1);
    const result = calculateAtr(candles);
    expect(result).toBeGreaterThan(0);
  });

  it('should use true range (high-low, high-prevClose, low-prevClose)', () => {
    const candles = [
      makeCandle({ high: 110, low: 90, close: 100 }),
      makeCandle({ high: 115, low: 85, close: 105 }),
    ];
    // TR = max(115-85, |115-100|, |85-100|) = max(30, 15, 15) = 30
    // ATR = 30
    expect(calculateAtr(candles, 1)).toBe(30);
  });

  it('should handle custom period', () => {
    const candles = makeCandles(10, 100, 1);
    const result = calculateAtr(candles, 5);
    expect(result).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// calculateRSI
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateRSI', () => {
  it('should return 50 when candles < period + 1', () => {
    expect(calculateRSI([makeCandle()], 14)).toBe(50);
    expect(calculateRSI(makeCandles(14), 14)).toBe(50);
  });

  it('should return 100 when all gains (no losses)', () => {
    const candles: CandleData[] = [];
    for (let i = 0; i < 16; i++) {
      candles.push(makeCandle({ close: 100 + i * 10 }));
    }
    expect(calculateRSI(candles, 14)).toBe(100);
  });

  it('should return 0 when all losses (no gains)', () => {
    const candles: CandleData[] = [];
    for (let i = 0; i < 16; i++) {
      candles.push(makeCandle({ close: 100 - i * 10 }));
    }
    expect(calculateRSI(candles, 14)).toBe(0);
  });

  it('should calculate RSI with default period', () => {
    // Mix of gains and losses
    const candles: CandleData[] = makeCandles(10, 100, 1).concat(makeCandles(10, 110, -1));
    const result = calculateRSI(candles);
    expect(result).toBeGreaterThan(0);
    expect(result).toBeLessThan(100);
  });

  it('should handle custom period', () => {
    const candles: CandleData[] = makeCandles(5, 100, 2).concat(makeCandles(5, 110, -2));
    const result = calculateRSI(candles, 5);
    expect(result).toBeGreaterThan(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// calculateEMA
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateEMA', () => {
  it('should return null when prices < period', () => {
    expect(calculateEMA([1, 2, 3], 5)).toBeNull();
  });

  it('should calculate EMA for exact period', () => {
    const prices = [10, 11, 12, 13, 14];
    const result = calculateEMA(prices, 5);
    expect(result).toBe(12); // SMA of first 5
  });

  it('should calculate EMA for more than period', () => {
    const prices = [10, 10, 10, 10, 10, 20, 20, 20, 20, 20];
    const result = calculateEMA(prices, 5);
    expect(result).toBeGreaterThan(10);
    expect(result).toBeLessThan(20);
  });

  it('should approach new values with more data', () => {
    const prices = Array(20).fill(10).concat(Array(20).fill(20));
    const result = calculateEMA(prices, 10);
    expect(result).toBeGreaterThan(15);
    expect(result).toBeLessThan(20);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// calculateMACD
// ═══════════════════════════════════════════════════════════════════════════

describe('calculateMACD', () => {
  it('should return null when candles < slow + signalPeriod', () => {
    expect(calculateMACD(makeCandles(30))).toBeNull(); // 26 + 9 = 35 needed
  });

  it('should calculate MACD for sufficient candles', () => {
    const candles = makeCandles(50, 100, 1);
    const result = calculateMACD(candles);
    expect(result).not.toBeNull();
    expect(result!.line).toBeDefined();
    expect(result!.signal).toBeDefined();
    expect(result!.histogram).toBeDefined();
    expect(result!.histogram).toBeCloseTo(result!.line - result!.signal, 5);
  });

  it('should have correct histogram = line - signal', () => {
    const candles = makeCandles(50, 100, 0.5);
    const result = calculateMACD(candles);
    expect(result).not.toBeNull();
    expect(result!.histogram).toBeCloseTo(result!.line - result!.signal, 5);
  });

  it('should handle custom fast/slow/signal periods', () => {
    const candles = makeCandles(30, 100, 1);
    const result = calculateMACD(candles, 5, 10, 5);
    expect(result).not.toBeNull();
  });

  it('should handle flat candles (no trend)', () => {
    const candles = makeCandles(50, 100, 0);
    const result = calculateMACD(candles);
    expect(result).not.toBeNull();
    // MACD line should be near 0 for flat prices
    expect(Math.abs(result!.line)).toBeLessThan(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// parseTtlToMs
// ═══════════════════════════════════════════════════════════════════════════

describe('parseTtlToMs', () => {
  it('should parse pure number as minutes', () => {
    expect(parseTtlToMs('60')).toBe(60 * 60 * 1000);
    expect(parseTtlToMs('120')).toBe(120 * 60 * 1000);
  });

  it('should parse seconds', () => {
    expect(parseTtlToMs('30s')).toBe(30 * 1000);
  });

  it('should parse minutes', () => {
    expect(parseTtlToMs('5m')).toBe(5 * 60 * 1000);
  });

  it('should parse hours', () => {
    expect(parseTtlToMs('2h')).toBe(2 * 60 * 60 * 1000);
  });

  it('should parse days', () => {
    // 1d capped at 4h MAX_TTL_MS
    expect(parseTtlToMs('1d')).toBe(4 * 60 * 60 * 1000);
  });

  it('should cap at 4h MAX_TTL_MS', () => {
    expect(parseTtlToMs('300')).toBe(4 * 60 * 60 * 1000); // 300 min > 4h
    expect(parseTtlToMs('5h')).toBe(4 * 60 * 60 * 1000);
    expect(parseTtlToMs('1d')).toBe(4 * 60 * 60 * 1000); // 24h > 4h
  });

  it('should default to 60min for unrecognized format', () => {
    expect(parseTtlToMs('invalid')).toBe(60 * 60 * 1000);
    expect(parseTtlToMs('')).toBe(60 * 60 * 1000);
    expect(parseTtlToMs('0')).toBe(60 * 60 * 1000);
  });

  it('should handle case-insensitive units', () => {
    expect(parseTtlToMs('30M')).toBe(30 * 60 * 1000);
    expect(parseTtlToMs('2H')).toBe(2 * 60 * 60 * 1000);
  });
});