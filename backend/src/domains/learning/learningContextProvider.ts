/**
 * Learning Context Provider — Shared module for entryWorker + positionWorkerV3.
 *
 * Extracted from entryWorker.getLearningContext() and positionWorkerV3.getLearningContext().
 * Both workers had near-identical logic with minor differences:
 *   - entryWorker: includes distilledRules from learningRepo.getActiveRules()
 *   - positionWorkerV3: includes lowConsensusLosses
 *
 * Architecture: Pure function computeLearningContext + DI-based async wrapper.
 * Callers inject their own fetch functions. No DB access in this module.
 */

import { logInfo, logError } from '../../observation/logger';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface LearningInsight {
    outcome: 'WIN' | 'LOSS';
    lesson: string;
}

export interface DistilledRule {
    ruleTag: string;
    lesson: string;
    action: string;
    confidence: string;
}

export interface LearningContext {
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
}

export interface LearningContextWithRules extends LearningContext {
    distilledRules: Array<{ ruleTag: string; lesson: string; action: string; confidence: string }>;
}

export interface LearningContextWithConsensus extends LearningContext {
    lowConsensusLosses: number;
}

// ─── Pure Functions ───────────────────────────────────────────────────────────

/**
 * Pure function: compute learning context from insights and optional rules.
 * No side effects, no DB calls.
 */
export function computeLearningContext(
    insights: LearningInsight[],
    rules?: DistilledRule[],
): LearningContextWithRules {
    const wins = insights.filter(i => i.outcome === 'WIN').length;
    const lossInsights = insights.filter(i => i.outcome === 'LOSS');
    const winRate = insights.length > 0 ? wins / insights.length : 0;

    const recentLessons = insights.slice(-3).map(i => i.lesson);
    const avoidPatterns = lossInsights
        .filter(l => l.lesson.includes('stop') || l.lesson.includes('invalidation') || l.lesson.includes('tránh') || l.lesson.includes('threshold'))
        .map(l => {
            const match = l.lesson.match(/:\s*(.*)/);
            return match ? match[1].trim() : l.lesson.split('.')[0];
        })
        .slice(0, 5);

    const distilledRules = (rules ?? []).map(r => ({
        ruleTag: r.ruleTag,
        lesson: r.lesson,
        action: r.action,
        confidence: r.confidence,
    }));

    return {
        symbolWinRate: winRate,
        totalTrades: insights.length,
        recentLessons,
        avoidPatterns,
        distilledRules,
    };
}

/**
 * Pure function: compute learning context with lowConsensusLosses (positionWorker variant).
 */
export function computeLearningContextWithConsensus(
    insights: LearningInsight[],
): LearningContextWithConsensus {
    const base = computeLearningContext(insights);

    const lossInsights = insights.filter(i => i.outcome === 'LOSS');
    const lowConsensusLosses = lossInsights.filter(l =>
        l.lesson.toLowerCase().includes('consensus thấp') ||
        l.lesson.toLowerCase().includes('low consensus')
    ).length;

    return { ...base, lowConsensusLosses };
}

// ─── Async Wrapper (DI) ──────────────────────────────────────────────────────

export interface LearningContextDeps {
    getInsightsBySymbol: (userId: string, symbol: string, limit: number) => Promise<LearningInsight[]>;
    getActiveRules?: (userId: string, exchange: string) => Promise<DistilledRule[]>;
}

/**
 * Async wrapper with DI — workers inject their repository methods.
 */
export async function fetchLearningContext(
    userId: string,
    symbol: string,
    deps: LearningContextDeps,
): Promise<LearningContextWithRules> {
    try {
        const insights = await deps.getInsightsBySymbol(userId, symbol, 20);
        const rules = deps.getActiveRules ? await deps.getActiveRules(userId, 'binance') : [];

        if (insights.length === 0 && (!rules || rules.length === 0)) {
            return {
                symbolWinRate: 0,
                totalTrades: 0,
                recentLessons: [],
                avoidPatterns: [],
                distilledRules: [],
            };
        }

        const result = computeLearningContext(insights, rules);
        logInfo(`[LearningContext] ${symbol}: ${insights.length} trades, ${result.symbolWinRate * 100}% win rate, ${rules?.length ?? 0} distilled rules`);
        return result;
    } catch (err) {
        logError('[LearningContext] Failed to get learning context', err);
        return {
            symbolWinRate: 0,
            totalTrades: 0,
            recentLessons: [],
            avoidPatterns: [],
            distilledRules: [],
        };
    }
}
