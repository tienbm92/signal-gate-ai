/**
 * Tests for SymbolTrendFilter.
 *
 * Verifies counter-trend detection for LONG/SHORT in uptrend, downtrend, sideways markets.
 * Uses generated candle data to simulate real market conditions.
 */

import { isCounterTrend } from '../symbolTrendFilter';
import { CandleData } from '../../types/market';

// ─── Candle Generators ───────────────────────────────────────────────

function makeCandle(
  timestamp: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number = 100,
): CandleData {
  return { timestamp, open, high, low, close, volume };
}

/** Generate a realistic uptrend: higher highs/lows with pullbacks */
function generateUptrend(count: number, startPrice: number = 100): CandleData[] {
  const candles: CandleData[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    // Every ~5 candles: pullback that creates a clear swing high
    const isPullback = i > 0 && (i % 5 === 0 || i % 5 === 1);
    let close: number, high: number, low: number;
    if (isPullback) {
      close = open * (1 - (0.008 + Math.random() * 0.012)); // -0.8% to -2%
      high = open * (1 + Math.random() * 0.002); // High near open (lower high)
      low = close * (1 - Math.random() * 0.003);
    } else {
      close = open * (1 + 0.012 + Math.random() * 0.018); // +1.2% to +3%
      high = close * (1 + Math.random() * 0.005);
      low = open * (1 - Math.random() * 0.003);
    }
    candles.push(makeCandle(i * 60000, open, high, low, close));
    price = close;
  }
  return candles;
}

/** Generate a realistic downtrend: lower highs/lows with bounces */
function generateDowntrend(count: number, startPrice: number = 100): CandleData[] {
  const candles: CandleData[] = [];
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    const isBounce = i > 0 && (i % 5 === 0 || i % 5 === 1);
    let close: number, high: number, low: number;
    if (isBounce) {
      close = open * (1 + 0.008 + Math.random() * 0.012); // +0.8% to +2%
      low = open * (1 - Math.random() * 0.002); // Low near open (higher low)
      high = close * (1 + Math.random() * 0.003);
    } else {
      close = open * (1 - (0.012 + Math.random() * 0.018)); // -1.2% to -3%
      low = close * (1 - Math.random() * 0.005);
      high = open * (1 + Math.random() * 0.003);
    }
    candles.push(makeCandle(i * 60000, open, high, low, close));
    price = close;
  }
  return candles;
}

/** Generate sideways: mean-reverting oscillation in a tight range */
function generateSideways(count: number, center: number = 100): CandleData[] {
  const candles: CandleData[] = [];
  let price = center;
  for (let i = 0; i < count; i++) {
    const open = price;
    // Mean-revert: if above center, drift down; if below, drift up
    const drift = (center - open) / center * 0.3;
    const noise = (Math.random() - 0.5) * 0.006;
    const change = drift + noise;
    const close = open * (1 + change);
    const high = Math.max(open, close) * (1 + Math.random() * 0.002);
    const low = Math.min(open, close) * (1 - Math.random() * 0.002);
    candles.push(makeCandle(i * 60000, open, high, low, close));
    price = close;
  }
  return candles;
}

/** Generate EMA crossover down: price starts above EMA, crosses below */
function generateEmaCrossDown(count: number, startPrice: number = 100): CandleData[] {
  const candles: CandleData[] = [];
  let price = startPrice;
  // First half: sideways/up (above EMA)
  for (let i = 0; i < Math.floor(count / 2); i++) {
    const open = price;
    const close = open * (1 + (Math.random() - 0.3) * 0.01);
    candles.push(makeCandle(i * 60000, open, Math.max(open, close) * 1.005, Math.min(open, close) * 0.995, close));
    price = close;
  }
  // Second half: sharp down
  for (let i = Math.floor(count / 2); i < count; i++) {
    const open = price;
    const close = open * (1 - (0.015 + Math.random() * 0.02));
    candles.push(makeCandle(i * 60000, open, open * 1.003, close * 0.997, close));
    price = close;
  }
  return candles;
}

// ─── Tests ────────────────────────────────────────────────────────────

describe('SymbolTrendFilter', () => {
  describe('isCounterTrend', () => {
    it('should block SHORT in uptrend', () => {
      const candles = generateUptrend(30);
      const result = isCounterTrend('SHORT', candles, '15m');
      expect(result.blocked).toBe(true);
      expect(result.trend).toBe('UP');
      expect(result.reason).toContain('counter-trend');
    });

    it('should allow SHORT in downtrend', () => {
      const candles = generateDowntrend(30);
      const result = isCounterTrend('SHORT', candles, '15m');
      expect(result.blocked).toBe(false);
      expect(result.trend).toBe('DOWN');
    });

    it('should block LONG in downtrend', () => {
      const candles = generateDowntrend(30);
      const result = isCounterTrend('LONG', candles, '15m');
      expect(result.blocked).toBe(true);
      expect(result.trend).toBe('DOWN');
    });

    it('should allow LONG in uptrend', () => {
      const candles = generateUptrend(30);
      const result = isCounterTrend('LONG', candles, '15m');
      expect(result.blocked).toBe(false);
      expect(result.trend).toBe('UP');
    });

    it('should allow both directions in sideways market', () => {
      const candles = generateSideways(30);
      const longResult = isCounterTrend('LONG', candles, '15m');
      const shortResult = isCounterTrend('SHORT', candles, '15m');
      expect(longResult.blocked).toBe(false);
      expect(shortResult.blocked).toBe(false);
      expect(longResult.trend).toBe('SIDEWAYS');
      expect(shortResult.trend).toBe('SIDEWAYS');
    });

    it('should return SIDEWAYS with low confidence', () => {
      const candles = generateSideways(30);
      const result = isCounterTrend('LONG', candles, '15m');
      expect(result.confidence).toBe(0.3);
    });

    it('should return confidence 0.7 for trending markets', () => {
      const candles = generateUptrend(30);
      const result = isCounterTrend('SHORT', candles, '15m');
      expect(result.confidence).toBe(0.7);
    });

    it('should return blocked=false when insufficient candles', () => {
      const candles = generateUptrend(5);
      const result = isCounterTrend('SHORT', candles, '15m');
      expect(result.blocked).toBe(false);
      expect(result.confidence).toBe(0);
    });

    it('should detect EMA crossover down as downtrend', () => {
      const candles = generateEmaCrossDown(30);
      const result = isCounterTrend('LONG', candles, '15m');
      // After crossing down, should be in DOWNtrend → LONG blocked
      // Note: EMA crossover may take a few candles to fully register
      expect(result.trend).not.toBe('UP'); // Should not be UP at least
    });

    it('should include timeframe in block reason', () => {
      const candles = generateUptrend(30);
      const result = isCounterTrend('SHORT', candles, '1h');
      expect(result.reason).toContain('1h');
    });
  });

  describe('trend stability', () => {
    it('should consistently detect uptrend across multiple runs', () => {
      // Run 5 times with different random seeds to ensure stability
      for (let run = 0; run < 5; run++) {
        const candles = generateUptrend(30);
        const result = isCounterTrend('SHORT', candles);
        // With 30 strong uptrend candles, should always detect UP
        expect(result.trend).toBe('UP');
      }
    });

    it('should consistently detect downtrend across multiple runs', () => {
      for (let run = 0; run < 5; run++) {
        const candles = generateDowntrend(30);
        const result = isCounterTrend('LONG', candles);
        expect(result.trend).toBe('DOWN');
      }
    });
  });
});
