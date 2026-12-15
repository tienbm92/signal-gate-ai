/**
 * Position Monitor — Theo dõi positions đang mở
 * Check PnL, RSI reversal, volume divergence → alert
 */

import { MonitorConfig } from '../types/config';
import { OpenPosition, PositionAlert, MarketBrief, CandleData } from '../types/market';
import { calculateIndicators } from './indicators';
import { logInfo, logWarn } from '../observation/logger';
import { formatTimestamp } from '../utils/helpers';

export class PositionMonitor {
    private config: MonitorConfig;

    constructor(config: MonitorConfig) {
        this.config = config;
    }

    /** Check tất cả positions → trả về alerts */
    checkPositions(
        positions: OpenPosition[],
        candlesMap: Map<string, CandleData[]>,
    ): PositionAlert[] {
        const alerts: PositionAlert[] = [];

        for (const pos of positions) {
            const posAlerts = this.checkSinglePosition(pos, candlesMap.get(pos.symbol));
            alerts.push(...posAlerts);
        }

        return alerts;
    }

    /** Check 1 position cho tất cả alert conditions */
    private checkSinglePosition(pos: OpenPosition, candles?: CandleData[]): PositionAlert[] {
        const alerts: PositionAlert[] = [];
        const conditions = this.config.alertConditions;

        // 1. PnL Drawdown
        if (pos.pnlPct < -conditions.pnlDrawdown) {
            alerts.push(this.createAlert(pos, 'pnl_drawdown',
                `PnL ${pos.pnlPct.toFixed(2)}% < -${conditions.pnlDrawdown}% threshold`));
        }

        // 2. PnL Target Hit
        if (pos.pnlPct > conditions.pnlTarget) {
            alerts.push(this.createAlert(pos, 'pnl_target',
                `PnL ${pos.pnlPct.toFixed(2)}% > +${conditions.pnlTarget}% — consider take profit`));
        }

        // 3. RSI Reversal Signal
        if (conditions.rsiReversal && candles && candles.length > 14) {
            const indicators = calculateIndicators(candles);
            const rsi = indicators.rsi;

            if (pos.side === 'LONG' && rsi > 70) {
                alerts.push(this.createAlert(pos, 'rsi_reversal',
                    `LONG position but RSI=${rsi.toFixed(1)} > 70 — overbought reversal risk`));
            }
            if (pos.side === 'SHORT' && rsi < 30) {
                alerts.push(this.createAlert(pos, 'rsi_reversal',
                    `SHORT position but RSI=${rsi.toFixed(1)} < 30 — oversold reversal risk`));
            }
        }

        // 4. Volume Divergence
        if (conditions.volumeDivergence && candles && candles.length > 20) {
            const indicators = calculateIndicators(candles);
            // Volume giảm mạnh so với average → momentum yếu
            if (indicators.volumeRatio < 0.5) {
                alerts.push(this.createAlert(pos, 'volume_divergence',
                    `Volume ratio ${indicators.volumeRatio.toFixed(2)}x — momentum yếu`));
            }
        }

        // 5. SL-Proximity Alert (V2.11 — Leverage-Aware)
        // Thay vì check % giá thô, check khoảng cách tới SL thực tế.
        // Với đòn bẩy cao, SL rất gần → trigger sớm hơn tự động.
        if (pos.stopLossPrice && pos.stopLossPrice > 0) {
            const slDistance = Math.abs(pos.entry - pos.stopLossPrice);
            const currentDistance = pos.side === 'LONG'
                ? pos.entry - pos.current   // LONG: giá giảm = gần SL
                : pos.current - pos.entry;  // SHORT: giá tăng = gần SL

            // Chỉ alert khi giá đang đi NGƯỢC hướng (currentDistance > 0 = đang lỗ)
            if (slDistance > 0 && currentDistance > 0) {
                const slProximityPct = (currentDistance / slDistance) * 100;

                if (slProximityPct >= 10) {
                    alerts.push(this.createAlert(pos, 'sl_proximity',
                        `⚠️ Đã đi ${slProximityPct.toFixed(0)}% quãng đường tới SL (Entry: ${pos.entry}, SL: ${pos.stopLossPrice}, Current: ${pos.current})`));
                }
            }
        }

        // 6. Profit Protection (V2.11)
        // Khi lãi đạt đỉnh > 5% PnL mà bị tụt mất 50% → Alert
        if (pos.pnlPeak && pos.pnlPeak > 5 && pos.pnlPct < pos.pnlPeak * 0.5) {
            alerts.push(this.createAlert(pos, 'profit_protection',
                `📉 Lãi tụt từ đỉnh ${pos.pnlPeak.toFixed(1)}% xuống ${pos.pnlPct.toFixed(1)}% — mất ${(pos.pnlPeak - pos.pnlPct).toFixed(1)}% lợi nhuận`));
        }

        return alerts;
    }

    /** Tạo PositionAlert object */
    private createAlert(pos: OpenPosition, reason: string, description: string): PositionAlert {
        logWarn(`[Monitor] Alert: ${pos.symbol} ${pos.side} — ${reason}: ${description}`);

        return {
            type: 'POSITION_ALERT',
            symbol: pos.symbol,
            timestamp: formatTimestamp(),
            timeframe: '15m',
            triggersMatched: [reason],
            triggersCount: 1,
            alertType: reason, // [ANTI-NOISE] Dùng để deduplicate trên Discord
            indicators: {
                rsi: 0, ema50: 0, ema200: 0,
                macd: { line: 0, signal: 0, histogram: 0 },
                adx: 0, volumeRatio: 0, bbWidth: 0,
                bbUpper: 0, bbLower: 0, bbMiddle: 0,
            },
            marketContext: {
                fundingRate: 0,
                openInterestChange1h: 0,
                btcCorrelation4h: 0,
                orderbookImbalance: 0,
            },
            openPositions: [pos],
            position: pos,
            alertReason: description,
        };
    }
}
