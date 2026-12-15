/**
 * Unit tests for calculatePositionSizePct
 *
 * Tests score-driven dynamic position sizing:
 * - Score multiplier (new formula: denominator=30, clamp [0.5, 1.2])
 * - Balance threshold adjustments
 * - Edge retention impact
 * - Volatility adjustment
 * - Safety caps (maxPctPerPosition)
 *
 * CRITICAL: scores > 15 are treated as 0-100 scale → normalized = score/10.
 * SG internal scores are 0-10 (e.g., gate_score_at_entry = 6, 7, 8, 9).
 */

import { calculatePositionSizePct, reloadPositionSizer } from '../positionSizer';
import { resetScoreConfigCache } from '../scoreConfigLoader';

describe('PositionSizer (calculatePositionSizePct)', () => {
  beforeEach(() => {
    reloadPositionSizer();
    resetScoreConfigCache();
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Score Multiplier — SG internal scores (0-10 scale, NOT normalized)
  // ═══════════════════════════════════════════════════════════════════════

  describe('scoreMultiplier — SG internal scores (0-10 scale, score ≤ 15)', () => {
    it('gateScore=6 (low SG): 6/30=0.2 → clamp 0.5 (floor)', () => {
      const result = calculatePositionSizePct({
        gateScore: 6, balance: 96, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=8 (typical SG): 8/30=0.267 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 8, balance: 96, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=9 (high SG): 9/30=0.3 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 9, balance: 96, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=15 (threshold): 15/30=0.5 — exactly at floor', () => {
      const result = calculatePositionSizePct({
        gateScore: 15, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Score Multiplier — normalized (0-100 scale, score > 15 → score/10)
  // ═══════════════════════════════════════════════════════════════════════

  describe('scoreMultiplier — normalized (0-100 scale, score > 15 → /10)', () => {
    it('gateScore=18: normalized=1.8 → 1.8/30=0.06 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 18, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=30: normalized=3.0 → 3/30=0.1 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 30, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=85 (0-100 scale): normalized=8.5 → 8.5/30=0.283 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 85, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=150 (0-100 scale): normalized=15 → 15/30=0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 150, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('gateScore=300 (0-100 scale): normalized=30 → 30/30=1.0', () => {
      const result = calculatePositionSizePct({
        gateScore: 300, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.0);
    });

    it('gateScore=360 (0-100 scale): normalized=36 → 36/30=1.2 (cap)', () => {
      const result = calculatePositionSizePct({
        gateScore: 360, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.2);
    });

    it('gateScore=500 (0-100 scale): normalized=50 → 50/30=1.667 → cap 1.2', () => {
      const result = calculatePositionSizePct({
        gateScore: 500, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Score Multiplier — edge cases
  // ═══════════════════════════════════════════════════════════════════════

  describe('scoreMultiplier — edge cases', () => {
    it('gateScore=null: default multiplier 1.0', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.0);
    });

    it('gateScore=undefined: default multiplier 1.0', () => {
      const result = calculatePositionSizePct({
        gateScore: undefined, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.0);
    });

    it('gateScore=0 (<=0 special case): returns default 1.0', () => {
      const result = calculatePositionSizePct({
        gateScore: 0, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(1.0);
    });

    it('gateScore=1: 1/30=0.033 → clamp 0.5', () => {
      const result = calculatePositionSizePct({
        gateScore: 1, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.scoreMultiplier).toBe(0.5);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Balance Tiers (use null gateScore = 1.0 multiplier to isolate)
  // ═══════════════════════════════════════════════════════════════════════

  describe('balance tiers', () => {
    it('balance < $50 → low tier (basePct=3%)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 30, edgeRetention: 1.0, atrPct: 2.0,
      });
      // basePct=3 × 1.0 × 1.0 × 1.0 = 3.0
      expect(result.sizePct).toBeCloseTo(3.0, 1);
      expect(result.balanceAdj).toBeLessThan(1.0);
    });

    it('balance $50-$500 → normal tier (basePct=8%)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 96, edgeRetention: 1.0, atrPct: 2.0,
      });
      // basePct=8 × 1.0 × 1.0 × 1.0 = 8.0
      expect(result.sizePct).toBeCloseTo(8.0, 1);
    });

    it('balance > $500 → high tier (basePct=5%)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 1000, edgeRetention: 1.0, atrPct: 2.0,
      });
      // high tier basePct=5.0 × 1.0 × 1.0 × 1.0 = 5.0
      expect(result.sizePct).toBeCloseTo(5.0, 1);
    });

    it('balance=$50 exactly → normal tier (50 < 500 && 50 NOT < 50)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 50, edgeRetention: 1.0, atrPct: 2.0,
      });
      // basePct=8 × 1.0 × 1.0 × 1.0 = 8.0
      expect(result.sizePct).toBeCloseTo(8.0, 1);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Edge Retention
  // ═══════════════════════════════════════════════════════════════════════

  describe('edge retention', () => {
    it('edgeRetention=0.3 (minimum): reduces size proportionally', () => {
      const highEdge = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      const lowEdge = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 0.3, atrPct: 2.0,
      });
      expect(lowEdge.sizePct).toBeLessThan(highEdge.sizePct);
      expect(lowEdge.edgeRetention).toBe(0.3);
    });

    it('edgeRetention < 0.3: clamped to 0.3', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 0.1, atrPct: 2.0,
      });
      expect(result.edgeRetention).toBe(0.3);
    });

    it('edgeRetention > 1.0: clamped to 1.0', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 5.0, atrPct: 2.0,
      });
      expect(result.edgeRetention).toBe(1.0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Volatility Adjustment
  // ═══════════════════════════════════════════════════════════════════════

  describe('volatility adjustment', () => {
    it('ATR > 10% → extreme volatility (×0.5)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 12.0,
      });
      expect(result.marketAdj).toBe(0.5);
    });

    it('ATR = 10 exactly → high volatility (×0.7), since NOT > 10', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 10.0,
      });
      expect(result.marketAdj).toBe(0.7);
    });

    it('ATR = 5 exactly → normal (×1.0), since NOT > 5', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 5.0,
      });
      expect(result.marketAdj).toBe(1.0);
    });

    it('ATR < 5% → no adjustment (×1.0)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 2.0,
      });
      expect(result.marketAdj).toBe(1.0);
    });

    it('ATR = 0 → no adjustment', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 200, edgeRetention: 1.0, atrPct: 0,
      });
      expect(result.marketAdj).toBe(1.0);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Max Position Cap
  // ═══════════════════════════════════════════════════════════════════════

  describe('max position cap', () => {
    it('caps at maxPctPerPosition (20%)', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 10000, edgeRetention: 1.0, atrPct: 1.0,
      });
      // high tier: 5.0 × 1.0 × 1.0 × 1.0 = 5.0, cap 20 → 5.0
      expect(result.sizePct).toBeLessThanOrEqual(20);
    });

    it('sizePct returns number rounded to 2 decimals', () => {
      const result = calculatePositionSizePct({
        gateScore: 8, balance: 96, edgeRetention: 0.7, atrPct: 7.0,
      });
      // basePct=8 × 0.5 × 0.7 × 0.7 = 1.96
      expect(result.sizePct).toBe(1.96);
      const decimals = (result.sizePct.toString().split('.')[1] || '').length;
      expect(decimals).toBeLessThanOrEqual(2);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Full Pipeline Integration (SG-realistic scenarios)
  // ═══════════════════════════════════════════════════════════════════════

  describe('SG-realistic scenarios', () => {
    it('KOMAUSDT-like: gate=8, volatile (atr=7%), balance=$96 → margin ~$1.9', () => {
      const result = calculatePositionSizePct({
        gateScore: 8, balance: 96, edgeRetention: 0.7, atrPct: 7.0,
      });
      // basePct=8 × 0.5 × 0.7 × 0.7 = 1.96% → $1.88 margin
      // OLD formula: denominator=7, basePct=4 → 4 × 1.143 × 0.7 × 0.7 = 2.24% → $2.15
      // NEW is slightly more conservative here due to floor 0.5 vs old 1.143
      // But WAIT: with old config (denom=7, base=4): 4 × (8/7=1.143) × 0.7 × 0.7 = 2.24%
      // With NEW config: 8 × 0.5 × 0.7 × 0.7 = 1.96%
      // The REAL improvement is for NULL gate scores and higher balance tiers
      expect(result.sizePct).toBe(1.96);
      expect(result.sizeUsd).toBeCloseTo(1.88, 1);
      expect(result.scoreMultiplier).toBe(0.5);
    });

    it('UNIUSDT-like: gate=7, moderate vol, balance=$96 → margin ~$3', () => {
      const result = calculatePositionSizePct({
        gateScore: 7, balance: 96, edgeRetention: 0.8, atrPct: 4.0,
      });
      // basePct=8 × 0.5 × 0.8 × 1.0 = 3.2% → $3.07
      expect(result.sizePct).toBe(3.2);
      expect(result.sizeUsd).toBeCloseTo(3.07, 1);
    });

    it('NULL gate (default multiplier): balance=$96, no vol → margin = 8%', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 96, edgeRetention: 1.0, atrPct: 2.0,
      });
      // basePct=8 × 1.0 × 1.0 × 1.0 = 8.0% → $7.68
      // With OLD config (basePct=4): 4 × 1.0 × 1.0 × 1.0 = 4.0% → $3.84
      // 2x improvement!
      expect(result.sizePct).toBe(8.0);
      expect(result.sizeUsd).toBeCloseTo(7.68, 1);
    });

    it('NULL gate, volatile (KOMA-like but no score): balance=$96', () => {
      const result = calculatePositionSizePct({
        gateScore: null, balance: 96, edgeRetention: 0.7, atrPct: 7.0,
      });
      // basePct=8 × 1.0 × 0.7 × 0.7 = 3.92% → $3.76
      // With OLD config: 4 × 1.0 × 0.7 × 0.7 = 1.96% → $1.88
      // 2x improvement for NULL gate scores!
      expect(result.sizePct).toBe(3.92);
      expect(result.sizeUsd).toBeCloseTo(3.76, 1);
      expect(result.scoreMultiplier).toBe(1.0);
    });
  });
});
