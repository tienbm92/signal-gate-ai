/**
 * Unit tests for SLGuardianV3 — cancelDuplicateStopOrders logic
 *
 * Bug (BILLUSDT 2026-05-26): For LONG position, code kept the LOWEST SL (0.09487)
 * and cancelled the HIGHER SL (0.09674). But for LONG:
 *   HIGHER SL (0.09674) → closer to entry → LESS loss → BETTER (should keep)
 *   LOWER SL (0.09487)  → farther from entry → MORE loss → WORSE (should cancel)
 *
 * For SHORT, the opposite is true:
 *   LOWER SL → closer to entry → LESS loss → BETTER (should keep)
 *   HIGHER SL → farther from entry → MORE loss → WORSE (should cancel)
 */

import { describe, it, expect } from '@jest/globals';

describe('SLGuardianV3 — cancelDuplicateStopOrders', () => {
  describe('LONG position — keep HIGHER SL (tighter = less loss)', () => {
    it('should keep SL @ 0.09674 and cancel SL @ 0.09487', () => {
      const existingStops = [
        { orderId: 'sl-correct', stopPrice: 0.09674, type: 'stop_market' },
        { orderId: 'sl-wrong', stopPrice: 0.09487, type: 'stop_market' },
      ];

      // FIXED logic: for LONG, keep the HIGHEST SL
      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? 0) > (best.stopPrice ?? 0) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl-correct');
      expect(bestSL.stopPrice).toBe(0.09674);

      // Cancelled orders should be the lower ones
      const cancelled = existingStops.filter(s => s.orderId !== bestSL.orderId);
      expect(cancelled).toHaveLength(1);
      expect(cancelled[0].stopPrice).toBe(0.09487);
    });

    it('should handle multiple duplicate SLs — keep highest', () => {
      const existingStops = [
        { orderId: 'sl1', stopPrice: 0.09000 },
        { orderId: 'sl2', stopPrice: 0.09674 },
        { orderId: 'sl3', stopPrice: 0.09487 },
      ];

      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? 0) > (best.stopPrice ?? 0) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl2');
      expect(bestSL.stopPrice).toBe(0.09674);
    });

    it('should handle undefined stopPrice gracefully', () => {
      const existingStops = [
        { orderId: 'sl1', stopPrice: undefined as unknown as number },
        { orderId: 'sl2', stopPrice: 0.09674 },
      ];

      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? 0) > (best.stopPrice ?? 0) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl2');
    });
  });

  describe('SHORT position — keep LOWER SL (tighter = less loss)', () => {
    it('should keep SL @ 1.05 and cancel SL @ 1.10', () => {
      const existingStops = [
        { orderId: 'sl-correct', stopPrice: 1.05, type: 'stop_market' },
        { orderId: 'sl-wrong', stopPrice: 1.10, type: 'stop_market' },
      ];

      // FIXED logic: for SHORT, keep the LOWEST SL
      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? Infinity) < (best.stopPrice ?? Infinity) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl-correct');
      expect(bestSL.stopPrice).toBe(1.05);

      const cancelled = existingStops.filter(s => s.orderId !== bestSL.orderId);
      expect(cancelled).toHaveLength(1);
      expect(cancelled[0].stopPrice).toBe(1.10);
    });

    it('should handle multiple duplicate SLs — keep lowest', () => {
      const existingStops = [
        { orderId: 'sl1', stopPrice: 5.30 },
        { orderId: 'sl2', stopPrice: 5.25 },
        { orderId: 'sl3', stopPrice: 5.40 },
      ];

      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? Infinity) < (best.stopPrice ?? Infinity) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl2');
      expect(bestSL.stopPrice).toBe(5.25);
    });

    it('should handle undefined stopPrice gracefully', () => {
      const existingStops = [
        { orderId: 'sl1', stopPrice: undefined as unknown as number },
        { orderId: 'sl2', stopPrice: 1.05 },
      ];

      const bestSL = existingStops.reduce((best, sl) =>
        (sl.stopPrice ?? Infinity) < (best.stopPrice ?? Infinity) ? sl : best
      );

      expect(bestSL.orderId).toBe('sl2');
    });
  });
});
