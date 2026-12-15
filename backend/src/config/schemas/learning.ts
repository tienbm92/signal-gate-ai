/**
 * Zod schema for learning domain config.
 * Source: docs/architecture/domains/learning.md
 * Matches: LearningConfig from domains/learning/config.ts
 */

import { z } from 'zod';

// ─── Pattern Definition ───────────────────────────────────────────────────

export const PatternDefinitionSchema = z.object({
    enabled: z.boolean(),
    max_hold_time_min: z.number().positive().optional(),
    min_pnl_pct: z.number().optional(),
    max_time_min: z.number().positive().optional(),
    max_sl_distance_pct: z.number().positive().optional(),
    min_volume_ratio: z.number().positive().optional(),
});

// ─── Distillation Thresholds ──────────────────────────────────────────────

export const DistillationThresholdsSchema = z.object({
    avoid: z.object({
        min_occurrences: z.number().int().min(1),
        max_win_rate: z.number().min(0).max(1),
    }),
    prioritize: z.object({
        min_occurrences: z.number().int().min(1),
        min_win_rate: z.number().min(0).max(1),
    }),
    early_exit: z.object({
        min_occurrences: z.number().int().min(1),
        max_avg_pnl: z.number(),
    }),
});

// ─── Retention Config ─────────────────────────────────────────────────────

export const RetentionConfigSchema = z.object({
    max_pattern_age_days: z.number().positive(),
    min_occurrences_to_keep: z.number().int().min(1),
});

// ─── Learning Config ──────────────────────────────────────────────────────

export const LearningConfigSchema = z.object({
    patterns: z.record(z.string(), PatternDefinitionSchema),
    distillation: DistillationThresholdsSchema,
    retention: RetentionConfigSchema,
});

export type LearningConfig = z.infer<typeof LearningConfigSchema>;
