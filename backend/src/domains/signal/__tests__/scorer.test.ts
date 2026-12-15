/**
 * Tests for weighted sum calculator.
 */

import { calculateWeightedSum } from '../scorer.js';

describe('calculateWeightedSum', () => {
    it('calculates simple weighted average', () => {
        const scores = [
            { score: 10, weight: 0.2 },
            { score: 5, weight: 0.2 },
            { score: 7, weight: 0.15 },
        ];
        // (10*0.2 + 5*0.2 + 7*0.15) / (0.2+0.2+0.15) = (2 + 1 + 1.05) / 0.55 = 4.05 / 0.55 = 7.36... -> 7.4
        const result = calculateWeightedSum(scores);
        expect(result).toBeCloseTo(7.4, 1);
    });

    it('returns 0 for empty array', () => {
        const result = calculateWeightedSum([]);
        expect(result).toBe(0);
    });

    it('returns 0 for all zero scores', () => {
        const result = calculateWeightedSum([
            { score: 0, weight: 0.2 },
            { score: 0, weight: 0.3 },
        ]);
        expect(result).toBe(0);
    });

    it('returns max for all 10 scores', () => {
        const result = calculateWeightedSum([
            { score: 10, weight: 0.5 },
            { score: 10, weight: 0.5 },
        ]);
        expect(result).toBe(10);
    });

    it('rounds to 1 decimal', () => {
        const result = calculateWeightedSum([
            { score: 7, weight: 0.33 },
            { score: 8, weight: 0.67 },
        ]);
        expect(result.toString().split('.')[1]?.length).toBeLessThanOrEqual(1);
    });

    it('single score returns that score', () => {
        const result = calculateWeightedSum([{ score: 6, weight: 0.2 }]);
        expect(result).toBe(6);
    });
});
