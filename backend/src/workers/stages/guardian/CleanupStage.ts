/**
 * CleanupStage — Cancel duplicate orders, force-close emergency positions.
 *
 * Thin wrapper around SLGuardianV3.cancelDuplicateOrders + forceClose.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface CleanupCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry: number;
    quantity: number;
    emergencyClose?: boolean;
  }>;
  /** IDs of positions that were emergency-closed by GuardStage */
  emergencyCloseIds?: Set<string>;
  cleanedCount?: number;
  cancelledCount?: number;
  forceClosedCount?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export interface CleanupEntry {
  id: string;
  symbol: string;
  cancelled: boolean;
  forceClosed: boolean;
  error?: string;
}

export type RunCleanupFn = (
  positions: CleanupCtx['positions'],
  emergencyCloseIds?: Set<string>,
) => Promise<CleanupEntry[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class CleanupStage implements PipelineStage {
  readonly name = 'Cleanup';

  private runCleanup: RunCleanupFn;

  constructor(runCleanup: RunCleanupFn) {
    this.runCleanup = runCleanup;
  }

  async execute(ctx: CleanupCtx): Promise<StageResult> {
    const { positions, emergencyCloseIds } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to cleanup' };
    }

    try {
      const results = await this.runCleanup(positions, emergencyCloseIds);

      const cancelledCount = results.filter(r => r.cancelled).length;
      const forceClosedCount = results.filter(r => r.forceClosed).length;
      const cleanedCount = cancelledCount + forceClosedCount;

      ctx.cleanedCount = cleanedCount;
      ctx.cancelledCount = cancelledCount;
      ctx.forceClosedCount = forceClosedCount;

      return {
        pass: true,
        reason: `${cancelledCount} cancelled, ${forceClosedCount} force-closed`,
        data: { cleanedCount, cancelledCount, forceClosedCount },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `CleanupStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
