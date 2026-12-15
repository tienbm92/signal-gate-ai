/**
 * CodeFilterStage — Tier 1 Code Filter (entry gate scoring).
 *
 * Thin wrapper around entryGate.runTier1CodeFilter + adjustment logic.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';
import { runTier1CodeFilter, type Tier1Input, type Tier1Result } from '../../domains/entry/entryGate';
import type { EntryScoreResult } from '../../dataFilter/v2EntryLogic';

// ─── Context ───────────────────────────────────────────────────────────────

export interface CodeFilterCtx extends PipelineContext {
  prediction?: {
    symbol: string;
    direction: string;
    gate_score?: number | null;
    entry_zone_high?: number | null;
    entry_zone_low?: number | null;
    invalidation_level?: number | null;
  };
  currentPrice?: number;
  entryScore?: EntryScoreResult;
  atSR?: boolean;
  invalidationOk?: boolean;
  adjustments?: {
    winrateAdjustment?: number;
    timeAdjustment?: number;
    perfBoost?: number;
    gateThresholdAdjustment?: number;
    thresholdAgentFloor?: number;
  };
  weightedEntryThreshold?: number;
}

// ─── Stage ─────────────────────────────────────────────────────────────────

export class CodeFilterStage implements PipelineStage {
  readonly name = 'CodeFilter';

  async execute(ctx: CodeFilterCtx): Promise<StageResult> {
    const prediction = ctx.prediction;
    if (!prediction) return { pass: false, reason: 'No prediction in context' };

    const entryScore = ctx.entryScore;
    const adj = ctx.adjustments ?? {};

    try {
      const input: Tier1Input = {
        entryScore: entryScore ?? {
          totalScore: 0,
          hasSupportResistance: false,
          hasRsiSignal: false,
          hasPattern: false,
          hasVolume: false,
          srScore: 0,
          rsiScore: 0,
          patternScore: 0,
          volumeScore: 0,
          emaBounceScore: 0,
          breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
        },
        atSR: ctx.atSR ?? false,
        invalidationOk: ctx.invalidationOk ?? true,
        config: {
          weightedEntryThreshold: ctx.weightedEntryThreshold ?? 50,
          mustHaveSupportResistance: false,
        },
        minScoreAdjustment: adj.winrateAdjustment ?? 0,
        timeAdjustment: adj.timeAdjustment ?? 0,
        perfBoost: adj.perfBoost ?? 0,
        gateScoreThresholdAdjustment: adj.gateThresholdAdjustment ?? 0,
        thresholdAgentFloor: adj.thresholdAgentFloor,
      };

      const result: Tier1Result = runTier1CodeFilter(input);
      return {
        pass: result.passed,
        reason: `Tier1: ${result.passed ? 'PASS' : 'FAIL'} (score=${result.entryScore.totalScore}, atSR=${result.atSR})`,
        data: { tier1: result },
      };
    } catch (err) {
      return { pass: false, reason: `Tier1 filter error: ${err}` };
    }
  }
}