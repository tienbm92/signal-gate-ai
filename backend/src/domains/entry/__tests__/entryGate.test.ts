/**
 * entryGate.ts — Unit Tests (TDD: RED-GREEN-REFACTOR)
 *
 * Pure functions extracted from entryWorker's 3-Tier Hybrid Gate.
 * No side effects, no DB, no exchange — all dependencies injected.
 *
 * Coverage target: 100%
 */

import {
  checkInvalidation,
  checkBtcDoubleOversold,
  checkVolumeDecline,
  runTier1CodeFilter,
  runTier2RiskFilter,
  buildTier1AuditData,
  buildTier2AuditData,
  type Tier1Input,
  type Tier2Input,
  type Tier1Result,
  type Tier2Result,
  type RiskLevel,
  type RiskFactor,
  type Tier1AuditInput,
  type Tier2AuditInput,
} from '../entryGate';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function makeEntryScoreResult(overrides: Partial<{
  totalScore: number;
  hasSupportResistance: boolean;
  hasRsiSignal: boolean;
  hasPattern: boolean;
  hasVolume: boolean;
  srScore: number;
  rsiScore: number;
  patternScore: number;
  volumeScore: number;
  emaBounceScore: number;
  atSR: boolean;
  rsiOversold: boolean;
  patternName: string;
  volumeRatio: number;
}> = {}) {
  return {
    totalScore: overrides.totalScore ?? 50,
    hasSupportResistance: overrides.hasSupportResistance ?? true,
    hasRsiSignal: overrides.hasRsiSignal ?? false,
    hasPattern: overrides.hasPattern ?? false,
    hasVolume: overrides.hasVolume ?? false,
    srScore: overrides.srScore ?? 10,
    rsiScore: overrides.rsiScore ?? 10,
    patternScore: overrides.patternScore ?? 0,
    volumeScore: overrides.volumeScore ?? 0,
    emaBounceScore: overrides.emaBounceScore ?? 0,
    breakdown: {
      atSR: overrides.atSR ?? true,
      rsiOversold: overrides.rsiOversold ?? false,
      patternName: overrides.patternName ?? 'none',
      volumeRatio: overrides.volumeRatio ?? 0,
    },
  };
}

function makeTier1Input(overrides: Partial<Tier1Input> & { config?: Partial<Tier1Input['config']> } = {}): Tier1Input {
  return {
    entryScore: overrides.entryScore ?? makeEntryScoreResult(),
    atSR: overrides.atSR ?? true,
    invalidationOk: overrides.invalidationOk ?? true,
    config: {
      weightedEntryThreshold: overrides.config?.weightedEntryThreshold ?? 45,
      mustHaveSupportResistance: overrides.config?.mustHaveSupportResistance ?? false,
    },
    minScoreAdjustment: overrides.minScoreAdjustment ?? 0,
    timeAdjustment: overrides.timeAdjustment ?? 0,
    perfBoost: overrides.perfBoost ?? 0,
    gateScoreThresholdAdjustment: overrides.gateScoreThresholdAdjustment ?? 0,
    thresholdAgentFloor: overrides.thresholdAgentFloor,
  };
}

function makeCandle(overrides: Partial<{ close: number; volume: number }> = {}): { close: number; volume: number } {
  return { close: overrides.close ?? 100, volume: overrides.volume ?? 1000 };
}

// ═══════════════════════════════════════════════════════════════════════════
// checkInvalidation
// ═══════════════════════════════════════════════════════════════════════════

describe('checkInvalidation', () => {
  it('returns true when no invalidation level set', () => {
    expect(checkInvalidation(null, 'LONG', 100)).toBe(true);
    expect(checkInvalidation(undefined, 'LONG', 100)).toBe(true);
  });

  it('LONG: returns true when price >= invalidation', () => {
    expect(checkInvalidation(100, 'LONG', 100)).toBe(true);
    expect(checkInvalidation(100, 'LONG', 105)).toBe(true);
  });

  it('LONG: returns false when price < invalidation', () => {
    expect(checkInvalidation(100, 'LONG', 99)).toBe(false);
    expect(checkInvalidation(100, 'LONG', 50)).toBe(false);
  });

  it('SHORT: returns true when price <= invalidation', () => {
    expect(checkInvalidation(100, 'SHORT', 100)).toBe(true);
    expect(checkInvalidation(100, 'SHORT', 95)).toBe(true);
  });

  it('SHORT: returns false when price > invalidation', () => {
    expect(checkInvalidation(100, 'SHORT', 101)).toBe(false);
    expect(checkInvalidation(100, 'SHORT', 150)).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// checkBtcDoubleOversold
// ═══════════════════════════════════════════════════════════════════════════

describe('checkBtcDoubleOversold', () => {
  it('returns true when both RSI < 30', () => {
    expect(checkBtcDoubleOversold(25, 28)).toBe(true);
    expect(checkBtcDoubleOversold(29, 29)).toBe(true);
  });

  it('returns false when 15m RSI >= 30', () => {
    expect(checkBtcDoubleOversold(30, 25)).toBe(false);
    expect(checkBtcDoubleOversold(35, 15)).toBe(false);
  });

  it('returns false when 1h RSI >= 30', () => {
    expect(checkBtcDoubleOversold(25, 30)).toBe(false);
    expect(checkBtcDoubleOversold(15, 35)).toBe(false);
  });

  it('returns false when both RSI >= 30', () => {
    expect(checkBtcDoubleOversold(50, 60)).toBe(false);
    expect(checkBtcDoubleOversold(30, 30)).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// checkVolumeDecline
// ═══════════════════════════════════════════════════════════════════════════

describe('checkVolumeDecline', () => {
  it('returns false when not enough candles (< 20)', () => {
    const candles = Array.from({ length: 15 }, () => makeCandle({ volume: 1000 }));
    expect(checkVolumeDecline(candles)).toBe(false);
  });

  it('returns false when avg20 is 0', () => {
    const candles = Array.from({ length: 25 }, () => makeCandle({ volume: 0 }));
    expect(checkVolumeDecline(candles)).toBe(false);
  });

  it('returns true when recent 5 avg < 0.5x of 20 avg', () => {
    // 20 candles: 15 with vol=1000, 5 with vol=100 → avg20 = (15*1000 + 5*100)/20 = 775
    // recent 5 = 100/5 = 20 → ratio = 20/775 = 0.026 < 0.5
    const candles = [
      ...Array.from({ length: 15 }, () => makeCandle({ volume: 1000 })),
      ...Array.from({ length: 5 }, () => makeCandle({ volume: 100 })),
    ];
    expect(checkVolumeDecline(candles)).toBe(true);
  });

  it('returns false when recent 5 avg >= 0.5x of 20 avg', () => {
    const candles = Array.from({ length: 25 }, () => makeCandle({ volume: 1000 }));
    expect(checkVolumeDecline(candles)).toBe(false);
  });

  it('returns false when volume is exactly at 0.5x threshold', () => {
    // 20 candles: 15 with vol=1000, 5 with vol=500 → avg20 = (15*1000 + 5*500)/20 = 875
    // recent 5 = 500/5 = 100 → ratio = 100/875 = 0.114 < 0.5
    // We need ratio >= 0.5: avg20 = 1000, recent5 = 500 → 500/1000 = 0.5
    const candles = Array.from({ length: 20 }, (_, i) => {
      if (i >= 15) return makeCandle({ volume: 500 });
      return makeCandle({ volume: 1000 });
    });
    // avg20 = (15*1000 + 5*500)/20 = 875
    // recent5 = 5*500/5 = 500
    // ratio = 500/875 = 0.571 → >= 0.5 → false
    expect(checkVolumeDecline(candles)).toBe(false);
  });

  it('handles exactly 20 candles', () => {
    const candles = Array.from({ length: 20 }, () => makeCandle({ volume: 1000 }));
    expect(checkVolumeDecline(candles)).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// runTier1CodeFilter
// ═══════════════════════════════════════════════════════════════════════════

describe('runTier1CodeFilter', () => {
  it('PASS: score >= threshold, atSR=true, invalidationOk=true', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 50 }),
      config: { weightedEntryThreshold: 45 },
    });
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(true);
    expect(result.entryScore.totalScore).toBe(50);
    expect(result.atSR).toBe(true);
    expect(result.invalidationOk).toBe(true);
  });

  it('FAIL: score below base threshold', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 30 }),
      config: { weightedEntryThreshold: 45 },
    });
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(false);
  });

  it('FAIL: score at threshold but mustHaveSupportResistance=true and atSR=false', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 50 }),
      atSR: false,
      config: { weightedEntryThreshold: 45, mustHaveSupportResistance: true },
    });
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(false);
  });

  it('FAIL: invalidation not ok', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 50 }),
      invalidationOk: false,
    });
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// runTier1CodeFilter — adjustments
// ═══════════════════════════════════════════════════════════════════════════

describe('runTier1CodeFilter adjustments', () => {
  it('adds minScoreAdjustment to required score', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 55 }),
      minScoreAdjustment: 15,
      config: { weightedEntryThreshold: 45 },
    });
    // required = 45 + 15 = 60, score = 55 → FAIL
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(false);
  });

  it('adds timeAdjustment to required score', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 55 }),
      timeAdjustment: 10,
      config: { weightedEntryThreshold: 45 },
    });
    // required = 45 + 10 = 55, score = 55 → PASS (>=)
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(true);
  });

  it('adds perfBoost to required score', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 65 }),
      perfBoost: 20,
      config: { weightedEntryThreshold: 45 },
    });
    // required = 45 + 20 = 65, score = 65 → PASS
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(true);
  });

  it('adds gateScoreThresholdAdjustment (negative = easier)', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 35 }),
      gateScoreThresholdAdjustment: -10,
      config: { weightedEntryThreshold: 45 },
    });
    // required = 45 - 10 = 35, score = 35 → PASS
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(true);
  });

  it('uses ThresholdAgent floor when higher than calculated', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 45 }),
      perfBoost: 20, // required = 45 + 20 = 65
      thresholdAgentFloor: 70, // floor > calculated → use 70
      config: { weightedEntryThreshold: 45 },
    });
    // required = max(45 + 20, 70) = 70, score = 45 → FAIL
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(false);
  });

  it('ignores ThresholdAgent floor when lower than calculated', () => {
    const input = makeTier1Input({
      entryScore: makeEntryScoreResult({ totalScore: 65 }),
      perfBoost: 20, // required = 45 + 20 = 65
      thresholdAgentFloor: 50, // floor < calculated → ignore
      config: { weightedEntryThreshold: 45 },
    });
    // required = max(45 + 20, 50) = 65, score = 65 → PASS
    const result = runTier1CodeFilter(input);
    expect(result.passed).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// runTier2RiskFilter
// ═══════════════════════════════════════════════════════════════════════════

describe('runTier2RiskFilter', () => {
  it('LOW risk: all factors normal', () => {
    const input: Tier2Input = {
      volume24hUsd: 50_000_000,
      atrPercent: 1.5,
      positionSizePct: 5,
      dailyPnl: 0,
      openPositions: 0,
    };
    const result = runTier2RiskFilter(input);
    expect(result.riskLevel).toBe('LOW');
    expect(result.riskScore).toBe(0);
    expect(result.factors).toHaveLength(5);
  });

  it('MEDIUM risk: score >= 4, < 9', () => {
    const input: Tier2Input = {
      volume24hUsd: 10_000_000,   // MEDIUM (1)
      atrPercent: 4,               // MEDIUM (1)
      positionSizePct: 12,         // MEDIUM (1)
      dailyPnl: -2,                // MEDIUM (1)
      openPositions: 0,            // LOW (0)
    };
    const result = runTier2RiskFilter(input);
    // score = 1 + 1 + 1 + 1 + 0 = 4 → MEDIUM
    expect(result.riskLevel).toBe('MEDIUM');
    expect(result.riskScore).toBe(4);
    expect(result.factors).toHaveLength(5);
  });

  it('HIGH risk: score >= 9', () => {
    const input: Tier2Input = {
      volume24hUsd: 1_000_000,    // HIGH (3)
      atrPercent: 6,               // HIGH (3)
      positionSizePct: 18,         // HIGH (3)
      dailyPnl: -5,                // HIGH (3)
      openPositions: 3,            // HIGH (2)
    };
    const result = runTier2RiskFilter(input);
    expect(result.riskLevel).toBe('HIGH');
    expect(result.riskScore).toBe(14);
  });

  it('all factors have correct name and level', () => {
    const input: Tier2Input = {
      volume24hUsd: 50_000_000,
      atrPercent: 1.5,
      positionSizePct: 5,
      dailyPnl: 0,
      openPositions: 0,
    };
    const result = runTier2RiskFilter(input);
    const names = result.factors.map(f => f.name);
    expect(names).toEqual(['volume_24h', 'atr_percent', 'position_size', 'daily_pnl', 'open_positions']);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// buildTier1AuditData
// ═══════════════════════════════════════════════════════════════════════════

describe('buildTier1AuditData', () => {
  it('builds audit from tier1 result with all adjustments', () => {
    const tier1: Tier1Result = {
      passed: true,
      entryScore: makeEntryScoreResult({ totalScore: 65 }),
      atSR: true,
      invalidationOk: true,
    };
    const input: Tier1AuditInput = {
      tier1,
      baseThreshold: 45,
      adjustments: [
        { name: 'symbol_winrate', value: 15, reason: 'Low winrate' },
        { name: 'time_based', value: 10, reason: 'Risky hour' },
      ],
      gateScore: 8.5,
      gateThresholdTier: 'excellent',
      gateThresholdAdjustment: -10,
      perfTier: 'good',
      perfBoost: -5,
      thresholdAgentFloor: 70,
      thresholdAgentRegime: 'sideways',
    };
    const result = buildTier1AuditData(input);
    expect(result.baseScore).toBe(65);
    expect(result.requiredScore).toBe(45);
    expect(result.adjustments).toHaveLength(5); // 2 input + gate_threshold + performance_tier + threshold_agent
    expect(result.adjustments[0].name).toBe('symbol_winrate');
    expect(result.finalRequiredScore).toBe(70); // 45 + 15 + 10 - 10 - 5 + 15 = 70
    expect(result.entryScore).toBe(65);
    expect(result.passed).toBe(true);
    expect(result.atSR).toBe(true);
    expect(result.invalidationOk).toBe(true);
  });

  it('builds audit for failed tier1', () => {
    const tier1: Tier1Result = {
      passed: false,
      entryScore: makeEntryScoreResult({ totalScore: 30 }),
      atSR: false,
      invalidationOk: true,
    };
    const input: Tier1AuditInput = {
      tier1,
      baseThreshold: 45,
      adjustments: [],
    };
    const result = buildTier1AuditData(input);
    expect(result.passed).toBe(false);
    expect(result.entryScore).toBe(30);
    expect(result.finalRequiredScore).toBe(45);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// buildTier2AuditData
// ═══════════════════════════════════════════════════════════════════════════

describe('buildTier2AuditData', () => {
  it('maps tier2 result to audit format', () => {
    const tier2: Tier2Result = {
      riskLevel: 'MEDIUM',
      riskScore: 5,
      factors: [
        { name: 'volume_24h', level: 'HIGH' as RiskLevel, value: '1.5M', threshold: 20_000_000 },
        { name: 'atr_percent', level: 'MEDIUM' as RiskLevel, value: '3.50%', threshold: 3 },
      ],
    };
    const result = buildTier2AuditData(tier2);
    expect(result.riskLevel).toBe('MEDIUM');
    expect(result.riskScore).toBe(5);
    expect(result.factors).toHaveLength(2);
    expect(result.factors[0].name).toBe('volume_24h');
    expect(result.factors[0].level).toBe('HIGH');
    expect(result.factors[0].value).toBe('1.5M');
    expect(result.factors[0].riskPoints).toBe(3);
    expect(result.factors[1].riskPoints).toBe(1);
  });

  it('handles empty factors', () => {
    const tier2: Tier2Result = {
      riskLevel: 'LOW',
      riskScore: 0,
      factors: [],
    };
    const result = buildTier2AuditData(tier2);
    expect(result.factors).toHaveLength(0);
  });

  it('builds audit with null gateThresholdAdjustment', () => {
    const tier1: Tier1Result = {
      passed: true,
      entryScore: makeEntryScoreResult({ totalScore: 50 }),
      atSR: true,
      invalidationOk: true,
    };
    const input: Tier1AuditInput = {
      tier1,
      baseThreshold: 45,
      adjustments: [],
      gateThresholdAdjustment: undefined, // null/undefined → no gate adjustment
      perfBoost: undefined,               // null/undefined → no perf adjustment
    };
    const result = buildTier1AuditData(input);
    expect(result.finalRequiredScore).toBe(45);
    expect(result.adjustments).toHaveLength(0);
  });

  it('builds audit with thresholdAgentFloor not higher than calculated', () => {
    const tier1: Tier1Result = {
      passed: true,
      entryScore: makeEntryScoreResult({ totalScore: 80 }),
      atSR: true,
      invalidationOk: true,
    };
    const input: Tier1AuditInput = {
      tier1,
      baseThreshold: 45,
      adjustments: [{ name: 'symbol_winrate', value: 20, reason: 'Low winrate' }],
      thresholdAgentFloor: 50, // 50 < 45+20=65 → floor not applied
    };
    const result = buildTier1AuditData(input);
    expect(result.finalRequiredScore).toBe(65);
    expect(result.adjustments).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// runTier2RiskFilter — edge cases
// ═══════════════════════════════════════════════════════════════════════════

describe('runTier2RiskFilter edge cases', () => {
  it('HIGH pnl risk when dailyPnl < -3', () => {
    const input: Tier2Input = {
      volume24hUsd: 50_000_000,
      atrPercent: 1.5,
      positionSizePct: 5,
      dailyPnl: -5,
      openPositions: 0,
    };
    const result = runTier2RiskFilter(input);
    const pnlFactor = result.factors.find(f => f.name === 'daily_pnl')!;
    expect(pnlFactor.level).toBe('HIGH');
    expect(result.riskScore).toBe(3);
  });

  it('HIGH positions risk when openPositions >= 3', () => {
    const input: Tier2Input = {
      volume24hUsd: 50_000_000,
      atrPercent: 1.5,
      positionSizePct: 5,
      dailyPnl: 0,
      openPositions: 3,
    };
    const result = runTier2RiskFilter(input);
    const posFactor = result.factors.find(f => f.name === 'open_positions')!;
    expect(posFactor.level).toBe('HIGH');
    expect(result.riskScore).toBe(2);
  });

  it('MEDIUM positions risk when openPositions = 2', () => {
    const input: Tier2Input = {
      volume24hUsd: 50_000_000,
      atrPercent: 1.5,
      positionSizePct: 5,
      dailyPnl: 0,
      openPositions: 2,
    };
    const result = runTier2RiskFilter(input);
    const posFactor = result.factors.find(f => f.name === 'open_positions')!;
    expect(posFactor.level).toBe('MEDIUM');
    expect(result.riskScore).toBe(1);
  });
});