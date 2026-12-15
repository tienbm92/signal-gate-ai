import { PATTERN_DEFINITIONS } from '../patterns';
import { PatternId } from '../../learning/types';

describe('PATTERN_DEFINITIONS', () => {
  it('has 7 pattern definitions', () => {
    expect(PATTERN_DEFINITIONS).toHaveLength(7);
  });

  it('has all expected pattern IDs', () => {
    const ids = PATTERN_DEFINITIONS.map(p => p.id);
    expect(ids).toContain(PatternId.REGIME_MISMATCH);
    expect(ids).toContain(PatternId.QUICK_LOSS);
    expect(ids).toContain(PatternId.STRONG_ENTRY);
    expect(ids).toContain(PatternId.SL_PROXIMITY_FAIL);
    expect(ids).toContain(PatternId.COUNTER_TREND_WIN);
    expect(ids).toContain(PatternId.VOLUME_CONFIRM_WIN);
    expect(ids).toContain(PatternId.MFR_REJECT_WIN);
  });

  describe('REGIME_MISMATCH', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.REGIME_MISMATCH)!;

    it('detects LONG entry in high risk regime (mfrScore > 0.45)', () => {
      expect(pattern.detect({ pnlPct: -2, holdTimeMs: 60000, entryPrice: 100, mfrScore: 0.7, direction: 'LONG', volumeRatio: 1 })).toBe(true);
    });

    it('does not detect SHORT entry in high risk regime', () => {
      expect(pattern.detect({ pnlPct: -2, holdTimeMs: 60000, entryPrice: 100, mfrScore: 0.7, direction: 'SHORT', volumeRatio: 1 })).toBe(false);
    });

    it('does not detect when mfrScore is low', () => {
      expect(pattern.detect({ pnlPct: -2, holdTimeMs: 60000, entryPrice: 100, mfrScore: 0.3, direction: 'LONG', volumeRatio: 1 })).toBe(false);
    });
  });

  describe('QUICK_LOSS', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.QUICK_LOSS)!;

    it('detects when hold < 15min and pnl < 0', () => {
      expect(pattern.detect({ pnlPct: -1, holdTimeMs: 10 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(true);
    });

    it('does not detect when hold >= 15min', () => {
      expect(pattern.detect({ pnlPct: -1, holdTimeMs: 15 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(false);
    });

    it('does not detect when pnl >= 0', () => {
      expect(pattern.detect({ pnlPct: 0, holdTimeMs: 5 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(false);
    });
  });

  describe('STRONG_ENTRY', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.STRONG_ENTRY)!;

    it('detects when pnl > 2% within 30min', () => {
      expect(pattern.detect({ pnlPct: 3, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(true);
    });

    it('does not detect when pnl <= 2%', () => {
      expect(pattern.detect({ pnlPct: 1.5, holdTimeMs: 20 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(false);
    });

    it('does not detect when hold >= 30min', () => {
      expect(pattern.detect({ pnlPct: 3, holdTimeMs: 30 * 60 * 1000, entryPrice: 100, mfrScore: 0.3, volumeRatio: 1 })).toBe(false);
    });
  });

  describe('SL_PROXIMITY_FAIL', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.SL_PROXIMITY_FAIL)!;

    it('detects when SL hit within 0.5% of entry', () => {
      expect(pattern.detect({
        pnlPct: -0.4, holdTimeMs: 5 * 60 * 1000, entryPrice: 100,
        slPrice: 99.6, exitReason: 'STOP_LOSS', mfrScore: 0.3, volumeRatio: 1,
      })).toBe(true);
    });

    it('does not detect when SL is far from entry', () => {
      expect(pattern.detect({
        pnlPct: -2, holdTimeMs: 30 * 60 * 1000, entryPrice: 100,
        slPrice: 97, exitReason: 'STOP_LOSS', mfrScore: 0.3, volumeRatio: 1,
      })).toBe(false);
    });

    it('does not detect when exit reason is not STOP_LOSS', () => {
      expect(pattern.detect({
        pnlPct: -0.4, holdTimeMs: 5 * 60 * 1000, entryPrice: 100,
        slPrice: 99.6, exitReason: 'TIME_BASED', mfrScore: 0.3, volumeRatio: 1,
      })).toBe(false);
    });
  });

  describe('COUNTER_TREND_WIN', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.COUNTER_TREND_WIN)!;

    it('detects when direction != marketDirection and pnl > 0', () => {
      expect(pattern.detect({
        pnlPct: 2, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        direction: 'LONG', marketDirectionSign: 'BEARISH', mfrScore: 0.3, volumeRatio: 1,
      })).toBe(true);
    });

    it('does not detect when pnl <= 0', () => {
      expect(pattern.detect({
        pnlPct: -1, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        direction: 'LONG', marketDirectionSign: 'BEARISH', mfrScore: 0.3, volumeRatio: 1,
      })).toBe(false);
    });
  });

  describe('VOLUME_CONFIRM_WIN', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.VOLUME_CONFIRM_WIN)!;

    it('detects when volumeRatio > 2 and pnl > 0', () => {
      expect(pattern.detect({
        pnlPct: 1.5, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        mfrScore: 0.3, volumeRatio: 2.5,
      })).toBe(true);
    });

    it('does not detect when volumeRatio <= 2', () => {
      expect(pattern.detect({
        pnlPct: 1.5, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        mfrScore: 0.3, volumeRatio: 1.5,
      })).toBe(false);
    });
  });

  describe('MFR_REJECT_WIN', () => {
    const pattern = PATTERN_DEFINITIONS.find(p => p.id === PatternId.MFR_REJECT_WIN)!;

    it('detects when mfrScore > 0.65 and pnl < 0', () => {
      expect(pattern.detect({
        pnlPct: -3, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        mfrScore: 0.8, volumeRatio: 1,
      })).toBe(true);
    });

    it('does not detect when mfrScore <= 0.65', () => {
      expect(pattern.detect({
        pnlPct: -3, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        mfrScore: 0.5, volumeRatio: 1,
      })).toBe(false);
    });

    it('does not detect when pnl >= 0', () => {
      expect(pattern.detect({
        pnlPct: 1, holdTimeMs: 20 * 60 * 1000, entryPrice: 100,
        mfrScore: 0.8, volumeRatio: 1,
      })).toBe(false);
    });
  });
});
