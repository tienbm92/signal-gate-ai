/**
 * Pipeline — Composable Stage Orchestrator
 *
 * Runs an ordered sequence of PipelineStage instances.
 * Short-circuits on first failure (pass=false).
 * Merges stage data into context for downstream stages.
 *
 * Pattern: Constructor receives stages via DI — zero business logic.
 * Usage:
 *   const pipeline = new Pipeline([new MarketDataStage(deps), new RiskStage(deps)]);
 *   const result = await pipeline.run(ctx);
 */

import type { PipelineStage, PipelineContext, PipelineResult } from './types';

export class Pipeline<T extends Record<string, unknown> = Record<string, unknown>> {
  /** Ordered list of stages */
  private readonly stages: PipelineStage<T>[];

  /**
   * @param stages — Ordered array of PipelineStage instances (DI)
   */
  constructor(stages: PipelineStage<T>[]) {
    this.stages = stages;
  }

  /**
   * Run all stages in order.
   * Short-circuits on first failure, merging data from passed stages into context.
   *
   * @param ctx — Initial pipeline context
   * @returns PipelineResult — passed=true if all stages pass
   */
  async run(ctx: PipelineContext<T>): Promise<PipelineResult> {
    for (const stage of this.stages) {
      const result = await stage.execute(ctx);

      if (!result.pass) {
        return {
          passed: false,
          failedAt: stage.name,
          reason: result.reason,
        };
      }

      // Merge stage data into context for downstream stages
      if (result.data) {
        Object.assign(ctx, result.data);
      }
    }

    return { passed: true };
  }

  /** Number of stages in this pipeline */
  get stageCount(): number {
    return this.stages.length;
  }
}