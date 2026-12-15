/**
 * CooldownStage — Apply exit cooldowns + record loss for symbol cooldown registry.
 *
 * Thin wrapper around positionWorkerV3.applyExitCooldown.
 * Implements PipelineStage interface for composability.
 */

import type { PipelineStage, PipelineContext, StageResult } from '../../../pipeline/types';

// ─── Context Extension ────────────────────────────────────────────────────

export interface CooldownEntry {
  symbol: string;
  exitReason: string;
  pnlUsdt: number;
  leverage: number;
}

export interface CooldownCtx extends PipelineContext {
  exitedSymbols: CooldownEntry[];
  appliedCount?: number;
}

// ─── DI Types ──────────────────────────────────────────────────────────────

export type ApplyExitCooldownFn = (
  symbol: string,
  exitReason: string,
  pnlUsdt: number,
  leverage: number,
) => Promise<void>;

// ─── Stage ─────────────────────────────────────────────────────────────────

export class CooldownStage implements PipelineStage {
  readonly name = 'Cooldown';

  private applyExitCooldown: ApplyExitCooldownFn;

  constructor(applyExitCooldown: ApplyExitCooldownFn) {
    this.applyExitCooldown = applyExitCooldown;
  }

  async execute(ctx: CooldownCtx): Promise<StageResult> {
    const { exitedSymbols } = ctx;

    if (!exitedSymbols || exitedSymbols.length === 0) {
      return { pass: true, reason: 'No cooldowns to apply' };
    }

    let appliedCount = 0;

    try {
      for (const entry of exitedSymbols) {
        await this.applyExitCooldown(
          entry.symbol,
          entry.exitReason,
          entry.pnlUsdt,
          entry.leverage,
        );
        appliedCount++;
      }

      ctx.appliedCount = appliedCount;

      return {
        pass: true,
        reason: `${appliedCount} cooldown(s) applied`,
        data: { appliedCount },
      };
    } catch (err) {
      return {
        pass: false,
        reason: `Cooldown pipeline failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }
}