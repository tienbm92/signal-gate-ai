/**
 * GateStage — Batch gate evaluate + fallback.
 *
 * Thin wrapper around scannerWorkerV3.batchGateEvaluate.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface GateCtx extends PipelineContext {
  scanResults?: unknown[];
  gateResults?: unknown[];
  marketBias?: string;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type BatchGateEvaluateFn = (briefs: unknown[], marketBias?: string) => Promise<unknown[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class GateStage implements PipelineStage {
  readonly name = 'Gate';

  private batchGateEvaluate: BatchGateEvaluateFn;

  constructor(batchGateEvaluate: BatchGateEvaluateFn) {
    this.batchGateEvaluate = batchGateEvaluate;
  }

  async execute(ctx: GateCtx): Promise<StageResult> {
    const results = ctx.scanResults;
    if (!results || results.length === 0) {
      return { pass: true, reason: 'No results to gate' };
    }

    try {
      const gateResults = await this.batchGateEvaluate(results, ctx.marketBias);
      ctx.gateResults = gateResults;

      return {
        pass: true,
        reason: `${gateResults.length} symbols gated`,
        data: { gateResults },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `GateStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
