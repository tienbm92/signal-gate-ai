/**
 * SlGuardStage — SL Guardian: trailing stop, SL/TP recovery, emergency close.
 *
 * Thin wrapper around positionWorkerV3.runSlGuardian.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface SlGuardCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    slPrice?: number | null;
    tpPrice?: number | null;
    size: number;
    leverage: number;
    unrealizedPnlPct: number;
    createdAt: string;
  }>;
  priceMap: Map<string, number>;
  guardedCount?: number;
  emergencyClosed?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type RunSlGuardianFn = (
  positions: SlGuardCtx['positions'],
  priceMap: Map<string, number>,
) => Promise<{ guardedCount: number; emergencyClosed: number }>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class SlGuardStage implements PipelineStage {
  readonly name = 'SlGuard';

  private runSlGuardian: RunSlGuardianFn;

  constructor(runSlGuardian: RunSlGuardianFn) {
    this.runSlGuardian = runSlGuardian;
  }

  async execute(ctx: SlGuardCtx): Promise<StageResult> {
    const { positions, priceMap } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to guard' };
    }

    if (!priceMap || priceMap.size === 0) {
      return { pass: true, reason: 'No price data for SL guarding' };
    }

    try {
      const result = await this.runSlGuardian(positions, priceMap);
      ctx.guardedCount = result.guardedCount;
      ctx.emergencyClosed = result.emergencyClosed;

      return {
        pass: true,
        reason: `${result.guardedCount} positions guarded, ${result.emergencyClosed} emergency closed`,
        data: { guardedCount: result.guardedCount, emergencyClosed: result.emergencyClosed },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `SlGuard failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}