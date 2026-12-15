/**
 * GuardStage — Guard positions: verify SL/TP, recover naked positions,
 * trail stop-loss, check breakeven, emergency close.
 *
 * Thin wrapper around SLGuardianV3.guardPositions.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface GuardCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry: number;
    quantity: number;
    leverage?: number;
    current?: number;
    pnlPct?: number;
    pnlPeak?: number;
    createdAt?: string;
    gateScore?: number;
  }>;
  priceMap: Map<string, number>;
  guardedCount?: number;
  recoveredCount?: number;
  emergencyClosed?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

/** Result of SLGuardian guardPositions */
export interface GuardResult {
  symbol: string;
  side: string;
  hasSL: boolean;
  recovered: boolean;
  recoveredPrice: number | null;
  error?: string;
}

export type GuardPositionsFn = (
  positions: GuardCtx['positions'],
) => Promise<GuardResult[]>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class GuardStage implements PipelineStage {
  readonly name = 'Guard';

  private guardPositions: GuardPositionsFn;

  constructor(guardPositions: GuardPositionsFn) {
    this.guardPositions = guardPositions;
  }

  async execute(ctx: GuardCtx): Promise<StageResult> {
    const { positions } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to guard' };
    }

    try {
      const results = await this.guardPositions(positions);

      const guardedCount = results.length;
      const recoveredCount = results.filter(r => r.recovered).length;
      const emergencyClosed = results.filter(r => !r.hasSL && !r.recovered).length;

      ctx.guardedCount = guardedCount;
      ctx.recoveredCount = recoveredCount;
      ctx.emergencyClosed = emergencyClosed;

      return {
        pass: true,
        reason: `${guardedCount} positions guarded, ${recoveredCount} recovered, ${emergencyClosed} emergency closed`,
        data: { guardedCount, recoveredCount, emergencyClosed },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `GuardStage failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}
