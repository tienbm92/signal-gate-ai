/**
 * Market Direction Detector — Noisy-OR probability-based direction detection
 *
 * Output: P(bullish), P(bearish), net_direction — continuous values
 * Pattern: Same noisy-OR as MFR Risk Score trong marketRegimeDetector.ts
 *
 * Không phải P(bullish) = 1 - P(bearish). Hai cái độc lập.
 * net_direction = P(bullish) - P(bearish) ∈ [-1, +1]
 */

import { CandleData, MarketContext } from '../types/market';
import { logInfo, logWarn } from '../observation/logger';

// ─── Backward compat: old MarketDirection interface ───

export interface MarketDirection {
    bias: 'ONLY_LONG' | 'ONLY_SHORT' | 'SIDEWAYS';
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    keySignals: string[];
    riskFactors: string[];
    reasoning: string;
}

// ─── Evidence Definition ───

interface DirectionEvidence {
    id: number;
    name: string;
    weight: number;
    probability: number;   // P(direction | evidence is true) — 0 to 1
    rawValue: number;      // Giá trị thô (debug/audit)
    direction: 'bullish' | 'bearish';
    description: string;
}

// ─── Result ───

export interface DirectionResult {
    probBullish: number;           // 0-1 — P(bullish market)
    probBearish: number;           // 0-1 — P(bearish market)
    netDirection: number;          // [-1, +1] probBullish - probBearish
    label: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICT';
    confidence: number;            // 0-1 — how clear the signal is
    bullishEvidence: DirectionEvidence[];
    bearishEvidence: DirectionEvidence[];
}

// ─── BTC Context (extracted from scanner) ───

interface BtcDirectionContext {
    /** BTC trend from EMA: 'BULLISH', 'BEARISH', 'NEUTRAL' */
    btcTrend: string;
    /** BTC 4h price change % */
    btcChange4h: number;
    /** BTC RSI 14 */
    btcRsi: number;
    /** BTC orderbook imbalance (depth 20) */
    btcOrderbookImbalance: number;
    /** Current funding rate */
    fundingRate: number;
}

export class MarketDirectionDetector {
    /**
     * Calculate direction probability using noisy-OR pattern
     *
     * @param btcCtx — BTC direction context from scanner
     * @returns DirectionResult with P(bullish), P(bearish), net_direction
     */
    calculateDirection(btcCtx: BtcDirectionContext): DirectionResult {
        const bullishEvidence: DirectionEvidence[] = [];
        const bearishEvidence: DirectionEvidence[] = [];

        // ─── Evidence 1: BTC Trend (EMA20/50) ───
        // Weight: 0.25 | P(dir): 0.70
        bullishEvidence.push(this.evidence_trend(btcCtx, 'bullish'));
        bearishEvidence.push(this.evidence_trend(btcCtx, 'bearish'));

        // ─── Evidence 2: BTC 4h Change ───
        // Weight: 0.20 | P(dir): 0.65
        bullishEvidence.push(this.evidence_priceChange(btcCtx.btcChange4h, true));
        bearishEvidence.push(this.evidence_priceChange(btcCtx.btcChange4h, false));

        // ─── Evidence 3: ADX Directionality (+DI vs -DI) ───
        // Weight: 0.20 | P(dir): 0.70
        // Simplified: RSI as proxy for momentum direction
        bullishEvidence.push(this.evidence_rsi(btcCtx.btcRsi, true));
        bearishEvidence.push(this.evidence_rsi(btcCtx.btcRsi, false));

        // ─── Evidence 4: BTC Orderbook Imbalance ───
        // Weight: 0.15 | P(dir): 0.60
        bullishEvidence.push(this.evidence_orderbookImbalance(btcCtx.btcOrderbookImbalance, true));
        bearishEvidence.push(this.evidence_orderbookImbalance(btcCtx.btcOrderbookImbalance, false));

        // ─── Evidence 5: Funding Rate Bias ───
        // Weight: 0.10 | P(dir): 0.50
        bullishEvidence.push(this.evidence_funding(btcCtx.fundingRate, true));
        bearishEvidence.push(this.evidence_funding(btcCtx.fundingRate, false));

        // ─── Noisy-OR Combination ───
        const probBullish = this.noisyOr(bullishEvidence);
        const probBearish = this.noisyOr(bearishEvidence);
        const netDirection = probBullish - probBearish;

        // ─── Label & Confidence ───
        const { label, confidence } = this.mapToLabel(probBullish, probBearish, netDirection);

        return { probBullish, probBearish, netDirection, label, confidence, bullishEvidence, bearishEvidence };
    }

    // ─── Evidence Implementations ───

    /**
     * Evidence 1: BTC Trend (EMA20/50 relationship)
     * Weight: 0.25 | P(dir): 0.70 if aligned, 0.15 if opposite
     */
    private evidence_trend(ctx: BtcDirectionContext, direction: 'bullish' | 'bearish'): DirectionEvidence {
        const trend = ctx.btcTrend.toUpperCase();
        const isBullish = trend === 'BULLISH';
        const isBearish = trend === 'BEARISH';
        const isNeutral = trend === 'NEUTRAL' || (!isBullish && !isBearish);

        let aligned: boolean;
        let probability: number;
        if (isNeutral) {
            aligned = false;
            probability = 0.35; // Neutral trend → moderate, no strong signal
        } else {
            aligned = direction === 'bullish' ? isBullish : isBearish;
            probability = aligned ? 0.70 : 0.15;
        }

        return {
            id: 1,
            name: 'BTC Trend (EMA)',
            weight: 0.25,
            probability,
            rawValue: isBullish ? 1 : isBearish ? -1 : 0,
            direction,
            description: isNeutral
                ? `BTC trend NEUTRAL → ${direction} signal unclear`
                : aligned
                    ? `BTC ${ctx.btcTrend} → ${direction} signal confirmed`
                    : `BTC ${ctx.btcTrend} → ${direction} signal weak`,
        };
    }

    /**
     * Evidence 2: BTC 4h Price Change
     * Weight: 0.20 | P(dir): 0.65 if > |0.5%|, scaled below
     */
    private evidence_priceChange(change4h: number, bullish: boolean): DirectionEvidence {
        const threshold = 0.5;
        const isAligned = bullish ? change4h > threshold : change4h < -threshold;
        const isOpposite = bullish ? change4h < -threshold : change4h > threshold;

        let probability: number;
        if (isAligned) {
            probability = 0.65;
        } else if (isOpposite) {
            probability = 0.15;
        } else {
            // Between -0.5% and +0.5% → weak signal, scale from 0.25 to 0.35
            const distance = Math.abs(change4h) / threshold;
            probability = 0.25 + 0.10 * distance;
        }

        return {
            id: 2,
            name: 'BTC 4h Change',
            weight: 0.20,
            probability,
            rawValue: change4h,
            direction: bullish ? 'bullish' : 'bearish',
            description: isAligned
                ? `BTC 4h ${change4h.toFixed(2)}% → ${bullish ? 'bullish' : 'bearish'} momentum`
                : `BTC 4h ${change4h.toFixed(2)}% → ${bullish ? 'bearish' : 'bullish'} signal`,
        };
    }

    /**
     * Evidence 3: RSI as momentum direction proxy
     * Weight: 0.20 | P(dir): 0.70 if extreme aligned, 0.20 if neutral
     *
     * RSI > 55 → bullish momentum, RSI < 45 → bearish momentum
     */
    private evidence_rsi(rsi: number, bullish: boolean): DirectionEvidence {
        const isBullish = rsi > 55;
        const isBearish = rsi < 45;
        const aligned = bullish ? isBullish : isBearish;
        const opposite = bullish ? isBearish : isBullish;

        let probability: number;
        if (aligned) {
            probability = 0.70;
        } else if (opposite) {
            probability = 0.20;
        } else {
            // RSI 45-55 → neutral, scale from 0.25 to 0.35
            const mid = (rsi - 45) / 10; // 0-1 between 45 and 55
            probability = 0.25 + 0.10 * (bullish ? mid : (1 - mid));
        }

        return {
            id: 3,
            name: 'RSI Momentum',
            weight: 0.20,
            probability,
            rawValue: rsi,
            direction: bullish ? 'bullish' : 'bearish',
            description: `RSI ${rsi.toFixed(1)} → ${aligned ? 'aligned' : opposite ? 'opposite' : 'neutral'}`,
        };
    }

    /**
     * Evidence 4: BTC Orderbook Imbalance
     * Weight: 0.15 | P(dir): 0.60 if |imbalance| > 0.15
     *
     * imbalance > 0 → buy walls (bullish)
     * imbalance < 0 → sell walls (bearish)
     */
    private evidence_orderbookImbalance(imbalance: number, bullish: boolean): DirectionEvidence {
        const threshold = 0.15;
        const isBullish = imbalance > threshold;
        const isBearish = imbalance < -threshold;
        const aligned = bullish ? isBullish : isBearish;
        const opposite = bullish ? isBearish : isBullish;

        let probability: number;
        if (aligned) {
            probability = 0.60;
        } else if (opposite) {
            probability = 0.20;
        } else {
            // Near zero → moderate
            const distance = Math.abs(imbalance) / threshold;
            probability = 0.35 + 0.15 * distance;
        }

        return {
            id: 4,
            name: 'BTC Orderbook Imbalance',
            weight: 0.15,
            probability,
            rawValue: imbalance,
            direction: bullish ? 'bullish' : 'bearish',
            description: `OB imb ${(imbalance * 100).toFixed(1)}% → ${aligned ? 'aligned' : 'weak'}`,
        };
    }

    /**
     * Evidence 5: Funding Rate Bias
     * Weight: 0.10 | P(dir): 0.50 if extreme
     *
     * Funding > 0.005 → long overcrowded → bearish reversal risk
     * Funding < -0.005 → short overcrowded → bullish squeeze risk
     */
    private evidence_funding(fundingRate: number, bullish: boolean): DirectionEvidence {
        const threshold = 0.005;
        const isLongCrowded = fundingRate > threshold;
        const isShortCrowded = fundingRate < -threshold;
        // Long crowded → bearish signal (reversal down)
        // Short crowded → bullish signal (squeeze up)
        const aligned = bullish ? isShortCrowded : isLongCrowded;
        const opposite = bullish ? isLongCrowded : isShortCrowded;

        let probability: number;
        if (aligned) {
            probability = 0.50;
        } else if (opposite) {
            probability = 0.25;
        } else {
            probability = 0.30; // Normal funding
        }

        return {
            id: 5,
            name: 'Funding Rate Bias',
            weight: 0.10,
            probability,
            rawValue: fundingRate,
            direction: bullish ? 'bullish' : 'bearish',
            description: `Funding ${(fundingRate * 100).toFixed(3)}% → ${aligned ? `${bullish ? 'short squeeze' : 'long crowding'} signal` : 'balanced'}`,
        };
    }

    // ─── Noisy-OR Calculation ───

    /**
     * Noisy-OR combination: P(total) = 1 - Π(1 - w_i × P_i)
     *
     * Each evidence contributes: w_i × P_i to the total probability
     * Independent factors combine multiplicatively for "none trigger" case
     */
    private noisyOr(evidence: DirectionEvidence[]): number {
        let product = 1.0;
        for (const ev of evidence) {
            product *= (1 - ev.weight * ev.probability);
        }
        return 1 - product;
    }

    // ─── Label & Confidence Mapping ───

    /**
     * Map probabilities to human-readable label + confidence
     *
     * CONFLICT: both P(bull) and P(bear) > 0.45 → volatile, contradictory
     * BULLISH:  net > +0.15
     * BEARISH:  net < -0.15
     * NEUTRAL:  otherwise
     */
    private mapToLabel(probBullish: number, probBearish: number, net: number): { label: DirectionResult['label']; confidence: number } {
        // Conflict detection: both high → market volatile, direction unclear
        if (probBullish > 0.45 && probBearish > 0.45) {
            return {
                label: 'CONFLICT',
                confidence: 0.3, // Low confidence — too noisy
            };
        }

        if (net > 0.15) {
            return {
                label: 'BULLISH',
                confidence: Math.min(Math.abs(net) * 2, 1), // Scale 0-1
            };
        }

        if (net < -0.15) {
            return {
                label: 'BEARISH',
                confidence: Math.min(Math.abs(net) * 2, 1),
            };
        }

        return {
            label: 'NEUTRAL',
            confidence: 0.2,
        };
    }

    // ─── Logging ───

    /**
     * Format direction result for logging
     */
    formatResult(result: DirectionResult): string {
        const topBull = result.bullishEvidence
            .filter(e => e.probability > 0.4)
            .map(e => `${e.name} (${e.probability.toFixed(2)})`)
            .join(', ') || 'none';
        const topBear = result.bearishEvidence
            .filter(e => e.probability > 0.4)
            .map(e => `${e.name} (${e.probability.toFixed(2)})`)
            .join(', ') || 'none';

        return `Direction: P(bull)=${result.probBullish.toFixed(2)}, P(bear)=${result.probBearish.toFixed(2)}, net=${result.netDirection.toFixed(2)} [${result.label}, conf=${result.confidence.toFixed(2)}] | Bullish: ${topBull} | Bearish: ${topBear}`;
    }
}
