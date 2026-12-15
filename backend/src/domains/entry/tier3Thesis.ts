/**
 * Tier 3: Thesis Validation for L5 Entry Cascade.
 * Source: docs/architecture/scoring-system/layer5-entry-confirmation.md
 */

export interface Tier3Input {
    predictionCreatedAt: Date;
    thesisTtlMinutes: number;
    currentPrice: number;
    entryZoneHigh: number;
    entryZoneLow: number;
    predictionDirection: 'LONG' | 'SHORT';
    currentMarketDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    tolerancePct: number;
}

export function tier3Thesis(input: Tier3Input): { pass: boolean; reason: string } {
    // Check TTL
    const now = new Date();
    const expiry = new Date(input.predictionCreatedAt.getTime() + input.thesisTtlMinutes * 60 * 1000);
    if (now > expiry) {
        return { pass: false, reason: `Prediction expired: TTL=${input.thesisTtlMinutes}min` };
    }

    // Check price in entry zone (with tolerance)
    const tolerance = (input.entryZoneHigh - input.entryZoneLow) * input.tolerancePct;
    const inZone = input.currentPrice >= (input.entryZoneLow - tolerance) && input.currentPrice <= (input.entryZoneHigh + tolerance);
    if (!inZone) {
        return { pass: false, reason: `Price ${input.currentPrice} outside entry zone [${input.entryZoneLow}, ${input.entryZoneHigh}]` };
    }

    // Check direction still valid
    if (input.predictionDirection === 'LONG' && input.currentMarketDirection === 'BEARISH') {
        return { pass: false, reason: 'Direction flipped: predicted LONG but market now BEARISH' };
    }
    if (input.predictionDirection === 'SHORT' && input.currentMarketDirection === 'BULLISH') {
        return { pass: false, reason: 'Direction flipped: predicted SHORT but market now BULLISH' };
    }

    return { pass: true, reason: 'Thesis still valid' };
}
