/**
 * LeadStage — Batch lead evaluate + create predictions.
 *
 * Thin wrapper around scannerWorkerV3.batchLeadEvaluate + createPredictions.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface LeadCtx extends PipelineContext {
  gateResults?: unknown[];
  predictions?: unknown[];
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type BatchLeadEvaluateFn = (qualified: unknown[]) => Promise<unknown[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class LeadStage implements PipelineStage {
  readonly name = 'Lead';

  private batchLeadEvaluate: BatchLeadEvaluateFn;

  constructor(batchLeadEvaluate: BatchLeadEvaluateFn) {
    this.batchLeadEvaluate = batchLeadEvaluate;
  }

  async execute(ctx: LeadCtx): Promise<StageResult> {
    const results = ctx.gateResults;
    if (!results || results.length === 0) {
      return { pass: true, reason: 'No results to evaluate' };
    }

    try {
      const predictions = await this.batchLeadEvaluate(results);
      ctx.predictions = predictions;

      return {
        pass: true,
        reason: `${predictions.length} predictions created`,
        data: { predictions },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `LeadStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
