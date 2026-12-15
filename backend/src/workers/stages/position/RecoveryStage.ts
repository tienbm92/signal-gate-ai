/**
 * RecoveryStage — Recovery mode + emergency close for at-risk positions.
 *
 * Thin wrapper around positionWorkerV3.runRecoveryMode + needsRecoveryMode.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface RecoveryCtx extends PipelineContext {
  positions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    stopLoss: number | null;
    unrealizedPnlPct: number;
    size: number;
    leverage: number;
    state: string;
    createdAt: string;
    gateScoreAtEntry?: number | null;
  }>;
  priceMap: Map<string, number>;
  recoveryCount?: number;
  emergencyClosed?: number;
  /** Dynamic threshold (negative, e.g. -3.5) — positions below this enter recovery */
  recoveryThreshold?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type RunRecoveryModeFn = (
  position: RecoveryCtx['positions'][number],
  currentPrice: number,
  pnlPercent: number,
) => Promise<boolean>; // true = continue monitoring, false = emergency closed

export type NeedsRecoveryModeFn = (
  pnlPercent: number,
  symbol: string,
  openPositionsCount: number,
) => Promise<boolean>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class RecoveryStage implements PipelineStage {
  readonly name = 'Recovery';

  private runRecoveryMode: RunRecoveryModeFn;
  private needsRecoveryMode: NeedsRecoveryModeFn;

  constructor(
    runRecoveryMode: RunRecoveryModeFn,
    needsRecoveryMode: NeedsRecoveryModeFn,
  ) {
    this.runRecoveryMode = runRecoveryMode;
    this.needsRecoveryMode = needsRecoveryMode;
  }

  async execute(ctx: RecoveryCtx): Promise<StageResult> {
    const { positions, priceMap } = ctx;

    if (!positions || positions.length === 0) {
      return { pass: true, reason: 'No positions to check for recovery' };
    }

    let recoveryCount = 0;
    let emergencyClosed = 0;

    try {
      for (const position of positions) {
        const currentPrice = priceMap.get(position.symbol);
        if (!currentPrice) continue;

        const pnlPercent = position.unrealizedPnlPct;

        // Check if position needs recovery mode
        const needsRecovery = await this.needsRecoveryMode(
          pnlPercent,
          position.symbol,
          positions.length,
        );

        if (!needsRecovery) continue;

        recoveryCount++;

        // Run recovery mode — false means emergency closed
        const shouldContinue = await this.runRecoveryMode(position, currentPrice, pnlPercent);
        if (!shouldContinue) {
          emergencyClosed++;
        }
      }

      ctx.recoveryCount = recoveryCount;
      ctx.emergencyClosed = emergencyClosed;

      return {
        pass: true,
        reason: `${recoveryCount} position(s) in recovery, ${emergencyClosed} emergency closed`,
        data: { recoveryCount, emergencyClosed },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `Recovery pipeline failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}