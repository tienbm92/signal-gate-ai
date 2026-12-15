/**
 * entryZoneManager.ts — Unit Tests
 */

import { recalcEntryZoneFromSR, type EntryZoneRecalcInput } from '../entryZoneManager';
import type { SRLevel } from '../../../dataFilter/v2EntryLogic';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function makeSR(type: 'support' | 'resistance', price: number, strength: number = 1): SRLevel {
    return { type, price, strength, lastTestedAt: new Date() };
}

function makeInput(overrides: Partial<EntryZoneRecalcInput> & { srLevels?: SRLevel[] } = {}): EntryZoneRecalcInput {
    return {
        direction: overrides.direction ?? 'LONG',
        currentPrice: overrides.currentPrice ?? 100,
        entryZoneLow: overrides.entryZoneLow ?? null,
        entryZoneHigh: overrides.entryZoneHigh ?? null,
        srLevels: overrides.srLevels ?? [makeSR('support', 98)],
        gateScore: overrides.gateScore,
        zoneMultiplier: overrides.zoneMultiplier ?? 1.0,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// Tests
// ═══════════════════════════════════════════════════════════════════════════

describe('recalcEntryZoneFromSR', () => {
    describe('existing zone validation', () => {
        it('returns recalculated=false when zone span <= 3%', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                entryZoneLow: 98,
                entryZoneHigh: 100.5,
                currentPrice: 100,
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('valid');
        });

        it('returns recalculated=false when no S/R levels', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                srLevels: [],
                entryZoneHigh: null,
                entryZoneLow: null,
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('No S/R levels');
        });

        it('recalculates when zone span > 3%', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                entryZoneLow: 95,
                entryZoneHigh: 105,
                currentPrice: 100,
                srLevels: [makeSR('support', 98)],
            }));
            expect(result.recalculated).toBe(true);
        });
    });

    describe('LONG direction', () => {
        it('finds nearest support below current price', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [
                    makeSR('support', 99),
                    makeSR('support', 97),
                    makeSR('resistance', 102),
                ],
            }));
            expect(result.recalculated).toBe(true);
            expect(result.entryZoneLow).toBe(99); // nearest support
            expect(result.entryZoneHigh).toBe(99 * 1.005); // +0.5%
        });

        it('ignores support above current price', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('support', 101)],
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('No matching S/R');
        });

        it('ignores resistance levels', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('resistance', 102)],
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('No matching S/R');
        });
    });

    describe('SHORT direction', () => {
        it('finds nearest resistance above current price', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'SHORT',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [
                    makeSR('resistance', 101),
                    makeSR('resistance', 103),
                ],
            }));
            expect(result.recalculated).toBe(true);
            expect(result.entryZoneHigh).toBe(101); // nearest resistance
            expect(result.entryZoneLow).toBe(101 * 0.995); // -0.5%
        });

        it('ignores resistance below current price', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'SHORT',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('resistance', 99)],
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('No matching S/R');
        });
    });

    describe('max distance cap', () => {
        it('rejects S/R too far (> 3%)', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('support', 96)], // 4% away
            }));
            expect(result.recalculated).toBe(false);
            expect(result.reason).toContain('too far');
        });

        it('accepts S/R at exactly 3%', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('support', 97)], // 3% away
            }));
            expect(result.recalculated).toBe(true);
        });
    });

    describe('zone multiplier', () => {
        it('applies zone multiplier to buffer', () => {
            const result = recalcEntryZoneFromSR(makeInput({
                direction: 'LONG',
                currentPrice: 100,
                entryZoneLow: null,
                entryZoneHigh: null,
                srLevels: [makeSR('support', 98)],
                zoneMultiplier: 2.0,
            }));
            expect(result.recalculated).toBe(true);
            expect(result.entryZoneHigh).toBe(98 * 1.01); // 0.5% * 2.0 = 1.0%
        });
    });
});
