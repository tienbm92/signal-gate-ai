/**
 * Zod schema for signal domain config.
 * Source: docs/architecture/domains/signal.md
 * Matches: SignalConfig from domains/signal/config.ts
 */

import { z } from 'zod';

// ─── Evidence Weight ──────────────────────────────────────────────────────

export const SignalEvidenceWeightSchema = z.object({
    weight: z.number().min(0).max(1),
});

// ─── Signal Type Rules ────────────────────────────────────────────────────

export const SignalTypeRuleSchema = z.object({
    oversold: z.object({
        rsi_max: z.number().min(0).max(100),
        sr_distance_pct: z.number().positive(),
    }),
    overbought: z.object({
        rsi_min: z.number().min(0).max(100),
        sr_distance_pct: z.number().positive(),
    }),
    volume_spike: z.object({
        volume_min_ratio: z.number().positive(),
    }),
    breakout: z.object({
        level_break_pct: z.number().positive(),
        volume_min_ratio: z.number().positive(),
    }),
});

// ─── MFR Adjustment ───────────────────────────────────────────────────────

export const MFRAdjustmentSchema = z.object({
    low: z.number(),
    moderate: z.number(),
    elevated: z.number(),
    high: z.number(),
});

// ─── Signal Config ────────────────────────────────────────────────────────

export const SignalConfigSchema = z
    .object({
        minScore: z.number().min(0).max(10),
        evidence: z.object({
            rsi: SignalEvidenceWeightSchema,
            macd: SignalEvidenceWeightSchema,
            volume: SignalEvidenceWeightSchema,
            sr_proximity: SignalEvidenceWeightSchema,
            pattern: SignalEvidenceWeightSchema,
            tf_alignment: SignalEvidenceWeightSchema,
        }),
        signalTypes: SignalTypeRuleSchema,
        mfrAdjustment: MFRAdjustmentSchema,
    })
    .superRefine((config, ctx) => {
        const weights = Object.values(config.evidence).map((e: any) => e.weight);
        const sum = weights.reduce((a: number, b: number) => a + b, 0);
        if (sum < 0.95 || sum > 1.05) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Signal evidence weights must sum to ~1.0 (got ${sum.toFixed(3)})`,
            });
        }
    });

export type SignalConfig = z.infer<typeof SignalConfigSchema>;
