/**
 * Tier 2: Risk Filter for L5 Entry Cascade.
 * Source: docs/architecture/scoring-system/layer5-entry-confirmation.md
 */

export interface Tier2Input {
    volume24h: number;
    atrPercent: number;
    openPositions: number;
    maxPositions: number;
    config: { min_volume_24h: number; min_atr_pct: number; max_concurrent_positions: number };
}

export function tier2Risk(input: Tier2Input): { pass: boolean; reason: string } {
    if (input.volume24h < input.config.min_volume_24h) {
        return { pass: false, reason: `Volume too low: $${input.volume24h.toFixed(0)} < $${input.config.min_volume_24h}` };
    }
    if (input.atrPercent < input.config.min_atr_pct) {
        return { pass: false, reason: `ATR too low: ${input.atrPercent.toFixed(1)}% < ${input.config.min_atr_pct}%` };
    }
    if (input.openPositions >= input.config.max_concurrent_positions) {
        return { pass: false, reason: `Max positions reached: ${input.openPositions} >= ${input.config.max_concurrent_positions}` };
    }
    return { pass: true, reason: 'Risk parameters acceptable' };
}
