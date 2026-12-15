/**
 * EntryOrchestrator — Thin orchestrator for entry pipeline.
 *
 * Assembles 6 pipeline stages, runs predictions through them.
 * Keeps triggerEntry as final step (too complex for single stage).
 * 
 * Pattern: DI constructor → assemble pipeline → runCycle → processPrediction
 */

import { Pipeline } from '../pipeline/Pipeline';
import type { PipelineContext } from '../pipeline/types';
import { MarketDataStage } from './stages/MarketDataStage';
import { LearningStage } from './stages/LearningStage';
import { CodeFilterStage } from './stages/CodeFilterStage';
import { RiskFilterStage } from './stages/RiskFilterStage';
import { ThesisStage } from './stages/ThesisStage';
import { EntryZoneStage } from './stages/EntryZoneStage';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface EntryOrchestratorDeps {
  fetchCandles: (symbol: string, timeframe: string, limit: number) => Promise<any[]>;
  fetchMarketTrendContext: () => Promise<{ btcTrend: string; fearGreed: number }>;
  fetchLearningContext: (symbol: string) => Promise<{
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
  }>;
}

export interface PredictionInput {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  gate_score?: number | null;
  entry_zone_high?: number | null;
  entry_zone_low?: number | null;
  invalidation_level?: number | null;
  base_edge?: number | null;
  numeric_confidence?: number | null;
  confidence?: string | null;
  thesis_ttl?: string | null;
  created_at?: string | null;
  mfr_score?: number | null;
  timeframe?: string | null;
}

export interface PredictionResult {
  shouldEnter: boolean;
  reason: string;
  marketContext?: { btcTrend: string; fearGreed: number };
  learningContext?: { symbolWinRate: number; totalTrades: number };
  tier1?: unknown;
  tier2?: unknown;
  edgeResult?: unknown;
  entryZone?: { low: number; high: number };
}

// ─── Orchestrator ───────────────────────────────────────────────────────────

export class EntryOrchestrator {
  private pipeline: Pipeline;

  constructor(deps: EntryOrchestratorDeps) {
    this.pipeline = new Pipeline([
      new MarketDataStage(deps.fetchMarketTrendContext),
      new LearningStage(deps.fetchLearningContext),
      new EntryZoneStage(deps.fetchCandles),
      new CodeFilterStage(),
      new RiskFilterStage(),
      new ThesisStage(deps.fetchCandles),
    ]);
  }

  /**
   * Process a single prediction through the pipeline.
   * Returns whether to enter and all context data.
   */
  async processPrediction(
    prediction: PredictionInput,
    currentPrice: number,
    entryScore: {
      totalScore: number;
      hasSupportResistance: boolean;
      hasRsiSignal: boolean;
      hasPattern: boolean;
      hasVolume: boolean;
      srScore: number;
      rsiScore: number;
      patternScore: number;
      volumeScore: number;
      emaBounceScore: number;
      breakdown: { atSR: boolean; rsiOversold: boolean; patternName: string; volumeRatio: number };
    },
    extra?: {
      volume24hUsd?: number;
      atrPercent?: number;
      positionSizePct?: number;
      dailyPnl?: number;
      openPositions?: number;
      cycleRegime?: { type?: string };
    },
  ): Promise<PredictionResult> {
    const ctx: PipelineContext = {
      prediction: prediction as any,
      currentPrice,
      entryScore,
      volume24hUsd: extra?.volume24hUsd ?? 0,
      atrPercent: extra?.atrPercent ?? 0,
      positionSizePct: extra?.positionSizePct ?? 0,
      dailyPnl: extra?.dailyPnl ?? 0,
      openPositions: extra?.openPositions ?? 0,
      cycleRegime: extra?.cycleRegime,
    };

    const result = await this.pipeline.run(ctx);

    return {
      shouldEnter: result.passed,
      reason: result.reason ?? (result.passed ? 'All stages passed' : `Failed at: ${result.failedAt}`),
      marketContext: (ctx as any).marketData,
      learningContext: (ctx as any).learningData,
      tier1: (ctx as any).tier1,
      tier2: (ctx as any).tier2,
      edgeResult: (ctx as any).edgeResult,
      entryZone: (ctx as any).prediction?.entry_zone_low != null
        ? { low: (ctx as any).prediction.entry_zone_low, high: (ctx as any).prediction.entry_zone_high }
        : undefined,
    };
  }
}