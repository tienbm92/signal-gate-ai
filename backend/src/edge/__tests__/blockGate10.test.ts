import { calculateMinEdge, MIN_EDGE } from '../edgeCalculator';

/**
 * Task 3.1: Data-driven gate score adjustments
 * 
 * DB analysis results (30 days):
 *   Gate 10: 43.21% WR, 39.7% early exit → min_edge 0.30 (high bar, NOT block)
 *   Gate 9:  49.74% WR → standard threshold (best performer)
 *   Gate 8:  41.85% WR → min_edge 0.25 (moderate bar)
 *   Gate 7:  44.12% WR → standard threshold
 *   Gate 6:  38.71% WR → min_edge 0.25 (worst performer)
 *   Gate ≤5: limited data → min_edge 0.30
 */
describe('Task 3.1: Data-driven Gate Score Adjustments', () => {
  describe('Gate 10: high early exit rate → increased min_edge (not blocked)', () => {
    it('should return 0.30 for gate 10 in SIDEWAYS regime', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 10);
      expect(minEdge).toBe(0.30);
    });

    it('should apply regime adjustment on top of gate 10 bar', () => {
      const sidewaysGate10 = calculateMinEdge('SIDEWAYS', 10);
      const trendGate10 = calculateMinEdge('TREND', 10);
      const strongTrendGate10 = calculateMinEdge('STRONG_TREND', 10);

      // With floor logic:
      // SIDEWAYS base=0.20, gate 10 floor=0.30 → max(0.30, 0.20)=0.30
      expect(sidewaysGate10).toBe(0.30);
      // TREND base=0.25, gate 10 floor=0.30 → max(0.30, 0.25)=0.30
      expect(trendGate10).toBe(0.30);
      // STRONG_TREND base=0.30, gate 10 floor=0.30 → max(0.30, 0.30)=0.30
      expect(strongTrendGate10).toBe(0.30);
    });

    it('should NOT return Infinity for gate 10 (not blocked)', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 10);
      expect(isFinite(minEdge)).toBe(true);
    });
  });

  describe('Gate 9: best performer → standard threshold', () => {
    it('should use standard MIN_EDGE for gate 9 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 9);
      expect(minEdge).toBe(MIN_EDGE); // 0.20
    });

    it('should preserve regime thresholds for gate 9', () => {
      expect(calculateMinEdge('TREND', 9)).toBe(0.25);
      expect(calculateMinEdge('STRONG_TREND', 9)).toBe(0.30);
    });
  });

  describe('Gate 8: poor performance (41.85% WR) → moderate bar', () => {
    it('should return 0.25 for gate 8 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 8);
      expect(minEdge).toBe(0.25);
    });

    it('should apply regime adjustment on top of gate 8 bar', () => {
      const trendGate8 = calculateMinEdge('TREND', 8);
      // With floor logic:
      // TREND base=0.25, gate 8 floor=0.25 → max(0.25, 0.25)=0.25
      expect(trendGate8).toBe(0.25);
    });
  });

  describe('Gate 7: good performer → standard threshold', () => {
    it('should use standard MIN_EDGE for gate 7 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 7);
      expect(minEdge).toBe(MIN_EDGE); // 0.20
    });
  });

  describe('Gate 6: worst performer (38.71% WR) → moderate bar', () => {
    it('should return 0.25 for gate 6 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 6);
      expect(minEdge).toBe(0.25);
    });
  });

  describe('Gate ≤5: limited data → high bar', () => {
    it('should return 0.30 for gate 5 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 5);
      expect(minEdge).toBe(0.30);
    });

    it('should return 0.30 for gate 0 in SIDEWAYS', () => {
      const minEdge = calculateMinEdge('SIDEWAYS', 0);
      expect(minEdge).toBe(0.30);
    });
  });

  describe('Comparison: gate 10 should NOT be blocked', () => {
    it('gate 10 should have higher min_edge than gate 9 but still finite', () => {
      const gate9 = calculateMinEdge('SIDEWAYS', 9);
      const gate10 = calculateMinEdge('SIDEWAYS', 10);

      expect(gate10).toBeGreaterThan(gate9);
      expect(isFinite(gate10)).toBe(true);
    });

    it('gate 10 should have same bar as gate ≤5 (both need high bar)', () => {
      const gate5 = calculateMinEdge('SIDEWAYS', 5);
      const gate10 = calculateMinEdge('SIDEWAYS', 10);
      expect(gate10).toBe(gate5); // Both 0.30
    });
  });
});
