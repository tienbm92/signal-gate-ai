/**
 * Unit tests for gate scoring pure functions.
 *
 * Tests 100% logic coverage for:
 *   - detectSignalType() — 10 branches
 *   - calculateGateScoreWithBreakdown() — 35+ branches
 *
 * Run: npx jest --testPathPatterns='gateScoring' --no-coverage
 * Coverage: npx jest --testPathPatterns='gateScoring' --coverage
 */

import {
  detectSignalType,
  calculateGateScoreWithBreakdown,
} from '../gateScoring';
import type { MarketBrief } from '../gateScoring';

// ─── Helpers ───────────────────────────────────────────────────────────────

function brief(overrides: Partial<MarketBrief> = {}): MarketBrief {
  return {
    indicators: {
      rsi: 44,      // default: OVERSOLD (RSI < 45) → no NONE penalty, 0 RSI points
      adx: 20,
      volumeRatio: 1.0,
      ...overrides.indicators,
    },
    triggersMatched: [],
    ...overrides,
  };
}

// ===========================================================================
// detectSignalType
// ===========================================================================

describe('detectSignalType', () => {
  // ── Default / undefined ────────────────────────────────────────────

  it('trả về NONE khi không có indicators (default RSI=50, vol=1)', () => {
    expect(detectSignalType({})).toBe('NONE');
  });

  it('trả về NONE khi RSI trong range 45-60 và volume bình thường (1.0)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 50, volumeRatio: 1.0 } }))).toBe('NONE');
  });

  // ── OVERSOLD ────────────────────────────────────────────────────────

  it('trả về OVERSOLD khi RSI < 45', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 30, volumeRatio: 1.0 } }))).toBe('OVERSOLD');
  });

  it('trả về OVERSOLD khi RSI = 44.9 (sát boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 44.9, volumeRatio: 1.0 } }))).toBe('OVERSOLD');
  });

  it('KHÔNG trả về OVERSOLD khi RSI = 45 (boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 45, volumeRatio: 1.0 } }))).not.toBe('OVERSOLD');
  });

  it('trả về OVERSOLD khi RSI cực thấp (0)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 0, volumeRatio: 1.0 } }))).toBe('OVERSOLD');
  });

  // ── OVERBOUGHT ──────────────────────────────────────────────────────

  it('trả về OVERBOUGHT khi RSI > 60', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 70, volumeRatio: 1.0 } }))).toBe('OVERBOUGHT');
  });

  it('trả về OVERBOUGHT khi RSI = 60.1 (sát boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 60.1, volumeRatio: 1.0 } }))).toBe('OVERBOUGHT');
  });

  it('KHÔNG trả về OVERBOUGHT khi RSI = 60 (boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 60, volumeRatio: 1.0 } }))).not.toBe('OVERBOUGHT');
  });

  it('trả về OVERBOUGHT khi RSI cực cao (100)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 100, volumeRatio: 1.0 } }))).toBe('OVERBOUGHT');
  });

  // ── VOLUME_SPIKE ────────────────────────────────────────────────────

  it('trả về VOLUME_SPIKE khi RSI 45-60 và volume > 1.8', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 50, volumeRatio: 2.5 } }))).toBe('VOLUME_SPIKE');
  });

  it('trả về VOLUME_SPIKE khi volume = 1.81 (sát boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 50, volumeRatio: 1.81 } }))).toBe('VOLUME_SPIKE');
  });

  it('KHÔNG trả về VOLUME_SPIKE khi volume = 1.8 (boundary)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 50, volumeRatio: 1.8 } }))).not.toBe('VOLUME_SPIKE');
  });

  it('trả về VOLUME_SPIKE khi volume cực lớn (10x)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 55, volumeRatio: 10 } }))).toBe('VOLUME_SPIKE');
  });

  // ── Priority: OVERBOUGHT > VOLUME_SPIKE ─────────────────────────────

  it('OVERBOUGHT chiếm ưu tiên hơn VOLUME_SPIKE (RSI > 60 + vol cao)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 65, volumeRatio: 3.0 } }))).toBe('OVERBOUGHT');
  });

  it('OVERSOLD chiếm ưu tiên hơn VOLUME_SPIKE (RSI < 45 + vol cao)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 30, volumeRatio: 3.0 } }))).toBe('OVERSOLD');
  });

  // ── NONE ────────────────────────────────────────────────────────────

  it('trả về NONE khi RSI = 50 và volume = 1.0 (perfect neutral)', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 50, volumeRatio: 1.0 } }))).toBe('NONE');
  });

  it('trả về NONE khi RSI = 55 và volume = 1.5', () => {
    expect(detectSignalType(brief({ indicators: { rsi: 55, volumeRatio: 1.5 } }))).toBe('NONE');
  });
});

// ===========================================================================
// calculateGateScoreWithBreakdown
// ===========================================================================

describe('calculateGateScoreWithBreakdown', () => {
  // ── Default / zero score ────────────────────────────────────────────

  it('trả về score=-3 khi tất cả indicator ở mức trung tính (NONE signal penalty)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 50, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS',
      50,
    );
    // RSI 50 = neutral → NONE signal → -3 penalty, no other evidence → score = -3
    expect(result.score).toBe(-3);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'penalty_no_signal', rawValue: 0, score: 0, points: -3 },
    );
  });

  it('trả về score=-3 khi không có indicators (all defaults, NONE signal)', () => {
    const result = calculateGateScoreWithBreakdown({}, 'SIDEWAYS', 50);
    expect(result.score).toBe(-3);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'penalty_no_signal', rawValue: 0, score: 0, points: -3 },
    );
  });

  // ── RSI — Extreme ───────────────────────────────────────────────────

  it('RSI < 30 → 3 điểm (extreme oversold)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 25, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(3);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'rsi', rawValue: 25, score: 10, points: 3 });
  });

  it('RSI > 70 → 3 điểm (extreme overbought)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 80, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(3);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'rsi', rawValue: 80, score: 10, points: 3 });
  });

  it('RSI = 29.9 (sát boundary extreme) → 3 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 29.9, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(3);
  });

  it('RSI = 70.1 (sát boundary extreme) → 3 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 70.1, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(3);
  });

  // ── RSI — Near extreme ──────────────────────────────────────────────

  it('RSI 30-40 → 2 điểm (near oversold)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 35, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'rsi', rawValue: 35, score: 6, points: 2 });
  });

  it('RSI 60-70 → 2 điểm (near overbought)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 65, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'rsi', rawValue: 65, score: 6, points: 2 });
  });

  it('RSI = 30 (boundary) → 2 điểm (near, not extreme)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 30, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.evidenceBreakdown[0].points).toBe(2);
  });

  it('RSI = 70 (boundary) → 2 điểm (near extreme, không phải >70)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 70, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.evidenceBreakdown[0].points).toBe(2);
  });

  it('RSI = 40 → 0 điểm (không near extreme)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 40, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  it('RSI = 60 → NONE signal penalty (60 not > 60, not < 45)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 60, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    // RSI 60 = not OVERBOUGHT (threshold is > 60), not OVERSOLD → NONE → -3 penalty
    expect(result.score).toBe(-3);
  });

  // ── ADX ─────────────────────────────────────────────────────────────

  it('ADX > 40 → 2 điểm (strong trend)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 45, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'adx', rawValue: 45, score: 10, points: 2 });
  });

  it('ADX = 40.1 (sát boundary) → 2 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 40.1, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.evidenceBreakdown[0].points).toBe(2);
  });

  it('ADX 25-40 → 1 điểm (moderate trend)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 30, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'adx', rawValue: 30, score: 6, points: 1 });
  });

  it('ADX = 25 (boundary) → NONE penalty (RSI 50 neutral)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 50, adx: 25, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    // ADX 25 = boundary (not > 25, so 0 ADX pts) + NONE penalty → -3
    expect(result.score).toBe(-3);
  });

  it('ADX = 40 (boundary) → 1 điểm (moderate, not strong)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 40, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.evidenceBreakdown[0].points).toBe(1);
  });

  it('ADX = 0 → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 0, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  // ── Volume (capped at 1pt) ──────────────────────────────────────────

  it('Volume > 2.0 → 1 điểm (capped — was 2pt)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 3.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'volume', rawValue: 3.0, score: 10, points: 1 });
  });

  it('Volume = 2.01 (sát boundary) → 1 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 2.01 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(1);
  });

  it('Volume 1.5-2.0 → 1 điểm (capped)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.8 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'volume', rawValue: 1.8, score: 6, points: 1 });
  });

  it('Volume = 1.5 (boundary) → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.5 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  it('Volume = 2.0 (boundary) → 1 điểm (moderate, capped)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 2.0 } }),
      'SIDEWAYS', 50,
    );
    // volumeRatio > 2.0 is false, > 1.5 is true → moderate = 1pt
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown[0].score).toBe(6);
  });

  it('Volume = 1.0 → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  // ── Triggers ────────────────────────────────────────────────────────

  it('Triggers = 0 → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: [] }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  it('Triggers = 1 → 2 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: ['sr'] }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown).toContainEqual({
      type: 'triggers', rawValue: 1, score: 2.5, points: 2,
    });
  });

  it('Triggers = 2 → 4 điểm (capped)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: ['sr', 'rsi'] }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(4);
  });

  it('Triggers = 3 → 4 điểm (capped at max)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: ['sr', 'rsi', 'volume'] }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(4);
  });

  it('Triggers = 5 → vẫn 4 điểm (cap không vượt quá)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: ['a', 'b', 'c', 'd', 'e'] }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(4);
  });

  it('Triggers undefined → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 }, triggersMatched: undefined }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  // ── BTC trend bonus ─────────────────────────────────────────────────

  it('BTC trend BULLISH → +1 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'BULLISH', 50,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'btc_trend', rawValue: 1, score: 6, points: 1 });
  });

  it('BTC trend BEARISH → +1 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'BEARISH', 50,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'btc_trend', rawValue: -1, score: 6, points: 1 });
  });

  it('BTC trend SIDEWAYS → +0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  it('BTC trend khác (unknown) → +0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'NEUTRAL', 50,
    );
    expect(result.score).toBe(0);
  });

  // ── Fear & Greed ────────────────────────────────────────────────────

  it('Fear & Greed < 25 (extreme fear) → +1 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 10,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'fear_greed', rawValue: 10, score: 8, points: 1 });
  });

  it('Fear & Greed > 75 (extreme greed) → +1 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 85,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual({ type: 'fear_greed', rawValue: 85, score: 8, points: 1 });
  });

  it('Fear & Greed = 25 (boundary) → +0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 25,
    );
    expect(result.score).toBe(0);
  });

  it('Fear & Greed = 75 (boundary) → +0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 75,
    );
    expect(result.score).toBe(0);
  });

  it('Fear & Greed = 50 (neutral) → +0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });

  it('Fear & Greed = 0 → +1 điểm (extreme fear)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 0,
    );
    expect(result.score).toBe(1);
  });

  it('Fear & Greed = 100 → +1 điểm (extreme greed)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 100,
    );
    expect(result.score).toBe(1);
  });

  // ── Score cap ───────────────────────────────────────────────────────

  it('Score được cap ở 10 (không vượt quá)', () => {
    // RSI extreme=3 + ADX strong=2 + volume=1 + triggers max=4 + BTC=1 + FG=1 = 12 → cap 10
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 25, adx: 50, volumeRatio: 3.0 },
        triggersMatched: ['a', 'b', 'c', 'd'],
      }),
      'BULLISH', 20,
    );
    expect(result.score).toBe(10); // capped
  });

  it('Score = 10 chính xác → không bị cap thừa', () => {
    // RSI extreme=3 + ADX strong=2 + volume=1 + triggers=2 + BTC=1 + FG=1 = 10
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 25, adx: 50, volumeRatio: 3.0 },
        triggersMatched: ['a'],
      }),
      'BULLISH', 20,
    );
    expect(result.score).toBe(10);
  });

  // ── Combined evidence ───────────────────────────────────────────────

  it('Kết hợp RSI + ADX + triggers → tổng score chính xác', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 35, adx: 50, volumeRatio: 1.0 },
        triggersMatched: ['sr', 'rsi'],
      }),
      'SIDEWAYS', 50,
    );
    // RSI near=2 + ADX strong=2 + triggers=4 = 8
    expect(result.score).toBe(8);
  });

  it('Evidence breakdown chứa đúng số lượng entries', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 25, adx: 50, volumeRatio: 2.5 },
        triggersMatched: ['sr', 'rsi'],
      }),
      'BULLISH', 20,
    );
    // rsi + adx + volume + triggers + btc_trend + fear_greed = 6 evidence items
    expect(result.evidenceBreakdown).toHaveLength(6);
  });

  // ── Edge cases ──────────────────────────────────────────────────────

  it('RSI âm → xử lý như RSI bình thường (dưới 30 = extreme)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: -5, adx: 20, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(3);
  });

  it('ADX > 100 (bất thường) → strong trend', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 120, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(2);
  });

  it('Volume = 0 → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 20, volumeRatio: 0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.score).toBe(0);
  });
});

// ===========================================================================
// SIDEWAYS Evidence (Option B — regime-aware gate scoring)
// ===========================================================================

describe('calculateGateScoreWithBreakdown — SIDEWAYS regime', () => {
  const SIDEWAYS = 'SIDEWAYS';
  const LOW_VOL = 'LOW_VOLATILITY';
  const STRONG_TREND = 'STRONG_TREND';

  // ── EMA Proximity ──────────────────────────────────────────────────

  it('SIDEWAYS + ema_proximity trigger → +2 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 50, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // ema(+2) + NONE penalty(-3) = -1
    expect(result.score).toBe(-1);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'ema_proximity', rawValue: 1, score: 6, points: 2 },
    );
  });

  it('SIDEWAYS + ema_proximity trigger (+2) + RSI 42 (+1) → 3 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 42, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // triggers (ema_proximity not counted as generic trigger) = 0 + ema=2 + rsi=1 = 3
    expect(result.score).toBe(3);
  });

  it('LOW_VOLATILITY + ema_proximity → +2 điểm (same as SIDEWAYS)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'SIDEWAYS', 50,
      LOW_VOL,
    );
    // ema(+2) + rsi_mean_reversion from rsi:44 (+1) = 3
    expect(result.score).toBe(3);
  });

  // ── Bollinger Squeeze ───────────────────────────────────────────────

  it('SIDEWAYS + bollinger_squeeze trigger → +2 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['bollinger_squeeze'] }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // bollinger(+2) + rsi_mean_reversion from rsi:44 (+1) = 3
    expect(result.score).toBe(3);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'bollinger_squeeze', rawValue: 1, score: 6, points: 2 },
    );
  });

  // ── RSI Mean Reversion ─────────────────────────────────────────────

  it('SIDEWAYS + RSI 40-45 → +1 điểm (mean reversion oversold)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 42, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    expect(result.score).toBe(1);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'rsi_mean_reversion', rawValue: 42, score: 3, points: 1 },
    );
  });

  it('SIDEWAYS + RSI 55-60 → +1 điểm (mean reversion overbought)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 58, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // rsi_mean_reversion(+1) + NONE penalty(-3) = -2
    expect(result.score).toBe(-2);
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'rsi_mean_reversion', rawValue: 58, score: 3, points: 1 },
    );
  });

  it('RSI = 40 (boundary) → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 40, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    expect(result.score).toBe(0);
  });

  it('RSI = 60 (boundary) → NONE penalty', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 60, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // RSI 60 not > 60 → NONE → -3
    expect(result.score).toBe(-3);
  });

  it('RSI = 45 (boundary) → 0 điểm', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 45, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    expect(result.evidenceBreakdown.filter(e => e.type === 'rsi_mean_reversion')).toHaveLength(0);
  });

  // ── Combined SIDEWAYS evidence ─────────────────────────────────────

  it('SIDEWAYS: ema + squeeze + RSI 42 → 2+2+1=5 → pass threshold', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 42, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    expect(result.score).toBe(5);
    expect(result.evidenceBreakdown).toHaveLength(3); // ema, squeeze, rsi
  });

  it('SIDEWAYS: triggers(2=4pts) + ema(+2) → 6 → pass threshold', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 44, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['rsi_extreme', 'volume_spike', 'ema_proximity'],
      }),
      'SIDEWAYS', 50,
      SIDEWAYS,
    );
    // triggers: rsi_extreme + volume_spike = 2 trigger matches → 4 pts
    // ema_proximity: counted separately (not as generic trigger) → +2
    // rsi:44 → rsi_mean_reversion (+1). Total: 4 + 2 + 1 = 7
    expect(result.score).toBe(7);
  });

  // ── STRONG_TREND: SIDEWAYS evidence disabled ───────────────────────

  it('STRONG_TREND: ema_proximity trigger → 0 bonus (backward compatible)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 30, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'BULLISH', 50,
      STRONG_TREND,
    );
    // No SIDEWAYS evidence in STRONG_TREND
    expect(result.evidenceBreakdown.filter(e => ['ema_proximity', 'bollinger_squeeze', 'rsi_mean_reversion'].includes(e.type)))
      .toHaveLength(0);
  });

  it('STRONG_TREND: RSI 42 → 0 bonus SIDEWAYS evidence (ADX+BTC vẫn tính)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 42, adx: 30, volumeRatio: 1.0 } }),
      'BULLISH', 50,
      STRONG_TREND,
    );
    // RSI 42 not extreme → 0, ADX moderate (+1) + BTC BULLISH (+1) = 2
    // No SIDEWAYS mean_reversion bonus (regime is STRONG_TREND)
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown.filter(e => e.type === 'rsi_mean_reversion')).toHaveLength(0);
  });

  it('HIGH_VOLATILITY: SIDEWAYS evidence disabled, triggers count normally', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 42, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'SIDEWAYS', 50,
      'HIGH_VOLATILITY',
    );
    // No SIDEWAYS evidence, but ema_proximity counts as generic trigger → 2 pts
    expect(result.evidenceBreakdown.filter(e => ['ema_proximity', 'bollinger_squeeze', 'rsi_mean_reversion'].includes(e.type)))
      .toHaveLength(0);
    expect(result.score).toBe(2); // 1 generic trigger = 2 pts
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'triggers', rawValue: 1, score: 2.5, points: 2 },
    );
  });

  // ── Default (no regime) — backward compatible ──────────────────────

  it('Không pass regime → behavior cũ (ema_proximity = generic trigger = 2pts)', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 42, adx: 18, volumeRatio: 1.0 }, triggersMatched: ['ema_proximity'] }),
      'SIDEWAYS', 50,
      // không pass regime param → isSideways=false
    );
    // Old behavior: ema_proximity counts as generic trigger → 2 pts. No SIDEWAYS evidence.
    expect(result.score).toBe(2);
    expect(result.evidenceBreakdown).toHaveLength(1); // only 'triggers'
    expect(result.evidenceBreakdown[0].type).toBe('triggers');
  });

  // ── Signal Quality Penalty (2026-08-05: ZECUSDT 36-loss audit) ────

  it('NONE signal → penalty -3 applied', () => {
    // Simulate ZECUSDT: RSI neutral, volume normal, 2 SIDEWAYS triggers → signal=NONE
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 50, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      'SIDEWAYS',
    );
    // SIDEWAYS: ema_proximity(2) + bollinger_squeeze(2) = 4 pts → penalty(-3) = 1
    // Score cannot go below 0 (Math.min handles cap at MAX_SCORE=10, but negative is allowed)
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'penalty_no_signal', rawValue: 0, score: 0, points: -3 },
    );
    expect(result.score).toBe(1); // 4 - 3 = 1
  });

  it('OVERSOLD signal → NO penalty applied', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 30, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      'SIDEWAYS',
    );
    // RSI 30 < 45 → OVERSOLD → no penalty
    // SIDEWAYS: ema_proximity(2) + bollinger_squeeze(2) + rsi(2 nearExtreme) = 6
    const penaltyEvidence = result.evidenceBreakdown.filter(e => e.type === 'penalty_no_signal');
    expect(penaltyEvidence).toHaveLength(0);
    expect(result.score).toBeGreaterThanOrEqual(6);
  });

  it('OVERBOUGHT signal → NO penalty applied', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 65, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      'SIDEWAYS',
    );
    // RSI 65 > 60 → OVERBOUGHT → no penalty
    const penaltyEvidence = result.evidenceBreakdown.filter(e => e.type === 'penalty_no_signal');
    expect(penaltyEvidence).toHaveLength(0);
    // ema(2)+bollinger(2)+rsi_nearExtreme(2) = 6
    expect(result.score).toBeGreaterThanOrEqual(6);
  });

  it('VOLUME_SPIKE signal → NO penalty applied', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 44, adx: 18, volumeRatio: 2.5 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      'SIDEWAYS',
    );
    // volume 2.5 > 1.8 → VOLUME_SPIKE → no penalty
    const penaltyEvidence = result.evidenceBreakdown.filter(e => e.type === 'penalty_no_signal');
    expect(penaltyEvidence).toHaveLength(0);
  });

  it('ZECUSDT simulation: 2 SIDEWAYS triggers + NONE signal → score below gate threshold', () => {
    // Exact ZECUSDT scenario from 2026-08-04: SIDEWAYS, 2 triggers, RSI neutral
    const result = calculateGateScoreWithBreakdown(
      brief({
        indicators: { rsi: 50, adx: 18, volumeRatio: 1.0 },
        triggersMatched: ['ema_proximity', 'bollinger_squeeze'],
      }),
      'SIDEWAYS', 50,
      'SIDEWAYS',
    );
    // Score = 4 (SIDEWAYS evidence) - 3 (NONE penalty) = 1 < gate threshold 6
    expect(result.score).toBeLessThan(6);
    expect(result.evidenceBreakdown.find(e => e.type === 'penalty_no_signal')).toBeTruthy();
  });

  it('RSI = 45 (OVERSOLD boundary) → NONE signal → penalty applied', () => {
    // RSI 45 is NOT < 45 → not OVERSOLD. Also NOT > 60 → not OVERBOUGHT. → NONE
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 45, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    expect(result.evidenceBreakdown).toContainEqual(
      { type: 'penalty_no_signal', rawValue: 0, score: 0, points: -3 },
    );
    expect(result.score).toBe(-3);
  });

  it('RSI 44 = OVERSOLD → penalty NOT applied at boundary', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 44, adx: 18, volumeRatio: 1.0 } }),
      'SIDEWAYS', 50,
    );
    const penaltyEvidence = result.evidenceBreakdown.filter(e => e.type === 'penalty_no_signal');
    expect(penaltyEvidence).toHaveLength(0);
  });

  it('Strong signal (RSI extreme + ADX strong) → high score, no penalty', () => {
    const result = calculateGateScoreWithBreakdown(
      brief({ indicators: { rsi: 25, adx: 45, volumeRatio: 3.0 } }),
      'BULLISH', 20,
    );
    // RSI 25 → OVERSOLD → no penalty. RSI extreme(3) + ADX strong(2) + volume(1) + BTC(1) + FG(1) = 8
    const penaltyEvidence = result.evidenceBreakdown.filter(e => e.type === 'penalty_no_signal');
    expect(penaltyEvidence).toHaveLength(0);
    expect(result.score).toBeGreaterThanOrEqual(7);
  });
});
