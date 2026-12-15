/**
 * leadAnalyst.ts — Unit Tests (100% coverage)
 *
 * Pure function: evaluateLeadAnalyst — no side effects, no DB, no exchange.
 */

import { evaluateLeadAnalyst, type LeadAnalystInput } from '../leadAnalyst';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function makeInput(overrides: Partial<LeadAnalystInput> & { confidence?: 'HIGH' | 'MEDIUM' | 'LOW' | null } = {}): LeadAnalystInput {
  return {
    direction: overrides.direction ?? 'LONG',
    confidence: ('confidence' in overrides) ? overrides.confidence! : 'HIGH',
    symbol: overrides.symbol ?? 'BTCUSDT',
    marketContext: overrides.marketContext ?? { btcTrend: 'BULLISH', fearGreed: 50 },
    learningCtx: overrides.learningCtx ?? { symbolWinRate: 0.5, totalTrades: 10 },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Normal cases
// ═══════════════════════════════════════════════════════════════════════════

describe('evaluateLeadAnalyst', () => {
  describe('normal cases', () => {
    it('should follow direction for HIGH confidence', () => {
      const result = evaluateLeadAnalyst(makeInput({ direction: 'LONG', confidence: 'HIGH' }));
      expect(result.decision).toBe('LONG');
      expect(result.reason).toContain('HIGH');
    });

    it('should follow direction for MEDIUM confidence', () => {
      // SHORT in BULLISH is counter-trend → need non-counter-trend market
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'SHORT',
        confidence: 'MEDIUM',
        marketContext: { btcTrend: 'NEUTRAL', fearGreed: 50 },
      }));
      expect(result.decision).toBe('SHORT');
      expect(result.reason).toContain('MEDIUM');
    });

    it('should SKIP for LOW confidence', () => {
      const result = evaluateLeadAnalyst(makeInput({ confidence: 'LOW' }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('LOW');
    });

    it('should SKIP for null confidence (falls through to default)', () => {
      // null !== HIGH && null !== MEDIUM → falls through to SKIP
      const result = evaluateLeadAnalyst(makeInput({
        confidence: null as any,
        direction: 'LONG',
        marketContext: { btcTrend: 'NEUTRAL', fearGreed: 50 },
      }));
      expect(result.decision).toBe('SKIP');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Counter-trend
  // ═══════════════════════════════════════════════════════════════════════════

  describe('counter-trend', () => {
    it('should SKIP LONG in BEARISH market with LOW confidence', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'LOW',
        marketContext: { btcTrend: 'BEARISH', fearGreed: 50 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Counter-trend');
    });

    it('should SKIP SHORT in BULLISH market with MEDIUM confidence', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'SHORT',
        confidence: 'MEDIUM',
        marketContext: { btcTrend: 'BULLISH', fearGreed: 50 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Counter-trend');
    });

    it('should allow LONG in BEARISH market with HIGH confidence (normal F&G)', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'HIGH',
        marketContext: { btcTrend: 'BEARISH', fearGreed: 50 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should SKIP LONG in BEARISH market with HIGH confidence but Extreme Fear', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'HIGH',
        marketContext: { btcTrend: 'BEARISH', fearGreed: 20 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Extreme Fear');
    });

    it('should SKIP SHORT in BULLISH market with HIGH confidence but Extreme Fear', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'SHORT',
        confidence: 'HIGH',
        marketContext: { btcTrend: 'BULLISH', fearGreed: 10 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Extreme Fear');
    });

    it('should allow counter-trend HIGH when F&G >= 25', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'HIGH',
        marketContext: { btcTrend: 'BEARISH', fearGreed: 25 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should not flag as counter-trend in NEUTRAL market', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'MEDIUM',
        marketContext: { btcTrend: 'NEUTRAL', fearGreed: 50 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should not flag as counter-trend in SIDEWAYS market', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'SHORT',
        confidence: 'MEDIUM',
        marketContext: { btcTrend: 'SIDEWAYS', fearGreed: 50 },
      }));
      expect(result.decision).toBe('SHORT');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Learning check
  // ═══════════════════════════════════════════════════════════════════════════

  describe('learning check', () => {
    it('should SKIP when win rate < 25% with >= 3 trades and not HIGH', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'MEDIUM',
        learningCtx: { symbolWinRate: 0.2, totalTrades: 5 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Win rate');
    });

    it('should allow when win rate < 25% but confidence is HIGH', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'HIGH',
        learningCtx: { symbolWinRate: 0.2, totalTrades: 5 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should allow when win rate < 25% but < 3 trades (insufficient data)', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'MEDIUM',
        learningCtx: { symbolWinRate: 0.1, totalTrades: 2 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should allow when win rate >= 25%', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'MEDIUM',
        learningCtx: { symbolWinRate: 0.25, totalTrades: 10 },
      }));
      expect(result.decision).toBe('LONG');
    });

    it('should allow when win rate is high (75%)', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'LOW',
        learningCtx: { symbolWinRate: 0.75, totalTrades: 20 },
      }));
      // LOW confidence still skips regardless of win rate
      expect(result.decision).toBe('SKIP');
    });

    it('should handle 0 trades (no learning data)', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'MEDIUM',
        learningCtx: { symbolWinRate: 0, totalTrades: 0 },
      }));
      expect(result.decision).toBe('LONG');
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // Edge cases
  // ═══════════════════════════════════════════════════════════════════════════

  describe('edge cases', () => {
    it('should include symbol in reason', () => {
      const result = evaluateLeadAnalyst(makeInput({ symbol: 'ETHUSDT', confidence: 'LOW' }));
      expect(result.reason).toContain('ETHUSDT');
    });

    it('should handle SHORT direction correctly', () => {
      const result = evaluateLeadAnalyst(makeInput({ direction: 'SHORT', confidence: 'HIGH' }));
      expect(result.decision).toBe('SHORT');
    });

    it('should handle Extreme Fear exactly at boundary 24', () => {
      const result = evaluateLeadAnalyst(makeInput({
        direction: 'LONG',
        confidence: 'HIGH',
        marketContext: { btcTrend: 'BEARISH', fearGreed: 24 },
      }));
      expect(result.decision).toBe('SKIP');
      expect(result.reason).toContain('Extreme Fear');
    });

    it('should handle win rate exactly at boundary 0.25 with >= 3 trades', () => {
      const result = evaluateLeadAnalyst(makeInput({
        confidence: 'MEDIUM',
        learningCtx: { symbolWinRate: 0.25, totalTrades: 3 },
      }));
      // 0.25 is NOT < 0.25 → should pass
      expect(result.decision).toBe('LONG');
    });
  });
});