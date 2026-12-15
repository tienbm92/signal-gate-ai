/**
 * Dynamic Recovery Threshold Calculator
 *
 * Tính toán ngưỡng kích hoạt Recovery Mode dựa trên:
 * 1. Market Volatility (24h ATR)
 * 2. User Asset Ratio (current vs target)
 * 3. Position Count (risk exposure)
 *
 * Formula:
 *   threshold = baseThreshold * volatilityFactor * assetFactor * positionFactor
 *
 * Hard caps: 2% ≤ threshold ≤ 6%
 */

import { logInfo, logWarn } from '../observation/logger';

export interface ThresholdInput {
  baseThreshold: number;           // Default 3%
  symbolVolatility: number;        // 24h ATR % của symbol
  marketVolatility: number;        // 30-day avg volatility của market
  currentAssetUsd: number;         // Total asset hiện tại
  targetAssetUsd: number;          // Target asset (optional)
  openPositions: number;           // Số lệnh đang mở
  maxPositions: number;            // Max allowed positions
}

export interface ThresholdResult {
  threshold: number;               // Final threshold %
  volatilityFactor: number;
  assetFactor: number;
  positionFactor: number;
  reasoning: string;
}

export class DynamicThresholdCalculator {
  private static readonly MIN_THRESHOLD = 2.0;  // Hard minimum 2%
  private static readonly MAX_THRESHOLD = 6.0;  // Hard maximum 6%
  private static readonly BASE_THRESHOLD = 3.0; // Default 3%

  /**
   * Calculate dynamic recovery threshold
   */
  static calculate(input: ThresholdInput): ThresholdResult {
    // 1. Volatility Factor: symbol vs market
    // symbol_vol > market_avg → threshold cao hơn (wide hơn để tránh whipsaw)
    const volatilityFactor = this.calcVolatilityFactor(
      input.symbolVolatility,
      input.marketVolatility
    );

    // 2. Asset Factor: current vs target
    // asset thấp → threshold thấp hơn (cut loss sớm để bảo toàn vốn)
    const assetFactor = this.calcAssetFactor(
      input.currentAssetUsd,
      input.targetAssetUsd
    );

    // 3. Position Factor: exposure level
    // nhiều positions → threshold thấp hơn (risk cao hơn → cut sớm)
    const positionFactor = this.calcPositionFactor(
      input.openPositions,
      input.maxPositions
    );

    // Calculate final threshold
    const rawThreshold = input.baseThreshold * volatilityFactor * assetFactor * positionFactor;
    const clampedThreshold = this.clamp(rawThreshold);

    const reasoning = this.buildReasoning({
      ...input,
      volatilityFactor,
      assetFactor,
      positionFactor,
      rawThreshold,
      finalThreshold: clampedThreshold
    });

    logInfo(`[DynamicThreshold] Calculated: ${clampedThreshold.toFixed(2)}% (vol=${volatilityFactor.toFixed(2)}, asset=${assetFactor.toFixed(2)}, pos=${positionFactor.toFixed(2)})`);

    return {
      threshold: clampedThreshold,
      volatilityFactor,
      assetFactor,
      positionFactor,
      reasoning
    };
  }

  /**
   * Volatility Factor Calculation
   *
   * Formula: 1 + ((symbol_vol - market_avg) / market_avg) * 0.3
   *
   * Example:
   * - symbol 50%, market 30% → factor = 1 + (20/30)*0.3 = 1.2 (wide hơn 20%)
   * - symbol 20%, market 30% → factor = 1 + (-10/30)*0.3 = 0.9 (hẹp hơn 10%)
   */
  private static calcVolatilityFactor(symbolVol: number, marketAvg: number): number {
    if (marketAvg <= 0) return 1.0;

    const deviation = (symbolVol - marketAvg) / marketAvg;
    const factor = 1 + deviation * 0.3;  // 30% weight

    return this.clampFactor(factor, 0.7, 1.5);
  }

  /**
   * Asset Factor Calculation
   *
   * Formula: 1 + (0.5 * (target_ratio - current_ratio))
   *
   * current_ratio = currentAsset / targetAsset
   *
   * Example:
   * - current $50K, target $100K → ratio=0.5 → factor = 1 + 0.5*(1-0.5) = 1.25
   *   (asset thấp → threshold cao hơn để avoid over-trading)
   * - current $150K, target $100K → ratio=1.5 → factor = 1 + 0.5*(1-1.5) = 0.75
   *   (asset cao → threshold thấp hơn, có thể chịu rủi ro tốt hơn)
   */
  private static calcAssetFactor(current: number, target?: number): number {
    if (!target || target <= 0) return 1.0;

    const currentRatio = current / target;
    const factor = 1 + 0.5 * (1 - currentRatio);

    return this.clampFactor(factor, 0.8, 1.3);
  }

  /**
   * Position Factor Calculation
   *
   * Formula: 1 - (0.4 * (open / max))
   *
   * Example:
   * - 0/5 positions → factor = 1.0 (neutral)
   * - 3/5 positions → factor = 1 - 0.4*0.6 = 0.76 (hẹp hơn)
   * - 5/5 positions → factor = 1 - 0.4*1 = 0.6 (rất hẹp → cut sớm)
   */
  private static calcPositionFactor(open: number, max: number): number {
    if (max <= 0) return 1.0;

    const exposureRatio = Math.min(open / max, 1.0);
    const factor = 1 - 0.4 * exposureRatio;

    return this.clampFactor(factor, 0.6, 1.0);
  }

  /**
   * Clamp threshold to safe range
   */
  private static clamp(value: number): number {
    return Math.max(this.MIN_THRESHOLD, Math.min(this.MAX_THRESHOLD, value));
  }

  /**
   * Clamp individual factors
   */
  private static clampFactor(value: number, min: number, max: number): number {
    return Math.max(min, Math.min(max, value));
  }

  /**
   * Build reasoning string
   */
  private static buildReasoning(input: ThresholdInput & {
    volatilityFactor: number;
    assetFactor: number;
    positionFactor: number;
    rawThreshold: number;
    finalThreshold: number;
  }): string {
    const parts: string[] = [];

    // Volatility reasoning
    if (input.volatilityFactor > 1.1) {
      parts.push(`vol cao (${input.symbolVolatility.toFixed(1)}% > ${input.marketVolatility.toFixed(1)}%)`);
    } else if (input.volatilityFactor < 0.9) {
      parts.push(`vol thấp (${input.symbolVolatility.toFixed(1)}% < ${input.marketVolatility.toFixed(1)}%)`);
    }

    // Asset reasoning
    if (input.targetAssetUsd > 0) {
      const ratio = (input.currentAssetUsd / input.targetAssetUsd * 100).toFixed(0);
      if (input.assetFactor > 1.1) {
        parts.push(`asset thấp (${ratio}% target)`);
      } else if (input.assetFactor < 0.9) {
        parts.push(`asset cao (${ratio}% target)`);
      }
    }

    // Position reasoning
    if (input.positionFactor < 0.8) {
      parts.push(`${input.openPositions}/${input.maxPositions} positions (exposure cao)`);
    } else if (input.openPositions === 0) {
      parts.push('0 positions (neutral)');
    }

    const reasonStr = parts.length > 0 ? parts.join(', ') : 'normal market conditions';
    const clampedNote = input.rawThreshold !== input.finalThreshold
      ? ` (clamped from ${input.rawThreshold.toFixed(2)}%)`
      : '';

    return `${reasonStr} → threshold ${input.finalThreshold.toFixed(2)}%${clampedNote}`;
  }
}
