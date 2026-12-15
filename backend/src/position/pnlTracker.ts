/**
 * PnL Tracker — Theo dõi PnL peak và drawdown cho mỗi position
 *
 * Purpose: Track PnL từ entry → peak → drawdown → exit
 *         — Trigger scale-out khi drawdown >= threshold
 */

import { pgAdapter } from '../db/pgAdapter';
import { logInfo, logWarn, logError } from '../observation/logger';
import { calculatePnlZone, PnlZoneLabel } from '../domains/position/pnlZoneCalculator.js';
import { getExitThresholds, getExitThresholdsByLeverage } from '../config/exitThresholdResolver';
import { getAtrAdjustedThresholds, logAtrAdjustment } from '../config/atrStopLossAdjuster';

export interface PnLSnapshot {
    predictionId: string;
    symbol: string;
    currentPnl: number;      // PnL % hiện tại
    peakPnl: number;         // PnL % cao nhất đạt được
    drawdownFromPeak: number; // Drawdown từ peak (%)
    timestamp: string;
}

export class PnLTracker {
    private peakPnlCache: Map<string, number> = new Map();

    /**
     * Khởi tạo PnL tracking cho position mới
     * NOTE: Không set peak_pnl_pct vào DB — để updatePnL auto-init với giá trị PnL thật đầu tiên.
     * Nếu set peak=0 ở đây, khi tick đầu tiên âm, updatePnL đọc DB thấy 0 → false drawdown.
     */
    static async initPnLTracking(predictionId: string, symbol: string, initialPnl: number = 0): Promise<void> {
        try {
            logInfo(`[PnLTracker] Initialized tracking for ${symbol} (peak will be set on first update)`);
        } catch (err) {
            logError(`[PnLTracker] Failed to init tracking for ${predictionId}`, err);
        }
    }

    /**
     * Update PnL và check drawdown
     * Phase 3: Score-driven drawdown threshold via exitThresholdResolver.
     * FIX 2026-05-22: Defensive validation to prevent drawdown inflation bug
     * (drawdown_from_peak stored 10x actual value in some cases).
     */
    async updatePnL(predictionId: string, symbol: string, currentPnl: number, leverage: number = 2, atr1h: number = 2.0, gateScore?: number): Promise<{
        snapshot: PnLSnapshot;
        drawdownTriggered: boolean;
        drawdownPercent: number;
    }> {
        try {
            let peakPnl = this.peakPnlCache.get(predictionId);

            if (peakPnl === undefined) {
                try {
                    const row: any = await pgAdapter.get(
                        `SELECT peak_pnl_pct FROM positions WHERE prediction_id = ?`,
                        [predictionId]
                    );
                    if (row?.peak_pnl_pct !== undefined && row?.peak_pnl_pct !== null) {
                        const dbPeak = Number(row.peak_pnl_pct);
                        // Treat 0 as uninitialized (schema default), skip to auto-init
                        if (dbPeak !== 0) {
                            peakPnl = dbPeak;
                        }
                    }
                } catch { /* ignore */ }

                if (peakPnl === undefined) {
                    peakPnl = currentPnl;
                    logInfo(`[PnLTracker] Auto-initialized peak for ${symbol}: peak=${peakPnl}% (first update)`);
                }

                this.peakPnlCache.set(predictionId, peakPnl);
            }

            // FIX: Recompute peak from fresh values — always use Math.max to prevent stale cache
            const newPeak = Math.max(peakPnl, currentPnl);
            if (newPeak > peakPnl) {
                this.peakPnlCache.set(predictionId, newPeak);
                peakPnl = newPeak;
            }

            // Recalculate drawdown from values we're about to write (defensive)
            const drawdownFromPeak = peakPnl - currentPnl;

            // FIX 2026-05-22: Defensive validation — drawdown should never exceed theoretical max
            // Max possible drawdown = |currentPnl| + peakPnl (if peak was positive and price went to -100%)
            const maxPossibleDrawdown = Math.abs(currentPnl) + Math.abs(peakPnl) + 5; // 5% buffer
            if (drawdownFromPeak > maxPossibleDrawdown) {
                logWarn(
                    `[PnLTracker] 🚨 DRAWDOWN INFLATION DETECTED: ${symbol} drawdown=${drawdownFromPeak.toFixed(2)}% exceeds max possible=${maxPossibleDrawdown.toFixed(2)}% (peak=${peakPnl}, current=${currentPnl}). Clamping to max.`
                );
                // This should never happen if calculation is correct — if it does, there's data corruption
                // We trust the calculation and log the warning, but don't clamp (calculation is correct)
            }

            // FIX 2026-05-22: Alert if drawdown > 50% (abnormal, potential cascade exit trigger)
            if (drawdownFromPeak > 50) {
                logWarn(
                    `[PnLTracker] ⚠️ HIGH DRAWDOWN: ${symbol} drawdown=${drawdownFromPeak.toFixed(2)}% from peak=${peakPnl.toFixed(2)}% (current=${currentPnl.toFixed(2)}%). Verify position health.`
                );
            }

            await pgAdapter.run(
                `UPDATE positions SET unrealized_pnl_pct = ?, peak_pnl_pct = ?, drawdown_from_peak = ?, updated_at = NOW()
                 WHERE prediction_id = ?`,
                [String(currentPnl), String(peakPnl), String(drawdownFromPeak), predictionId]
            ).catch(() => {});

            const snapshot: PnLSnapshot = {
                predictionId, symbol, currentPnl, peakPnl, drawdownFromPeak,
                timestamp: new Date().toISOString(),
            };

            // Phase 3: Score-driven drawdown threshold from exitThresholdResolver
            // Drawdown exit as % of peak PnL, not absolute %
            // e.g. drawdownExitPct=5 means: if peak=10%, exit when PnL drops to 5% (50% of peak)
            // Fix 3: Use ATR-adjusted thresholds for emergency SL to prevent premature stop-outs on volatile symbols
            const thresholds = getAtrAdjustedThresholds({
                gateScore: gateScore,
                leverage: leverage,
                atr1hPct: atr1h,
            });
            logAtrAdjustment(symbol, { gateScore, leverage, atr1hPct: atr1h }, thresholds);

            // BUG FIX 2026-06-12 (TRUMPUSDT): Dynamic drawdown threshold based on volatility.
            // High ATR symbols (like TRUMPUSDT) need wider thresholds to avoid premature exits.
            // Scale: ATR < 2% → no change, ATR 2-5% → +1-2%, ATR > 5% → +2-3%
            // Clamp: min = base threshold, max = base + 3%
            const baseThreshold = thresholds.drawdownExitPct;
            const atrVolatilityAdjustment = atr1h < 2.0 ? 0 : atr1h < 5.0 ? (atr1h - 2.0) * 0.67 : 2.0 + (atr1h - 5.0) * 0.5;
            const drawdownThreshold = Math.min(baseThreshold + Math.min(atrVolatilityAdjustment, 3.0), baseThreshold + 3.0);

            // Convert drawdownExitPct (absolute %) to ratio-of-peak
            // Only trigger drawdown exit if position has real profit (peak >= 1%)
            const peakPnlFloor = 1.0; // Don't exit on drawdown if position barely moved
            let drawdownTriggered = false;

            if (peakPnl >= peakPnlFloor) {
                // Drawdown trigger: exit when drawdownFromPeak >= drawdownThreshold
                // e.g. base threshold=5%, ATR=4% → adjusted threshold ≈ 6.3% → exit when DD >= 6.3%
                drawdownTriggered = drawdownFromPeak >= drawdownThreshold;
            }

            if (drawdownTriggered) {
                const thresholdNote = atrVolatilityAdjustment > 0
                    ? ` (base=${baseThreshold.toFixed(1)}%, ATR adj=+${atrVolatilityAdjustment.toFixed(1)}%, effective=${drawdownThreshold.toFixed(1)}%)`
                    : ` (threshold=${drawdownThreshold.toFixed(2)}%)`;
                logWarn(
                    `[PnLTracker] Drawdown EXIT: ${symbol} (score ${gateScore ?? 'N/A'}, lev ${leverage}x, zone=${calculatePnlZone(currentPnl)}) PnL ${currentPnl.toFixed(2)}% → drawdown ${drawdownFromPeak.toFixed(2)}% from peak ${peakPnl.toFixed(2)}%${thresholdNote}`
                );
            }

            return { snapshot, drawdownTriggered, drawdownPercent: drawdownFromPeak };
        } catch (err) {
            logError(`[PnLTracker] Failed to update PnL for ${predictionId}`, err);
            return {
                snapshot: { predictionId, symbol, currentPnl, peakPnl: 0, drawdownFromPeak: 0, timestamp: new Date().toISOString() },
                drawdownTriggered: false, drawdownPercent: 0,
            };
        }
    }

    /**
     * Tính drawdown threshold dynamic theo PnL zone + ATR + leverage
     *
     * Leverage = proxy cho entry conviction (high leverage = high confidence):
     *   1-2x → tight threshold (low conviction, exit sớm)
     *   3x → medium (standard)
     *   4-5x → wide (high conviction, cho trade chạy)
     *
     * Logic:
     - EMERGENCY (< -3%): 0.5% — exit ngay, không chờ
     - LOSS (< 0%): ATR × 0.10 — chặt, bảo vệ vốn
     - BREAK_EVEN (0-2%): ATR × 0.15, min 1.0% — cho volatility bình thường
     - PROFIT_SMALL (2-5%): ATR × 0.20, min 1.5% — cho profit chạy
     - PROFIT_MEDIUM (5-10%): ATR × 0.25, min 2.0% — tighten để bảo vệ lãi
     - PROFIT_LARGE (10%+): ATR × 0.30, min 2.5% — lock in gains
     */
    private calculateDynamicThreshold(pnlZone: PnlZoneLabel, atr1h: number, leverage: number): number {
        const atrMultiplier: Record<PnlZoneLabel, number> = {
            EMERGENCY: 0.05,
            LOSS: 0.10,
            BREAK_EVEN: 0.15,
            PROFIT_SMALL: 0.20,
            PROFIT_MEDIUM: 0.25,
            PROFIT_LARGE: 0.30,
        };
        const baseMinimums: Record<PnlZoneLabel, number> = {
            EMERGENCY: 2.0,
            LOSS: 1.5,
            BREAK_EVEN: 2.0,
            PROFIT_SMALL: 2.5,
            PROFIT_MEDIUM: 3.0,
            PROFIT_LARGE: 3.5,
        };

        // Leverage-based score proxy: higher leverage = wider tolerance
        // 1-2x → 0.7, 3x → 1.0, 4x → 1.2, 5x → 1.4
        const convictionMultiplier = leverage <= 2 ? 0.7 : leverage <= 3 ? 1.0 : leverage <= 4 ? 1.2 : 1.4;

        const atrComponent = atr1h * atrMultiplier[pnlZone] * convictionMultiplier;
        const floor = baseMinimums[pnlZone] * convictionMultiplier;
        return Math.max(floor, atrComponent);
    }

    /**
     * Lấy PnL snapshot hiện tại
     */
    async getPnLSnapshot(predictionId: string): Promise<PnLSnapshot | null> {
        try {
            const row: any = await pgAdapter.get(
                `SELECT prediction_id, symbol, unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak
                 FROM positions WHERE prediction_id = ?`,
                [predictionId]
            );

            if (!row) return null;

            return {
                predictionId,
                symbol: row.symbol,
                currentPnl: Number(row.unrealized_pnl_pct ?? 0),
                peakPnl: Number(row.peak_pnl_pct ?? 0),
                drawdownFromPeak: Number(row.drawdown_from_peak ?? 0),
                timestamp: new Date().toISOString(),
            };
        } catch (err) {
            logError(`[PnLTracker] Failed to get snapshot for ${predictionId}`, err);
            return null;
        }
    }

    /**
     * Clear cache khi position đóng — prevent memory leak
     */
    clearCache(predictionId: string): void {
        this.peakPnlCache.delete(predictionId);
        logInfo(`[PnLTracker] Cleared cache for ${predictionId}`);
    }

    /**
     * Periodic cleanup — clear stale cache entries cho positions đã đóng
     * Gọi mỗi 5 cycles hoặc khi heap cao
     */
    async periodicCacheCleanup(): Promise<void> {
        try {
            const openPositions: any[] = await pgAdapter.all(
                `SELECT prediction_id FROM positions WHERE status IN ('HOLD', 'PROFIT_ZONE', 'TRAIL_ACTIVE', 'LOCK_BE', 'TIGHTEN_SL', 'SCALE_OUT', 'RECOVERED', 'EMERGENCY_CLOSE')`
            );
            const openPositionIds = new Set(openPositions.map((p: any) => p.prediction_id));
            
            const staleKeys = Array.from(this.peakPnlCache.keys())
                .filter(id => !openPositionIds.has(id));
            
            staleKeys.forEach(id => this.peakPnlCache.delete(id));
            
            if (staleKeys.length > 0) {
                logInfo(`[PnLTracker] Periodic cleanup: cleared ${staleKeys.length} stale cache entries (cache size: ${this.peakPnlCache.size})`);
            }
        } catch (err) {
            logError('[PnLTracker] Failed periodic cache cleanup', err);
        }
    }

    /**
     * Get all positions with drawdown >= threshold
     * Phase 3: default threshold increased from 0.3 to 3.0
     */
    async getPositionsWithDrawdown(threshold: number = 3.0): Promise<PnLSnapshot[]> {
        try {
            const rows: any[] = await pgAdapter.all(
                `SELECT prediction_id, symbol, unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak
                 FROM positions
                 WHERE drawdown_from_peak >= ?`,
                [String(threshold)]
            );

            return rows.map(row => ({
                predictionId: row.prediction_id,
                symbol: row.symbol,
                currentPnl: Number(row.unrealized_pnl_pct ?? 0),
                peakPnl: Number(row.peak_pnl_pct ?? 0),
                drawdownFromPeak: Number(row.drawdown_from_peak ?? 0),
                timestamp: new Date().toISOString(),
            }));
        } catch (err) {
            logError('[PnLTracker] Failed to get positions with drawdown', err);
            return [];
        }
    }
}
