/**
 * Signal type classifier for gate scoring.
 * Source: docs/architecture/scoring-system/layer3-signal-quality.md
 */

import { SignalType } from './types.js';

export interface ClassificationContext {
    rsi: number;
    volumeRatio: number;
    price: number;
    supportLevel?: number;
    resistanceLevel?: number;
}

export function classifySignal(ctx: ClassificationContext): SignalType {
    const nearSupport = ctx.supportLevel && (Math.abs(ctx.price - ctx.supportLevel) / ctx.price < 0.05);
    const nearResistance = ctx.resistanceLevel && (Math.abs(ctx.price - ctx.resistanceLevel) / ctx.price < 0.05);

    // OVERSOLD: RSI < 40 + price near support
    if (ctx.rsi < 40 && nearSupport) return SignalType.OVERSOLD;

    // OVERBOUGHT: RSI > 65 + price near resistance
    if (ctx.rsi > 65 && nearResistance) return SignalType.OVERBOUGHT;

    // VOLUME_SPIKE: Volume > 3x avg + price move
    if (ctx.volumeRatio > 3) return SignalType.VOLUME_SPIKE;

    // BREAKOUT: Price breaks level + volume confirm
    if ((nearResistance && ctx.volumeRatio > 1.5) || (nearSupport && ctx.volumeRatio > 1.5)) {
        return SignalType.BREAKOUT;
    }

    return SignalType.NONE;
}
