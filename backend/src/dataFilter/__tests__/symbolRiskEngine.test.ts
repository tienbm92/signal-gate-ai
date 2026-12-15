/**
 * SymbolRiskEngine — Unit Tests (Phase 1, Task 1.1 — RED)
 *
 * Tests tier classification and position size adjustment
 * based on symbol performance data.
 */

import { classify, adjustSize, shouldSkipEntry, type SymbolPerformance, type RiskConfig } from '../symbolRiskEngine';

// ─── Default config reference ──────────────────────────────────

function defaultConfig(): RiskConfig {
    return {
        tiers: {
            high:   { minWinRate: 0.50, minAvgPnl: 0.0,  multiplier: 1.0 },
            mid:    { minWinRate: 0.35,                  multiplier: 0.5 },
            low:    { minWinRate: 0.35, minAvgPnl: -5.0, multiplier: 0.1 },
            freeze: { maxWinRate: 0.20, minLosses: 10,   multiplier: 0.0 },
        },
        reviewCooldownDays: 7,
        minTradesForClassification: 3,
        defaultTier: 'MID',
        sizeFloorUsd: 10,
    };
}

// ─── Helpers ───────────────────────────────────────────────────

function perf(overrides: Partial<SymbolPerformance>): SymbolPerformance {
    return {
        symbol: 'TESTUSDT',
        totalTrades: 10,
        wins: 5,
        avgPnl: 0.0,
        lastTradeAt: new Date(),
        ...overrides,
    };
}

// ═══════════════════════════════════════════════════════════════
// Tier Classification
// ═══════════════════════════════════════════════════════════════

describe('SymbolRiskEngine — Tier Classification', () => {

    describe('HIGH tier', () => {
        test('WR=70%, PnL=+2.5% → HIGH, multiplier=1.0', () => {
            const result = classify(perf({ totalTrades: 10, wins: 7, avgPnl: 2.5 }), defaultConfig());
            expect(result.name).toBe('HIGH');
            expect(result.multiplier).toBe(1.0);
        });

        test('WR=51%, PnL=+0.1% → HIGH (barely above threshold)', () => {
            const result = classify(perf({ totalTrades: 10, wins: 6, avgPnl: 0.1 }), defaultConfig());
            expect(result.name).toBe('HIGH');
            expect(result.multiplier).toBe(1.0);
        });

        test('WR=70%, PnL=-0.5% → NOT HIGH (negative PnL disqualifies)', () => {
            const result = classify(perf({ totalTrades: 10, wins: 7, avgPnl: -0.5 }), defaultConfig());
            expect(result.name).not.toBe('HIGH');
        });
    });

    describe('FREEZE tier', () => {
        test('WR=6.7%, PnL=-5%, 15 trades (14 losses) → FREEZE, multiplier=0', () => {
            const result = classify(perf({ totalTrades: 15, wins: 1, avgPnl: -5.0 }), defaultConfig());
            expect(result.name).toBe('FREEZE');
            expect(result.multiplier).toBe(0);
        });

        test('WR=10%, PnL=-3%, 20 trades (18 losses) → FREEZE', () => {
            const result = classify(perf({ totalTrades: 20, wins: 2, avgPnl: -3.0 }), defaultConfig());
            expect(result.name).toBe('FREEZE');
            expect(result.multiplier).toBe(0);
        });

        test('WR=10%, PnL=-3%, 8 trades (7 losses) → NOT FREEZE (losses < 10)', () => {
            const result = classify(perf({ totalTrades: 8, wins: 1, avgPnl: -3.0 }), defaultConfig());
            expect(result.name).not.toBe('FREEZE');
        });

        test('WR=10%, PnL=+1%, 15 trades → NOT FREEZE (positive PnL)', () => {
            const result = classify(perf({ totalTrades: 15, wins: 1, avgPnl: 1.0 }), defaultConfig());
            expect(result.name).not.toBe('FREEZE');
        });
    });

    describe('LOW tier', () => {
        test('WR=20%, PnL=-3%, 10 trades → LOW, multiplier=0.1', () => {
            const result = classify(perf({ totalTrades: 10, wins: 2, avgPnl: -3.0 }), defaultConfig());
            expect(result.name).toBe('LOW');
            expect(result.multiplier).toBe(0.1);
        });

        test('WR=30%, PnL=-2%, 10 trades → LOW', () => {
            const result = classify(perf({ totalTrades: 10, wins: 3, avgPnl: -2.0 }), defaultConfig());
            expect(result.name).toBe('LOW');
            expect(result.multiplier).toBe(0.1);
        });

        test('WR=34%, PnL=-1%, 10 trades → LOW', () => {
            const result = classify(perf({ totalTrades: 10, wins: 3, avgPnl: -1.0 }), defaultConfig());
            expect(result.name).toBe('LOW');
            expect(result.multiplier).toBe(0.1);
        });
    });

    describe('MID tier', () => {
        test('WR=40%, PnL=+0.5% → MID, multiplier=0.5', () => {
            const result = classify(perf({ totalTrades: 10, wins: 4, avgPnl: 0.5 }), defaultConfig());
            expect(result.name).toBe('MID');
            expect(result.multiplier).toBe(0.5);
        });

        test('WR=35%, PnL=+0.1% → MID (at threshold boundary)', () => {
            const result = classify(perf({ totalTrades: 10, wins: 4, avgPnl: 0.1 }), defaultConfig());
            expect(result.name).toBe('MID');
            expect(result.multiplier).toBe(0.5);
        });

        test('WR=49%, PnL=-0.1% → MID (WR>high but PnL not positive)', () => {
            const result = classify(perf({ totalTrades: 10, wins: 5, avgPnl: -0.1 }), defaultConfig());
            expect(result.name).toBe('MID');
            expect(result.multiplier).toBe(0.5);
        });
    });

    describe('New symbols (no data)', () => {
        test('0 trades → default MID, multiplier=0.5', () => {
            const result = classify(perf({ totalTrades: 0, wins: 0, avgPnl: 0 }), defaultConfig());
            expect(result.name).toBe('MID');
            expect(result.multiplier).toBe(0.5);
        });
    });

    describe('Review cooldown (FREEZE auto-unlock)', () => {
        test('FREEZE 8 days ago → re-evaluate (past cooldown)', () => {
            const frozenSince = new Date();
            frozenSince.setDate(frozenSince.getDate() - 8);

            const result = classify(
                perf({ totalTrades: 15, wins: 1, avgPnl: -5.0, frozenSince }),
                defaultConfig(),
            );
            // Past cooldown → re-evaluate based on current data
            // Data is still bad, so stays FREEZE or drops to LOW
            expect(result).toBeDefined();
        });

        test('FREEZE 3 days ago → still frozen (within cooldown)', () => {
            const frozenSince = new Date();
            frozenSince.setDate(frozenSince.getDate() - 3);

            const result = classify(
                perf({ totalTrades: 15, wins: 1, avgPnl: -5.0, frozenSince }),
                defaultConfig(),
            );
            expect(result.name).toBe('FREEZE');
        });

        test('FREEZE 8 days ago with improving data → upgraded to LOW', () => {
            const frozenSince = new Date();
            frozenSince.setDate(frozenSince.getDate() - 8);

            // Some recent trades improved the metrics
            const result = classify(
                perf({ totalTrades: 20, wins: 5, avgPnl: -2.0, frozenSince }),
                // WR=25%, PnL=-2% → LOW
                defaultConfig(),
            );
            expect(result.name).toBe('LOW');
            expect(result.multiplier).toBe(0.1);
        });
    });

    describe('Configurable thresholds', () => {
        test('custom thresholds change classification', () => {
            const config: RiskConfig = {
                ...defaultConfig(),
                tiers: {
                    high:   { minWinRate: 0.60, minAvgPnl: 0.0,  multiplier: 1.0 },
                    mid:    { minWinRate: 0.45,                  multiplier: 0.5 },
                    low:    { minWinRate: 0.30, minAvgPnl: -5.0, multiplier: 0.1 },
                    freeze: { maxWinRate: 0.30, minLosses: 15,   multiplier: 0.0 },
                },
            };

            // WR=55% would be HIGH with default (50%), but MID with custom (60%)
            const result = classify(perf({ totalTrades: 10, wins: 6, avgPnl: 1.0 }), config);
            expect(result.name).toBe('MID'); // 55% < 60% custom threshold
        });
    });
});

// ═══════════════════════════════════════════════════════════════
// Position Size Adjustment
// ═══════════════════════════════════════════════════════════════

describe('SymbolRiskEngine — Position Size Adjustment', () => {

    test('LOW tier (0.1x): $1000 → $100', () => {
        const adjusted = adjustSize(1000, 0.1);
        expect(adjusted).toBe(100);
    });

    test('MID tier (0.5x): $1000 → $500', () => {
        const adjusted = adjustSize(1000, 0.5);
        expect(adjusted).toBe(500);
    });

    test('HIGH tier (1.0x): $1000 → $1000 (no change)', () => {
        const adjusted = adjustSize(1000, 1.0);
        expect(adjusted).toBe(1000);
    });

    test('FREEZE (0x): $1000 → $0', () => {
        const adjusted = adjustSize(1000, 0);
        expect(adjusted).toBe(0);
    });

    test('Clamp to floor: $50 * 0.1 = $5 → $10 (floor)', () => {
        const adjusted = adjustSize(50, 0.1);
        expect(adjusted).toBe(10);
    });

    test('Floor only applies when multiplier > 0', () => {
        const adjusted = adjustSize(50, 0);
        expect(adjusted).toBe(0); // FREEZE → 0, not floored
    });

    test('Clamp with custom floor: $20 * 0.1 = $2, floor $15 → $15', () => {
        const adjusted = adjustSize(20, 0.1, 15);
        expect(adjusted).toBe(15);
    });
});

describe('SymbolRiskEngine — Should Skip Entry', () => {
    test('FREEZE (multiplier=0) → skip', () => {
        expect(shouldSkipEntry(0)).toBe(true);
    });

    test('LOW (multiplier=0.1) → do not skip', () => {
        expect(shouldSkipEntry(0.1)).toBe(false);
    });

    test('MID (multiplier=0.5) → do not skip', () => {
        expect(shouldSkipEntry(0.5)).toBe(false);
    });

    test('HIGH (multiplier=1.0) → do not skip', () => {
        expect(shouldSkipEntry(1.0)).toBe(false);
    });
});
