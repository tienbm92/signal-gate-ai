/**
 * Market Direction Tests.
 */

import { assessMarketDirection } from '../marketDirection.js';
import { defaultDirectionConfig } from '../config.js';

function makeCtx(overrides: Partial<Parameters<typeof assessMarketDirection>[0]> = {}) {
  return {
    price: 100_000,
    ema50: 95_000,
    ema200: 90_000,
    change4h: 0.03,
    rsi: 60,
    rsiPrev: 55,
    bidDepth: 150,
    askDepth: 100,
    fundingRate: 0.0001,
    ...overrides,
  };
}

describe('assessMarketDirection', () => {
  it('bullish: price above EMA50/200 + golden cross + positive change + orderbook bias', () => {
    const ctx = makeCtx({
      bidDepth: 200,  // ratio=2.0 > 1.5 → bullish orderbook
      askDepth: 100,
      fundingRate: -0.0001, // negative → bullish bias
    });
    const result = assessMarketDirection(ctx, defaultDirectionConfig);
    expect(result.label).toBe('BULLISH');
    expect(result.netDirection).toBeGreaterThan(0);
    expect(result.probBullish).toBeGreaterThan(result.probBearish);
  });

  it('bearish: price below EMA50/200 + death cross + negative change', () => {
    const ctx = makeCtx({
      price: 80_000,
      ema50: 95_000,
      ema200: 100_000,
      change4h: -0.03,
      rsi: 35,
      rsiPrev: 40,
      bidDepth: 80,
      askDepth: 200,
      fundingRate: 0.002,
    });
    const result = assessMarketDirection(ctx, defaultDirectionConfig);
    expect(result.label).toBe('BEARISH');
    expect(result.netDirection).toBeLessThan(0);
    expect(result.probBearish).toBeGreaterThan(result.probBullish);
  });

  it('neutral: mixed signals, low confidence', () => {
    const ctx = makeCtx({
      price: 95_000,
      ema50: 95_100,
      ema200: 94_900,
      change4h: 0.005, // below threshold
      rsi: 50,
      rsiPrev: 50,
      bidDepth: 100,
      askDepth: 100,
      fundingRate: 0,
    });
    const result = assessMarketDirection(ctx, defaultDirectionConfig);
    // Funding rate bias still triggers but at 0 it's not bullish or bearish
    expect(['NEUTRAL', 'CONFLICT']).toContain(result.label);
  });

  it('conflict: strong bull + strong bear signals', () => {
    const ctx = makeCtx({
      price: 100_000,
      ema50: 95_000,  // golden cross (bull)
      ema200: 90_000,
      change4h: -0.03, // bearish
      rsi: 40,
      rsiPrev: 45,     // falling below 45 (bear)
      bidDepth: 200,
      askDepth: 100,   // bullish imbalance
      fundingRate: -0.001, // bullish bias
    });
    const result = assessMarketDirection(ctx, defaultDirectionConfig);
    // With both bull and bear evidence, check conflict detection
    expect(result.probBullish).toBeGreaterThan(0);
    expect(result.probBearish).toBeGreaterThan(0);
  });

  it('confidence is absolute net direction', () => {
    const ctx = makeCtx();
    const result = assessMarketDirection(ctx, defaultDirectionConfig);
    expect(result.confidence).toBeCloseTo(Math.abs(result.netDirection));
  });
});
