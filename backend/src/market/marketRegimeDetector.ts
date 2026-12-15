/**
 * Market Regime Detector — Phát hiện trạng thái thị trường
 *
 * Sử dụng ADX, ATR, Volatility Ratio để classify market state:
 * - STRONG_TREND: ADX > 25 → Relax Gate threshold (score ≥4)
 * - SIDEWAYS: ADX < 20 → Khắt Gate threshold (score ≥6)
 * - HIGH_VOLATILITY: ATR > 3% → Rất khắt (score ≥7)
 * - LOW_VOLATILITY: ATR < 1% → Relax để tìm breakout (score ≥4)
 */

import { logInfo, logWarn, logError } from '../observation/logger';
import type { ExchangeAdapter } from '../adapters/types';
import type { CandleData } from '../types/market';

export type MarketRegimeType = 'STRONG_TREND' | 'SIDEWAYS' | 'HIGH_VOLATILITY' | 'LOW_VOLATILITY';

export interface MarketRegime {
    type: MarketRegimeType;
    adx: number;          // ADX (0-100)
    atr: number;          // ATR % (biên độ biến động)
    volatilityRatio: number; // Volume ratio so với trung bình
    timestamp: string;
}

export interface RegimeThresholds {
    score: number;        // Minimum score to qualify
    confidence: 'HIGH' | 'MEDIUM' | 'LOW';
    entryThreshold: number;  // EntryWorker threshold adjust
}

/**
 * Kết quả của một evidence trong Market Risk Checklist
 */
export interface EvidenceResult {
    id: number;
    name: string;
    weight: number;
    probability: number;   // P(risk | evidence is true) — 0 to 1
    rawValue: number;      // Giá trị thô (debug/audit)
    description: string;   // Giải thích ngắn
}

/**
 * Kết quả tổng hợp của Market Forward Risk assessment
 */
export interface MarketRiskResult {
    totalRisk: number;           // 0-1 — P(total market risk) via noisy-OR
    label: 'LOW' | 'MODERATE' | 'ELEVATED' | 'HIGH';
    thresholdAdjustment: number; // -1, 0, +1, +2
    evidenceResults: EvidenceResult[];
}

export class MarketRegimeDetector {
    private adapter: ExchangeAdapter;
    private currentRegime: MarketRegime | null = null;
    private lastCheckTime: number = 0;
    private static readonly CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 phút

    // Regime-specific thresholds
    private readonly REGIME_THRESHOLDS: Record<MarketRegimeType, RegimeThresholds> = {
        STRONG_TREND: {
            score: 4,           // Relax hơn - bắt trend
            confidence: 'HIGH',
            entryThreshold: 0.75,  // Giảm entry threshold
        },
        SIDEWAYS: {
            score: 6,           // Khắt hơn - tránh whipsaw
            confidence: 'MEDIUM',
            entryThreshold: 0.85,  // Tăng entry threshold
        },
        HIGH_VOLATILITY: {
            score: 7,           // Rất khắt - bảo toàn vốn
            confidence: 'HIGH',
            entryThreshold: 0.90,  // Rất khắt entry
        },
        LOW_VOLATILITY: {
            score: 4,           // Relax - tìm breakout
            confidence: 'MEDIUM',
            entryThreshold: 0.75,  // Relax entry
        },
    };

    constructor(adapter: ExchangeAdapter) {
        this.adapter = adapter;
    }

    /**
     * Get current market regime — cached 5 phút
     */
    async getRegime(): Promise<MarketRegime> {
        const now = Date.now();

        // Return cached nếu chưa hết interval
        if (this.currentRegime && (now - this.lastCheckTime) < MarketRegimeDetector.CHECK_INTERVAL_MS) {
            return this.currentRegime;
        }

        // Detect regime mới
        try {
            this.currentRegime = await this.detectRegime();
            this.lastCheckTime = now;
            logInfo(`[MarketRegime] Detected: ${this.currentRegime.type} (ADX=${this.currentRegime.adx.toFixed(0)}, ATR=${(this.currentRegime.atr * 100).toFixed(1)}%)`);
            return this.currentRegime;
        } catch (err) {
            logError('[MarketRegime] Detection failed', err);
            // Fallback về SIDEWAYS nếu có lỗi
            return {
                type: 'SIDEWAYS',
                adx: 20,
                atr: 0.02,
                volatilityRatio: 1.0,
                timestamp: new Date().toISOString(),
            };
        }
    }

    /**
     * Get threshold adjustments dựa trên regime
     */
    getThresholds(regimeType?: MarketRegimeType): RegimeThresholds {
        const type = regimeType || this.currentRegime?.type || 'SIDEWAYS';
        return this.REGIME_THRESHOLDS[type];
    }

    // ─── Market Forward Risk (MFR) — Evidence-Based Threshold ───

    /**
     * Tính Market Forward Risk từ 7 evidence độc lập + noisy-OR combination
     *
     * Purpose: Đo xác suất market risk trong tương lai gần (1-4 giờ tới)
     * để điều chỉnh Gate threshold — thay vì hardcode "SIDEWAYS = 7"
     *
     * @param candles — 50 candles 1h (đã fetch cho regime detection)
     * @param marketContext — context từ MarketBrief (funding, correlation, v.v.)
     * @param fearGreed — Fear & Greed Index hiện tại
     * @param marketBias — MarketDirection bias từ AI (SIDEWAYS, ONLY_LONG, ONLY_SHORT)
     */
    calculateMarketRisk(
        candles: CandleData[],
        marketContext?: { fundingRate?: number; btcCorrelation4h?: number },
        fearGreed?: number,
        marketBias?: string,
    ): MarketRiskResult {
        const evidenceResults: EvidenceResult[] = [];

        // Evidence 1: Regime SIDEWAYS?
        evidenceResults.push(this.evidence1_regime(marketBias));

        // Evidence 2-4: Cần candles — tính nếu đủ data
        if (candles.length >= 24) {
            evidenceResults.push(this.evidence2_atrVelocity(candles));
            evidenceResults.push(this.evidence3_adxMomentum(candles));
            evidenceResults.push(this.evidence4_priceAcceleration(candles));
        } else {
            // Không đủ candles → default moderate probability
            evidenceResults.push({ id: 2, name: 'ATR Velocity', weight: 0.20, probability: 0.5, rawValue: 0, description: 'Insufficient data' });
            evidenceResults.push({ id: 3, name: 'ADX Momentum', weight: 0.15, probability: 0.5, rawValue: 0, description: 'Insufficient data' });
            evidenceResults.push({ id: 4, name: 'Price Acceleration', weight: 0.15, probability: 0.45, rawValue: 0, description: 'Insufficient data' });
        }

        // Evidence 5: Fear & Greed
        evidenceResults.push(this.evidence5_fearGreed(fearGreed));

        // Evidence 6: Funding rate
        evidenceResults.push(this.evidence6_fundingRate(marketContext?.fundingRate));

        // Evidence 7: BTC dominance
        evidenceResults.push(this.evidence7_btcDominance(marketContext?.btcCorrelation4h));

        // Noisy-OR combination: P(total) = 1 - Π(1 - w_i × P_i)
        let product = 1.0;
        for (const ev of evidenceResults) {
            product *= (1 - ev.weight * ev.probability);
        }
        const totalRisk = 1 - product;

        // Map P(risk) → label + adjustment
        const { label, thresholdAdjustment } = this.mapRiskToAdjustment(totalRisk);

        return { totalRisk, label, thresholdAdjustment, evidenceResults };
    }

    /**
     * Evidence 1: Regime SIDEWAYS?
     * Weight: 0.15 | P(risk): 0.40 nếu SIDEWAYS, 0.15 nếu có trend
     */
    private evidence1_regime(marketBias?: string): EvidenceResult {
        const isSideways = marketBias === 'SIDEWAYS' || this.currentRegime?.type === 'SIDEWAYS';
        const probability = isSideways ? 0.40 : 0.15;
        return {
            id: 1,
            name: 'Regime SIDEWAYS',
            weight: 0.15,
            probability,
            rawValue: isSideways ? 1 : 0,
            description: isSideways ? 'Market lacks clear trend — signals less reliable' : 'Trend detected — signals more reliable',
        };
    }

    /**
     * Evidence 2: Volatility đang tăng? (ATR Velocity)
     * Weight: 0.20 | P(risk): 0.55 nếu ATR tăng >15%, 0.20 nếu ổn/giảm
     *
     * Calculation: So sánh ATR(14) của 12h gần nhất vs 12h trước đó
     * ATR tăng nhanh → whipsaw risk, breakout giả nhiều
     */
    private evidence2_atrVelocity(candles: CandleData[]): EvidenceResult {
        // Split candles: first half (older) vs second half (recent)
        const midpoint = Math.floor(candles.length / 2);
        const older = candles.slice(0, midpoint);
        const recent = candles.slice(midpoint);

        const atrOlder = this.computeSimpleAtr(older);
        const atrRecent = this.computeSimpleAtr(recent);

        const velocity = atrOlder > 0 ? (atrRecent - atrOlder) / atrOlder : 0;

        // > +15% = volatility increasing → high risk
        // < -15% = volatility decreasing → low risk
        // Between = stable → moderate risk
        let probability: number;
        if (velocity > 0.15) {
            probability = 0.55;
        } else if (velocity < -0.15) {
            probability = 0.20;
        } else {
            probability = 0.35;
        }

        return {
            id: 2,
            name: 'ATR Velocity',
            weight: 0.20,
            probability,
            rawValue: velocity,
            description: velocity > 0.15
                ? `ATR rising +${(velocity * 100).toFixed(0)}% — whipsaw risk increasing`
                : velocity < -0.15
                    ? `ATR falling ${(velocity * 100).toFixed(0)}% — market calming`
                    : `ATR stable (${(velocity * 100).toFixed(0)}%) — volatility unchanged`,
        };
    }

    /**
     * Evidence 3: Trend đang yếu? (ADX Momentum)
     * Weight: 0.15 | P(risk): 0.50 nếu ADX giảm >3 điểm, 0.20 nếu tăng/ổn
     *
     * Calculation: So sánh ADX(14) của 12h gần nhất vs 12h trước đó
     * ADX giảm → trend yếu đi, sắp chuyển sideways
     */
    private evidence3_adxMomentum(candles: CandleData[]): EvidenceResult {
        const midpoint = Math.floor(candles.length / 2);
        const older = candles.slice(0, midpoint);
        const recent = candles.slice(midpoint);

        const adxOlder = this.computeSimpleAdx(older);
        const adxRecent = this.computeSimpleAdx(recent);

        const momentum = adxRecent - adxOlder;

        // ADX falling > 3 points → trend weakening
        let probability: number;
        if (momentum < -3) {
            probability = 0.50;
        } else if (momentum > 3) {
            probability = 0.20; // Trend strengthening → lower risk
        } else {
            probability = 0.35;
        }

        return {
            id: 3,
            name: 'ADX Momentum',
            weight: 0.15,
            probability,
            rawValue: momentum,
            description: momentum < -3
                ? `ADX falling ${momentum.toFixed(1)} — trend weakening, sideways risk`
                : momentum > 3
                    ? `ADX rising +${momentum.toFixed(1)} — trend strengthening`
                    : `ADX stable (${momentum.toFixed(1)}) — trend unchanged`,
        };
    }

    /**
     * Evidence 4: Price acceleration ngược hướng?
     * Weight: 0.15 | P(risk): 0.45 nếu accel âm mạnh, 0.20 nếu accel dương
     *
     * Calculation: So sánh price change 6h gần nhất vs 6h trước đó
     * Acceleration âm → momentum exhaustion, reversal risk
     */
    private evidence4_priceAcceleration(candles: CandleData[]): EvidenceResult {
        if (candles.length < 12) {
            return { id: 4, name: 'Price Acceleration', weight: 0.15, probability: 0.45, rawValue: 0, description: 'Insufficient data' };
        }

        const currentPrice = candles[candles.length - 1].close;
        const price6hAgo = candles[candles.length - 6].close;
        const price12hAgo = candles[candles.length - 12].close;

        const changeRecent = price6hAgo !== 0 ? (currentPrice - price6hAgo) / price6hAgo : 0;
        const changePrevious = price12hAgo !== 0 ? (price6hAgo - price12hAgo) / price12hAgo : 0;

        const acceleration = changeRecent - changePrevious;

        // Negative acceleration → momentum slowing/reversing
        let probability: number;
        if (acceleration < -0.005) {
            probability = 0.45;
        } else if (acceleration > 0.005) {
            probability = 0.25;
        } else {
            probability = 0.35;
        }

        return {
            id: 4,
            name: 'Price Acceleration',
            weight: 0.15,
            probability,
            rawValue: acceleration,
            description: acceleration < -0.005
                ? `Negative accel ${(acceleration * 100).toFixed(2)}% — momentum exhaustion`
                : acceleration > 0.005
                    ? `Positive accel +${(acceleration * 100).toFixed(2)}% — momentum building`
                    : `Neutral accel (${(acceleration * 100).toFixed(2)}%) — steady pace`,
        };
    }

    /**
     * Evidence 5: Fear & Greed cực đoan hoặc giảm nhanh?
     * Weight: 0.15 | P(risk): 0.60 nếu extreme, 0.25 nếu neutral
     */
    private evidence5_fearGreed(fearGreed?: number): EvidenceResult {
        if (fearGreed === undefined) {
            return { id: 5, name: 'Fear & Greed', weight: 0.15, probability: 0.40, rawValue: -1, description: 'F&G data unavailable' };
        }

        let probability: number;
        if (fearGreed < 25) {
            probability = 0.60; // Extreme fear → panic risk
        } else if (fearGreed > 75) {
            probability = 0.55; // Extreme greed → correction risk
        } else if (fearGreed < 35 || fearGreed > 65) {
            probability = 0.35; // Approaching extremes
        } else {
            probability = 0.20; // Neutral zone
        }

        return {
            id: 5,
            name: 'Fear & Greed',
            weight: 0.15,
            probability,
            rawValue: fearGreed,
            description: fearGreed < 25
                ? `Extreme Fear (${fearGreed}) — panic sell risk`
                : fearGreed > 75
                    ? `Extreme Greed (${fearGreed}) — correction risk`
                    : `F&G ${fearGreed} — moderate zone`,
        };
    }

    /**
     * Evidence 6: Funding rate bất thường?
     * Weight: 0.10 | P(risk): 0.40 nếu abnormal, 0.15 nếu normal
     */
    private evidence6_fundingRate(fundingRate?: number): EvidenceResult {
        if (fundingRate === undefined) {
            return { id: 6, name: 'Funding Rate', weight: 0.10, probability: 0.30, rawValue: 0, description: 'Funding data unavailable' };
        }

        const absFunding = Math.abs(fundingRate);
        let probability: number;
        if (absFunding > 0.01) {
            probability = 0.50; // Very high funding → overheated
        } else if (absFunding > 0.005) {
            probability = 0.40; // Elevated
        } else if (absFunding < 0.001) {
            probability = 0.15; // Near zero — balanced
        } else {
            probability = 0.25;
        }

        return {
            id: 6,
            name: 'Funding Rate',
            weight: 0.10,
            probability,
            rawValue: fundingRate,
            description: absFunding > 0.01
                ? `High funding ${fundingRate.toFixed(4)} — market overheated`
                : absFunding > 0.005
                    ? `Elevated funding ${fundingRate.toFixed(4)} — one-sided positioning`
                    : `Normal funding ${fundingRate.toFixed(4)} — balanced`,
        };
    }

    /**
     * Evidence 7: BTC dominance high? (altcoins follow BTC, less alpha)
     * Weight: 0.10 | P(risk): 0.35 nếu corr > 0.8, 0.15 nếu thấp
     */
    private evidence7_btcDominance(btcCorrelation?: number): EvidenceResult {
        if (btcCorrelation === undefined) {
            return { id: 7, name: 'BTC Dominance', weight: 0.10, probability: 0.30, rawValue: -1, description: 'Correlation data unavailable' };
        }

        let probability: number;
        if (btcCorrelation > 0.8) {
            probability = 0.35; // Alts just follow BTC — less independent signal value
        } else if (btcCorrelation > 0.6) {
            probability = 0.25;
        } else {
            probability = 0.15; // Low correlation — alts have own momentum
        }

        return {
            id: 7,
            name: 'BTC Dominance',
            weight: 0.10,
            probability,
            rawValue: btcCorrelation,
            description: btcCorrelation > 0.8
                ? `High BTC corr ${btcCorrelation.toFixed(2)} — alts lack independent momentum`
                : `BTC corr ${btcCorrelation.toFixed(2)} — alts showing own strength`,
        };
    }

    /**
     * Map P(total_risk) → label + threshold adjustment
     */
    private mapRiskToAdjustment(totalRisk: number): { label: MarketRiskResult['label']; thresholdAdjustment: number } {
        if (totalRisk < 0.25) {
            return { label: 'LOW', thresholdAdjustment: -1 };
        } else if (totalRisk < 0.45) {
            return { label: 'MODERATE', thresholdAdjustment: 0 };
        } else if (totalRisk < 0.65) {
            return { label: 'ELEVATED', thresholdAdjustment: 1 };
        } else {
            return { label: 'HIGH', thresholdAdjustment: 2 };
        }
    }

    /**
     * Tính ATR đơn giản (Average True Range / price) cho một window candles
     * Simplified version — không cần Wilder's smoothing cho MFR
     */
    private computeSimpleAtr(candles: CandleData[]): number {
        if (candles.length < 2) return 0;
        let trSum = 0;
        for (let i = 1; i < candles.length; i++) {
            const tr = Math.max(
                candles[i].high - candles[i].low,
                Math.abs(candles[i].high - candles[i - 1].close),
                Math.abs(candles[i].low - candles[i - 1].close),
            );
            trSum += tr;
        }
        const atr = trSum / (candles.length - 1);
        const currentPrice = candles[candles.length - 1].close;
        return currentPrice > 0 ? atr / currentPrice : 0;
    }

    /**
     * Tính ADX đơn giản cho một window candles
     * Simplified — just +DI/-DI difference, không cần full Wilder's smoothing
     */
    private computeSimpleAdx(candles: CandleData[]): number {
        if (candles.length < 15) return 20; // Need 15 candles for 14 differences

        let plusDmSum = 0;
        let minusDmSum = 0;
        let trSum = 0;

        for (let i = 1; i < candles.length && i <= 14; i++) {
            const highDiff = candles[i].high - candles[i - 1].high;
            const lowDiff = candles[i - 1].low - candles[i].low;

            const plusDm = highDiff > lowDiff && highDiff > 0 ? highDiff : 0;
            const minusDm = lowDiff > highDiff && lowDiff > 0 ? lowDiff : 0;

            const tr = Math.max(
                candles[i].high - candles[i].low,
                Math.abs(candles[i].high - candles[i - 1].close),
                Math.abs(candles[i].low - candles[i - 1].close),
            );

            plusDmSum += plusDm;
            minusDmSum += minusDm;
            trSum += tr;
        }

        if (trSum === 0) return 20;

        const plusDi = (plusDmSum / trSum) * 100;
        const minusDi = (minusDmSum / trSum) * 100;

        const dx = plusDi + minusDi > 0
            ? (Math.abs(plusDi - minusDi) / (plusDi + minusDi)) * 100
            : 0;

        return dx;
    }

    /**
     * Detect market regime từ indicators
     */
    private async detectRegime(): Promise<MarketRegime> {
        // Fetch BTCUSDT làm market proxy (14 candles cho ADX/ATR)
        const candles = await this.adapter.fetchOHLCV('BTC/USDT:USDT', '1h', undefined, 50);

        if (candles.length < 50) {
            logWarn('[MarketRegime] Not enough candles, fallback to SIDEWAYS');
            return {
                type: 'SIDEWAYS',
                adx: 20,
                atr: 0.02,
                volatilityRatio: 1.0,
                timestamp: new Date().toISOString(),
            };
        }

        // Tính ADX, ATR
        const { adx, atr } = this.calculateAdxAtr(candles);

        // Tính volatility ratio
        const volatilityRatio = this.calculateVolatilityRatio(candles);

        // Tính BTC 4h price change (4 candles 1h) cho override rule
        const btcPriceChange = this.calculateBtc4hChange(candles);

        // Classify regime (có BTC 4h override)
        const type = this.classifyRegime(adx, atr, volatilityRatio, btcPriceChange);

        logInfo(`[MarketRegime] Detected: ${type} (ADX=${adx.toFixed(1)}, ATR=${(atr * 100).toFixed(2)}%, BTC 4h=${btcPriceChange.toFixed(2)}%)`);

        return {
            type,
            adx,
            atr,
            volatilityRatio,
            timestamp: new Date().toISOString(),
        };
    }

    /**
     * Tính ADX và ATR từ candles
     * Công thức Wilder's smoothing
     */
    private calculateAdxAtr(candles: CandleData[]): { adx: number; atr: number } {
        const period = 14;

        // Extract OHLC từ CandleData
        const highs = candles.map(c => c.high);
        const lows = candles.map(c => c.low);
        const closes = candles.map(c => c.close);

        let trSum = 0;
        let plusDmSum = 0;
        let minusDmSum = 0;

        // First TR, +DM, -DM
        for (let i = 1; i <= period; i++) {
            const tr = Math.max(
                highs[i] - lows[i],
                Math.abs(highs[i] - closes[i - 1]),
                Math.abs(lows[i] - closes[i - 1])
            );
            trSum += tr;

            const plusDm = highs[i] - highs[i - 1] > lows[i - 1] - lows[i]
                ? Math.max(0, highs[i] - highs[i - 1])
                : 0;
            const minusDm = lows[i - 1] - lows[i] > highs[i] - highs[i - 1]
                ? Math.max(0, lows[i - 1] - lows[i])
                : 0;
            plusDmSum += plusDm;
            minusDmSum += minusDm;
        }

        let atr = trSum / period;
        let plusDi = (plusDmSum / trSum) * 100;
        let minusDi = (minusDmSum / trSum) * 100;

        // Wilder's smoothing cho các period sau
        let dxSum = 0;
        const dxPeriods = 14;

        for (let i = period + 1; i < candles.length && i < period + dxPeriods; i++) {
            const tr = Math.max(
                highs[i] - lows[i],
                Math.abs(highs[i] - closes[i - 1]),
                Math.abs(lows[i] - closes[i - 1])
            );
            const plusDm = highs[i] - highs[i - 1] > lows[i - 1] - lows[i]
                ? Math.max(0, highs[i] - highs[i - 1])
                : 0;
            const minusDm = lows[i - 1] - lows[i] > highs[i] - highs[i - 1]
                ? Math.max(0, lows[i - 1] - lows[i])
                : 0;

            trSum = trSum - trSum / period + tr;
            plusDmSum = plusDmSum - plusDmSum / period + plusDm;
            minusDmSum = minusDmSum - minusDmSum / period + minusDm;

            atr = trSum / period;
            plusDi = (plusDmSum / trSum) * 100;
            minusDi = (minusDmSum / trSum) * 100;

            const dx = plusDi + minusDi > 0
                ? (Math.abs(plusDi - minusDi) / (plusDi + minusDi)) * 100
                : 0;
            dxSum += dx;
        }

        const adx = dxSum / dxPeriods;

        // Convert ATR từ raw price sang fraction của giá (ví dụ: 0.02 = 2%)
        const currentPrice = closes[closes.length - 1];
        const atrFraction = currentPrice > 0 ? (atr / currentPrice) : 0;

        return { adx, atr: atrFraction };
    }

    /**
     * Tính volatility ratio (volume hiện tại / trung bình 20 candles)
     */
    private calculateVolatilityRatio(candles: CandleData[]): number {
        const volumes = candles.slice(-20).map(c => c.volume);
        const avgVolume = volumes.reduce((a, b) => a + b, 0) / volumes.length;
        const currentVolume = volumes[volumes.length - 1];

        return avgVolume > 0 ? currentVolume / avgVolume : 1.0;
    }

        /**
     * Tính BTC 4h price change từ candles (4 candles 1h)
     * Dùng để override classification khi có pump/dump mạnh
     */
    private calculateBtc4hChange(candles: CandleData[]): number {
        if (candles.length < 4) return 0;

        const price4hAgo = candles[candles.length - 4].close;
        const currentPrice = candles[candles.length - 1].close;

        if (price4hAgo === 0) return 0;

        return ((currentPrice - price4hAgo) / price4hAgo) * 100;
    }

    private classifyRegime(adx: number, atr: number, volatilityRatio: number, btcPriceChange: number = 0): MarketRegimeType {
        // Override 1: BTC 4h change > 2% → force STRONG_TREND (dù ADX thấp)
        if (Math.abs(btcPriceChange) > 2.0) {
            return 'STRONG_TREND';
        }

        // Override 2: HIGH_VOLATILITY ưu tiên cao nhất (bảo vệ vốn)
        if (atr > 0.03) {  // > 3% biến động
            return 'HIGH_VOLATILITY';
        }

        // STRONG_TREND: ADX > 22 (giảm từ 25 → 22 để catch early trend)
        if (adx > 22) {
            return 'STRONG_TREND';
        }

        // SIDEWAYS: ADX < 20
        if (adx < 20) {
            return 'SIDEWAYS';
        }

        // LOW_VOLATILITY: ATR < 1%
        if (atr < 0.01) {
            return 'LOW_VOLATILITY';
        }

        // Default: SIDEWAYS
        return 'SIDEWAYS';
    }

    /**
     * Format regime summary cho logging
     */
    formatSummary(): string {
        if (!this.currentRegime) return 'Market Regime: Not detected yet';

        const r = this.currentRegime;
        const thresholds = this.getThresholds(r.type);

        return `Market Regime: ${r.type} | Score≥${thresholds.score} | Entry≥${(thresholds.entryThreshold * 100).toFixed(0)}% | ADX=${r.adx.toFixed(0)} | ATR=${(r.atr * 100).toFixed(1)}%`;
    }
}
