/**
 * Tests for L5 entry cascade tiers.
 */

import { tier0MarketFilter } from '../tier0MarketFilter.js';
import { tier05Learning } from '../tier05Learning.js';
import { tier1Technical } from '../tier1Technical.js';
import { tier2Risk } from '../tier2Risk.js';
import { tier3Thesis } from '../tier3Thesis.js';
import { defaultEntryConfig } from '../config.js';

// ─── Tier 0 Tests ─────────────────────────────────────────────────────────

describe('tier0MarketFilter', () => {
    const config = defaultEntryConfig.tier0;

    it('passes when all conditions met', () => {
        const result = tier0MarketFilter({
            fearGreed: 25,
            btc4hChange: -2.0,
            mfrLabel: 'MODERATE',
            config,
        });
        expect(result.pass).toBe(true);
    });

    it('fails when Fear & Greed < 15 (extreme fear)', () => {
        const result = tier0MarketFilter({
            fearGreed: 10,
            btc4hChange: -2.0,
            mfrLabel: 'LOW',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Extreme fear');
    });

    it('fails when BTC 4h change too negative', () => {
        const result = tier0MarketFilter({
            fearGreed: 30,
            btc4hChange: -6.0,
            mfrLabel: 'LOW',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('BTC crash');
    });

    it('fails when MFR too high (HIGH > ELEVATED max)', () => {
        const result = tier0MarketFilter({
            fearGreed: 30,
            btc4hChange: -2.0,
            mfrLabel: 'HIGH',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('too risky');
    });

    it('passes with LOW MFR', () => {
        const result = tier0MarketFilter({
            fearGreed: 20,
            btc4hChange: -1.0,
            mfrLabel: 'LOW',
            config,
        });
        expect(result.pass).toBe(true);
    });

    it('passes boundary: F&G exactly at minimum', () => {
        const result = tier0MarketFilter({
            fearGreed: 15,
            btc4hChange: -2.0,
            mfrLabel: 'MODERATE',
            config,
        });
        expect(result.pass).toBe(true);
    });
});

// ─── Tier 0.5 Tests ──────────────────────────────────────────────────────

describe('tier05Learning', () => {
    it('passes when no filter rules', () => {
        const result = tier05Learning({
            signalType: 'OVERSOLD',
            mfrLabel: 'MODERATE',
            distilledRules: [],
        });
        expect(result.pass).toBe(true);
    });

    it('fails when signalType matches a filter rule', () => {
        const result = tier05Learning({
            signalType: 'OVERSOLD',
            mfrLabel: 'MODERATE',
            distilledRules: [
                { rule: 'Avoid oversold in downtrend', action: 'filter', source: 'oversold_pattern' },
            ],
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Avoid oversold');
    });

    it('passes when only boost/warning rules exist', () => {
        const result = tier05Learning({
            signalType: 'OVERSOLD',
            mfrLabel: 'MODERATE',
            distilledRules: [
                { rule: 'Boost volume confirm', action: 'boost', source: 'volume_spike' },
                { rule: 'Watch for reversal', action: 'warning', source: 'pattern_x' },
            ],
        });
        expect(result.pass).toBe(true);
    });

    it('passes when filter rule source does not match', () => {
        const result = tier05Learning({
            signalType: 'BREAKOUT',
            mfrLabel: 'LOW',
            distilledRules: [
                { rule: 'Avoid oversold', action: 'filter', source: 'oversold_pattern' },
            ],
        });
        expect(result.pass).toBe(true);
    });
});

// ─── Tier 1 Tests ────────────────────────────────────────────────────────

describe('tier1Technical', () => {
    const config = defaultEntryConfig.tier1;

    it('passes when all conditions met', () => {
        const result = tier1Technical({
            gateScore: 7.0,       // 70 technical score > 60 (avoid ban zone [50, 60))
            srDistance: 3,        // 3% < 15%
            rsi: 55,              // > 50 for LONG
            volumeRatio: 2.0,     // > 1.0
            direction: 'LONG',
            config,
        });
        expect(result.pass).toBe(true);
    });

    it('fails when gate score too low', () => {
        const result = tier1Technical({
            gateScore: 2.0,       // 20 < 35
            srDistance: 3,
            rsi: 55,
            volumeRatio: 2.0,
            direction: 'LONG',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Technical score');
    });

    it('fails when too far from S/R', () => {
        const result = tier1Technical({
            gateScore: 7.0,
            srDistance: 20,       // 20% > 15%
            rsi: 55,
            volumeRatio: 2.0,
            direction: 'LONG',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Too far from S/R');
    });

    it('fails when RSI too low for LONG', () => {
        const result = tier1Technical({
            gateScore: 7.0,
            srDistance: 3,
            rsi: 40,              // < 50
            volumeRatio: 2.0,
            direction: 'LONG',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('RSI too low for LONG');
    });

    it('fails when RSI too high for SHORT', () => {
        const result = tier1Technical({
            gateScore: 7.0,
            srDistance: 3,
            rsi: 60,              // > 50
            volumeRatio: 2.0,
            direction: 'SHORT',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('RSI too high for SHORT');
    });

    it('fails when volume too low', () => {
        const result = tier1Technical({
            gateScore: 7.0,
            srDistance: 3,
            rsi: 55,
            volumeRatio: 0.5,     // < 1.0
            direction: 'LONG',
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Volume too low');
    });
});

// ─── Tier 2 Tests ────────────────────────────────────────────────────────

describe('tier2Risk', () => {
    const config = defaultEntryConfig.tier2;

    it('passes when all conditions met', () => {
        const result = tier2Risk({
            volume24h: 5_000_000,
            atrPercent: 2.5,
            openPositions: 1,
            maxPositions: 3,
            config,
        });
        expect(result.pass).toBe(true);
    });

    it('fails when volume too low', () => {
        const result = tier2Risk({
            volume24h: 500_000,   // < 1M
            atrPercent: 2.5,
            openPositions: 1,
            maxPositions: 3,
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Volume too low');
    });

    it('fails when ATR too low', () => {
        const result = tier2Risk({
            volume24h: 5_000_000,
            atrPercent: 0.5,      // < 1.0
            openPositions: 1,
            maxPositions: 3,
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('ATR too low');
    });

    it('fails when max positions reached', () => {
        const result = tier2Risk({
            volume24h: 5_000_000,
            atrPercent: 2.5,
            openPositions: 3,     // >= 3
            maxPositions: 3,
            config,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Max positions');
    });
});

// ─── Tier 3 Tests ────────────────────────────────────────────────────────

describe('tier3Thesis', () => {
    const config = defaultEntryConfig.tier3;

    it('passes when all conditions met', () => {
        const result = tier3Thesis({
            predictionCreatedAt: new Date(),
            thesisTtlMinutes: 60,
            currentPrice: 100,
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'LONG',
            currentMarketDirection: 'BULLISH',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(true);
    });

    it('fails when prediction expired', () => {
        const pastDate = new Date(Date.now() - 120 * 60 * 1000); // 2 hours ago
        const result = tier3Thesis({
            predictionCreatedAt: pastDate,
            thesisTtlMinutes: 60,
            currentPrice: 100,
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'LONG',
            currentMarketDirection: 'BULLISH',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('expired');
    });

    it('fails when price outside entry zone', () => {
        const result = tier3Thesis({
            predictionCreatedAt: new Date(),
            thesisTtlMinutes: 60,
            currentPrice: 120,     // Far outside [95, 105]
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'LONG',
            currentMarketDirection: 'BULLISH',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('outside entry zone');
    });

    it('fails when direction flipped LONG->BEARISH', () => {
        const result = tier3Thesis({
            predictionCreatedAt: new Date(),
            thesisTtlMinutes: 60,
            currentPrice: 100,
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'LONG',
            currentMarketDirection: 'BEARISH',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Direction flipped');
    });

    it('fails when direction flipped SHORT->BULLISH', () => {
        const result = tier3Thesis({
            predictionCreatedAt: new Date(),
            thesisTtlMinutes: 60,
            currentPrice: 100,
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'SHORT',
            currentMarketDirection: 'BULLISH',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(false);
        expect(result.reason).toContain('Direction flipped');
    });

    it('passes with NEUTRAL market direction', () => {
        const result = tier3Thesis({
            predictionCreatedAt: new Date(),
            thesisTtlMinutes: 60,
            currentPrice: 100,
            entryZoneHigh: 105,
            entryZoneLow: 95,
            predictionDirection: 'LONG',
            currentMarketDirection: 'NEUTRAL',
            tolerancePct: config.entry_zone_tolerance_pct,
        });
        expect(result.pass).toBe(true);
    });
});
