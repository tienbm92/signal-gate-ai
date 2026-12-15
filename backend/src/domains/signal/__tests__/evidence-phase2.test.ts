/**
 * Unit tests for Phase 2 evidence functions (winrate-improvement-phase2.md)
 *
 * Run: npx vitest run src/domains/signal/__tests__/evidence-phase2.test.ts
 */

import {
  btcCorrelationEvidence,
  volatilityRegimeEvidence,
  adxTrendStrengthEvidence,
  fundingRateEvidence,
} from '../index';
import type { SignalDataContext } from '../index';

// ─── BTC Correlation Evidence ───────────────────────────────────────────

describe('btcCorrelationEvidence', () => {
  const baseCtx: SignalDataContext = {
    rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
    volume: 100, volumeAvg20: 100, price: 100, ema50: 100, ema200: 100,
  };

  it('returns 0 score when btcChange4h is missing', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 0 score when symbolDirection is missing', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: 2.0 }, 0.12);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 10 for strong alignment (BTC +2%, LONG)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: 2.0, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(10);
    expect(result.triggered).toBe(true);
  });

  it('returns 10 for strong alignment (BTC -2%, SHORT)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: -2.0, symbolDirection: 'BEARISH' }, 0.12);
    expect(result.score).toBe(10);
    expect(result.triggered).toBe(true);
  });

  it('returns 7 for moderate alignment (BTC +0.7%, LONG)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: 0.7, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(7);
    expect(result.triggered).toBe(true);
  });

  it('returns 4 for weak alignment (BTC +0.2%, LONG)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: 0.2, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(4);
    expect(result.triggered).toBe(true);
  });

  it('returns 0 for strong conflict (BTC -1.5%, LONG)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: -1.5, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(true);
  });

  it('returns 2 for weak conflict (BTC -0.3%, LONG)', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: -0.3, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(2);
    expect(result.triggered).toBe(true);
  });

  it('returns 3 for flat BTC', () => {
    const result = btcCorrelationEvidence({ ...baseCtx, btcChange4h: 0.0, symbolDirection: 'BULLISH' }, 0.12);
    expect(result.score).toBe(3);
    expect(result.triggered).toBe(false);
  });
});

// ─── Volatility Regime Evidence ─────────────────────────────────────────

describe('volatilityRegimeEvidence', () => {
  const baseCtx: SignalDataContext = {
    rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
    volume: 100, volumeAvg20: 100, price: 100, ema50: 100, ema200: 100,
  };

  it('returns 0 score when ATR data is missing', () => {
    const result = volatilityRegimeEvidence(baseCtx, 0.08);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 10 for low volatility (0.5x avg)', () => {
    const result = volatilityRegimeEvidence({ ...baseCtx, atr14Pct: 1.0, avgAtr14Pct20d: 2.0 }, 0.08);
    expect(result.score).toBe(10);
    expect(result.triggered).toBe(true);
    expect(result.value).toBe(0.5);
  });

  it('returns 7 for normal volatility (1.0x avg)', () => {
    const result = volatilityRegimeEvidence({ ...baseCtx, atr14Pct: 2.0, avgAtr14Pct20d: 2.0 }, 0.08);
    expect(result.score).toBe(7);
    expect(result.triggered).toBe(true);
    expect(result.value).toBe(1.0);
  });

  it('returns 4 for elevated volatility (1.5x avg)', () => {
    const result = volatilityRegimeEvidence({ ...baseCtx, atr14Pct: 3.0, avgAtr14Pct20d: 2.0 }, 0.08);
    expect(result.score).toBe(4);
    expect(result.triggered).toBe(true);
    expect(result.value).toBe(1.5);
  });

  it('returns 2 for extreme volatility (2.0x avg)', () => {
    const result = volatilityRegimeEvidence({ ...baseCtx, atr14Pct: 4.0, avgAtr14Pct20d: 2.0 }, 0.08);
    expect(result.score).toBe(2);
    expect(result.triggered).toBe(true);
  });

  it('returns 0 for very extreme volatility (3.0x avg)', () => {
    const result = volatilityRegimeEvidence({ ...baseCtx, atr14Pct: 6.0, avgAtr14Pct20d: 2.0 }, 0.08);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(true);
  });
});

// ─── ADX Trend Strength Evidence ────────────────────────────────────────

describe('adxTrendStrengthEvidence', () => {
  const baseCtx: SignalDataContext = {
    rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
    volume: 100, volumeAvg20: 100, price: 100, ema50: 100, ema200: 100,
  };

  it('returns 0 score when ADX is missing', () => {
    const result = adxTrendStrengthEvidence(baseCtx, 0.08);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 10 for strong trend (ADX 45)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 45 }, 0.08);
    expect(result.score).toBe(10);
    expect(result.triggered).toBe(true);
  });

  it('returns 8 for moderate-strong trend (ADX 35)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 35 }, 0.08);
    expect(result.score).toBe(8);
    expect(result.triggered).toBe(true);
  });

  it('returns 6 for decent trend (ADX 28)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 28 }, 0.08);
    expect(result.score).toBe(6);
    expect(result.triggered).toBe(true);
  });

  it('returns 3 for weak trend (ADX 22)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 22 }, 0.08);
    expect(result.score).toBe(3);
    expect(result.triggered).toBe(true);
  });

  it('returns 0 for no trend (ADX 15)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 15 }, 0.08);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 0 for ADX exactly 20 (boundary)', () => {
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 20 }, 0.08);
    expect(result.score).toBe(0);
  });

  it('returns 3 for ADX exactly 25 (uses strict > 25)', () => {
    // Threshold is > 25, so 25 itself falls to the > 20 bucket
    const result = adxTrendStrengthEvidence({ ...baseCtx, adx14: 25 }, 0.08);
    expect(result.score).toBe(3);
  });
});

// ─── Funding Rate Evidence ──────────────────────────────────────────────

describe('fundingRateEvidence', () => {
  const baseCtx: SignalDataContext = {
    rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
    volume: 100, volumeAvg20: 100, price: 100, ema50: 100, ema200: 100,
  };

  it('returns 0 score when fundingRate is missing', () => {
    const result = fundingRateEvidence(baseCtx, 0.04);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(false);
  });

  it('returns 8 for near-zero funding (0.001)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: 0.001 }, 0.04);
    expect(result.score).toBe(8);
    expect(result.triggered).toBe(true);
  });

  it('returns 8 for near-zero negative funding (-0.001)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: -0.001 }, 0.04);
    expect(result.score).toBe(8);
    expect(result.triggered).toBe(true);
  });

  it('returns 6 for normal funding (0.008)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: 0.008 }, 0.04);
    expect(result.score).toBe(6);
    expect(result.triggered).toBe(true);
  });

  it('returns 4 for elevated funding (0.02)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: 0.02 }, 0.04);
    expect(result.score).toBe(4);
    expect(result.triggered).toBe(true);
  });

  it('returns 2 for high funding (0.04)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: 0.04 }, 0.04);
    expect(result.score).toBe(2);
    expect(result.triggered).toBe(true);
  });

  it('returns 0 for extreme funding (0.08)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: 0.08 }, 0.04);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(true);
  });

  it('returns 0 for extreme negative funding (-0.06)', () => {
    const result = fundingRateEvidence({ ...baseCtx, fundingRate: -0.06 }, 0.04);
    expect(result.score).toBe(0);
    expect(result.triggered).toBe(true);
  });
});
