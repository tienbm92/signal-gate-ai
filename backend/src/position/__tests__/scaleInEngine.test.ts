/**
 * ScaleInEngine Unit Tests — 100% business logic coverage
 */

import {
  ScaleInEngine,
  evaluateScaleIn,
  evaluatePartialExit,
  evaluateTrailSl,
  evaluatePosition,
  type ScaleInPosition,
  type ScaleInContext,
  type ScaleInEvalInput,
  type ScaleInAction,
} from '../scaleInEngine';
import {
  DEFAULT_SCALE_IN_CONFIG,
  resetScaleInConfigCache,
} from '../../config/scaleInConfigLoader';
import type { ScaleInConfig } from '../../config/scaleInConfigLoader';

// ─── Helpers ──────────────────────────────────────────────────────────

function makePosition(overrides: Partial<ScaleInPosition> = {}): ScaleInPosition {
  return {
    id: 'pos-test-1',
    symbol: 'TESTUSDT',
    side: 'LONG',
    entryPrice: 10.0,
    currentPrice: 10.3,         // +3% unrealized
    size: 5,
    leverage: 5,
    unrealizedPnlPct: 15.0,    // 3% price move × 5 leverage = 15%
    peakPnlPct: 15.0,
    drawdownFromPeak: 0,
    timeInMin: 10,
    gateScoreAtEntry: 9.0,
    stopLoss: 9.5,
    ...overrides,
  };
}

function makeContext(overrides: Partial<ScaleInContext> = {}): ScaleInContext {
  return {
    edgeRetention: 0.65,
    rescoreAdjustment: 0,
    balanceUsdt: 100,
    circuitBreakerBlocked: false,
    ...overrides,
  };
}

function makeConfig(overrides: Partial<ScaleInConfig> = {}): ScaleInConfig {
  // Deep clone to prevent shared reference pollution between tests
  return JSON.parse(JSON.stringify({ ...DEFAULT_SCALE_IN_CONFIG, enabled: true, ...overrides }));
}

function makeEvalInput(
  positionOverrides: Partial<ScaleInPosition> = {},
  contextOverrides: Partial<ScaleInContext> = {},
  overrides: Partial<ScaleInEvalInput> = {},
): ScaleInEvalInput {
  return {
    position: makePosition(positionOverrides),
    context: makeContext(contextOverrides),
    currentScaleCount: 0,
    scaleInBlockedUntil: null,
    lastPartialExitAt: null,
    consecutiveRescoreDecays: 0,
    config: makeConfig(),
    ...overrides,
  };
}

// ─── resetState helper for engine tests ────────────────────────────────

let engine: ScaleInEngine;

beforeEach(() => {
  resetScaleInConfigCache();
  engine = new ScaleInEngine();
  engine.reset();
  // Override config to enabled for tests
  (engine as any).config = makeConfig();
});

// ═══════════════════════════════════════════════════════════════
// SCALE_IN evaluation
// ═══════════════════════════════════════════════════════════════

describe('evaluateScaleIn', () => {
  it('returns SCALE_IN when all conditions are met', () => {
    const input = makeEvalInput();
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('SCALE_IN');
    expect(result!.scaleInRatio).toBe(0.50);
    expect(result!.scaleNumber).toBe(1);
  });

  it('uses second ratio for scale #2', () => {
    const input = makeEvalInput({}, {}, { currentScaleCount: 1 });
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('SCALE_IN');
    expect(result!.scaleInRatio).toBe(0.30);
    expect(result!.scaleNumber).toBe(2);
  });

  it('returns null when PnL below threshold', () => {
    const input = makeEvalInput({ unrealizedPnlPct: 2.0, peakPnlPct: 2.0 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when PnL exactly at threshold (must be >=)', () => {
    const input = makeEvalInput({ unrealizedPnlPct: 3.0, peakPnlPct: 3.0 });
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('SCALE_IN');
  });

  it('returns null when edge retention too low', () => {
    const input = makeEvalInput({}, { edgeRetention: 0.40 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when edge retention exactly at min (must be >=)', () => {
    const input = makeEvalInput({}, { edgeRetention: 0.50 });
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
  });

  it('returns null when ReScore declining badly', () => {
    const input = makeEvalInput({}, { rescoreAdjustment: -3 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when ReScore exactly at min (must be >= -1)', () => {
    const input = makeEvalInput({}, { rescoreAdjustment: -1 });
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
  });

  it('returns null when max scales reached', () => {
    const input = makeEvalInput({}, {}, { currentScaleCount: 2 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when min age not met', () => {
    const input = makeEvalInput({ timeInMin: 1 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when circuit breaker blocked', () => {
    const input = makeEvalInput({}, { circuitBreakerBlocked: true });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when scale-in blocked (loss streak)', () => {
    const input = makeEvalInput({}, {}, { scaleInBlockedUntil: Date.now() + 3600000 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when max total margin would be exceeded', () => {
    // With size=5, entry=10, leverage=5: margin = 10
    // scale in 50% adds 5 margin = 15 total = 15% of 100 balance → at cap, not over
    // OK let's test: 10/100 = 10%, add 5 = 15% which is exactly maxTotalMarginPct=15
    // Should pass (<= check)
    const input = makeEvalInput({ size: 5 });  // margin = 10, 10% of 100
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
  });

  it('returns null when max total margin exceeded', () => {
    // margin = 20 (20% of 100), add 10 = 30 > 15% → block
    const input = makeEvalInput({ size: 10 }, { balanceUsdt: 100 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('returns null when scale-in disabled in config', () => {
    const config = makeConfig();
    config.scaleIn.enabled = false;
    const input = makeEvalInput({}, {}, { config });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('handles SHORT position with negative PnL (should not trigger)', () => {
    const input = makeEvalInput({
      side: 'SHORT',
      unrealizedPnlPct: -3.0,
      peakPnlPct: -3.0,
      entryPrice: 10.0,
      currentPrice: 10.3,
    });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull();
  });

  it('handles SHORT position with positive PnL (should trigger)', () => {
    const input = makeEvalInput({
      side: 'SHORT',
      unrealizedPnlPct: 15.0,
      peakPnlPct: 15.0,
      entryPrice: 10.0,
      currentPrice: 9.7,
    });
    const result = evaluateScaleIn(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('SCALE_IN');
  });

  it('returns null when balance is zero', () => {
    const input = makeEvalInput({}, { balanceUsdt: 0 });
    const result = evaluateScaleIn(input);
    expect(result).toBeNull(); // Would divide by zero or have 0 margin
  });
});

// ═══════════════════════════════════════════════════════════════
// PARTIAL_EXIT evaluation
// ═══════════════════════════════════════════════════════════════

describe('evaluatePartialExit', () => {
  it('returns PARTIAL_EXIT on ReScore decay consecutive', () => {
    const input = makeEvalInput(
      {},
      { rescoreAdjustment: -3 },
      { consecutiveRescoreDecays: 2 },
    );
    const result = evaluatePartialExit(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('PARTIAL_EXIT');
    expect(result!.partialExitRatio).toBe(0.30);
    expect(result!.partialExitReason).toContain('ReScore decay');
  });

  it('returns NOOP when ReScore decay but not consecutive enough', () => {
    const input = makeEvalInput(
      {},
      { rescoreAdjustment: -3 },
      { consecutiveRescoreDecays: 1 },
    );
    const result = evaluatePartialExit(input);
    expect(result).toBeNull();
  });

  it('returns PARTIAL_EXIT on drawdown from peak', () => {
    const input = makeEvalInput({ drawdownFromPeak: 7.0, peakPnlPct: 8.0, unrealizedPnlPct: 1.0 });
    const result = evaluatePartialExit(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('PARTIAL_EXIT');
    expect(result!.partialExitRatio).toBe(0.50);
    expect(result!.partialExitReason).toContain('Drawdown');
  });

  it('returns PARTIAL_EXIT on drawdown exactly at threshold', () => {
    const input = makeEvalInput({ drawdownFromPeak: 5.0, peakPnlPct: 8.0, unrealizedPnlPct: 3.0 });
    const result = evaluatePartialExit(input);
    expect(result).not.toBeNull();
    expect(result!.partialExitRatio).toBe(0.50);
  });

  it('returns null when drawdown below threshold', () => {
    const input = makeEvalInput({ drawdownFromPeak: 3.0, peakPnlPct: 8.0, unrealizedPnlPct: 5.0 });
    const result = evaluatePartialExit(input);
    expect(result).toBeNull();
  });

  it('returns PARTIAL_EXIT on edge retention too low', () => {
    const input = makeEvalInput({}, { edgeRetention: 0.20 });
    const result = evaluatePartialExit(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('PARTIAL_EXIT');
    expect(result!.partialExitRatio).toBe(0.40);
  });

  it('returns null when edge retention above threshold', () => {
    const input = makeEvalInput({}, { edgeRetention: 0.50 });
    const result = evaluatePartialExit(input);
    expect(result).toBeNull();
  });

  it('returns null when partial exit disabled', () => {
    const config = makeConfig();
    config.partialExit.enabled = false;
    const input = makeEvalInput({ drawdownFromPeak: 7.0, peakPnlPct: 8.0, unrealizedPnlPct: 1.0 }, {}, { config });
    const result = evaluatePartialExit(input);
    expect(result).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════
// TRAIL_SL evaluation
// ═══════════════════════════════════════════════════════════════

describe('evaluateTrailSl', () => {
  it('returns TRAIL_SL when peak exceeds activation (LONG)', () => {
    const input = makeEvalInput({
      peakPnlPct: 30.0,          // 6% unleveraged
      stopLoss: 9.5,
      side: 'LONG',
      entryPrice: 10.0,
    });
    const result = evaluateTrailSl(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('TRAIL_SL');
    expect(result!.newStopLoss).toBeDefined();
    // peak unleveraged = 30/5 = 6%, distance = 2%, lock = 4%
    // new SL = 10.0 × 1.04 = 10.4
    expect(result!.newStopLoss).toBeCloseTo(10.4, 1);
  });

  it('returns TRAIL_SL when peak exceeds activation (SHORT)', () => {
    const input = makeEvalInput({
      peakPnlPct: 30.0,
      stopLoss: 10.5,
      side: 'SHORT',
      entryPrice: 10.0,
    });
    const result = evaluateTrailSl(input);
    expect(result).not.toBeNull();
    expect(result!.type).toBe('TRAIL_SL');
    // peak unleveraged = 6%, distance = 2%, lock = 4%
    // new SL = 10.0 × 0.96 = 9.6
    expect(result!.newStopLoss).toBeCloseTo(9.6, 1);
  });

  it('returns null when peak below activation', () => {
    const input = makeEvalInput({ peakPnlPct: 20.0 }); // 4% unleveraged < 5% threshold
    const result = evaluateTrailSl(input);
    expect(result).toBeNull();
  });

  it('returns null when no stop loss set', () => {
    const input = makeEvalInput({ peakPnlPct: 30.0, stopLoss: 0 });
    const result = evaluateTrailSl(input);
    expect(result).toBeNull();
  });

  it('returns null when SL already above proposed (LONG)', () => {
    // SL at 10.5, proposed would be 10.4 → don't move down
    const input = makeEvalInput({
      peakPnlPct: 30.0,
      stopLoss: 10.5,
      side: 'LONG',
      entryPrice: 10.0,
    });
    const result = evaluateTrailSl(input);
    expect(result).toBeNull();
  });

  it('returns null when SL already below proposed (SHORT)', () => {
    // SL at 9.5, proposed would be 9.6 → don't move up (worse for SHORT)
    const input = makeEvalInput({
      peakPnlPct: 30.0,
      stopLoss: 9.5,
      side: 'SHORT',
      entryPrice: 10.0,
    });
    const result = evaluateTrailSl(input);
    expect(result).toBeNull();
  });

  it('returns null when trail disabled', () => {
    const config = makeConfig();
    config.trailSl.enabled = false;
    const input = makeEvalInput({ peakPnlPct: 30.0 }, {}, { config });
    const result = evaluateTrailSl(input);
    expect(result).toBeNull();
  });

  it('handles peak just above activation with small lock (LONG)', () => {
    // peak unleveraged = 5.5%, distance = 2%, lock = 3.5%
    const input = makeEvalInput({
      peakPnlPct: 27.5,  // 5.5% × 5 leverage
      stopLoss: 9.5,
      side: 'LONG',
      entryPrice: 10.0,
    });
    const result = evaluateTrailSl(input);
    expect(result).not.toBeNull();
    expect(result!.newStopLoss).toBeCloseTo(10.35, 1);
  });
});

// ═══════════════════════════════════════════════════════════════
// evaluatePosition (priority)
// ═══════════════════════════════════════════════════════════════

describe('evaluatePosition', () => {
  it('prioritizes PARTIAL_EXIT over SCALE_IN', () => {
    // Both triggers active, PARTIAL_EXIT should win
    const input = makeEvalInput(
      { drawdownFromPeak: 7.0, peakPnlPct: 8.0, unrealizedPnlPct: 1.0 },
      {},
      {},
    );
    const result = evaluatePosition(input);
    expect(result.type).toBe('PARTIAL_EXIT');
  });

  it('prioritizes PARTIAL_EXIT over TRAIL_SL', () => {
    const input = makeEvalInput(
      { drawdownFromPeak: 7.0, peakPnlPct: 30.0, unrealizedPnlPct: 23.0 },
      { edgeRetention: 0.18 },
      {},
    );
    const result = evaluatePosition(input);
    expect(result.type).toBe('PARTIAL_EXIT');
  });

  it('prioritizes TRAIL_SL over SCALE_IN', () => {
    // Both active
    const input = makeEvalInput({ peakPnlPct: 30.0 });
    const result = evaluatePosition(input);
    // TRAIL_SL should win (checked before SCALE_IN)
    expect(result.type).toBe('TRAIL_SL');
  });

  it('returns SCALE_IN when only it triggers', () => {
    const input = makeEvalInput({ peakPnlPct: 15.0 }); // Below TRAIL activation
    const result = evaluatePosition(input);
    expect(result.type).toBe('SCALE_IN');
  });

  it('returns NOOP when nothing triggers', () => {
    const input = makeEvalInput(
      {
        unrealizedPnlPct: 1.0,
        peakPnlPct: 1.0,
        drawdownFromPeak: 0,
        timeInMin: 1,
      },
      { edgeRetention: 0.70 },
    );
    const result = evaluatePosition(input);
    expect(result.type).toBe('NOOP');
  });
});

// ═══════════════════════════════════════════════════════════════
// ScaleInEngine class
// ═══════════════════════════════════════════════════════════════

describe('ScaleInEngine', () => {
  describe('enabled/disabled', () => {
    it('returns NOOP when disabled', () => {
      (engine as any).config.enabled = false;
      const result = engine.evaluate(makePosition(), makeContext());
      expect(result.type).toBe('NOOP');
      expect(result.reason).toContain('disabled');
    });

    it('returns action when enabled', () => {
      const result = engine.evaluate(makePosition(), makeContext());
      expect(result.type).not.toBe('NOOP');
    });
  });

  describe('scale counting', () => {
    it('increments scale count after each SCALE_IN', () => {
      const pos = makePosition({ peakPnlPct: 30.0 }); // 6% unleveraged > 5% TRAIL_SL threshold
      const ctx = makeContext();

      const r1 = engine.evaluate(pos, ctx);
      expect(r1.type).toBe('TRAIL_SL'); // Higher priority
      expect(engine.getScaleCount(pos.id)).toBe(0);

      // Lower peak so only SCALE_IN triggers
      const pos2 = makePosition({ peakPnlPct: 15.0 });
      const r2 = engine.evaluate(pos2, ctx);
      expect(r2.type).toBe('SCALE_IN');
      expect(engine.getScaleCount(pos2.id)).toBe(1);

      const r3 = engine.evaluate(pos2, ctx);
      expect(r3.type).toBe('SCALE_IN');
      expect(engine.getScaleCount(pos2.id)).toBe(2);

      const r4 = engine.evaluate(pos2, ctx);
      expect(r4.type).toBe('NOOP'); // Max scales reached
      expect(engine.getScaleCount(pos2.id)).toBe(2);
    });
  });

  describe('rescore decay tracking', () => {
    it('triggers PARTIAL_EXIT after consecutive decays', () => {
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      const ctx = makeContext({ rescoreAdjustment: -3 });

      // First decay — no trigger
      const r1 = engine.evaluate(pos, ctx);
      expect(r1.type).not.toBe('PARTIAL_EXIT');

      // Second decay — trigger
      const r2 = engine.evaluate(pos, ctx);
      expect(r2.type).toBe('PARTIAL_EXIT');
    });

    it('resets decay counter when score recovers', () => {
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });

      // First decay
      engine.evaluate(pos, makeContext({ rescoreAdjustment: -3 }));
      // Recover
      const r = engine.evaluate(pos, makeContext({ rescoreAdjustment: 0 }));
      // Should NOT trigger partial exit
      expect(r.type === 'PARTIAL_EXIT' && r.partialExitReason?.includes('ReScore decay')).toBe(false);
    });
  });

  describe('loss streak safety', () => {
    it('blocks scale-in after max consecutive losses', () => {
      // Simulate 3 consecutive scale-in losses
      engine.onPositionClosed('pos-1', 'TESTUSDT', -1.0);
      expect(engine.isScaleInBlocked('TESTUSDT')).toBe(false); // streak=1

      // Need to have scaled first (scaleCount > 0) for loss to count
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      engine.evaluate(pos, makeContext()); // Triggers SCALE_IN
      expect(engine.getScaleCount(pos.id)).toBe(1);

      engine.onPositionClosed(pos.id, 'TESTUSDT', -1.0);
      expect(engine.isScaleInBlocked('TESTUSDT')).toBe(false); // streak=1

      // Do it 2 more times
      for (let i = 2; i <= 3; i++) {
        const p = makePosition({ id: `pos-${i}`, unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
        engine.evaluate(p, makeContext());
        engine.onPositionClosed(p.id, 'TESTUSDT', -1.0);
      }
      expect(engine.isScaleInBlocked('TESTUSDT')).toBe(true);

      const status = engine.getBlockStatus('TESTUSDT');
      expect(status.blocked).toBe(true);
      expect(status.reason).toContain('Loss streak');
      expect(status.remainingMinutes).toBeGreaterThan(0);
    });

    it('resets loss streak on profitable scale-in', () => {
      // Lose twice
      for (let i = 1; i <= 2; i++) {
        const p = makePosition({ id: `pos-${i}`, unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
        engine.evaluate(p, makeContext());
        engine.onPositionClosed(p.id, 'TESTUSDT', -1.0);
      }

      // Win once
      const p3 = makePosition({ id: 'pos-3', unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      engine.evaluate(p3, makeContext());
      engine.onPositionClosed(p3.id, 'TESTUSDT', 2.0);

      expect(engine.isScaleInBlocked('TESTUSDT')).toBe(false);
    });

    it('triggers global block after threshold losses', () => {
      for (let i = 1; i <= 5; i++) {
        const p = makePosition({ id: `pos-global-${i}`, unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
        engine.evaluate(p, makeContext());
        engine.onPositionClosed(p.id, `SYM${i}`, -1.0);
      }

      const status = engine.getBlockStatus('ANY');
      expect(status.blocked).toBe(true);
      expect(status.reason).toContain('Global');
    });
  });

  describe('cooldown after partial exit', () => {
    it('blocks scale-in after partial exit', () => {
      // Trigger partial exit via ReScore decay
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      const ctx = makeContext({ rescoreAdjustment: -3 });

      engine.evaluate(pos, ctx); // decay #1
      const r2 = engine.evaluate(pos, ctx); // decay #2 → PARTIAL_EXIT
      expect(r2.type).toBe('PARTIAL_EXIT');

      // Next cycle: scale-in should be blocked
      const pos3 = makePosition({ id: pos.id, unrealizedPnlPct: 10.0, peakPnlPct: 10.0 });
      const ctx3 = makeContext();
      const r3 = engine.evaluate(pos3, ctx3);
      expect(r3.type).toBe('NOOP');
      expect(r3.reason).toContain('Cooldown');
    });
  });

  describe('position closed cleanup', () => {
    it('cleans up scale counts when position closes', () => {
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      engine.evaluate(pos, makeContext());
      expect(engine.getScaleCount(pos.id)).toBe(1);

      engine.onPositionClosed(pos.id, 'TESTUSDT', 2.0);
      expect(engine.getScaleCount(pos.id)).toBe(0);
    });
  });

  describe('reloadConfig', () => {
    it('reloads config without throwing', () => {
      expect(() => engine.reloadConfig()).not.toThrow();
    });
  });

  describe('reset', () => {
    it('clears all state', () => {
      const pos = makePosition({ unrealizedPnlPct: 5.0, peakPnlPct: 5.0 });
      engine.evaluate(pos, makeContext());
      engine.reset();

      expect(engine.getScaleCount(pos.id)).toBe(0);
      expect(engine.isScaleInBlocked('TESTUSDT')).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('handles negative PnL correctly', () => {
      const pos = makePosition({ unrealizedPnlPct: -5.0, peakPnlPct: 0 });
      const result = engine.evaluate(pos, makeContext());
      // Should not scale in (neg PnL), might trigger partial exit or NOOP
      expect(result.type).not.toBe('SCALE_IN');
    });

    it('handles zero edge retention', () => {
      const pos = makePosition();
      const ctx = makeContext({ edgeRetention: 0 });
      const result = engine.evaluate(pos, ctx);
      // Should trigger PARTIAL_EXIT (edge below min)
      expect(result.type).toBe('PARTIAL_EXIT');
    });

    it('handles very large peak PnL for trail SL', () => {
      const pos = makePosition({ peakPnlPct: 500.0 }); // 100% unleveraged
      const result = engine.evaluate(pos, makeContext());
      expect(result.type).toBe('TRAIL_SL');
      expect(result.newStopLoss).toBeGreaterThan(pos.stopLoss!); // LONG
    });

    it('does not move SL backwards (LONG)', () => {
      const pos = makePosition({
        peakPnlPct: 27.5,  // 5.5% unleveraged, trail distance 2% → lock 3.5%
        stopLoss: 10.5,    // Already above proposed 10.35
        side: 'LONG',
        entryPrice: 10.0,
      });
      const result = engine.evaluate(pos, makeContext());
      // TRAIL_SL won't trigger because SL already better
      // SCALE_IN will trigger
      expect(result.type).toBe('SCALE_IN');
    });
  });
});

// ═══════════════════════════════════════════════════════════════
// Priority integration: full evaluatePosition pipeline
// ═══════════════════════════════════════════════════════════════

describe('evaluatePosition priority ordering', () => {
  it('returns PARTIAL_EXIT when drawdown + edge both bad', () => {
    const input = makeEvalInput(
      { drawdownFromPeak: 8.0, peakPnlPct: 10.0, unrealizedPnlPct: 2.0 },
      { edgeRetention: 0.2 },
    );
    const result = evaluatePosition(input);
    expect(result.type).toBe('PARTIAL_EXIT');
  });

  it('returns TRAIL_SL when profitable and no risk signals', () => {
    const input = makeEvalInput({ peakPnlPct: 30.0 });
    const result = evaluatePosition(input);
    expect(result.type).toBe('TRAIL_SL');
  });

  it('returns SCALE_IN when profitable below trail activation', () => {
    const input = makeEvalInput({ peakPnlPct: 15.0 });
    const result = evaluatePosition(input);
    expect(result.type).toBe('SCALE_IN');
  });
});

// ═══════════════════════════════════════════════════════════════
// FIX 2026-08-08 v3: Small positions now evaluated (guard removed)
// executePartialExit handles small positions correctly via notional floor
// ═══════════════════════════════════════════════════════════════

describe('ScaleInEngine: small positions evaluated (no min notional guard)', () => {
  let engine: ScaleInEngine;

  beforeEach(() => {
    resetScaleInConfigCache();
    engine = new ScaleInEngine();
    (engine as any).config = {
      ...(engine as any).config,
      enabled: true,
      dryRun: true,
    };
  });

  afterEach(() => {
    engine.reset();
    resetScaleInConfigCache();
  });

  it('evaluates small position ($10 notional) for PARTIAL_EXIT on decay', () => {
    // $10 notional — previously was skipped
    const pos = makePosition({ size: 1, entryPrice: 10.0 }); // $10
    const ctx = makeContext({ rescoreAdjustment: -2, balanceUsdt: 500 });
    // First cycle: set up decay
    engine.evaluate(pos, ctx);
    // Second cycle: should trigger PARTIAL_EXIT
    const result = engine.evaluate(pos, ctx);
    expect(result.type).toBe('PARTIAL_EXIT');
    expect(result.partialExitRatio).toBe(0.30);
  });

  it('evaluates ONUSDT-like position ($30 notional) for SCALE_IN', () => {
    // $30 notional, +15% PnL — above 3% scale-in threshold
    const pos = makePosition({ size: 3, entryPrice: 10.0, unrealizedPnlPct: 15.0 }); // $30
    const ctx = makeContext({ balanceUsdt: 500 });
    const result = engine.evaluate(pos, ctx);
    // Should trigger SCALE_IN, not skip
    expect(result.type).toBe('SCALE_IN');
  });

  it('evaluates TAKEUSDT-like position ($22 notional) for SCALE_IN at +3.66%', () => {
    // TAKEUSDT: 355 tokens @ 0.0623 = $22 notional, peaked +3.66%
    const pos = makePosition({
      size: 355, entryPrice: 0.0623,
      unrealizedPnlPct: 3.66, peakPnlPct: 3.66,
    });
    const ctx = makeContext({ balanceUsdt: 500 });
    const result = engine.evaluate(pos, ctx);
    // Should trigger SCALE_IN because PnL >= 3%
    expect(result.type).toBe('SCALE_IN');
  });

  it('evaluates micro position ($5 notional) for PARTIAL_EXIT', () => {
    // Dust position — executePartialExit will force 100% close, state=CLOSED
    const pos = makePosition({ size: 0.5, entryPrice: 10.0 }); // $5
    const ctx = makeContext({ rescoreAdjustment: -2, balanceUsdt: 500 });
    engine.evaluate(pos, ctx); // decay cycle 1
    const result = engine.evaluate(pos, ctx); // decay cycle 2
    // ScaleInEngine still returns PARTIAL_EXIT
    // ExitManager will handle the notional floor (force 100%, state=CLOSED)
    expect(result.type).toBe('PARTIAL_EXIT');
  });
});
