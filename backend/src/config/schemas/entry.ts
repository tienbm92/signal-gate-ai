/**
 * Zod schema for entry domain config.
 * Source: docs/architecture/domains/entry.md
 * Matches: EntryConfig from domains/entry/config.ts
 */

import { z } from 'zod';

// ─── Tier 0: Market Trend Filter ──────────────────────────────────────────

export const Tier0ConfigSchema = z.object({
    fear_greed_min: z.number().min(0).max(100),
    btc_4h_change_min: z.number(),
    mfr_max_label: z.enum(['LOW', 'MODERATE', 'ELEVATED']),
});

// ─── Tier 1: Technical Entry ──────────────────────────────────────────────

export const Tier1ConfigSchema = z.object({
    min_score: z.number().int().min(0),
    sr_max_distance_pct: z.number().positive(),
    rsi_long_min: z.number().min(0).max(100),
    rsi_short_max: z.number().min(0).max(100),
    volume_min_ratio: z.number().positive(),
});

// ─── Tier 2: Risk Filter ──────────────────────────────────────────────────

export const Tier2ConfigSchema = z.object({
    min_volume_24h: z.number().positive(),
    min_atr_pct: z.number().min(0),
    max_concurrent_positions: z.number().int().min(1),
});

// ─── Tier 3: Thesis Validation ────────────────────────────────────────────

export const Tier3ConfigSchema = z.object({
    ttl_grace_period_min: z.number().positive(),
    entry_zone_tolerance_pct: z.number().min(0),
});

// ─── Risk Limits ──────────────────────────────────────────────────────────

export const RiskConfigSchema = z.object({
    max_leverage: z.number().positive(),
    max_position_size_usd: z.number().positive(),
    max_total_exposure_usd: z.number().positive(),
});

// ─── Entry Config ─────────────────────────────────────────────────────────

export const EntryConfigSchema = z.object({
    tier0: Tier0ConfigSchema,
    tier1: Tier1ConfigSchema,
    tier2: Tier2ConfigSchema,
    tier3: Tier3ConfigSchema,
    risk: RiskConfigSchema,
});

export type EntryConfig = z.infer<typeof EntryConfigSchema>;
