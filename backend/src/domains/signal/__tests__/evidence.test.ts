/**
 * Tests for L3 signal evidence detectors.
 */

import {
    rsiEvidence,
    macdEvidence,
    volumeEvidence,
    srProximityEvidence,
    patternEvidence,
    timeframeAlignmentEvidence,
    type SignalDataContext,
} from '../evidence/index.js';

function defaultCtx(overrides: Partial<SignalDataContext> = {}): SignalDataContext {
    return {
        rsi: 50,
        macdLine: 0,
        macdSignal: 0,
        macdHistogram: 0,
        volume: 1000,
        volumeAvg20: 500,
        price: 100,
        ema50: 95,
        ema200: 90,
        ...overrides,
    };
}

describe('rsiEvidence', () => {
    it('returns score 10 for RSI < 30 (oversold)', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 25 }), 0.2);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
        expect(result.value).toBe(25);
    });

    it('returns score 7 for RSI 30-40', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 35 }), 0.2);
        expect(result.score).toBe(7);
        expect(result.triggered).toBe(true);
    });

    it('returns score 10 for RSI > 70 (overbought)', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 75 }), 0.2);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 5 for RSI 60-70', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 65 }), 0.2);
        expect(result.score).toBe(5);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for neutral RSI (40-60)', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 50 }), 0.2);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('boundary: RSI exactly 30', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 30 }), 0.2);
        expect(result.score).toBe(7);
    });

    it('boundary: RSI exactly 40', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 40 }), 0.2);
        expect(result.score).toBe(0);
    });

    it('boundary: RSI exactly 70', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 70 }), 0.2);
        expect(result.score).toBe(5);
    });

    it('boundary: RSI exactly 60', () => {
        const result = rsiEvidence(defaultCtx({ rsi: 60 }), 0.2);
        expect(result.score).toBe(0);
    });
});

describe('macdEvidence', () => {
    it('returns score 10 for strong histogram (>0.5)', () => {
        const result = macdEvidence(defaultCtx({ macdHistogram: 0.6 }), 0.2);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 7 for cross + moderate histogram', () => {
        const result = macdEvidence(defaultCtx({ macdLine: 0.2, macdSignal: 0.1, macdHistogram: 0.2 }), 0.2);
        expect(result.score).toBe(7);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for weak signal', () => {
        const result = macdEvidence(defaultCtx({ macdLine: 0.05, macdSignal: 0.1, macdHistogram: 0.05 }), 0.2);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('returns score 10 for strong negative histogram', () => {
        const result = macdEvidence(defaultCtx({ macdHistogram: -0.6 }), 0.2);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });
});

describe('volumeEvidence', () => {
    it('returns score 10 for volume ratio > 3', () => {
        const result = volumeEvidence(defaultCtx({ volume: 2000, volumeAvg20: 500 }), 0.15);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 7 for volume ratio > 2', () => {
        const result = volumeEvidence(defaultCtx({ volume: 1200, volumeAvg20: 500 }), 0.15);
        expect(result.score).toBe(7);
        expect(result.triggered).toBe(true);
    });

    it('returns score 4 for volume ratio > 1.5', () => {
        const result = volumeEvidence(defaultCtx({ volume: 800, volumeAvg20: 500 }), 0.15);
        expect(result.score).toBe(4);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for low volume ratio', () => {
        const result = volumeEvidence(defaultCtx({ volume: 600, volumeAvg20: 500 }), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('handles zero avg volume (defaults to ratio 1)', () => {
        const result = volumeEvidence(defaultCtx({ volume: 1000, volumeAvg20: 0 }), 0.15);
        expect(result.score).toBe(0);
        expect(result.value).toBe(1);
    });
});

describe('srProximityEvidence', () => {
    it('returns score 10 for price within 2% of S/R', () => {
        const result = srProximityEvidence(defaultCtx({ price: 100, supportLevel: 99 }), 0.15);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 7 for price within 5% of S/R', () => {
        const result = srProximityEvidence(defaultCtx({ price: 100, supportLevel: 96 }), 0.15);
        expect(result.score).toBe(7);
        expect(result.triggered).toBe(true);
    });

    it('returns score 4 for price within 10% of S/R', () => {
        const result = srProximityEvidence(defaultCtx({ price: 100, supportLevel: 92 }), 0.15);
        expect(result.score).toBe(4);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for price far from S/R', () => {
        const result = srProximityEvidence(defaultCtx({ price: 100, supportLevel: 80 }), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('returns score 0 when no S/R levels', () => {
        const result = srProximityEvidence(defaultCtx({}), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('uses resistance level when no support', () => {
        const result = srProximityEvidence(defaultCtx({ price: 100, resistanceLevel: 101 }), 0.15);
        expect(result.score).toBe(10);
    });
});

describe('patternEvidence', () => {
    it('returns score 10 for 2+ patterns', () => {
        const result = patternEvidence(defaultCtx({ patterns: ['double_bottom', 'bullish_engulfing'] }), 0.15);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 6 for 1 pattern', () => {
        const result = patternEvidence(defaultCtx({ patterns: ['hammer'] }), 0.15);
        expect(result.score).toBe(6);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for no patterns', () => {
        const result = patternEvidence(defaultCtx({ patterns: [] }), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('returns score 0 for undefined patterns', () => {
        const result = patternEvidence(defaultCtx({}), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });
});

describe('timeframeAlignmentEvidence', () => {
    it('returns score 10 for 3 aligned signals', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({
            tf15mSignal: 'BULLISH', tf1hSignal: 'BULLISH', tf4hSignal: 'BULLISH',
        }), 0.15);
        expect(result.score).toBe(10);
        expect(result.triggered).toBe(true);
    });

    it('returns score 5 for 3 mixed signals', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({
            tf15mSignal: 'BULLISH', tf1hSignal: 'BEARISH', tf4hSignal: 'BULLISH',
        }), 0.15);
        expect(result.score).toBe(5);
        expect(result.triggered).toBe(true);
    });

    it('returns score 7 for 2 aligned signals', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({
            tf15mSignal: 'BULLISH', tf1hSignal: 'BULLISH', tf4hSignal: 'NEUTRAL',
        }), 0.15);
        expect(result.score).toBe(7);
        expect(result.triggered).toBe(true);
    });

    it('returns score 3 for 2 conflicting signals', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({
            tf15mSignal: 'BULLISH', tf1hSignal: 'BEARISH', tf4hSignal: 'NEUTRAL',
        }), 0.15);
        expect(result.score).toBe(3);
        expect(result.triggered).toBe(true);
    });

    it('returns score 0 for all neutral', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({
            tf15mSignal: 'NEUTRAL', tf1hSignal: 'NEUTRAL', tf4hSignal: 'NEUTRAL',
        }), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });

    it('returns score 0 for undefined signals', () => {
        const result = timeframeAlignmentEvidence(defaultCtx({}), 0.15);
        expect(result.score).toBe(0);
        expect(result.triggered).toBe(false);
    });
});
