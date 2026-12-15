/**
 * Zod schema for position domain config.
 * Source: docs/architecture/domains/position.md
 * Matches: PositionConfig from domains/position/config.ts
 */

import { z } from 'zod';

// ─── State Thresholds ─────────────────────────────────────────────────────

export const StateThresholdsConfigSchema = z.object({
    emergency_close_pnl_pct: z.number().negative(),
    profit_zone_min_pct: z.number().positive(),
    lock_breakeven_min_pct: z.number().positive(),
    lock_breakeven_min_time_min: z.number().positive(),
    scale_out_min_pct: z.number().positive(),
    scale_out_max_drawdown_pct: z.number().positive(),
    scale_out_min_time_min: z.number().positive(),
    scale_out_close_pct: z.number().min(0).max(100),
    stale_max_time_min: z.number().positive(),
    tighten_sl_stale_time_min: z.number().positive(),
});

// ─── Trailing Config ──────────────────────────────────────────────────────

export const TrailingConfigSchema = z.object({
    chandelier_atr_multiplier: z.number().positive(),
    mtf_timeframes: z.array(z.string()).min(1),
    breakeven_add_fee_pct: z.number().min(0),
    trail_min_move_pct: z.number().min(0),
});

// ─── Drawdown Config ──────────────────────────────────────────────────────

export const DrawdownConfigSchema = z
    .object({
        high_urgency_pct: z.number().min(0).max(100),
        medium_urgency_pct: z.number().min(0).max(100),
        low_urgency_pct: z.number().min(0).max(100),
    })
    .superRefine((config, ctx) => {
        const { low_urgency_pct, medium_urgency_pct, high_urgency_pct } = config;
        if (!(low_urgency_pct < medium_urgency_pct && medium_urgency_pct <= high_urgency_pct)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Drawdown thresholds must be ordered: low(${low_urgency_pct}) < medium(${medium_urgency_pct}) <= high(${high_urgency_pct})`,
            });
        }
    });

// ─── Position Config ──────────────────────────────────────────────────────

export const PositionConfigSchema = z.object({
    states: StateThresholdsConfigSchema,
    trailing: TrailingConfigSchema,
    drawdown: DrawdownConfigSchema,
});

export type PositionConfig = z.infer<typeof PositionConfigSchema>;
