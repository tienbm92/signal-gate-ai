/**
 * Position Worker Pipeline Stages — Barrel exports
 */

export { ExitStage } from './ExitStage';
export type { ExitStageCtx, ProcessAllPositionsFn } from './ExitStage';

export { RecoveryStage } from './RecoveryStage';
export type { RecoveryCtx, RunRecoveryModeFn, NeedsRecoveryModeFn } from './RecoveryStage';

export { SlGuardStage } from './SlGuardStage';
export type { SlGuardCtx, RunSlGuardianFn } from './SlGuardStage';

export { OutcomeStage } from './OutcomeStage';
export type { OutcomeCtx, ClosedPosition, FillOutcomeFn, CatchUpOutcomeFillsFn } from './OutcomeStage';

export { CooldownStage } from './CooldownStage';
export type { CooldownCtx, CooldownEntry, ApplyExitCooldownFn } from './CooldownStage';