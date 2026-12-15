/**
 * LearningStage — Fetches learning context (win rate, avoid patterns, lessons).
 *
 * Thin wrapper around LearningContextProvider (already extracted shared module).
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface LearningCtx extends PipelineContext {
  learningData?: {
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
  };
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class LearningStage implements PipelineStage {
  readonly name = 'Learning';

  private fetchLearningContext: (symbol: string) => Promise<{
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
  }>;

  constructor(fetchLearningContext?: (symbol: string) => Promise<LearningCtx['learningData']>) {
    this.fetchLearningContext = fetchLearningContext ?? (async () => ({
      symbolWinRate: 0,
      totalTrades: 0,
      recentLessons: [],
      avoidPatterns: [],
    }));
  }

  async execute(ctx: LearningCtx): Promise<StageResult> {
    try {
      const symbol = (ctx as any).prediction?.symbol;
      if (!symbol) return { pass: true, reason: 'No symbol — skipping' };

      const learningData = await this.fetchLearningContext(symbol);
      return {
        pass: true,
        reason: `Learning: winRate=${(learningData?.symbolWinRate ?? 0).toFixed(0)}%, ${learningData?.totalTrades ?? 0} trades`,
        data: { learningData },
      };
    } catch (err) {
      return { pass: false, reason: `Learning fetch failed: ${err}` };
    }
  }
}