/**
 * Zod schemas for market domain config (MFR + Direction).
 * Source: docs/architecture/domains/market.md
 * Matches: MFRConfig, DirectionConfig from domains/market/config.ts
 */

import { z } from 'zod';

// ─── Evidence Weight ──────────────────────────────────────────────────────

export const EvidenceWeightSchema = z.object({
    weight: z.number().min(0).max(1),
    enabled: z.boolean(),
});

// ─── Direction Evidence Weight ────────────────────────────────────────────

export const DirectionEvidenceWeightSchema = z.object({
    weight: z.number().min(0).max(1),
});

// ─── MFR Config ───────────────────────────────────────────────────────────

export const MFRConfigSchema = z
    .object({
        evidence: z.object({
            regime_type: EvidenceWeightSchema,
            atr_spike: EvidenceWeightSchema,
            adx_extreme: EvidenceWeightSchema,
            volume_anomaly: EvidenceWeightSchema,
            funding_rate: EvidenceWeightSchema,
            oi_change: EvidenceWeightSchema,
            correlation_break: EvidenceWeightSchema,
        }),
        thresholds: z.object({
            low: z.number(),
            moderate: z.number(),
            elevated: z.number(),
            high: z.number(),
        }),
    })
    .superRefine((config, ctx) => {
        const weights = Object.values(config.evidence).map((e: any) => e.weight);
        const sum = weights.reduce((a: number, b: number) => a + b, 0);
        if (sum < 0.90 || sum > 1.10) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `MFR evidence weights must sum to ~1.0 (got ${sum.toFixed(3)})`,
            });
        }
        const { low, moderate, elevated, high } = config.thresholds;
        if (!(low < moderate && moderate <= elevated && elevated < high)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `MFR thresholds must be ordered: low(${low}) < moderate(${moderate}) <= elevated(${elevated}) < high(${high})`,
            });
        }
    });

export type MFRConfig = z.infer<typeof MFRConfigSchema>;

// ─── Direction Config ─────────────────────────────────────────────────────

export const DirectionConfigSchema = z
    .object({
        evidence: z.object({
            btc_ema: DirectionEvidenceWeightSchema,
            btc_4h_change: DirectionEvidenceWeightSchema,
            rsi_momentum: DirectionEvidenceWeightSchema,
            orderbook_imbalance: DirectionEvidenceWeightSchema,
            funding_rate: DirectionEvidenceWeightSchema,
        }),
        thresholds: z.object({
            conflict_min: z.number(),
            neutral_max: z.number(),
            signal_min: z.number(),
        }),
    })
    .superRefine((config, ctx) => {
        const weights = Object.values(config.evidence).map((e: any) => e.weight);
        const sum = weights.reduce((a: number, b: number) => a + b, 0);
        if (sum < 0.90 || sum > 1.10) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Direction evidence weights must sum to ~1.0 (got ${sum.toFixed(3)})`,
            });
        }
        const { conflict_min, neutral_max, signal_min } = config.thresholds;
        if (signal_min <= neutral_max) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Direction signal_min(${signal_min}) must be > neutral_max(${neutral_max})`,
            });
        }
    });

export type DirectionConfig = z.infer<typeof DirectionConfigSchema>;

// ─── Market Data Cache Config ─────────────────────────────────────────────

export const MarketDataCacheConfigSchema = z.object({
    ttlMs: z.number().positive(),
    symbols: z.array(z.string()).min(1),
    timeframes: z.array(z.string()).min(1),
});

export type MarketDataCacheConfig = z.infer<typeof MarketDataCacheConfigSchema>;
