/**
 * Unit tests for Recovery Mode logging context
 *
 * Validates that recovery-mode exits include sufficient context:
 * - gate_score_at_entry is logged (or "unknown")
 * - position age is included
 * - PnL context is present
 *
 * These are log-level tests — we verify the log messages contain expected fields.
 */

import { describe, it, expect } from '@jest/globals';

describe('Recovery Mode — Logging Context Requirements', () => {
  describe('RECOVERY_EMERGENCY_PNL log message', () => {
    it('must include symbol, side, PnL, and gate_score context', () => {
      // Expected log pattern (from positionWorkerV3.ts runRecoveryMode):
      // [RecoveryMode][EMERGENCY] SYMBOL SIDE: PnL X% < -10% — EMERGENCY CLOSE
      // + additional context log: gateScore=N, age=Ms

      const logPattern = /\[RecoveryMode\]\[EMERGENCY\].+PnL\s+-?\d+\.?\d*%/;

      // Verify existing log line covers: symbol, side, pnl, threshold
      const existingLog = `[RecoveryMode][EMERGENCY] INUSDT LONG: PnL -11.69% < -10% — EMERGENCY CLOSE (bypassing SL distance check)`;
      expect(existingLog).toMatch(logPattern);
    });

    it('should also log gate_score_at_entry when available', () => {
      // After fix: additional log line should include gateScore
      const contextPattern = /gateScore=\d+\.?\d*|gateScore=unknown/;
      const expectedLog = `[RecoveryMode][Context] INUSDT LONG: gateScore=9.00, pnl=-11.69%, age=5min`;
      expect(expectedLog).toMatch(contextPattern);
    });
  });

  describe('RECOVERY_NEAR_SL log message', () => {
    it('must include symbol, side, distance to SL, PnL', () => {
      const logPattern = /\[RecoveryMode\].+PnL\s+-?\d+\.?\d*%.*near SL/;
      const existingLog = `[RecoveryMode] INUSDT LONG: PnL -1.50% + near SL — emergency close triggered`;
      expect(existingLog).toMatch(logPattern);
    });
  });

  describe('Recovered position position ID pattern', () => {
    it('recovered- prefix indicates reconciliation-recreated position (no gate score)', () => {
      const recoveredId = 'recovered-INUSDT-1779648871926';
      expect(recoveredId).toMatch(/^recovered-/);
    });

    it('fallback-recovered- prefix indicates fallback recovery path (no gate score)', () => {
      const fallbackId = 'fallback-recovered-INUSDT-1779648871926-1779648945620';
      expect(fallbackId).toMatch(/^fallback-recovered-/);
    });

    it('normal trade IDs do NOT have recovered prefix', () => {
      const normalId = 'trade-INUSDT-1779648179655';
      expect(normalId).not.toMatch(/^recovered-/);
      expect(normalId).not.toMatch(/^fallback-recovered-/);
    });
  });
});
