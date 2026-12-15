/**
 * Unit tests for Position Score Re-Evaluator (G4)
 */

import { rescorePosition } from '../positionScoreReEvaluator';

describe('rescorePosition', () => {
  const baseInput = {
    gateScoreAtEntry: 7,
    currentPnlPct: 0.5,
    peakPnlPct: 2.0,
    timeInMin: 30,
    atrPct: 2.0,
    btcTrend: 'NEUTRAL',
    direction: 'LONG',
  };

  describe('no change', () => {
    it('stable position → no adjustment', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: 1.8,
        peakPnlPct: 2.0,
      });
      expect(Math.abs(result.adjustment)).toBeLessThan(2);
      expect(result.shouldOverride).toBe(false);
    });
  });

  describe('PnL decay', () => {
    it('>50% decay from peak → -2 adjustment', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: 0.5,
        peakPnlPct: 3.0,
      });
      expect(result.adjustment).toBe(-2);
      expect(result.shouldOverride).toBe(true);
    });
    it('25-50% decay → -1 adjustment', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: 1.5,
        peakPnlPct: 2.0,
      });
      expect(result.adjustment).toBe(-1);
    });
    it('near peak → +1 adjustment', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: 1.9,
        peakPnlPct: 2.0,
      });
      expect(result.adjustment).toBe(1);
    });
    it('deep loss no peak → -2 adjustment', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: -5.0,
        peakPnlPct: 0,
      });
      expect(result.adjustment).toBe(-2);
    });
  });

  describe('BTC trend alignment', () => {
    it('LONG + BULLISH → +1', () => {
      const result = rescorePosition({
        ...baseInput,
        btcTrend: 'BULLISH',
        currentPnlPct: 1.9,
        peakPnlPct: 2.0,
      });
      expect(result.reason.some(r => r.includes('BULLISH'))).toBe(true);
    });
    it('LONG + BEARISH → -2', () => {
      const result = rescorePosition({
        ...baseInput,
        btcTrend: 'BEARISH',
        currentPnlPct: 1.9,
        peakPnlPct: 2.0,
      });
      expect(result.adjustment).toBeLessThanOrEqual(-1);
      expect(result.reason.some(r => r.includes('BEARISH'))).toBe(true);
    });
    it('SHORT + BEARISH → +1', () => {
      const result = rescorePosition({
        ...baseInput,
        direction: 'SHORT',
        btcTrend: 'BEARISH',
        currentPnlPct: 1.9,
        peakPnlPct: 2.0,
      });
      expect(result.reason.some(r => r.includes('BEARISH'))).toBe(true);
    });
  });

  describe('volatility', () => {
    it('high ATR >5% → -1.5', () => {
      const result = rescorePosition({
        ...baseInput,
        atrPct: 6.0,
        currentPnlPct: 1.9,
        peakPnlPct: 2.0,
      });
      expect(result.adjustment).toBeLessThan(0);
    });
  });

  describe('time decay', () => {
    it('120min+ with <1% PnL → -1', () => {
      const result = rescorePosition({
        ...baseInput,
        timeInMin: 130,
        currentPnlPct: 0.5,
        peakPnlPct: 2.0,
      });
      expect(result.reason.some(r => r.includes('Aging'))).toBe(true);
    });
  });

  describe('clamping', () => {
    it('adjustment capped at ±3', () => {
      const result = rescorePosition({
        ...baseInput,
        currentPnlPct: -10,
        peakPnlPct: 0,
        btcTrend: 'BEARISH',
        atrPct: 8,
        timeInMin: 200,
      });
      expect(result.adjustment).toBeGreaterThanOrEqual(-3);
      expect(result.rescoredScore).toBeGreaterThanOrEqual(0);
      expect(result.rescoredScore).toBeLessThanOrEqual(10);
    });
  });
});
