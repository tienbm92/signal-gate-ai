/**
 * Pipeline Infrastructure — Core Types
 *
 * Interface-based pipeline pattern for decomposing fat controllers.
 * Each stage implements PipelineStage; Pipeline orchestrates them.
 *
 * Pattern: Stage = 1 concern = 1 class + 1 interface + 1 test file
 * Composability: orchestrator only assembles pipeline, contains zero business logic
 */

// ─── Pipeline Context ──────────────────────────────────────────────────────

/**
 * Context object passed through the pipeline.
 * Stages read from it, write to it via `data` in StageResult.
 * Generic `<T>` allows typed contexts per pipeline.
 */
export type PipelineContext<T extends Record<string, unknown> = Record<string, unknown>> = T;

// ─── Stage ─────────────────────────────────────────────────────────────────

/**
 * Result of a single pipeline stage execution.
 */
export interface StageResult {
  /** Whether the stage passed (continue) or failed (short-circuit) */
  pass: boolean;
  /** Human-readable reason for pass/fail */
  reason: string;
  /** Optional data to merge into the pipeline context for downstream stages */
  data?: Record<string, unknown>;
}

/**
 * A single stage in the pipeline.
 * Each stage = 1 concern. DI constructor receives its dependencies.
 *
 * @template T — The pipeline context type
 */
export interface PipelineStage<T extends Record<string, unknown> = Record<string, unknown>> {
  /** Unique stage name for logging/debugging */
  readonly name: string;

  /**
   * Execute the stage logic.
   * @param ctx — Current pipeline context (read/write via data in result)
   * @returns StageResult — pass=false triggers short-circuit
   */
  execute(ctx: PipelineContext<T>): Promise<StageResult>;
}

// ─── Pipeline Result ───────────────────────────────────────────────────────

/**
 * Result of running the entire pipeline.
 */
export interface PipelineResult {
  /** Whether all stages passed */
  passed: boolean;
  /** If failed, which stage caused it */
  failedAt?: string;
  /** Reason for failure (from the failing stage) */
  reason?: string;
}

// ─── Re-exports ────────────────────────────────────────────────────────────
// Import Pipeline from sibling module (not re-exported here to avoid circular deps).
// Use: import { Pipeline } from './Pipeline';