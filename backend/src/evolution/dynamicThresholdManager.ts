/**
 * Dynamic Threshold Manager — Điều chỉnh entry threshold dựa trên học tập
 *
 * 🧠 AI-FIRST PRINCIPLE: LearningEngine phải có khả năng TÁC ĐỘNG ngược lại config
 * để nâng cao win rate theo thời gian thực.
 *
 * Use cases:
 * - Sau khi có Low Consensus Loss → Tăng consensus threshold
 * - Sau khi có Heavy Loss → Tăng entry threshold tạm thời
 * - Sau chuỗi wins → Giảm threshold để bắt nhiều cơ hội hơn
 */

import { logInfo, logWarn, logError } from '../observation/logger';

// ─── Types ──────────────────────────────────────────────

export interface ThresholdAdjustment {
    /** Loại điều chỉnh */
    type: 'consensus_threshold' | 'entry_threshold' | 'skip_debate_threshold';
    /** Giá trị mới */
    newValue: number;
    /** Giá trị cũ */
    oldValue: number;
    /** Lý do điều chỉnh */
    reason: string;
    /** Trigger event */
    triggerEvent: 'low_consensus_loss' | 'heavy_loss' | 'win_streak' | 'loss_streak';
    /** Timestamp */
    timestamp: string;
    /** Duration before revert (ms) — 0 = permanent */
    durationMs: number;
    /** Khi nào revert về old value */
    revertAt?: string;
}

export interface ThresholdState {
    /** Current consensus threshold (0.0-1.0) */
    consensusThreshold: number;
    /** Current entry threshold (0.0-1.0) */
    entryThreshold: number;
    /** Skip debate threshold (%) */
    skipDebateThresholdPct: number;
    /** Số lần điều chỉnh */
    adjustmentCount: number;
    /** Điều chỉnh gần nhất */
    lastAdjustment?: ThresholdAdjustment;
}

// ─── Dynamic Threshold Manager ─────────────────────────

export class DynamicThresholdManager {
    /** Default thresholds từ config */
    private readonly defaultConsensusThreshold: number;
    private readonly defaultEntryThreshold: number;
    private readonly defaultSkipDebateThreshold: number;

    /** Current thresholds (runtime) */
    private currentConsensusThreshold: number;
    private currentEntryThreshold: number;
    private currentSkipDebateThreshold: number;

    /** History */
    private adjustments: ThresholdAdjustment[] = [];
    private maxAdjustments: number = 50;

    /** Revert timers */
    private revertTimers: Map<string, NodeJS.Timeout> = new Map();

    constructor(
        defaultConsensusThreshold: number = 0.8,
        defaultEntryThreshold: number = 0.8,
        defaultSkipDebateThreshold: number = 0.85
    ) {
        this.defaultConsensusThreshold = defaultConsensusThreshold;
        this.defaultEntryThreshold = defaultEntryThreshold;
        this.defaultSkipDebateThreshold = defaultSkipDebateThreshold;

        this.currentConsensusThreshold = defaultConsensusThreshold;
        this.currentEntryThreshold = defaultEntryThreshold;
        this.currentSkipDebateThreshold = defaultSkipDebateThreshold;
    }

    /**
     * 🚨 LOW CONSENSUS LOSS — Tăng consensus threshold
     *
     * Khi AI ra quyết định với consensus thấp (<30%) và thua → Tăng threshold để filter signals
     */
    onLowConsensusLoss(consensusPct: number, pnlPct: number): void {
        const minConsensusForEntry = 0.50; // Floor: không để quá thấp
        const currentThreshold = this.currentConsensusThreshold;

        // Tính threshold mới: cao hơn current 10% hoặc tối thiểu 0.5
        let newThreshold = Math.max(
            minConsensusForEntry,
            Math.min(0.95, currentThreshold + 0.10)
        );

        // Nếu consensus thua rất thấp (<20%), tăng mạnh hơn
        if (consensusPct < 0.20) {
            newThreshold = Math.max(0.60, newThreshold + 0.10);
        }

        if (newThreshold > currentThreshold) {
            this.applyAdjustment({
                type: 'consensus_threshold',
                newValue: newThreshold,
                oldValue: currentThreshold,
                reason: `Low consensus loss (${(consensusPct * 100).toFixed(0)}% → ${pnlPct.toFixed(2)}%)`,
                triggerEvent: 'low_consensus_loss',
                timestamp: new Date().toISOString(),
                durationMs: 30 * 60 * 1000, // 30 phút
            });
        }
    }

    /**
     * 🔥 HEAVY LOSS — Tăng entry threshold tạm thời
     *
     * Khi lỗ nặng (<-5%), tăng entry threshold để filter kỹ hơn
     */
    onHeavyLoss(pnlPct: number): void {
        const currentThreshold = this.currentEntryThreshold;
        const newThreshold = Math.min(0.95, currentThreshold + 0.05);

        if (newThreshold > currentThreshold) {
            this.applyAdjustment({
                type: 'entry_threshold',
                newValue: newThreshold,
                oldValue: currentThreshold,
                reason: `Heavy loss ${pnlPct.toFixed(2)}% — Tăng độ khó entry`,
                triggerEvent: 'heavy_loss',
                timestamp: new Date().toISOString(),
                durationMs: 60 * 60 * 1000, // 1 giờ
            });
        }
    }

    /**
     * ✅ WIN STREAK — Giảm threshold để bắt cơ hội
     *
     * Sau 3+ wins liên tiếp, giảm threshold 5% để explore nhiều hơn
     */
    onWinStreak(winCount: number): void {
        if (winCount < 3) return;

        const currentThreshold = this.currentConsensusThreshold;
        const reduction = winCount >= 5 ? 0.10 : 0.05;
        const newThreshold = Math.max(0.50, currentThreshold - reduction);

        if (newThreshold < currentThreshold) {
            this.applyAdjustment({
                type: 'consensus_threshold',
                newValue: newThreshold,
                oldValue: currentThreshold,
                reason: `Win streak ${winCount} — Giảm threshold để explore`,
                triggerEvent: 'win_streak',
                timestamp: new Date().toISOString(),
                durationMs: 120 * 60 * 1000, // 2 giờ
            });
        }
    }

    /**
     * Get current threshold state
     */
    getState(): ThresholdState {
        return {
            consensusThreshold: this.currentConsensusThreshold,
            entryThreshold: this.currentEntryThreshold,
            skipDebateThresholdPct: this.currentSkipDebateThreshold,
            adjustmentCount: this.adjustments.length,
            lastAdjustment: this.adjustments[this.adjustments.length - 1],
        };
    }

    /**
     * Get adjusted consensus threshold
     */
    getConsensusThreshold(): number {
        return this.currentConsensusThreshold;
    }

    /**
     * Get adjusted entry threshold
     */
    getEntryThreshold(): number {
        return this.currentEntryThreshold;
    }

    /**
     * Get recent adjustments for debugging
     */
    getRecentAdjustments(limit: number = 5): ReadonlyArray<ThresholdAdjustment> {
        return this.adjustments.slice(-limit);
    }

    /**
     * Format summary cho status display
     */
    formatSummary(): string {
        const state = this.getState();
        const lines = [
            `🎯 Dynamic Threshold:`,
            `  Consensus: ${(state.consensusThreshold * 100).toFixed(0)}% (default: ${(this.defaultConsensusThreshold * 100).toFixed(0)}%)`,
            `  Entry: ${(state.entryThreshold * 100).toFixed(0)}% (default: ${(this.defaultEntryThreshold * 100).toFixed(0)}%)`,
            `  Adjustments: ${state.adjustmentCount}`,
        ];

        if (state.lastAdjustment) {
            const last = state.lastAdjustment;
            const timeAgo = Math.floor((Date.now() - new Date(last.timestamp).getTime()) / 60000);
            lines.push(`  Last: ${last.type} ${last.oldValue.toFixed(2)}→${last.newValue.toFixed(2)} (${timeAgo}m ago)`);
        }

        return lines.join('\n');
    }

    /**
     * Cleanup — Revert expired adjustments
     */
    cleanup(): void {
        const now = Date.now();
        for (const adj of this.adjustments.slice().reverse()) {
            if (adj.durationMs > 0 && adj.revertAt) {
                const revertTime = new Date(adj.revertAt).getTime();
                if (now >= revertTime) {
                    this.revertAdjustment(adj);
                }
            }
        }
    }

    /**
     * Reset về default thresholds
     */
    reset(): void {
        this.currentConsensusThreshold = this.defaultConsensusThreshold;
        this.currentEntryThreshold = this.defaultEntryThreshold;
        this.currentSkipDebateThreshold = this.defaultSkipDebateThreshold;
        logInfo(`[DynamicThreshold] Reset to defaults`);
    }

    // ─── Private ────────────────────────────────────────

    private applyAdjustment(adjustment: ThresholdAdjustment): void {
        // Apply
        switch (adjustment.type) {
            case 'consensus_threshold':
                this.currentConsensusThreshold = adjustment.newValue;
                break;
            case 'entry_threshold':
                this.currentEntryThreshold = adjustment.newValue;
                break;
            case 'skip_debate_threshold':
                this.currentSkipDebateThreshold = adjustment.newValue;
                break;
        }

        // Set revert timer
        if (adjustment.durationMs > 0) {
            const revertAt = new Date(Date.now() + adjustment.durationMs).toISOString();
            adjustment.revertAt = revertAt;

            const timer = setTimeout(() => {
                this.revertAdjustment(adjustment);
            }, adjustment.durationMs);

            this.revertTimers.set(adjustment.type, timer);
            logInfo(`[DynamicThreshold] Scheduled revert for ${adjustment.type} in ${adjustment.durationMs / 60000} min`);
        }

        this.adjustments.push(adjustment);
        if (this.adjustments.length > this.maxAdjustments) {
            this.adjustments = this.adjustments.slice(-this.maxAdjustments);
        }

        logInfo(`[DynamicThreshold] Adjusted ${adjustment.type}: ${adjustment.oldValue.toFixed(2)} → ${adjustment.newValue.toFixed(2)} (${adjustment.reason})`);
    }

    private revertAdjustment(adjustment: ThresholdAdjustment): void {
        logInfo(`[DynamicThreshold] Reverting ${adjustment.type} ${adjustment.newValue.toFixed(2)} → ${adjustment.oldValue.toFixed(2)}`);

        switch (adjustment.type) {
            case 'consensus_threshold':
                this.currentConsensusThreshold = adjustment.oldValue;
                break;
            case 'entry_threshold':
                this.currentEntryThreshold = adjustment.oldValue;
                break;
            case 'skip_debate_threshold':
                this.currentSkipDebateThreshold = adjustment.oldValue;
                break;
        }

        this.revertTimers.delete(adjustment.type);
    }
}
