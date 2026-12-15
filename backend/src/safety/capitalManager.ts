/**
 * Capital Manager — Dynamic Position Sizing + Drawdown Protection
 *
 * Giải quyết vấn đề "thắng nhiều nhưng lỗ":
 * 1. Dynamic position sizing dựa trên drawdown + win rate
 * 2. Progressive reduction khi drawdown tăng
 * 3. Losing streak detection + cooldown
 * 4. R:R enforcement
 */

import { CapitalConfig, DrawdownTier } from '../types/config';
import { logInfo, logWarn } from '../observation/logger';

// ─── Types ──────────────────────────────────────────────

/** Trạng thái vốn hiện tại */
export interface CapitalState {
    /** Balance hiện tại (USD) */
    currentBalance: number;
    /** High-water mark — balance cao nhất đạt được */
    peakBalance: number;
    /** Drawdown hiện tại (%) = (peak - current) / peak × 100 */
    drawdownPct: number;
    /** Win rate 7 ngày gần nhất (0-1) */
    winRate7d: number;
    /** Trung bình % lời mỗi lệnh thắng */
    avgWinPct: number;
    /** Trung bình % lỗ mỗi lệnh thua */
    avgLossPct: number;
    /** Số lệnh thua liên tiếp hiện tại */
    consecutiveLosses: number;
    /** Tổng số trades tuần này */
    totalTradesThisWeek: number;
    /** Timestamp lệnh thua cuối cùng */
    lastLossTimestamp: number;
}

/** Kết quả đánh giá vốn trước trade */
export interface CapitalDecision {
    /** Cho phép trade hay không */
    allowTrade: boolean;
    /** maxPositionPct đã adjust (%) */
    adjustedPositionPct: number;
    /** Lý do quyết định */
    reason: string;
    /** Tier hiện tại */
    tier: 'NORMAL' | 'CAUTION' | 'REDUCED' | 'STOPPED';
    /** Chi tiết các factor ảnh hưởng */
    factors: CapitalFactor[];
}

/** Factor ảnh hưởng đến capital decision */
export interface CapitalFactor {
    name: string;
    impact: number;     // hệ số nhân (1.0 = không đổi, 0.5 = giảm 50%)
    reason: string;
}

// ─── Defaults ───────────────────────────────────────────

/** Default drawdown tiers */
export const DEFAULT_DRAWDOWN_TIERS: DrawdownTier[] = [
    { drawdownPct: 5, positionScale: 0.50, action: 'REDUCE' },    // -5% → giảm 50%
    { drawdownPct: 10, positionScale: 0.25, action: 'REDUCE' },    // -10% → giảm 75%
    { drawdownPct: 15, positionScale: 0, action: 'STOP' },    // -15% → DỪNG
];

/** Default capital config */
export const DEFAULT_CAPITAL_CONFIG: CapitalConfig = {
    enabled: true,
    drawdownTiers: DEFAULT_DRAWDOWN_TIERS,
    maxConsecutiveLosses: 3,
    cooldownHours: 4,
    minRiskReward: 1.5,
    scaleWithWinRate: true,
};

// ─── Capital Manager ────────────────────────────────────

export class CapitalManager {
    private config: CapitalConfig;
    private state: CapitalState;

    constructor(config?: Partial<CapitalConfig>) {
        this.config = { ...DEFAULT_CAPITAL_CONFIG, ...config };
        this.state = this.createEmptyState();
    }

    // ─── Public API ─────────────────────────────────────

    /**
     * Đánh giá vốn trước khi trade.
     * Trả về decision: cho phép hay không, position size đã adjust.
     */
    evaluate(basePositionPct: number): CapitalDecision {
        if (!this.config.enabled) {
            return {
                allowTrade: true,
                adjustedPositionPct: basePositionPct,
                reason: 'Capital management disabled',
                tier: 'NORMAL',
                factors: [],
            };
        }

        const factors: CapitalFactor[] = [];
        let combinedScale = 1.0;

        // 1. Drawdown tier check
        const drawdownFactor = this.evaluateDrawdown();
        if (drawdownFactor) {
            factors.push(drawdownFactor);
            if (drawdownFactor.impact === 0) {
                return {
                    allowTrade: false,
                    adjustedPositionPct: 0,
                    reason: drawdownFactor.reason,
                    tier: 'STOPPED',
                    factors,
                };
            }
            combinedScale *= drawdownFactor.impact;
        }

        // 2. Consecutive losses cooldown
        const cooldownFactor = this.evaluateCooldown();
        if (cooldownFactor) {
            factors.push(cooldownFactor);
            if (cooldownFactor.impact === 0) {
                return {
                    allowTrade: false,
                    adjustedPositionPct: 0,
                    reason: cooldownFactor.reason,
                    tier: 'STOPPED',
                    factors,
                };
            }
            combinedScale *= cooldownFactor.impact;
        }

        // 3. Win rate scaling (optional)
        if (this.config.scaleWithWinRate && this.state.totalTradesThisWeek >= 5) {
            const winRateFactor = this.evaluateWinRate();
            if (winRateFactor) {
                factors.push(winRateFactor);
                combinedScale *= winRateFactor.impact;
            }
        }

        // Calculate adjusted position
        const adjustedPct = Math.max(0.5, basePositionPct * combinedScale);
        const tier = this.determineTier(combinedScale);

        const decision: CapitalDecision = {
            allowTrade: true,
            adjustedPositionPct: Number(adjustedPct.toFixed(2)),
            reason: factors.length > 0
                ? `Position adjusted: ${basePositionPct}% → ${adjustedPct.toFixed(2)}% (${factors.map(f => f.name).join(', ')})`
                : `Position: ${basePositionPct}% (no adjustments)`,
            tier,
            factors,
        };

        this.logDecision(decision);
        return decision;
    }

    /**
     * Check R:R ratio trước trade.
     * @returns true nếu R:R đạt minimum
     */
    checkRiskReward(entry: number, stopLoss: number, takeProfit: number, action: string): { passed: boolean; ratio: number; message: string } {
        if (!this.config.enabled || stopLoss <= 0 || takeProfit <= 0) {
            return { passed: true, ratio: 0, message: 'R:R check skipped (disabled or missing SL/TP)' };
        }

        let risk: number;
        let reward: number;

        if (action === 'LONG') {
            risk = Math.abs(entry - stopLoss);
            reward = Math.abs(takeProfit - entry);
        } else {
            risk = Math.abs(stopLoss - entry);
            reward = Math.abs(entry - takeProfit);
        }

        const ratio = risk > 0 ? reward / risk : 0;
        const passed = ratio >= this.config.minRiskReward;

        return {
            passed,
            ratio: Number(ratio.toFixed(2)),
            message: passed
                ? `R:R ${ratio.toFixed(2)} ≥ ${this.config.minRiskReward} minimum ✅`
                : `R:R ${ratio.toFixed(2)} < ${this.config.minRiskReward} minimum — BLOCKED ❌`,
        };
    }

    // ─── State Management ───────────────────────────────

    /**
     * Update state từ trade data.
     * Gọi sau mỗi trade close hoặc mỗi scan cycle.
     */
    updateState(partial: Partial<CapitalState>): void {
        this.state = { ...this.state, ...partial };

        // Auto-update drawdown
        if (partial.currentBalance !== undefined || partial.peakBalance !== undefined) {
            const peak = this.state.peakBalance;
            const current = this.state.currentBalance;
            this.state.drawdownPct = peak > 0 ? ((peak - current) / peak) * 100 : 0;

            // Update peak nếu balance mới cao hơn
            if (current > peak) {
                this.state.peakBalance = current;
                this.state.drawdownPct = 0;
            }
        }
    }

    /**
     * Ghi nhận trade thắng.
     */
    recordWin(pnlPct: number): void {
        this.state.consecutiveLosses = 0;
        this.state.totalTradesThisWeek++;
        logInfo(`[CapitalManager] Win recorded: +${pnlPct.toFixed(2)}% | Streak reset to 0`);
    }

    /**
     * Ghi nhận trade thua.
     */
    recordLoss(pnlPct: number): void {
        this.state.consecutiveLosses++;
        this.state.totalTradesThisWeek++;
        this.state.lastLossTimestamp = Date.now();
        logWarn(`[CapitalManager] Loss recorded: ${pnlPct.toFixed(2)}% | Consecutive losses: ${this.state.consecutiveLosses}`);
    }

    /** Get current state (read-only copy) */
    getState(): Readonly<CapitalState> {
        return { ...this.state };
    }

    /** Get config (read-only copy) */
    getConfig(): Readonly<CapitalConfig> {
        return { ...this.config };
    }

    /** Format capital status cho display */
    formatStatus(): string {
        const s = this.state;
        const lines = [
            `💰 Capital Status:`,
            `  Balance: $${s.currentBalance.toFixed(2)} (peak: $${s.peakBalance.toFixed(2)})`,
            `  Drawdown: ${s.drawdownPct.toFixed(1)}%`,
            `  Win Rate (7d): ${(s.winRate7d * 100).toFixed(0)}%`,
            `  Consecutive Losses: ${s.consecutiveLosses}/${this.config.maxConsecutiveLosses}`,
            `  Trades This Week: ${s.totalTradesThisWeek}`,
        ];
        return lines.join('\n');
    }

    // ─── Private Evaluation Methods ─────────────────────

    private evaluateDrawdown(): CapitalFactor | null {
        if (this.state.drawdownPct <= 0) { return null; }

        // Sort tiers by drawdownPct DESC → find highest matching tier
        const sortedTiers = [...this.config.drawdownTiers].sort((a, b) => b.drawdownPct - a.drawdownPct);

        for (const tier of sortedTiers) {
            if (this.state.drawdownPct >= tier.drawdownPct) {
                if (tier.action === 'STOP') {
                    return {
                        name: 'drawdown',
                        impact: 0,
                        reason: `Drawdown ${this.state.drawdownPct.toFixed(1)}% ≥ ${tier.drawdownPct}% — DỪNG TRADE`,
                    };
                }
                return {
                    name: 'drawdown',
                    impact: tier.positionScale,
                    reason: `Drawdown ${this.state.drawdownPct.toFixed(1)}% ≥ ${tier.drawdownPct}% — giảm size ×${tier.positionScale}`,
                };
            }
        }

        return null;
    }

    private evaluateCooldown(): CapitalFactor | null {
        if (this.state.consecutiveLosses < this.config.maxConsecutiveLosses) {
            return null;
        }

        // Check if cooldown period has passed
        const cooldownMs = this.config.cooldownHours * 60 * 60 * 1000;
        const elapsed = Date.now() - this.state.lastLossTimestamp;

        if (elapsed < cooldownMs) {
            const remainingHours = ((cooldownMs - elapsed) / (60 * 60 * 1000)).toFixed(1);
            return {
                name: 'cooldown',
                impact: 0,
                reason: `${this.state.consecutiveLosses} lệnh thua liên tiếp — cooldown còn ${remainingHours}h`,
            };
        }

        // Cooldown đã hết nhưng vẫn giảm size 50% cho lệnh đầu quay lại
        return {
            name: 'post_cooldown',
            impact: 0.5,
            reason: `Quay lại sau cooldown — giảm size 50% cho lệnh đầu tiên`,
        };
    }

    private evaluateWinRate(): CapitalFactor | null {
        const wr = this.state.winRate7d;

        if (wr >= 0.7) {
            // Win rate cao → tăng nhẹ (max 20%)
            return {
                name: 'win_rate_bonus',
                impact: 1.2,
                reason: `Win rate ${(wr * 100).toFixed(0)}% — tăng size ×1.2`,
            };
        }

        if (wr < 0.4 && this.state.totalTradesThisWeek >= 5) {
            // Win rate thấp → giảm
            return {
                name: 'win_rate_penalty',
                impact: 0.7,
                reason: `Win rate ${(wr * 100).toFixed(0)}% — giảm size ×0.7`,
            };
        }

        return null;
    }

    private determineTier(scale: number): CapitalDecision['tier'] {
        if (scale >= 0.9) { return 'NORMAL'; }
        if (scale >= 0.6) { return 'CAUTION'; }
        if (scale > 0) { return 'REDUCED'; }
        return 'STOPPED';
    }

    private logDecision(decision: CapitalDecision): void {
        if (decision.tier === 'NORMAL') {
            logInfo(`[CapitalManager] ${decision.reason}`);
        } else {
            logWarn(`[CapitalManager] [${decision.tier}] ${decision.reason}`);
        }
    }

    private createEmptyState(): CapitalState {
        return {
            currentBalance: 0,
            peakBalance: 0,
            drawdownPct: 0,
            winRate7d: 0.5,
            avgWinPct: 0,
            avgLossPct: 0,
            consecutiveLosses: 0,
            totalTradesThisWeek: 0,
            lastLossTimestamp: 0,
        };
    }
}
