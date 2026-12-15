/**
 * Zod schema for unified score configuration.
 * Covers: signal (evidence array), entry, decision, dynamicAdjustments.
 * Source: docs/plans/score-config-unification.md
 */

import { z } from 'zod';

// ─── Evidence Definition (array-based, extensible) ───────────────────────

export const EvidenceDefSchema = z.object({
    type: z.string().min(1),
    weight: z.number().min(0).max(1),
    enabled: z.boolean().default(true),
});

// ─── MFR Adjustment ──────────────────────────────────────────────────────

export const MFRAdjustmentSchema = z.object({
    low: z.number(),
    moderate: z.number(),
    elevated: z.number(),
    high: z.number(),
});

// ─── Signal Types ────────────────────────────────────────────────────────

export const SignalTypesSchema = z.object({
    oversold: z.object({
        rsi_max: z.number(),
        sr_distance_pct: z.number(),
    }),
    overbought: z.object({
        rsi_min: z.number(),
        sr_distance_pct: z.number(),
    }),
    volume_spike: z.object({
        volume_min_ratio: z.number(),
    }),
    breakout: z.object({
        level_break_pct: z.number(),
        volume_min_ratio: z.number(),
    }),
});

// ─── Signal Config ───────────────────────────────────────────────────────

export const SignalConfigSchema = z.object({
    minScore: z.number().min(0).max(10),
    evidence: z.array(EvidenceDefSchema).min(1),
    mfrAdjustment: MFRAdjustmentSchema,
    signalTypes: SignalTypesSchema,
}).refine((data) => {
    const weights = data.evidence.filter(e => e.enabled).map(e => e.weight);
    const sum = weights.reduce((a, b) => a + b, 0);
    return Math.abs(sum - 1.0) <= 0.01;
}, { message: 'Enabled evidence weights must sum to ~1.0' });

// ─── Entry Config ────────────────────────────────────────────────────────

export const Tier0ConfigSchema = z.object({
    fear_greed_min: z.number().min(0).max(100),
    btc_4h_change_min: z.number(),
    mfr_max_label: z.enum(['LOW', 'MODERATE', 'ELEVATED']),
});

export const Tier1ConfigSchema = z.object({
    min_score: z.number().int().min(0),
    sr_max_distance_pct: z.number().positive(),
    rsi_long_min: z.number().min(0).max(100),
    rsi_short_max: z.number().min(0).max(100),
    volume_min_ratio: z.number().positive(),
});

export const Tier2ConfigSchema = z.object({
    min_volume_24h: z.number().positive(),
    min_atr_pct: z.number().min(0),
    max_concurrent_positions: z.number().int().min(1),
});

export const Tier3ConfigSchema = z.object({
    ttl_grace_period_min: z.number().positive(),
    entry_zone_tolerance_pct: z.number().min(0),
    edge_floor: z.number().min(0).max(1).optional(),
    max_sl_distance_atr: z.object({
        high_score: z.number().positive().optional(),
        mid_score: z.number().positive().optional(),
        low_score: z.number().positive().optional(),
    }).optional(),
});

export const RiskConfigSchema = z.object({
    max_leverage: z.number().positive(),
    max_position_size_usd: z.number().positive(),
    max_total_exposure_usd: z.number().positive(),
});

export const EntryConfigSchema = z.object({
    tier0: Tier0ConfigSchema,
    tier1: Tier1ConfigSchema,
    tier2: Tier2ConfigSchema,
    tier3: Tier3ConfigSchema,
    risk: RiskConfigSchema,
});

// ─── Decision Config ─────────────────────────────────────────────────────

export const AlignmentRuleSchema = z.object({
    bullish_threshold: z.number().optional(),
    bearish_threshold: z.number().optional(),
    conflict_threshold: z.number().optional(),
});

export const AlignmentConfigSchema = z.object({
    oversold: AlignmentRuleSchema,
    overbought: AlignmentRuleSchema,
    volume_spike: AlignmentRuleSchema,
    breakout: AlignmentRuleSchema,
});

export const ConfirmationConfigSchema = z.object({
    volume_min_ratio: z.number().positive(),
    mtf_min_adx: z.number(),
    sr_max_distance_pct: z.number().positive(),
    strong_min_confirms: z.number().int().min(1),
    weak_min_confirms: z.number().int().min(1),
});

export const ConfidenceConfigSchema = z.object({
    strong_base: z.number().min(0).max(1),
    strong_per_confirm: z.number().min(0).max(1),
    weak: z.number().min(0).max(1),
    min_gate_score_for_weak: z.number().min(0).max(10),
});

export const ZonesConfigSchema = z.object({
    entry_atr_multiplier: z.number().positive(),
    invalidation_atr_multiplier: z.number().positive(),
    target_atr_multiplier: z.number().positive(),
});

export const TTLConfigSchema = z.object({
    '15m': z.number().positive(),
    '1h': z.number().positive(),
    '4h': z.number().positive(),
});

export const DecisionConfigSchema = z.object({
    alignment: AlignmentConfigSchema,
    confirmation: ConfirmationConfigSchema,
    confidence: ConfidenceConfigSchema,
    zones: ZonesConfigSchema,
    ttl: TTLConfigSchema,
});

// ─── Dynamic Adjustments ─────────────────────────────────────────────────

export const GateScoreThresholdsSchema = z.object({
    '75_plus': z.number(),
    '60_to_74': z.number(),
    '40_to_59': z.number(),
    'below_40': z.number(),
});

export const LeverageThresholdsSchema = z.object({
    '1_to_2': z.number(),
    '3_to_5': z.number(),
    '6_to_9': z.number(),
    '10_plus': z.number(),
});

export const EmergencyThresholdConfigSchema = z.object({
    enabled: z.boolean().default(true),
    byGateScore: GateScoreThresholdsSchema,
    fallbackByLeverage: LeverageThresholdsSchema,
});

export const PositionAgeGuardSchema = z.object({
    minMinutes: z.number().positive(),
});

export const LossStreakBoostSchema = z.object({
    minTrades: z.number().int().min(1),
    maxWinRate: z.number().min(0).max(1),
    scoreBoost: z.number(),
});

export const SymbolCooldownSchema = z.object({
    lossStreakBoost: LossStreakBoostSchema,
});

export const TimeWindowSchema = z.object({
    start: z.string().regex(/^\d{2}:\d{2}$/),
    end: z.string().regex(/^\d{2}:\d{2}$/),
    scoreBoost: z.number(),
    reason: z.string().optional(),
});

export const TimeBasedConfigSchema = z.object({
    enabled: z.boolean().default(true),
    timezone: z.string().default('Asia/Ho_Chi_Minh'),
    windows: z.array(TimeWindowSchema).min(1),
});

// ─── Circuit Breaker Config ──────────────────────────────────────────────

export const CircuitBreakerConfigSchema = z.object({
    enabled: z.boolean().default(true),
    /** Consecutive STOP_LOSS to trigger symbol-level block */
    symbolSlThreshold: z.number().int().min(1).max(10).default(3),
    /** Window for counting symbol SL (hours) */
    symbolSlWindowHours: z.number().min(1).max(24).default(4),
    /** Symbol block duration after threshold hit (hours) */
    symbolBlockDurationHours: z.number().min(1).max(72).default(4),
    /** Global STOP_LOSS count in window to trigger global block */
    globalSlThreshold: z.number().int().min(1).max(50).default(10),
    /** Window for global SL count (hours) */
    globalSlWindowHours: z.number().min(1).max(24).default(4),
    /** Global block duration (hours) */
    globalBlockDurationHours: z.number().min(1).max(24).default(2),
    /** Max consecutive losses before circuit breaker trips */
    maxConsecutiveLosses: z.number().int().min(2).max(10).default(4),
    /** Allow 1 test trade after block expires */
    testTradeAfterUnblock: z.boolean().default(true),
    /** Test trade max size as fraction of normal (0.3 = 30%) */
    testTradeSizeRatio: z.number().min(0.1).max(0.5).default(0.3),
});

export type CircuitBreakerConfig = z.infer<typeof CircuitBreakerConfigSchema>;

export const DynamicAdjustmentsSchema = z.object({
    emergencyThreshold: EmergencyThresholdConfigSchema,
    positionAgeGuard: PositionAgeGuardSchema,
    symbolCooldown: SymbolCooldownSchema,
    timeBased: TimeBasedConfigSchema,
    circuitBreaker: CircuitBreakerConfigSchema.optional(),
    /** Score-driven exit thresholds — read by SLGuardianV3, PositionWorker, StateMachine.
     *  Source: docs/plans/score-driven-exits.md
     *  Tiers: high (7-10), mid (5-6.9), low (<5) on 0-10 gate score scale.
     */
    exitThresholds: z.object({
        emergencyOverrides: z.object({
            enabled: z.boolean().optional(),
            pnlMultiplier: z.number().positive().optional(),
        }).optional(),
        high: z.object({
            scoreRange: z.string().optional(),
            emergencySlPct: z.number(),
            drawdownExitPct: z.number().positive(),
            positionAgeGuardMin: z.number().positive(),
            lockBeMinPct: z.number().positive(),
            lockBeMinTimeMin: z.number().positive(),
            scaleOutMinPct: z.number().positive(),
            scaleOutMinTimeMin: z.number().positive(),
            staleTimeStopMin: z.number().positive(),
            tightenSlTimeMin: z.number().positive(),
            emergencyOverrideMin: z.number().nonnegative().optional(),
        }),
        mid: z.object({
            scoreRange: z.string().optional(),
            emergencySlPct: z.number(),
            drawdownExitPct: z.number().positive(),
            positionAgeGuardMin: z.number().positive(),
            lockBeMinPct: z.number().positive(),
            lockBeMinTimeMin: z.number().positive(),
            scaleOutMinPct: z.number().positive(),
            scaleOutMinTimeMin: z.number().positive(),
            staleTimeStopMin: z.number().positive(),
            tightenSlTimeMin: z.number().positive(),
            emergencyOverrideMin: z.number().nonnegative().optional(),
        }),
        low: z.object({
            scoreRange: z.string().optional(),
            emergencySlPct: z.number(),
            drawdownExitPct: z.number().positive(),
            positionAgeGuardMin: z.number().positive(),
            lockBeMinPct: z.number().positive(),
            lockBeMinTimeMin: z.number().positive(),
            scaleOutMinPct: z.number().positive(),
            scaleOutMinTimeMin: z.number().positive(),
            staleTimeStopMin: z.number().positive(),
            tightenSlTimeMin: z.number().positive(),
            emergencyOverrideMin: z.number().nonnegative().optional(),
        }),
    }).optional(),
    /** Score-driven position sizing — read by EntryWorker.
     *  Source: docs/plans/dynamic-position-sizing.md
     */
    positionSizing: z.object({
        enabled: z.boolean().default(true),
        basePct: z.number().positive(),
        maxPctPerPosition: z.number().positive(),
        maxConcurrentPositions: z.number().int().min(1),
        maxTotalExposurePct: z.number().positive(),
        scoreMultiplier: z.object({
            numerator: z.number().positive(),
            denominator: z.number().positive(),
            minMultiplier: z.number().positive(),
            maxMultiplier: z.number().positive(),
        }),
        balanceThresholds: z.object({
            low: z.object({ below: z.number().positive(), basePct: z.number().positive() }),
            normal: z.object({ below: z.number().positive(), basePct: z.number().positive() }),
            high: z.object({ below: z.number().positive(), basePct: z.number().positive() }),
        }),
        volatilityAdjustment: z.object({
            atrThreshold: z.number().positive(),
            highVolMultiplier: z.number().positive(),
            extremeVolMultiplier: z.number().positive(),
        }),
    }).optional(),
    /** Score-driven entry threshold adjustments — applied to Tier 1 requiredScore.
     *  Source: docs/plans/phase-4-dynamic-improvements.md (G1)
     */
    entryThresholds: z.object({
        enabled: z.boolean().default(true),
        byGateScore: z.object({
            high: z.object({ scoreRange: z.string(), adjustment: z.number(), reason: z.string() }),
            mid: z.object({ scoreRange: z.string(), adjustment: z.number(), reason: z.string() }),
            low: z.object({ scoreRange: z.string(), adjustment: z.number(), reason: z.string() }),
        }),
        fallbackAdjustment: z.number().default(5),
    }).optional(),
    /** Score-driven leverage multiplier — applied to dynamic leverage calculation.
     *  Source: docs/plans/phase-4-dynamic-improvements.md (G2)
     */
    leverage: z.object({
        enabled: z.boolean().default(true),
        byGateScore: z.object({
            high: z.object({ scoreRange: z.string(), multiplier: z.number(), reason: z.string() }),
            mid: z.object({ scoreRange: z.string(), multiplier: z.number(), reason: z.string() }),
            low: z.object({ scoreRange: z.string(), multiplier: z.number(), reason: z.string() }),
        }),
        fallbackMultiplier: z.number().default(0.8),
    }).optional(),
    /** Score-driven entry zone width multiplier — higher score = narrower zone.
     *  Source: docs/plans/phase-4-dynamic-improvements.md (G3)
     */
    entryZone: z.object({
        enabled: z.boolean().default(true),
        byGateScore: z.object({
            high: z.object({ scoreRange: z.string(), bufferMultiplier: z.number(), reason: z.string() }),
            mid: z.object({ scoreRange: z.string(), bufferMultiplier: z.number(), reason: z.string() }),
            low: z.object({ scoreRange: z.string(), bufferMultiplier: z.number(), reason: z.string() }),
        }),
        fallbackMultiplier: z.number().default(1.0),
    }).optional(),
});

// ─── Phase 3 P0: Symbol Filter & Time Filter ─────────────────────────────

export const SymbolFilterSchema = z.object({
    blacklist: z.array(z.string()).optional(),
    whitelist: z.object({
        morning: z.array(z.string()).optional(),
    }).optional(),
}).optional();

export const TimeSlotSchema = z.object({
    hours: z.array(z.number().min(0).max(23)),
    scanIntervalMs: z.number().positive(),
});

export const TimeFilterSchema = z.object({
    night: TimeSlotSchema,
    morning: TimeSlotSchema,
    afternoon: TimeSlotSchema,
}).optional();

// ─── Phase 3 P2: Profit Protection ───────────────────────────────────────

export const ProfitProtectionTierSchema = z.object({
    peakThreshold: z.number().positive(),
    scaleOutRatio: z.number().min(0).max(1),
});

export const ProfitProtectionSchema = z.object({
    high: ProfitProtectionTierSchema,
    mid: ProfitProtectionTierSchema,
    low: ProfitProtectionTierSchema,
}).optional();

// ─── Score Config (root) ─────────────────────────────────────────────────

export const ScoreConfigSchema = z.object({
    version: z.string(),
    signal: SignalConfigSchema,
    entry: EntryConfigSchema,
    decision: DecisionConfigSchema,
    dynamicAdjustments: DynamicAdjustmentsSchema,
    symbolFilter: SymbolFilterSchema,
    timeFilter: TimeFilterSchema,
    profitProtection: ProfitProtectionSchema,
});

// ─── Inferred Types ──────────────────────────────────────────────────────

export type EvidenceDef = z.infer<typeof EvidenceDefSchema>;
export type SignalConfig = z.infer<typeof SignalConfigSchema>;
export type EntryConfig = z.infer<typeof EntryConfigSchema>;
export type DecisionConfig = z.infer<typeof DecisionConfigSchema>;
export type DynamicAdjustments = z.infer<typeof DynamicAdjustmentsSchema>;
export type ScoreConfig = z.infer<typeof ScoreConfigSchema>;

// ─── Validation Helpers ──────────────────────────────────────────────────

/**
 * Validate score config and return parsed data or error details.
 * Uses safeParse for detailed error reporting.
 */
export function validateScoreConfig(raw: unknown): { success: true; data: ScoreConfig } | { success: false; errors: string[] } {
    const result = ScoreConfigSchema.safeParse(raw);
    if (result.success) {
        // Additional validation: evidence weights should sum ~1.0
        const weights = result.data.signal.evidence.filter(e => e.enabled).map(e => e.weight);
        const sum = weights.reduce((a, b) => a + b, 0);
        if (sum === 0) {
            return { success: false, errors: ['No enabled evidence found'] };
        }
        if (Math.abs(sum - 1.0) > 0.01) {
            return { success: false, errors: [`Enabled evidence weights sum to ${sum.toFixed(2)}, expected ~1.0`] };
        }

        // Additional validation: evidence types must be unique
        const types = result.data.signal.evidence.map(e => e.type);
        const uniqueTypes = new Set(types);
        if (uniqueTypes.size !== types.length) {
            return { success: false, errors: ['Duplicate evidence types found'] };
        }

        return { success: true, data: result.data };
    }

    const errors = result.error.issues.map((e) => `${e.path.join('.')}: ${e.message}`);
    return { success: false, errors };
}
