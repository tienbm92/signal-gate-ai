/**
 * Tests for signal type classifier.
 */

import { classifySignal } from '../signalClassifier.js';
import { SignalType } from '../types.js';

describe('classifySignal', () => {
    it('classifies OVERSOLD: RSI < 40 + near support', () => {
        const result = classifySignal({
            rsi: 30,
            volumeRatio: 1.0,
            price: 100,
            supportLevel: 98,
        });
        expect(result).toBe(SignalType.OVERSOLD);
    });

    it('classifies OVERBOUGHT: RSI > 65 + near resistance', () => {
        const result = classifySignal({
            rsi: 70,
            volumeRatio: 1.0,
            price: 100,
            resistanceLevel: 102,
        });
        expect(result).toBe(SignalType.OVERBOUGHT);
    });

    it('classifies VOLUME_SPIKE: volume ratio > 3', () => {
        const result = classifySignal({
            rsi: 50,
            volumeRatio: 4.0,
            price: 100,
        });
        expect(result).toBe(SignalType.VOLUME_SPIKE);
    });

    it('classifies BREAKOUT: near resistance + volume confirm', () => {
        const result = classifySignal({
            rsi: 55,
            volumeRatio: 2.0,
            price: 100,
            resistanceLevel: 103,
        });
        expect(result).toBe(SignalType.BREAKOUT);
    });

    it('classifies BREAKOUT: near support + volume confirm', () => {
        const result = classifySignal({
            rsi: 55,
            volumeRatio: 2.0,
            price: 100,
            supportLevel: 97,
        });
        expect(result).toBe(SignalType.BREAKOUT);
    });

    it('classifies NONE when no conditions met', () => {
        const result = classifySignal({
            rsi: 50,
            volumeRatio: 1.0,
            price: 100,
            supportLevel: 80,
            resistanceLevel: 120,
        });
        expect(result).toBe(SignalType.NONE);
    });

    it('OVERSOLD takes priority over VOLUME_SPIKE', () => {
        const result = classifySignal({
            rsi: 25,
            volumeRatio: 4.0,
            price: 100,
            supportLevel: 98,
        });
        expect(result).toBe(SignalType.OVERSOLD);
    });

    it('handles undefined S/R levels', () => {
        const result = classifySignal({
            rsi: 50,
            volumeRatio: 1.0,
            price: 100,
        });
        expect(result).toBe(SignalType.NONE);
    });

    it('boundary: RSI exactly 40 near support -> not oversold', () => {
        const result = classifySignal({
            rsi: 40,
            volumeRatio: 1.0,
            price: 100,
            supportLevel: 98,
        });
        expect(result).toBe(SignalType.NONE);
    });
});
