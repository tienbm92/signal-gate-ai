/**
 * Tier 1: Technical Entry for L5 Entry Cascade.
 * Source: docs/architecture/scoring-system/layer5-entry-confirmation.md
 */

export interface Tier1Input {
    gateScore: number;
    srDistance: number;
    rsi: number;
    volumeRatio: number;
    direction: 'LONG' | 'SHORT';
    config: { min_score: number; ban_score_low: number; ban_score_high: number; sr_max_distance_pct: number; rsi_long_min: number; rsi_short_max: number; volume_min_ratio: number };
}

export function tier1Technical(input: Tier1Input): { pass: boolean; reason: string } {
    const technicalScore = input.gateScore * 10; // Scale 0-10 -> 0-100
    if (technicalScore < input.config.min_score) {
        return { pass: false, reason: `Technical score ${technicalScore} < ${input.config.min_score}` };
    }
    // Score ban zone — block proven unprofitable score ranges (e.g. 50-59)
    if (technicalScore >= input.config.ban_score_low && technicalScore < input.config.ban_score_high) {
        return { pass: false, reason: `Score ${technicalScore} in ban zone [${input.config.ban_score_low}, ${input.config.ban_score_high})` };
    }
    if (input.srDistance > input.config.sr_max_distance_pct) {
        return { pass: false, reason: `Too far from S/R: ${input.srDistance.toFixed(1)}% > ${input.config.sr_max_distance_pct}%` };
    }
    if (input.direction === 'LONG' && input.rsi < input.config.rsi_long_min) {
        return { pass: false, reason: `RSI too low for LONG: ${input.rsi} < ${input.config.rsi_long_min}` };
    }
    if (input.direction === 'SHORT' && input.rsi > input.config.rsi_short_max) {
        return { pass: false, reason: `RSI too high for SHORT: ${input.rsi} > ${input.config.rsi_short_max}` };
    }
    if (input.volumeRatio < input.config.volume_min_ratio) {
        return { pass: false, reason: `Volume too low: ${input.volumeRatio.toFixed(1)}x < ${input.config.volume_min_ratio}x` };
    }
    return { pass: true, reason: `Technical pass: score=${technicalScore}, RSI=${input.rsi}, vol=${input.volumeRatio.toFixed(1)}x` };
}
