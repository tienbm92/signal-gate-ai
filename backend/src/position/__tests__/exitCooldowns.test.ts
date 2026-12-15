/**
 * Unit tests for exitCooldowns.ts
 * 2026-08-04: DRAWDOWN_EXIT + RECOVERY_EMERGENCY_PNL → 120min cooldown
 */
import { setExitCooldown, isOnExitCooldown, clearAllCooldowns } from '../exitCooldowns';

describe('exitCooldowns — Emergency exit cooldown', () => {
  beforeEach(() => {
    clearAllCooldowns();
  });

  describe('setExitCooldown duration', () => {
    it('DRAWDOWN_EXIT → 120 min cooldown', () => {
      const expiry = setExitCooldown('BTCUSDT', 'DRAWDOWN_EXIT');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(119 * 60 * 1000);  // ~120 min
      expect(remaining).toBeLessThan(121 * 60 * 1000);
    });

    it('DRAWDOWN_EXIT with details → 120 min cooldown', () => {
      const expiry = setExitCooldown('ETHUSDT', 'DRAWDOWN_EXIT (SL/TP hit on exchange): PnL drawdown 10.11% from peak');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(119 * 60 * 1000);
    });

    it('RECOVERY_EMERGENCY_PNL → 120 min cooldown', () => {
      const expiry = setExitCooldown('SOLUSDT', 'RECOVERY_EMERGENCY_PNL');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(119 * 60 * 1000);
    });

    it('EMERGENCY_SL_GUARD → 120 min cooldown', () => {
      const expiry = setExitCooldown('BTCUSDT', 'EMERGENCY_SL_GUARD');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(119 * 60 * 1000);
    });

    it('STOP_LOSS → 60 min cooldown', () => {
      const expiry = setExitCooldown('BTCUSDT', 'STOP_LOSS');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(59 * 60 * 1000);
      expect(remaining).toBeLessThan(61 * 60 * 1000);
    });

    it('SCALE_OUT → 60 min default cooldown', () => {
      const expiry = setExitCooldown('BTCUSDT', 'SCALE_OUT');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(59 * 60 * 1000);
      expect(remaining).toBeLessThan(61 * 60 * 1000);
    });

    it('EARLY_EXIT → 60 min default cooldown', () => {
      const expiry = setExitCooldown('BTCUSDT', 'EARLY_EXIT: time_stop');
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(59 * 60 * 1000);
    });

    it('custom duration overrides reason-based', () => {
      const expiry = setExitCooldown('BTCUSDT', 'DRAWDOWN_EXIT', 30 * 60 * 1000); // 30 min
      const remaining = expiry.getTime() - Date.now();
      expect(remaining).toBeGreaterThan(29 * 60 * 1000);
      expect(remaining).toBeLessThan(31 * 60 * 1000);
    });
  });

  describe('isOnExitCooldown', () => {
    it('returns true when cooldown is active', () => {
      setExitCooldown('BTCUSDT', 'DRAWDOWN_EXIT');
      expect(isOnExitCooldown('BTCUSDT')).toBe(true);
    });

    it('returns false for non-cooldown symbol', () => {
      expect(isOnExitCooldown('UNKNOWN')).toBe(false);
    });

    it('normalizes exchange format symbols', () => {
      // setExitCooldown('BTC/USDT:USDT') → key='BTCUSDTUSDT' (all non-alphanum stripped)
      // isOnExitCooldown('BTCUSDTUSDT') → same key → match
      setExitCooldown('BTC/USDT:USDT', 'DRAWDOWN_EXIT');
      expect(isOnExitCooldown('BTCUSDTUSDT')).toBe(true);
    });
  });
});
