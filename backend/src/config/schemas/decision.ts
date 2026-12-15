/**
 * Zod schema for decision domain config.
 * Source: docs/architecture/domains/decision.md
 * Matches: DecisionConfig from domains/decision/config.ts
 */

import { z } from 'zod';

// ─── Alignment Rule ───────────────────────────────────────────────────────

export const AlignmentRuleSchema = z.object({
    bullish_threshold: z.number().optional(),
    bearish_threshold: z.number().optional(),
    conflict_threshold: z.number().optional(),
});

// ─── Alignment Config ─────────────────────────────────────────────────────

export const AlignmentConfigSchema = z.object({
    oversold: AlignmentRuleSchema,
    overbought: AlignmentRuleSchema,
    volume_spike: AlignmentRuleSchema,
    breakout: AlignmentRuleSchema,
});

// ─── Confirmation Config ──────────────────────────────────────────────────

export const ConfirmationConfigSchema = z.object({
    volume_min_ratio: z.number().positive(),
    mtf_min_adx: z.number().min(0),
    sr_max_distance_pct: z.number().positive(),
    strong_min_confirms: z.number().int().min(1),
    weak_min_confirms: z.number().int().min(1),
});

// ─── Confidence Config ────────────────────────────────────────────────────

export const ConfidenceConfigSchema = z.object({
    strong_base: z.number().min(0).max(1),
    strong_per_confirm: z.number().min(0).max(1),
    weak: z.number().min(0).max(1),
    min_gate_score_for_weak: z.number().int().min(0),
});

// ─── Zone Config ──────────────────────────────────────────────────────────

export const ZonesConfigSchema = z.object({
    entry_atr_multiplier: z.number().positive(),
    invalidation_atr_multiplier: z.number().positive(),
    target_atr_multiplier: z.number().positive(),
});

// ─── TTL Config ───────────────────────────────────────────────────────────

export const TTLConfigSchema = z.object({
    '15m': z.number().positive(),
    '1h': z.number().positive(),
    '4h': z.number().positive(),
});

// ─── Decision Config ──────────────────────────────────────────────────────

export const DecisionConfigSchema = z.object({
    method: z.literal('decision_tree'),
    alignment: AlignmentConfigSchema,
    confirmation: ConfirmationConfigSchema,
    confidence: ConfidenceConfigSchema,
    zones: ZonesConfigSchema,
    ttl: TTLConfigSchema,
});

export type DecisionConfig = z.infer<typeof DecisionConfigSchema>;
