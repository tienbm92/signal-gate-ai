import { calculateMinEdge, MIN_EDGE } from '../edgeCalculator';

describe('Task 2.2: Min Edge for Low Gate Scores', () => {
  describe('calculateMinEdge with gate score consideration', () => {
    it('should increase min_edge for gate score 6 (win rate 14%)', () => {
      // Gate 6 has only 14% win rate - need higher bar
      const minEdge = calculateMinEdge('SIDEWAYS', 6);
      
      // Should be higher than default 0.20
      expect(minEdge).toBeGreaterThan(0.20);
      expect(minEdge).toBeGreaterThanOrEqual(0.25); // At least 25%
    });

    it('should increase min_edge for gate score 5', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 5);
      
      // Gate 5 should also have higher requirement
      expect(minEdge).toBeGreaterThan(0.20);
      expect(minEdge).toBeGreaterThanOrEqual(0.25);
    });

    it('should use normal min_edge for gate score 7 and above (except gate 8)', () => {
      const minEdge7 = calculateMinEdge('SIDEWAYS', 7);
      const minEdge8 = calculateMinEdge('SIDEWAYS', 8);
      const minEdge9 = calculateMinEdge('SIDEWAYS', 9);
      
      expect(minEdge7).toBe(MIN_EDGE);
      expect(minEdge8).toBe(0.25); // Gate 8 has 41.85% win rate, needs higher bar
      expect(minEdge9).toBe(MIN_EDGE);
    });

    it('should handle undefined gate score (backward compatibility)', () => {
      // When gate score is not provided, use standard min_edge
      const minEdge = calculateMinEdge('SIDEWAYS');
      expect(minEdge).toBe(MIN_EDGE);
    });

    it('should apply regime-based adjustments on top of gate-based adjustments', () => {
      // TREND regime normally requires 0.25
      // Gate 8 now requires 0.25 (data analysis)
      // Gate 6 should require 0.25 as well
      const minEdgeTrendGate8 = calculateMinEdge('TREND', 8);
      const minEdgeTrendGate6 = calculateMinEdge('TREND', 6);
      
      // Both should be at least 0.25
      expect(minEdgeTrendGate8).toBe(0.25);
      expect(minEdgeTrendGate6).toBe(0.25);
    });

    it('should apply STRONG_TREND adjustments correctly', () => {
      // STRONG_TREND baseline is 0.30
      // With floor logic: Math.max(0.25, 0.30) = 0.30 (regime already meets requirement)
      const minEdgeStrongTrendGate8 = calculateMinEdge('STRONG_TREND', 8);
      const minEdgeStrongTrendGate6 = calculateMinEdge('STRONG_TREND', 6);
      
      expect(minEdgeStrongTrendGate8).toBe(0.30);
      expect(minEdgeStrongTrendGate6).toBe(0.30);
    });

    it('should handle edge case: gate score 0', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 0);
      expect(minEdge).toBeGreaterThan(0.20);
    });

    it('should handle edge case: gate score 10 (data analysis result)', () => {
      // Gate 10 có early exit rate cao (39.7%), cần min_edge cao hơn
      const minEdge = calculateMinEdge('SIDEWAYS', 10);
      expect(minEdge).toBeCloseTo(0.30, 1); // Cao hơn MIN_EDGE, dùng toBeCloseTo vì floating point
    });
  });

  describe('Gate score thresholds', () => {
    it('should have clear threshold at gate 7', () => {
      const minEdge6 = calculateMinEdge('SIDEWAYS', 6);
      const minEdge7 = calculateMinEdge('SIDEWAYS', 7);
      
      // Clear difference at threshold
      expect(minEdge6).toBeGreaterThan(minEdge7);
      expect(minEdge7).toBe(MIN_EDGE);
    });

    it('should increase min_edge progressively for lower gate scores', () => {
      const minEdge6 = calculateMinEdge('SIDEWAYS', 6);
      const minEdge5 = calculateMinEdge('SIDEWAYS', 5);
      const minEdge4 = calculateMinEdge('SIDEWAYS', 4);
      
      // Progressive increase
      expect(minEdge5).toBeGreaterThanOrEqual(minEdge6);
      expect(minEdge4).toBeGreaterThanOrEqual(minEdge5);
    });
  });
});
