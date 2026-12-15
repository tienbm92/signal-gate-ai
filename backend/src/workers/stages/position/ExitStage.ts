/**
 * ExitStage — Deterministic exit pipeline: SL → TP → Recovery → Time-based.
 *
 * Thin wrapper around positionWorkerV3.processAllPositions + closePosition.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface ExitStageCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    state: string;
    unrealizedPnlPct: number;
    size: number;
    leverage: number;
    isContra?: boolean;
    createdAt: string;
  }>;
  priceMap: Map<string, number>;
  exitedIds?: Set<string>;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type ProcessAllPositionsFn = (
  positions: ExitStageCtx['positions'],
  priceMap: Map<string, number>,
) => Promise<Set<string>>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class ExitStage implements PipelineStage {
  readonly name = 'Exit';

  private processAllPositions: ProcessAllPositionsFn;

  constructor(processAllPositions: ProcessAllPositionsFn) {
    this.processAllPositions = processAllPositions;
  }

  async execute(ctx: ExitStageCtx): Promise<StageResult> {
    const { positions, priceMap } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to process' };
    }

    if (!priceMap || priceMap.size === 0) {
      return { pass: true, reason: 'No price data available' };
    }

    try {
      const exitedIds = await this.processAllPositions(positions, priceMap);
      ctx.exitedIds = exitedIds;

      return {
        pass: true,
        reason: `${exitedIds.size} position(s) exited, ${positions.length - exitedIds.size} active`,
        data: { exitedIds: Array.from(exitedIds) },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `Exit pipeline failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}