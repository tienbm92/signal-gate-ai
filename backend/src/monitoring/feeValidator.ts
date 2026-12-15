/**
 * FeeValidator — Validate fee rates and alert on anomalies
 * 
 * Task 1.3: Fee Rate Validation & Alerting
 * Purpose: Detect unusual fee rates that indicate bugs in fee calculation
 * 
 * Specs:
 * - Validate fee rate after each trade close
 * - Alert if fee > 0.15% (configurable threshold)
 * - Auto-pause trading if 3+ consecutive anomalies in 5 minutes
 * - Log detailed comparison: actual vs expected fee
 */

import { logInfo, logWarn, logError } from '../observation/logger';
import type { DiscordWebhook } from '../observation/discordWebhook';

export interface FeeValidationResult {
    isValid: boolean;
    feeRate: number;
    expectedRate: number;
    deviation: number;
    tradeSymbol: string;
    tradeId?: string;
    timestamp: Date;
}

export interface FeeAnomalyRecord {
    tradeSymbol: string;
    feeRate: number;
    expectedRate: number;
    timestamp: Date;
}

export class FeeValidator {
    private readonly ALERT_THRESHOLD: number;
    private readonly AUTO_PAUSE_THRESHOLD: number;
    private readonly TIME_WINDOW_MS: number;
    
    private anomalyHistory: FeeAnomalyRecord[] = [];
    private isTradingPaused = false;
    private pauseReason?: string;
    private lastPauseTime?: Date;
    
    private discord?: DiscordWebhook;
    
    constructor(
        alertThreshold: number = 0.0015, // 0.15%
        autoPauseCount: number = 3,
        timeWindowMs: number = 5 * 60 * 1000, // 5 minutes
        discord?: DiscordWebhook
    ) {
        this.ALERT_THRESHOLD = alertThreshold;
        this.AUTO_PAUSE_THRESHOLD = autoPauseCount;
        this.TIME_WINDOW_MS = timeWindowMs;
        this.discord = discord;
        
        logInfo(`[FeeValidator] Initialized — alert threshold: ${(alertThreshold * 100).toFixed(3)}%, auto-pause after ${autoPauseCount} anomalies in ${(timeWindowMs / 60000).toFixed(0)}min`);
    }
    
    /**
     * Validate fee rate for a completed trade
     * @param symbol - Trading symbol (e.g., "BTCUSDT")
     * @param entryFeeUsdt - Entry fee in USDT
     * @param exitFeeUsdt - Exit fee in USDT
     * @param notionalUsdt - Trade notional value in USDT
     * @param tradeId - Optional trade ID for tracking
     * @returns Validation result with deviation details
     */
    validateFee(
        symbol: string,
        entryFeeUsdt: number,
        exitFeeUsdt: number,
        notionalUsdt: number,
        tradeId?: string
    ): FeeValidationResult {
        const totalFee = Math.abs(entryFeeUsdt) + Math.abs(exitFeeUsdt);
        const feeRate = notionalUsdt > 0 ? totalFee / notionalUsdt : 0;
        
        // Expected rate: 0.05% (0.0005) for Binance futures taker
        const expectedRate = 0.0005;
        const deviation = Math.abs(feeRate - expectedRate);
        
        const result: FeeValidationResult = {
            isValid: feeRate <= this.ALERT_THRESHOLD,
            feeRate,
            expectedRate,
            deviation,
            tradeSymbol: symbol,
            tradeId,
            timestamp: new Date()
        };
        
        if (!result.isValid) {
            this.recordAnomaly(result);
            this.logAnomaly(result);
            this.checkAutoPause();
        } else {
            logInfo(`[FeeValidator] ✅ ${symbol} fee OK — rate: ${(feeRate * 100).toFixed(4)}% (expected: ${(expectedRate * 100).toFixed(3)}%)`);
        }
        
        return result;
    }
    
    /**
     * Record anomaly in history
     */
    private recordAnomaly(result: FeeValidationResult): void {
        this.anomalyHistory.push({
            tradeSymbol: result.tradeSymbol,
            feeRate: result.feeRate,
            expectedRate: result.expectedRate,
            timestamp: result.timestamp
        });
        
        // Keep only last 100 anomalies
        if (this.anomalyHistory.length > 100) {
            this.anomalyHistory = this.anomalyHistory.slice(-100);
        }
    }
    
    /**
     * Log detailed anomaly information
     */
    private logAnomaly(result: FeeValidationResult): void {
        const msg = `⚠️ FEE ANOMALY DETECTED — ${result.tradeSymbol} ${result.tradeId ? `(${result.tradeId})` : ''}\n` +
            `  Fee Rate: ${(result.feeRate * 100).toFixed(4)}%\n` +
            `  Expected: ${(result.expectedRate * 100).toFixed(3)}%\n` +
            `  Deviation: ${(result.deviation * 100).toFixed(4)}%\n` +
            `  Threshold: ${(this.ALERT_THRESHOLD * 100).toFixed(3)}%`;
        
        logWarn(`[FeeValidator] ${msg}`);
        
        // Send Discord alert
        if (this.discord) {
            this.discord.postError('Fee Anomaly Alert', `Symbol: ${result.tradeSymbol}\nFee Rate: ${(result.feeRate * 100).toFixed(4)}%\nExpected: ${(result.expectedRate * 100).toFixed(3)}%\nDeviation: ${(result.deviation * 100).toFixed(4)}%`).catch(err => {
                logError(`[FeeValidator] Failed to send Discord alert: ${err.message}`);
            });
        }
    }
    
    /**
     * Check if trading should be auto-paused
     */
    private checkAutoPause(): void {
        const now = Date.now();
        const cutoff = now - this.TIME_WINDOW_MS;
        
        // Count anomalies within time window
        const recentAnomalies = this.anomalyHistory.filter(
            a => a.timestamp.getTime() >= cutoff
        );
        
        if (recentAnomalies.length >= this.AUTO_PAUSE_THRESHOLD && !this.isTradingPaused) {
            this.isTradingPaused = true;
            this.pauseReason = `${recentAnomalies.length} fee anomalies detected in ${this.TIME_WINDOW_MS / 60000} minutes`;
            this.lastPauseTime = new Date();
            
            const pauseMsg = `🛑 **TRADING AUTO-PAUSED**\n` +
                `Reason: ${this.pauseReason}\n` +
                `Last anomaly: ${recentAnomalies[recentAnomalies.length - 1].tradeSymbol}\n` +
                `Fee rates: ${recentAnomalies.map(a => `${(a.feeRate * 100).toFixed(3)}%`).join(', ')}\n\n` +
                `Manual intervention required. Check fee calculation logic.`;
            
            logError(`[FeeValidator] ${pauseMsg}`);
            
            if (this.discord) {
                this.discord.postSystemAlert(pauseMsg, 'critical').catch(err => {
                    logError(`[FeeValidator] Failed to send pause alert: ${err.message}`);
                });
            }
        }
    }
    
    /**
     * Check if trading is currently paused
     */
    isPaused(): boolean {
        return this.isTradingPaused;
    }
    
    /**
     * Get pause reason
     */
    getPauseReason(): string | undefined {
        return this.pauseReason;
    }
    
    /**
     * Manually resume trading after auto-pause
     */
    resume(): void {
        if (this.isTradingPaused) {
            logInfo(`[FeeValidator] Trading resumed manually (was paused: ${this.pauseReason})`);
            this.isTradingPaused = false;
            this.pauseReason = undefined;
            this.anomalyHistory = []; // Clear history after manual resume
        }
    }
    
    /**
     * Get current anomaly statistics
     */
    getStats(): {
        totalAnomalies: number;
        recentAnomalies: number;
        isPaused: boolean;
        lastPauseTime?: Date;
    } {
        const cutoff = Date.now() - this.TIME_WINDOW_MS;
        const recentAnomalies = this.anomalyHistory.filter(
            a => a.timestamp.getTime() >= cutoff
        ).length;
        
        return {
            totalAnomalies: this.anomalyHistory.length,
            recentAnomalies,
            isPaused: this.isTradingPaused,
            lastPauseTime: this.lastPauseTime
        };
    }
    
    /**
     * Clear all anomaly history (for testing/reset)
     */
    reset(): void {
        this.anomalyHistory = [];
        this.isTradingPaused = false;
        this.pauseReason = undefined;
        this.lastPauseTime = undefined;
        logInfo('[FeeValidator] Reset — all anomaly history cleared');
    }
}

// Singleton instance for global access
let validatorInstance: FeeValidator | null = null;

export function getFeeValidator(discord?: DiscordWebhook): FeeValidator {
    if (!validatorInstance) {
        validatorInstance = new FeeValidator(0.0015, 3, 5 * 60 * 1000, discord);
    }
    return validatorInstance;
}

export function resetFeeValidator(): void {
    validatorInstance = null;
}
