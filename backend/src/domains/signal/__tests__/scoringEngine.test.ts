/**
 * Tests for L3 gate scoring engine (full pipeline).
 */

import { scoreSymbol, scoreBatch, filterQualified } from '../scoringEngine.js';
import { defaultSignalConfig } from '../config.js';
import type { MFRResult } from '../../market/types.js';

const mockMfrResult: MFRResult = {
    totalRisk: 0.3,
    label: 'MODERATE',
    adjustment: -0.5,
    evidence: [],
};

const lowRiskMfr: MFRResult = {
    totalRisk: 0.1,
    label: 'LOW',
    adjustment: 0,
    evidence: [],
};

describe('scoreSymbol', () => {
    it('scores a full signal context', () => {
        const result = scoreSymbol({
            symbol: 'BTC/USDT',
            signalData: {
                rsi: 28,
                macdLine: 0.3,
                macdSignal: 0.1,
                macdHistogram: 0.2,
                volume: 2000,
                volumeAvg20: 500,
                price: 100,
                ema50: 95,
                ema200: 90,
                supportLevel: 98,
                patterns: ['double_bottom'],
                tf15mSignal: 'BULLISH',
                tf1hSignal: 'BULLISH',
                tf4hSignal: 'BULLISH',
            },
            mfrResult: mockMfrResult,
            config: defaultSignalConfig,
        });

        expect(result.symbol).toBe('BTC/USDT');
        expect(result.score).toBeGreaterThanOrEqual(0);
        expect(result.score).toBeLessThanOrEqual(10);
        expect(result.signalType).toBeDefined();
        expect(result.reasoning).toContain('MFR=MODERATE');
    });

    it('produces lower score with HIGH MFR', () => {
        const highRiskMfr: MFRResult = {
            totalRisk: 0.8,
            label: 'HIGH',
            adjustment: -2.0,
            evidence: [],
        };

        const lowRiskResult = scoreSymbol({
            symbol: 'BTC/USDT',
            signalData: {
                rsi: 25, macdLine: 0.3, macdSignal: 0.1, macdHistogram: 0.6,
                volume: 2000, volumeAvg20: 500, price: 100, ema50: 95, ema200: 90,
                supportLevel: 98, patterns: ['double_bottom'],
                tf15mSignal: 'BULLISH', tf1hSignal: 'BULLISH', tf4hSignal: 'BULLISH',
            },
            mfrResult: lowRiskMfr,
            config: defaultSignalConfig,
        });

        const highRiskResult = scoreSymbol({
            symbol: 'BTC/USDT',
            signalData: {
                rsi: 25, macdLine: 0.3, macdSignal: 0.1, macdHistogram: 0.6,
                volume: 2000, volumeAvg20: 500, price: 100, ema50: 95, ema200: 90,
                supportLevel: 98, patterns: ['double_bottom'],
                tf15mSignal: 'BULLISH', tf1hSignal: 'BULLISH', tf4hSignal: 'BULLISH',
            },
            mfrResult: highRiskMfr,
            config: defaultSignalConfig,
        });

        expect(highRiskResult.score).toBeLessThan(lowRiskResult.score);
    });

    it('classifies oversold signal type', () => {
        const result = scoreSymbol({
            symbol: 'ETH/USDT',
            signalData: {
                rsi: 25, macdLine: 0, macdSignal: 0, macdHistogram: 0,
                volume: 500, volumeAvg20: 500, price: 100, ema50: 95, ema200: 90,
                supportLevel: 97,
            },
            mfrResult: lowRiskMfr,
            config: defaultSignalConfig,
        });
        expect(result.signalType).toBe('OVERSOLD');
    });
});

describe('scoreBatch', () => {
    it('scores multiple symbols', () => {
        const inputs = [
            {
                symbol: 'BTC/USDT',
                signalData: {
                    rsi: 28, macdLine: 0.3, macdSignal: 0.1, macdHistogram: 0.2,
                    volume: 2000, volumeAvg20: 500, price: 100, ema50: 95, ema200: 90,
                    supportLevel: 98, patterns: ['double_bottom'],
                    tf15mSignal: 'BULLISH' as const, tf1hSignal: 'BULLISH' as const, tf4hSignal: 'BULLISH' as const,
                },
                mfrResult: mockMfrResult,
                config: defaultSignalConfig,
            },
            {
                symbol: 'ETH/USDT',
                signalData: {
                    rsi: 50, macdLine: 0, macdSignal: 0, macdHistogram: 0,
                    volume: 500, volumeAvg20: 500, price: 200, ema50: 195, ema200: 190,
                },
                mfrResult: mockMfrResult,
                config: defaultSignalConfig,
            },
        ];

        const results = scoreBatch(inputs);
        expect(results).toHaveLength(2);
        expect(results[0].symbol).toBe('BTC/USDT');
        expect(results[1].symbol).toBe('ETH/USDT');
    });

    it('returns empty array for empty input', () => {
        const results = scoreBatch([]);
        expect(results).toHaveLength(0);
    });
});

describe('filterQualified', () => {
    it('filters symbols above min score', () => {
        const results = [
            { symbol: 'BTC', score: 7.0, signalType: 'OVERSOLD' as const, reasoning: '' },
            { symbol: 'ETH', score: 3.0, signalType: 'NONE' as const, reasoning: '' },
            { symbol: 'SOL', score: 5.5, signalType: 'BREAKOUT' as const, reasoning: '' },
        ];

        const qualified = filterQualified(results, 5);
        expect(qualified).toHaveLength(2);
        expect(qualified.map(r => r.symbol)).toContain('BTC');
        expect(qualified.map(r => r.symbol)).toContain('SOL');
    });

    it('filters all when none meet threshold', () => {
        const results = [
            { symbol: 'BTC', score: 2.0, signalType: 'NONE' as const, reasoning: '' },
            { symbol: 'ETH', score: 1.0, signalType: 'NONE' as const, reasoning: '' },
        ];

        const qualified = filterQualified(results, 5);
        expect(qualified).toHaveLength(0);
    });

    it('keeps symbols exactly at threshold', () => {
        const results = [
            { symbol: 'BTC', score: 5.0, signalType: 'NONE' as const, reasoning: '' },
        ];

        const qualified = filterQualified(results, 5);
        expect(qualified).toHaveLength(1);
    });
});
