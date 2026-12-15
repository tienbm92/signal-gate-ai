/**
 * OutcomeStage — Fill outcome + catch up + collect insight for closed positions.
 *
 * Thin wrapper around positionWorkerV3.fillOutcomeForClosedPosition +
 * catchUpOutcomeFills + collectInsightForClosedPosition.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface ClosedPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  exitReason: string;
  pnlPct?: number;
  pnlUsdt?: number;
  size?: number;
  entryPrice?: number;
  leverage?: number;
  createdAt?: string;
}

export interface OutcomeCtx extends PipelineContext {
  closedPositions: ClosedPosition[];
  filledCount?: number;
  /** Count of positions that failed to fill */
  failedCount?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type FillOutcomeFn = (
  positionId: string,
  symbol: string,
  side: 'LONG' | 'SHORT',
  reason: string,
) => Promise<void>;

export type CatchUpOutcomeFillsFn = () => Promise<number>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class OutcomeStage implements PipelineStage {
  readonly name = 'Outcome';

  private fillOutcome: FillOutcomeFn;
  private catchUpOutcomeFills: CatchUpOutcomeFillsFn;

  constructor(
    fillOutcome: FillOutcomeFn,
    catchUpOutcomeFills: CatchUpOutcomeFillsFn,
  ) {
    this.fillOutcome = fillOutcome;
    this.catchUpOutcomeFills = catchUpOutcomeFills;
  }

  async execute(ctx: OutcomeCtx): Promise<StageResult> {
    const { closedPositions } = ctx;

    let filledCount = 0;
    let failedCount = 0;

    // Step 1: Fill outcomes for explicitly closed positions
    if (closedPositions && closedPositions.length > 0) {
      for (const pos of closedPositions) {
        try {
          await this.fillOutcome(pos.id, pos.symbol, pos.side, pos.exitReason);
          filledCount++;
        } catch {
          failedCount++;
        }
      }
    }

    // Step 2: Catch-up fills for positions closed by ExitManager (bypasses normal closePath)
    try {
      const catchUpCount = await this.catchUpOutcomeFills();
      filledCount += catchUpCount;
    } catch {
      // Non-blocking: catch-up failures don't fail the stage
    }

    ctx.filledCount = filledCount;
    ctx.failedCount = failedCount;

    return {
      pass: true,
      reason: `${filledCount} outcomes filled, ${failedCount} failed`,
      data: { filledCount, failedCount },
    };
  }
}