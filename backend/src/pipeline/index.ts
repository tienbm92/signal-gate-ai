/**
 * Pipeline Infrastructure — Barrel exports
 *
 * Pattern: import { Pipeline, PipelineStage, PipelineContext, ... } from '../pipeline';
 */

export { Pipeline } from './Pipeline';
export type {
  PipelineStage,
  PipelineContext,
  StageResult,
  PipelineResult,
} from './types';