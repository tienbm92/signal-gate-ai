/**
 * learningContextProvider.ts — Unit Tests
 */

import { computeLearningContext, computeLearningContextWithConsensus, type LearningInsight, type DistilledRule } from '../learningContextProvider';

// ═══════════════════════════════════════════════════════════════════════════
// Helpers
// ═══════════════════════════════════════════════════════════════════════════

function makeInsight(overrides: Partial<LearningInsight> = {}): LearningInsight {
    return {
        outcome: overrides.outcome ?? 'WIN',
        lesson: overrides.lesson ?? 'Good trade: followed rules',
    };
}

function makeRule(overrides: Partial<DistilledRule> = {}): DistilledRule {
    return {
        ruleTag: overrides.ruleTag ?? 'test-rule',
        lesson: overrides.lesson ?? 'Always use stop loss',
        action: overrides.action ?? 'filter',
        confidence: overrides.confidence ?? 'HIGH',
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// computeLearningContext
// ═══════════════════════════════════════════════════════════════════════════

describe('computeLearningContext', () => {
    it('returns zeros for empty insights', () => {
        const result = computeLearningContext([]);
        expect(result.symbolWinRate).toBe(0);
        expect(result.totalTrades).toBe(0);
        expect(result.recentLessons).toEqual([]);
        expect(result.avoidPatterns).toEqual([]);
        expect(result.distilledRules).toEqual([]);
    });

    it('calculates 100% win rate for all wins', () => {
        const insights = [
            makeInsight({ outcome: 'WIN', lesson: 'Good entry' }),
            makeInsight({ outcome: 'WIN', lesson: 'Good exit' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.symbolWinRate).toBe(1.0);
        expect(result.totalTrades).toBe(2);
    });

    it('calculates 50% win rate for mixed outcomes', () => {
        const insights = [
            makeInsight({ outcome: 'WIN', lesson: 'Good trade' }),
            makeInsight({ outcome: 'LOSS', lesson: 'Bad entry' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.symbolWinRate).toBe(0.5);
        expect(result.totalTrades).toBe(2);
    });

    it('returns last 3 lessons as recentLessons', () => {
        const insights = [
            makeInsight({ lesson: 'Lesson 1' }),
            makeInsight({ lesson: 'Lesson 2' }),
            makeInsight({ lesson: 'Lesson 3' }),
            makeInsight({ lesson: 'Lesson 4' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.recentLessons).toEqual(['Lesson 2', 'Lesson 3', 'Lesson 4']);
    });

    it('extracts avoid patterns from losses with stop/invalidation/threshold', () => {
        const insights = [
            makeInsight({ outcome: 'LOSS', lesson: 'stop loss: too tight' }),
            makeInsight({ outcome: 'LOSS', lesson: 'invalidation: broken early' }),
            makeInsight({ outcome: 'LOSS', lesson: 'threshold: scored too low' }),
            makeInsight({ outcome: 'LOSS', lesson: 'random reason' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.avoidPatterns).toHaveLength(3);
        expect(result.avoidPatterns).toContain('too tight');
        expect(result.avoidPatterns).toContain('broken early');
        expect(result.avoidPatterns).toContain('scored too low');
    });

    it('handles loss lessons without colon separator', () => {
        const insights = [
            makeInsight({ outcome: 'LOSS', lesson: 'stop loss hit' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.avoidPatterns).toHaveLength(1);
        expect(result.avoidPatterns[0]).toBe('stop loss hit');
    });

    it('includes distilled rules when provided', () => {
        const rules = [
            makeRule({ ruleTag: 'r1', lesson: 'Avoid high vol', action: 'filter', confidence: 'HIGH' }),
            makeRule({ ruleTag: 'r2', lesson: 'Check trend', action: 'review', confidence: 'MEDIUM' }),
        ];
        const result = computeLearningContext([makeInsight()], rules);
        expect(result.distilledRules).toHaveLength(2);
        expect(result.distilledRules[0].ruleTag).toBe('r1');
        expect(result.distilledRules[1].ruleTag).toBe('r2');
    });

    it('returns empty distilledRules when no rules provided', () => {
        const result = computeLearningContext([makeInsight()]);
        expect(result.distilledRules).toEqual([]);
    });

    it('handles all losses case', () => {
        const insights = [
            makeInsight({ outcome: 'LOSS', lesson: 'stop: bad entry' }),
            makeInsight({ outcome: 'LOSS', lesson: 'tránh: bad signal' }),
        ];
        const result = computeLearningContext(insights);
        expect(result.symbolWinRate).toBe(0);
        expect(result.totalTrades).toBe(2);
        expect(result.avoidPatterns).toHaveLength(2);
    });
});

// ═══════════════════════════════════════════════════════════════════════════
// computeLearningContextWithConsensus
// ═══════════════════════════════════════════════════════════════════════════

describe('computeLearningContextWithConsensus', () => {
    it('counts low consensus losses', () => {
        const insights = [
            makeInsight({ outcome: 'LOSS', lesson: 'consensus thấp: too risky' }),
            makeInsight({ outcome: 'LOSS', lesson: 'CONSENSUS THẤP: signal weak' }),
            makeInsight({ outcome: 'LOSS', lesson: 'low consensus: disagreed' }),
            makeInsight({ outcome: 'LOSS', lesson: 'normal loss' }),
        ];
        const result = computeLearningContextWithConsensus(insights);
        expect(result.lowConsensusLosses).toBe(3);
        expect(result.totalTrades).toBe(4);
        expect(result.symbolWinRate).toBe(0);
    });

    it('returns 0 lowConsensusLosses when no matches', () => {
        const insights = [
            makeInsight({ outcome: 'LOSS', lesson: 'bad entry' }),
            makeInsight({ outcome: 'WIN', lesson: 'good trade' }),
        ];
        const result = computeLearningContextWithConsensus(insights);
        expect(result.lowConsensusLosses).toBe(0);
    });
});
