/**
 * Breakeven Phase 3 - Lower thresholds test
 * 
 * Verify: PnL threshold giảm từ 2.0% → 1.0% (no score), 1.5% → 0.8% (score >= 75)
 * Goal: Lock profit sớm hơn, giảm EMERGENCY_SL_GUARD (chiếm 53% tổng lỗ hôm nay)
 */

import { calculateBreakeven } from '../breakeven';

describe('Breakeven Phase 3 - Lower thresholds', () => {
  describe('No gate score', () => {
    it('should trigger at 1.0% PnL (was 2.0%)', () => {
      const result = calculateBreakeven({
        pnlPct: 1.0,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 0.9% PnL', () => {
      const result = calculateBreakeven({
        pnlPct: 0.9,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(false);
    });

    it('should trigger at 5 minutes (was 10)', () => {
      const result = calculateBreakeven({
        pnlPct: 1.0,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 4 minutes', () => {
      const result = calculateBreakeven({
        pnlPct: 1.0,
        timeInPositionMin: 4,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('Gate score >= 75', () => {
    it('should trigger at 0.8% PnL (was 1.5%)', () => {
      const result = calculateBreakeven({
        pnlPct: 0.8,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 80,
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 0.7% PnL', () => {
      const result = calculateBreakeven({
        pnlPct: 0.7,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 80,
      });
      
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('Gate score 60-74', () => {
    it('should trigger at 1.0% PnL (was 1.5%)', () => {
      const result = calculateBreakeven({
        pnlPct: 1.0,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 65,
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 0.9% PnL', () => {
      const result = calculateBreakeven({
        pnlPct: 0.9,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 65,
      });
      
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('Gate score 40-59', () => {
    it('should trigger at 1.2% PnL (was 2.0%)', () => {
      const result = calculateBreakeven({
        pnlPct: 1.2,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 50,
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 1.1% PnL', () => {
      const result = calculateBreakeven({
        pnlPct: 1.1,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 50,
      });
      
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('Gate score < 40', () => {
    it('should trigger at 1.5% PnL (was 2.0%)', () => {
      const result = calculateBreakeven({
        pnlPct: 1.5,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 30,
      });
      
      expect(result.shouldMove).toBe(true);
    });

    it('should NOT trigger at 1.4% PnL', () => {
      const result = calculateBreakeven({
        pnlPct: 1.4,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
        gateScore: 30,
      });
      
      expect(result.shouldMove).toBe(false);
    });
  });

  describe('SHORT positions', () => {
    it('should trigger at 1.0% PnL for SHORT', () => {
      const result = calculateBreakeven({
        pnlPct: 1.0,
        timeInPositionMin: 5,
        entryPrice: 100,
        currentSl: 105,
        feePct: 0.1,
        side: 'SHORT',
      });
      
      expect(result.shouldMove).toBe(true);
      expect(result.newSl).toBe(100 * (1 + 0.1 / 100));
    });
  });

  describe('Edge cases', () => {
    it('should NOT move if current SL already better than breakeven', () => {
      const result = calculateBreakeven({
        pnlPct: 2.0,
        timeInPositionMin: 10,
        entryPrice: 100,
        currentSl: 99.95, // Already at breakeven or better
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(false);
    });

    it('should calculate correct breakeven SL with fee buffer', () => {
      const result = calculateBreakeven({
        pnlPct: 2.0,
        timeInPositionMin: 10,
        entryPrice: 100,
        currentSl: 95,
        feePct: 0.1,
        side: 'LONG',
      });
      
      expect(result.shouldMove).toBe(true);
      expect(result.newSl).toBe(100 * (1 - 0.1 / 100)); // 99.9
    });
  });
});
