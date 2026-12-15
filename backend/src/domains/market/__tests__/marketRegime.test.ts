/**
 * Market Regime (MFR) Tests.
 */

import { assessMarketRegime } from '../marketRegime.js';
import { defaultMFRConfig } from '../config.js';

function makeCtx(overrides: Partial<Parameters<typeof assessMarketRegime>[0]> = {}) {
  return {
    atr1h: 100,
    atr1hAvg20: 80,
    adx1h: 30,
    adx4h: 25,
    volumeRatio: 1.5,
    fundingRate: 0.0001,
    oiChange1h: 0.02,
    btcCorrelation: 0.8,
    price: 100_000,
    ema50: 95_000,
    ema200: 90_000,
    ...overrides,
  };
}

describe('assessMarketRegime', () => {
  it('LOW risk: no evidence triggered', () => {
    const ctx = makeCtx(); // normal market conditions
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    expect(result.label).toBe('LOW');
    expect(result.totalRisk).toBe(0);
    expect(result.adjustment).toBe(0);
  });

  it('MODERATE risk: multiple evidence triggered (3+)', () => {
    // Need totalRisk >= 0.25 (low threshold) to reach MODERATE
    // regime_type(CRASH) + atr_spike + volume_anomaly → ~0.32
    const ctx = makeCtx({
      regimeType: 'CRASH',
      atr1h: 200,
      atr1hAvg20: 80,      // ATR spike (ratio=2.5)
      volumeRatio: 4,       // volume anomaly
    });
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    expect(result.label).toBe('MODERATE');
    expect(result.totalRisk).toBeGreaterThan(0.25);
    expect(result.adjustment).toBe(-0.5);
  });

  it('ELEVATED/HIGH risk: many evidence triggered', () => {
    const ctx = makeCtx({
      regimeType: 'CRASH',
      atr1h: 200,
      atr1hAvg20: 80,     // ATR spike (ratio=2.5)
      adx1h: 55,           // ADX extreme
      volumeRatio: 4,      // volume anomaly
      fundingRate: 0.002,  // funding rate high
      oiChange1h: 0.1,     // OI change high
      btcCorrelation: 0.2, // correlation break
    });
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    // 7 evidence → ~0.52 → >= 0.45 → ELEVATED (thresholds: elevated=0.45, high=0.65)
    expect(result.label).toBe('ELEVATED');
    expect(result.adjustment).toBe(-1.0);
  });

  it('ELEVATED risk: 5 evidence triggered', () => {
    // Need totalRisk >= 0.45 (elevated threshold) to reach ELEVATED
    const ctx = makeCtx({
      regimeType: 'CRASH',
      atr1h: 200,
      atr1hAvg20: 80,      // ATR spike
      volumeRatio: 4,       // volume anomaly
      fundingRate: 0.002,   // funding rate high
      btcCorrelation: 0.2,  // correlation break
    });
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    expect(result.label).toBe('ELEVATED');
    expect(result.totalRisk).toBeGreaterThan(0.25);
  });

  it('evidence array has 7 items', () => {
    const ctx = makeCtx();
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    expect(result.evidence.length).toBe(7);
  });

  it('BUBBLE regime type triggers extreme', () => {
    const ctx = makeCtx({ regimeType: 'BUBBLE' });
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    const regimeEvidence = result.evidence.find(e => e.name === 'Regime Type');
    expect(regimeEvidence?.triggered).toBe(true);
    expect(regimeEvidence?.probability).toBe(0.80);
  });

  it('NORMAL regime type does not trigger', () => {
    const ctx = makeCtx({ regimeType: 'NORMAL' });
    const result = assessMarketRegime(ctx, defaultMFRConfig);
    const regimeEvidence = result.evidence.find(e => e.name === 'Regime Type');
    expect(regimeEvidence?.triggered).toBe(false);
    expect(regimeEvidence?.probability).toBe(0);
  });
});
