/**
 * Tier 0: Market Trend Filter for L5 Entry Cascade.
 * Source: docs/architecture/scoring-system/layer5-entry-confirmation.md
 */

export interface Tier0Input {
    fearGreed: number;
    btc4hChange: number;
    mfrLabel: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
    config: { fear_greed_min: number; btc_4h_change_min: number; mfr_max_label: string };
}

export function tier0MarketFilter(input: Tier0Input): { pass: boolean; reason: string } {
    if (input.fearGreed < input.config.fear_greed_min) {
        return { pass: false, reason: `Extreme fear: F&G=${input.fearGreed} < ${input.config.fear_greed_min}` };
    }
    if (input.btc4hChange < input.config.btc_4h_change_min) {
        return { pass: false, reason: `BTC crash: 4h change=${(input.btc4hChange * 100).toFixed(1)}% < ${input.config.btc_4h_change_min}%` };
    }
    const mfrOrder = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH'];
    const mfrIdx = mfrOrder.indexOf(input.mfrLabel);
    const maxIdx = mfrOrder.indexOf(input.config.mfr_max_label as any);
    if (mfrIdx > maxIdx) {
        return { pass: false, reason: `Market too risky: MFR=${input.mfrLabel} > ${input.config.mfr_max_label}` };
    }
    return { pass: true, reason: 'Market conditions acceptable' };
}
