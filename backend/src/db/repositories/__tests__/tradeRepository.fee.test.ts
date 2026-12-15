/**
 * TradeRepository Fee & netPnlUsdt Tests
 *
 * Tests for calculateNetPnlUsdt and deriveNetPnlUsdt helper functions.
 * These are pure functions — no mocking needed.
 */

import { calculateNetPnlUsdt } from '../tradeRepository';

describe('TradeRepository netPnlUsdt Calculation', () => {
  describe('calculateNetPnlUsdt', () => {
    it('should calculate netPnlUsdt = pnlUsdt - entryFee - exitFee - abs(funding)', () => {
      // Given: pnlUsdt = 1.50, entryFee = 0.01, exitFee = 0.02, funding = 0.005
      const netPnl = calculateNetPnlUsdt(1.50, 0.01, 0.02, 0.005);
      // Then: 1.50 - 0.01 - 0.02 - 0.005 = 1.465
      expect(netPnl).toBeCloseTo(1.465, 10);
    });

    it('should return pnlUsdt when no fees', () => {
      const netPnl = calculateNetPnlUsdt(0.50, 0, 0, 0);
      expect(netPnl).toBe(0.50);
    });

    it('should handle negative funding (credit)', () => {
      // Given: funding is negative (you receive funding)
      const netPnl = calculateNetPnlUsdt(1.00, 0.01, 0.01, -0.005);
      // Then: 1.00 - 0.01 - 0.01 - abs(-0.005) = 1.00 - 0.01 - 0.01 - 0.005 = 0.975
      expect(netPnl).toBeCloseTo(0.975, 10);
    });

    it('should handle zero pnl with fees (net is negative)', () => {
      const netPnl = calculateNetPnlUsdt(0, 0.01, 0.01, 0);
      expect(netPnl).toBeCloseTo(-0.02, 10);
    });

    it('should handle loss with fees (more negative)', () => {
      const netPnl = calculateNetPnlUsdt(-0.50, 0.01, 0.01, 0.005);
      // -0.50 - 0.01 - 0.01 - 0.005 = -0.525
      expect(netPnl).toBeCloseTo(-0.525, 10);
    });

    it('should handle all zero values', () => {
      const netPnl = calculateNetPnlUsdt(0, 0, 0, 0);
      expect(netPnl).toBe(0);
    });
  });
});
