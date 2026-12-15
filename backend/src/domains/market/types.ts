/**
 * Market domain types.
 * Source: docs/architecture/domains/market.md
 */

import type { Candle, OrderBook } from '../types.js';

// ─── Market Regime (MFR) ───────────────────────────────────────────────────

export interface EvidenceResult {
    name: string;
    triggered: boolean;
    value: number;
    probability: number;
    weight: number;
}

export interface MFRResult {
    totalRisk: number;          // P(risk) ∈ [0,1]
    label: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
    adjustment: number;         // Score adjustment for Gate
    evidence: EvidenceResult[];
}

// ─── Market Direction ──────────────────────────────────────────────────────

export interface DirectionResult {
    probBullish: number;
    probBearish: number;
    netDirection: number;       // ∈ [-1, +1]
    label: 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'CONFLICT';
    confidence: number;
}

// ─── Market State ──────────────────────────────────────────────────────────

export interface MarketState {
    risk: MFRResult;
    direction: DirectionResult;
}

// ─── Market Brief ──────────────────────────────────────────────────────────

export interface MarketBrief {
    volumeRatio: number;
    ema50: number;
    ema200: number;
    distEma50: number;
    distEma200: number;
    adx: { '15m': number; '1h': number; '4h': number };
    trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    atr: { '15m': number; '1h': number; '4h': number };
}

// ─── Market Data Cache ─────────────────────────────────────────────────────

export interface MarketDataCache {
    exchange: string;
    fetchedAt: number;
    ttl: number;
    klines: Record<string, Candle[][]>;        // symbol → timeframe → candles
    fundingRates: Record<string, number>;       // symbol → rate
    openInterest: Record<string, number>;       // symbol → OI
    orderbooks: Record<string, OrderBook>;      // symbol → book
    fearGreed: { value: number; label: string };
}
