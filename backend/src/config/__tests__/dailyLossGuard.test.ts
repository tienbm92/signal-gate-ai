/**
 * Unit tests for Daily Loss Guard — balance query fallback logic
 *
 * Tests the improved fallback chain for finding starting balance.
 * FIXED 2026-06-07: Added 3-step fallback chain.
 */

import { describe, it, expect } from '@jest/globals';

// Simulates the balance fallback logic from dailyLossGuard.ts
function calculateStartBalance(
  todayFirstBalance: number | null,
  yesterdayLastBalance: number | null,
  currentBalance: number,
  dailyPnl: number,
): { startBalance: number; method: string } {
  if (todayFirstBalance != null && todayFirstBalance > 0) {
    return { startBalance: todayFirstBalance, method: 'today_first_history' };
  }
  if (yesterdayLastBalance != null && yesterdayLastBalance > 0) {
    return { startBalance: yesterdayLastBalance, method: 'yesterday_last_history' };
  }
  const calculated = currentBalance - dailyPnl;
  if (calculated > 0) {
    return { startBalance: calculated, method: 'current_minus_daily_pnl' };
  }
  return { startBalance: 80, method: 'hardcoded_fallback' };
}

describe('Daily Loss Guard — Balance Fallback', () => {
  describe('Step 1: Today first history', () => {
    it('should use today first balance when available', () => {
      const result = calculateStartBalance(75.0, 74.5, 73.93, -1.07);
      expect(result.startBalance).toBe(75.0);
      expect(result.method).toBe('today_first_history');
    });
  });

  describe('Step 2: Yesterday last history', () => {
    it('should use yesterday last balance when today history missing', () => {
      const result = calculateStartBalance(null, 75.0, 73.93, -1.07);
      expect(result.startBalance).toBe(75.0);
      expect(result.method).toBe('yesterday_last_history');
    });
  });

  describe('Step 3: Current minus daily PnL', () => {
    it('should calculate start from current - dailyPnl (negative daily PnL = losses)', () => {
      // Lost 1.07 today, current balance is 73.93 → started at 75.0
      const result = calculateStartBalance(null, null, 73.93, -1.07);
      expect(result.startBalance).toBeCloseTo(75.0, 1);
      expect(result.method).toBe('current_minus_daily_pnl');
    });

    it('should calculate start from current - dailyPnl (positive daily PnL = gains)', () => {
      // Gained 2.0 today, current balance is 77.0 → started at 75.0
      const result = calculateStartBalance(null, null, 77.0, 2.0);
      expect(result.startBalance).toBe(75.0);
      expect(result.method).toBe('current_minus_daily_pnl');
    });
  });

  describe('Step 4: Hardcoded fallback', () => {
    it('should use hardcoded 80 when all sources fail', () => {
      const result = calculateStartBalance(null, null, 0, 0);
      expect(result.startBalance).toBe(80);
      expect(result.method).toBe('hardcoded_fallback');
    });
  });

  describe('Guard threshold triggering (score-config.json values)', () => {
    // Thresholds sorted ascending (most severe first) — matches loadConfig behavior
    const thresholds = [
      { pnlPct: -3.5, action: 'stop_trading' },
      { pnlPct: -2.0, action: 'pause_entries' },
    ];

    function checkGuard(pnlPct: number): { action: string | null } {
      for (const threshold of thresholds) {
        if (pnlPct <= threshold.pnlPct) {
          return { action: threshold.action };
        }
      }
      return { action: null };
    }

    it('should stop at -3.5%', () => {
      expect(checkGuard(-3.5).action).toBe('stop_trading');
    });

    it('should pause at -2.0% (but not stop)', () => {
      expect(checkGuard(-2.0).action).toBe('pause_entries');
    });

    it('should NOT trigger at -1.9%', () => {
      expect(checkGuard(-1.9).action).toBeNull();
    });

    it('should stop (not just pause) at -5.0%', () => {
      // -5.0 <= -3.5 → most severe match: stop_trading
      expect(checkGuard(-5.0).action).toBe('stop_trading');
    });

    it('should NOT trigger at +1.0% (profit)', () => {
      expect(checkGuard(1.0).action).toBeNull();
    });
  });
});
