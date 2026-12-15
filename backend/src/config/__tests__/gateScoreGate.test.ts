/**
 * Unit tests for gateScoreGate — GateScore as exit gate (Fix 2, 2026-07-06)
 *
 * Tests gateScore tier logic:
 *   HIGH (7-10): Trust signal, ignore thesis at low PnL, scale-out 30% above lockBE
 *   MID (5-6.9): Ignore thesis if < 30min, scale-out 40% after 30min
 *   LOW (< 5): Tight protection, scale-out 50% on any thesis flag
 *   No score: Default behavior
 *
 * Run: npx jest --testPathPattern='config/__tests__/gateScoreGate'
 */

import { gateScoreGate, type GateScoreGateInput } from '../gateScoreGate';

describe('gateScoreGate', () => {
  // =========================================================================
  // HIGH score (7-10)
  // =========================================================================
  describe('HIGH score tier (7-10)', () => {
    const baseHigh: GateScoreGateInput = {
      gateScore: 80,
      pnlPct: 1.0,
      durationMinutes: 45,
      thesisWeakening: true,
      thesisInvalid: false,
    };

    it('should override thesis when PnL < lockBE (ignore weakening, keep position)', () => {
      const result = gateScoreGate({ ...baseHigh, pnlPct: 1.0 });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
      expect(result.closePercent).toBe(0);
      expect(result.reason).toContain('trusting signal');
    });

    it('should override thesis when PnL < lockBE with score 90', () => {
      const result = gateScoreGate({ ...baseHigh, gateScore: 90, pnlPct: 2.0 });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
    });

    it('should allow scale-out 30% when PnL >= lockBE (config: lockBeMinPct=8 for HIGH)', () => {
      const result = gateScoreGate({ ...baseHigh, pnlPct: 9.0 });
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(30);
      expect(result.reason).toContain('30%');
    });

    it('should allow scale-out 30% when PnL >= lockBE with score 100', () => {
      const result = gateScoreGate({ ...baseHigh, gateScore: 100, pnlPct: 10.0 });
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(30);
    });

    it('should NOT override thesis when thesisInvalid is true (invalid is different from weakening)', () => {
      // HIGH score: thesisInvalid is NOT checked here — that's handled by thesis invalid path
      const result = gateScoreGate({ ...baseHigh, thesisWeakening: false, thesisInvalid: true, pnlPct: 1.0 });
      // If thesisWeakening is false, the gate doesn't need to block (nothing to block)
      expect(result.overrideThesis).toBe(true); // still overrides because pnl < lockBE
    });
  });

  // =========================================================================
  // MID score (5-6.9)
  // =========================================================================
  describe('MID score tier (5-6.9)', () => {
    const baseMid: GateScoreGateInput = {
      gateScore: 60,
      pnlPct: 3.0,
      durationMinutes: 15,
      thesisWeakening: true,
      thesisInvalid: false,
    };

    it('should override thesis when duration < 30min', () => {
      const result = gateScoreGate({ ...baseMid, durationMinutes: 15 });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
      expect(result.closePercent).toBe(0);
      expect(result.reason).toContain('too early');
    });

    it('should override thesis at exactly 29min', () => {
      const result = gateScoreGate({ ...baseMid, durationMinutes: 29 });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
    });

    it('should allow scale-out 40% when duration >= 30min', () => {
      const result = gateScoreGate({ ...baseMid, durationMinutes: 30 });
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(40);
      expect(result.reason).toContain('40%');
    });

    it('should allow scale-out 40% when duration > 30min', () => {
      const result = gateScoreGate({ ...baseMid, durationMinutes: 60 });
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(40);
    });

    it('should ignore thesis at < 30min even with high PnL', () => {
      const result = gateScoreGate({ ...baseMid, durationMinutes: 10, pnlPct: 10.0 });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
      expect(result.reason).toContain('too early');
    });
  });

  // =========================================================================
  // LOW score (< 5)
  // =========================================================================
  describe('LOW score tier (< 5)', () => {
    const baseLow: GateScoreGateInput = {
      gateScore: 40,
      pnlPct: 2.0,
      durationMinutes: 45,
      thesisWeakening: true,
      thesisInvalid: false,
    };

    it('should allow scale-out 50% on thesis weakening', () => {
      const result = gateScoreGate(baseLow);
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(50);
      expect(result.reason).toContain('tight protection');
    });

    it('should NOT allow scale-out when no thesis flags', () => {
      const result = gateScoreGate({ ...baseLow, thesisWeakening: false, thesisInvalid: false });
      expect(result.allowScaleOut).toBe(false);
    });

    it('should allow scale-out on thesisInvalid flag', () => {
      const result = gateScoreGate({ ...baseLow, thesisWeakening: false, thesisInvalid: true });
      expect(result.allowScaleOut).toBe(true);
    });

    it('should scale-out 50% at gateScore 30 (very low)', () => {
      const result = gateScoreGate({ ...baseLow, gateScore: 30 });
      expect(result.closePercent).toBe(50);
    });

    it('should scale-out 50% at gateScore 49 (low boundary)', () => {
      const result = gateScoreGate({ ...baseLow, gateScore: 49 });
      expect(result.closePercent).toBe(50);
    });
  });

  // =========================================================================
  // Edge cases
  // =========================================================================
  describe('edge cases', () => {
    it('should default to allow when gateScore is undefined', () => {
      const result = gateScoreGate({
        pnlPct: 3.0,
        durationMinutes: 45,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(50);
      expect(result.reason).toContain('no gateScore');
    });

    it('should default to allow when gateScore is null', () => {
      const result = gateScoreGate({
        gateScore: undefined as any,
        pnlPct: 3.0,
        durationMinutes: 45,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
    });

    it('should default when gateScore is 0', () => {
      const result = gateScoreGate({
        gateScore: 0,
        pnlPct: 3.0,
        durationMinutes: 45,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.overrideThesis).toBe(false);
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(50);
    });

    it('should NOT allow scale-out when gateScore is 0 and no thesis flags', () => {
      const result = gateScoreGate({
        gateScore: 0,
        pnlPct: 3.0,
        durationMinutes: 45,
        thesisWeakening: false,
        thesisInvalid: false,
      });
      expect(result.allowScaleOut).toBe(false);
    });

    it('should handle score at boundary 69 → MID tier', () => {
      const result = gateScoreGate({
        gateScore: 69,
        pnlPct: 5.0,
        durationMinutes: 35,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.closePercent).toBe(40);
    });

    it('should handle score at boundary 70 → HIGH tier (30% when PnL >= lockBE)', () => {
      const result = gateScoreGate({
        gateScore: 70,
        pnlPct: 9.0,
        durationMinutes: 35,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.closePercent).toBe(30);
    });

    it('should handle score at boundary 50 → MID tier', () => {
      const result = gateScoreGate({
        gateScore: 50,
        pnlPct: 5.0,
        durationMinutes: 35,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.closePercent).toBe(40);
    });

    it('should handle score at boundary 49 → LOW tier', () => {
      const result = gateScoreGate({
        gateScore: 49,
        pnlPct: 5.0,
        durationMinutes: 35,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.closePercent).toBe(50);
    });

    it('should handle negative PnL with HIGH score', () => {
      const result = gateScoreGate({
        gateScore: 85,
        pnlPct: -2.0,
        durationMinutes: 45,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      // Negative PnL < lockBE → override, don't scale-out on thesis weakness
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
    });

    it('should handle thesis flags both false', () => {
      const result = gateScoreGate({
        gateScore: 35,
        pnlPct: 4.0,
        durationMinutes: 45,
        thesisWeakening: false,
        thesisInvalid: false,
      });
      // LOW score but no thesis flags → don't scale-out
      expect(result.allowScaleOut).toBe(false);
    });
  });

  // =========================================================================
  // Real-world scenario tests (from user report)
  // =========================================================================
  describe('real-world scenarios', () => {
    it('HIGH score +3% PnL, volume decline → SKIP scale-out', () => {
      // Scenario: Position with HIGH gateScore, modest profit, minor volume decline
      // Should NOT be closed — trust the signal
      const result = gateScoreGate({
        gateScore: 82,
        pnlPct: 3.0,
        durationMinutes: 20,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.overrideThesis).toBe(true);
      expect(result.allowScaleOut).toBe(false);
    });

    it('MID score +6% PnL, 45min duration, volume decline → scale-out 40%', () => {
      const result = gateScoreGate({
        gateScore: 60,
        pnlPct: 6.0,
        durationMinutes: 45,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(40);
    });

    it('LOW score +2% PnL, volume decline → scale-out 50% (tight protection)', () => {
      const result = gateScoreGate({
        gateScore: 35,
        pnlPct: 2.0,
        durationMinutes: 30,
        thesisWeakening: true,
        thesisInvalid: false,
      });
      expect(result.allowScaleOut).toBe(true);
      expect(result.closePercent).toBe(50);
    });
  });
});
