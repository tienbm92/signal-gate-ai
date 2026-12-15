/**
 * marketDataProvider.ts — Unit Tests
 */

import { detectBtcTrend, fetchFearGreedIndex, fetchMarketTrendContext, type BtcTrendResult, type FearGreedResult, type MarketTrendContext } from '../marketDataProvider';

// ═══════════════════════════════════════════════════════════════════════════
// detectBtcTrend
// ═══════════════════════════════════════════════════════════════════════════

describe('detectBtcTrend', () => {
  it('returns UNKNOWN when fewer than 20 candles', () => {
    const result = detectBtcTrend([{ close: 50000 }]);
    expect(result.btcTrend).toBe('UNKNOWN');
    expect(result.change4h).toBe(0);
  });

  it('detects BULLISH when price up > 5%', () => {
    const candles = Array(20).fill({ close: 50000 });
    candles[19] = { close: 53000 }; // +6%
    const result = detectBtcTrend(candles);
    expect(result.btcTrend).toBe('BULLISH');
    expect(result.change4h).toBeGreaterThan(0.05);
  });

  it('detects BEARISH when price down > 5%', () => {
    const candles = Array(20).fill({ close: 50000 });
    candles[19] = { close: 47000 }; // -6%
    const result = detectBtcTrend(candles);
    expect(result.btcTrend).toBe('BEARISH');
    expect(result.change4h).toBeLessThan(-0.05);
  });

  it('detects SIDEWAYS when price change within ±5%', () => {
    const candles = Array(20).fill({ close: 50000 });
    candles[19] = { close: 51000 }; // +2%
    const result = detectBtcTrend(candles);
    expect(result.btcTrend).toBe('SIDEWAYS');
  });

  it('detects SIDEWAYS at exact boundary', () => {
    const candles = Array(20).fill({ close: 50000 });
    candles[19] = { close: 52500 }; // +5% exactly
    const result = detectBtcTrend(candles);
    expect(result.btcTrend).toBe('SIDEWAYS');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// fetchMarketTrendContext
// ═══════════════════════════════════════════════════════════════════════════

describe('fetchMarketTrendContext', () => {
  it('returns UNKNOWN when not enough candles', async () => {
    const result = await fetchMarketTrendContext({
      fetchBtcCandles: async () => [],
    });
    expect(result.btcTrend).toBe('UNKNOWN');
    expect(result.fearGreed).toBe(50);
  });

  it('uses optimistic trend from candles', async () => {
    const candles = Array(20).fill({ close: 50000 });
    candles[19] = { close: 53000 }; // BULLISH +6%

    const result = await fetchMarketTrendContext({
      fetchBtcCandles: async () => candles,
    });
    expect(result.btcTrend).toBe('BULLISH');
    expect(result.fearGreed).toBeGreaterThanOrEqual(0);
  });

  it('handles fetch failure gracefully', async () => {
    const result = await fetchMarketTrendContext({
      fetchBtcCandles: async () => { throw new Error('Network error'); },
    });
    expect(result.btcTrend).toBe('UNKNOWN');
    expect(result.fearGreed).toBe(30);
  });
});
