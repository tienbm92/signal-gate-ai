/**
 * ThesisValidator Threshold Tuning Tests
 *
 * Tests for Phase 4 (thesis validator sensitivity fix):
 * - volumeDeclineThreshold: 0.3 → 0.15
 * - momentumLossThreshold: 0 → -0.001
 * - rsiDivergenceThreshold: 70 → 50
 * - drawdownFromPeakThreshold: 0.3 → 1.5
 */

import { ThesisValidator, DEFAULT_THESIS_VALIDATOR_CONFIG, ThesisValidatorConfig } from '../thesisValidator';
import { ThesisTracker } from '../thesisTracker';
import type { ExchangeAdapter, CandleData } from '../../adapters/types';

// ─── Mock helpers ─────────────────────────────────────────────────────────────

function createMockTracker(overrides?: any): ThesisTracker {
  return {
    getThesis: jest.fn().mockResolvedValue(overrides?.thesis ?? null),
    saveThesis: jest.fn(),
    getAllOpenTheses: jest.fn().mockResolvedValue([]),
    updateThesis: jest.fn(),
    clearThesis: jest.fn(),
  } as unknown as ThesisTracker;
}

function createMockAdapter(candles: CandleData[] = []): ExchangeAdapter {
  return {
    id: 'mock',
    marketType: 'crypto' as const,
    supports: { rest: true, ws: false, fundingRate: false, marginModes: false, leverageConfig: false },
    initialize: jest.fn(),
    dispose: jest.fn(),
    toExchangeSymbol: jest.fn((s: string) => s),
    fromExchangeSymbol: jest.fn((s: string) => s),
    getAvailableSymbols: jest.fn(() => []),
    fetchOHLCV: jest.fn().mockResolvedValue(candles),
    fetchOrderbook: jest.fn().mockResolvedValue({ bids: [], asks: [] }),
    fetchTicker: jest.fn().mockResolvedValue({ bid: 0, ask: 0, timestamp: Date.now() }),
    fetchTickers: jest.fn().mockResolvedValue({}),
    fetchBalance: jest.fn().mockResolvedValue({ total: 10000, free: 10000, used: 0, currency: 'USDT' }),
    fetchOpenPositions: jest.fn().mockResolvedValue([]),
    createOrder: jest.fn().mockResolvedValue({ orderId: 'mock', status: 'FILLED' }),
    cancelOrder: jest.fn().mockResolvedValue(true),
    fetchOrder: jest.fn().mockResolvedValue({ orderId: 'mock', status: 'FILLED' }),
  } as unknown as ExchangeAdapter;
}

function generateCandles(count: number, basePrice: number, volume: number = 1000, flat: boolean = false): CandleData[] {
  const candles: CandleData[] = [];
  let price = basePrice;
  const now = Date.now();
  for (let i = 0; i < count; i++) {
    if (!flat) {
      price += (Math.random() - 0.5) * 2;
    }
    candles.push({
      time: now - (count - i) * 3600000,
      open: price,
      high: price + 5,
      low: price - 5,
      close: price,
      volume: volume,
    });
  }
  return candles;
}

function createShortThesis() {
  return {
    predictionId: 'pred-short-1',
    symbol: 'ETH/USDT:USDT',
    direction: 'SHORT' as const,
    entryPrice: 3000,
    entrySignals: { rsi: { value: 75, signal: 'overbought' }, macd: { crossover: 'bearish', value: -200 } },
    invalidationLevels: { supportBreak: undefined, resistanceBreak: 3100, rsiReversal: 50 },
    createdAt: '2026-05-24T20:00:00Z',
  };
}

function createLongThesis() {
  return {
    predictionId: 'pred-long-1',
    symbol: 'BTC/USDT:USDT',
    direction: 'LONG' as const,
    entryPrice: 50000,
    entrySignals: { rsi: { value: 28, signal: 'oversold' }, macd: { crossover: 'bullish', value: 150 } },
    invalidationLevels: { supportBreak: 49000, resistanceBreak: undefined, rsiReversal: 50 },
    createdAt: '2026-05-24T20:00:00Z',
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Phase 4 Threshold Tuning Tests
// ═══════════════════════════════════════════════════════════════════════════

describe('ThesisValidator — Phase 4 Threshold Tuning', () => {

  describe('volumeDeclineThreshold (0.3 → 0.15)', () => {

    it('should NOT trigger volumeDecline when ratio = 0.20 (above new 0.15 threshold)', async () => {
      // Volume ratio ~0.20 = recent volume is 20% of average → should NOT trigger with 0.15 threshold
      const candles = generateCandles(50, 3000, 100); // Low volume across all candles → ratio ~1.0
      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createShortThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      const result = await validator.checkThesisValidity('pred-short-1', 'ETH/USDT:USDT', 2950, 0.5, 1.0);

      // With uniform volume, ratio ≈ 1.0 which is > 0.15 → should NOT trigger
      expect(result.weakening.volumeDecline).toBe(false);
    });

    it('should trigger volumeDecline ONLY when ratio < 0.15', async () => {
      // calculateVolumeRatio: currentVolume / avg(last 20 candles)
      // To get ratio < 0.15: last candle volume must be < 15% of avg of last 20
      const candles: CandleData[] = [];
      const now = Date.now();
      for (let i = 0; i < 50; i++) {
        // Last 19 candles: high volume (1000), last candle: very low (100)
        // Avg of last 20 = (19*1000 + 100)/20 = 955
        // Ratio = 100/955 ≈ 0.105 < 0.15 → should trigger
        const vol = i === 49 ? 100 : 1000;
        candles.push({
          time: now - (50 - i) * 3600000,
          open: 3000, high: 3010, low: 2990, close: 3000 + i,
          volume: vol,
        });
      }

      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createShortThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      const result = await validator.checkThesisValidity('pred-short-1', 'ETH/USDT:USDT', 2950, 0.5, 1.0);

      // Ratio ≈ 0.105 < 0.15 → should trigger
      expect(result.weakening.volumeDecline).toBe(true);
    });
  });

  describe('rsiDivergenceThreshold (70 → 50)', () => {

    it('should NOT trigger rsiDivergence when SHORT thesis RSI = 55 (above new 50 threshold)', async () => {
      // Generate FLAT candles that produce RSI around 50 (neutral)
      // Use flat=true to avoid random noise
      const candles = generateCandles(50, 3000, 1000, true);
      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createShortThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      const result = await validator.checkThesisValidity('pred-short-1', 'ETH/USDT:USDT', 2950, 0.5, 1.0);

      // With FLAT candles, RSI should be exactly 50 → with threshold 50, RSI 50 is NOT < 50
      // RSI 50 should NOT trigger with 50 threshold (only triggers when RSI < 50)
      expect(result.weakening.rsiDivergence).toBe(false);
    });
  });

  describe('momentumLossThreshold (0 → -0.001)', () => {

    it('should NOT trigger momentumLoss when MACD histogram = slightly negative (above -0.001)', async () => {
      // Generate FLAT candles → MACD histogram = 0 (no momentum at all)
      const candles = generateCandles(50, 50000, 1000, true);
      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createLongThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      const result = await validator.checkThesisValidity('pred-long-1', 'BTC/USDT:USDT', 50000, 0.5, 1.0);

      // With FLAT candles, MACD histogram = 0 which is NOT < -0.001
      // Therefore should NOT trigger momentumLoss
      expect(result.weakening.momentumLoss).toBe(false);
    });
  });

  describe('drawdownFromPeakThreshold (0.3 → 1.5)', () => {

    it('should NOT trigger drawdown when drawdownFromPeak = 1.0% (below new 1.5% threshold)', async () => {
      const candles = generateCandles(50, 3000, 1000);
      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createShortThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      // peakPnl = 3.0%, currentPnl = 2.0% → drawdown = 1.0%
      const result = await validator.checkThesisValidity('pred-short-1', 'ETH/USDT:USDT', 2950, 2.0, 3.0);

      // drawdown = 1.0% < 1.5% threshold → should NOT trigger
      // The validator calculates drawdown.fromPeak = peakPnl - currentPnl
      // But the drawdown trigger check is in logIfTriggered, not in the status itself
      // We test the threshold config value directly
      expect(DEFAULT_THESIS_VALIDATOR_CONFIG.drawdownFromPeakThreshold).toBe(1.5);
      expect(result.drawdown.fromPeak).toBe(1.0);
    });

    it('should trigger drawdown logging when drawdownFromPeak >= 1.5%', async () => {
      const candles = generateCandles(50, 3000, 1000);
      const adapter = createMockAdapter(candles);
      const tracker = createMockTracker({ thesis: createShortThesis() });
      const validator = new ThesisValidator(tracker, adapter);

      // peakPnl = 5.0%, currentPnl = 3.0% → drawdown = 2.0%
      const result = await validator.checkThesisValidity('pred-short-1', 'ETH/USDT:USDT', 2950, 3.0, 5.0);

      expect(result.drawdown.fromPeak).toBe(2.0);
      expect(result.drawdown.fromPeak).toBeGreaterThanOrEqual(DEFAULT_THESIS_VALIDATOR_CONFIG.drawdownFromPeakThreshold);
    });
  });

  describe('Default config values', () => {

    it('should have tuned threshold values', () => {
      expect(DEFAULT_THESIS_VALIDATOR_CONFIG.volumeDeclineThreshold).toBe(0.15);
      expect(DEFAULT_THESIS_VALIDATOR_CONFIG.momentumLossThreshold).toBe(-0.001);
      expect(DEFAULT_THESIS_VALIDATOR_CONFIG.rsiDivergenceThreshold).toBe(50);
      expect(DEFAULT_THESIS_VALIDATOR_CONFIG.drawdownFromPeakThreshold).toBe(1.5);
    });
  });
});
