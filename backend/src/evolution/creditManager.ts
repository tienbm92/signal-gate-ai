/**
 * Credit Manager — Quản lý uy tín và trọng số của Agent
 *
 * Core module cho hệ thống "Voice Volume" (Evolution V2.1):
 * - Mỗi Agent có CreditScore (0.05 - 1.0)
 * - Agent giỏi → loa to, Agent sai → loa nhỏ
 * - Shadow Ban khi score < 0.2 (giữ min voice 0.1)
 * - Confidence-Weighted Penalty: Hét to sai → phạt nặng
 * - Regime Boost: Expert sở trường × 2 trọng số
 * - Sliding Window: Đánh giá dựa trên 20 dự báo gần nhất
 * - Redemption: Đúng 4/5 lần gần nhất hoặc 3 liên tiếp → hồi ban
 */

import { logInfo, logWarn } from '../observation/logger';
import type { AgentResponse, VotingResult, AgentVote } from '../types/agent';

// ─── Constants ──────────────────────────────────────────

/** Điểm khởi tạo cho Agent mới */
const DEFAULT_CREDIT_SCORE = 0.5;

/** Ngưỡng Shadow Ban */
const SHADOW_BAN_THRESHOLD = 0.2;

/** Số dự báo đúng liên tiếp để hồi ban (fallback) */
const REDEMPTION_STREAK = 3;

/** Trọng số tối thiểu cho Agent bị ban (Volume Voice — không câm hoàn toàn) */
const MIN_VOICE_WEIGHT = 0.1;

/** Độ dài cửa sổ thống kê gần nhất (Sliding Window) */
const ROLLING_WINDOW_SIZE = 20;

/** Điểm thưởng/phạt cơ bản cho mỗi lần đánh giá */
const REWARD_CORRECT = 0.05;
const PENALTY_WRONG = -0.08;
const PENALTY_FAST_INVALIDATION = -0.16; // Phạt gấp đôi khi sai Invalidation nhanh

/** Score tối thiểu/tối đa — không bao giờ về 0 để còn cơ hội hồi phục */
const MIN_SCORE = 0.05;
const MAX_SCORE = 1.0;

// ─── Types ──────────────────────────────────────────────

/** Thống kê uy tín của một Agent */
export interface AgentCreditStats {
    agentId: string;
    creditScore: number;
    totalProjections: number;
    correctCount: number;
    wrongCount: number;
    consecutiveCorrect: number;
    consecutiveWrong: number;
    isShadowBanned: boolean;
    /** Cửa sổ lịch sử gần nhất (1: đúng, 0: sai) — dùng cho Sliding Window */
    recentHistory: number[];
    lastProjectionAt?: string;
    updatedAt?: string;
}

/** Interface DB operations cho Credit (decouple khỏi full Database class) */
export interface CreditStore {
    getAgentStats(agentId: string): Promise<AgentCreditStats | null>;
    getAllAgentStats(): Promise<AgentCreditStats[]>;
    upsertAgentStats(stats: AgentCreditStats): Promise<void>;
}

/** Callback type cho Discord alert */
export type DiscordAlertCallback = (title: string, message: string) => Promise<void>;

/** Kết quả đánh giá từng Agent trong 1 session */
export interface AgentProjectionResult {
    agentId: string;
    wasCorrect: boolean;
    /** Độ tự tin Agent cam kết (0.5 - 1.0). Over-confident mà sai → phạt nặng */
    confidence: number;
    /** True nếu giá chạm invalidation level cực nhanh → double penalty */
    fastInvalidation: boolean;
}

/** Tùy chọn cho việc tính weighted voting */
export interface VotingOptions {
    /** Tên các expert được Regime Boost (vd: do bối cảnh thị trường phù hợp sở trường) */
    boostedAgents?: string[];
    /** Hệ số nhân trọng số cho expert được boost (mặc định 2.0) */
    boostMultiplier?: number;
}

// ─── Credit Manager ─────────────────────────────────────

export class CreditManager {
    private store: CreditStore | null;
    private discordAlert?: DiscordAlertCallback;

    constructor(store: CreditStore | null = null, discordAlert?: DiscordAlertCallback) {
        this.store = store;
        this.discordAlert = discordAlert;
    }

    /**
     * Cập nhật credit score cho một Agent sau khi đánh giá projection
     *
     * V2.1 Changes:
     * - Confidence-Weighted: Thưởng/Phạt nhân với confidence
     * - Sliding Window Redemption: Đúng 4/5 gần nhất → thoát ban
     * - Min Score 0.05: Không bao giờ "chết" hoàn toàn
     */
    async recordProjectionResult(result: AgentProjectionResult): Promise<AgentCreditStats> {
        const stats = await this.getOrCreateStats(result.agentId);
        const confidence = Math.max(0.5, Math.min(1.0, result.confidence || 0.5));

        stats.totalProjections++;
        stats.lastProjectionAt = new Date().toISOString();

        if (result.wasCorrect) {
            // Thưởng: nhân với confidence (tự tin đúng → thưởng xứng đáng)
            const reward = REWARD_CORRECT * confidence;
            stats.correctCount++;
            stats.consecutiveCorrect++;
            stats.consecutiveWrong = 0;
            stats.creditScore = Math.min(MAX_SCORE, stats.creditScore + reward);
            stats.recentHistory.push(1);

            // Kiểm tra Redemption (Sliding Window): Đúng 4/5 lần gần nhất HOẶC 3 liên tiếp
            if (stats.isShadowBanned) {
                const window = stats.recentHistory.slice(-5);
                const winRate5 = window.length >= 5 ? window.filter(x => x === 1).length / 5 : 0;

                if (winRate5 >= 0.8 || stats.consecutiveCorrect >= REDEMPTION_STREAK) {
                    stats.isShadowBanned = false;
                    stats.creditScore = Math.max(stats.creditScore, SHADOW_BAN_THRESHOLD + 0.1);
                    logInfo(`[CreditManager] 🔓 ${result.agentId} đã THOÁT Shadow Ban! WR5: ${(winRate5 * 100).toFixed(0)}%, Streak: ${stats.consecutiveCorrect}`);

                    // Send Discord alert
                    if (this.discordAlert) {
                        await this.discordAlert(
                            `🔓 Agent Redemption: ${result.agentId}`,
                            `**Agent:** ${result.agentId}\n` +
                            `**Score:** ${stats.creditScore.toFixed(3)}\n` +
                            `**Thành tích:** ${stats.consecutiveCorrect} lần đúng liên tiếp\n` +
                            `**Win Rate 5 gần nhất:** ${(winRate5 * 100).toFixed(0)}%\n` +
                            `**Voice Volume:** Phục hồi về ${(stats.creditScore * 100).toFixed(0)}%`
                        );
                    }
                }
            }
        } else {
            // Phạt: Ép Agent phải trả giá cho Over-confidence
            // Tự tin 1.0 mà sai → phạt 100%. Tự tin 0.5 mà sai → phạt 50%
            const basePenalty = result.fastInvalidation ? PENALTY_FAST_INVALIDATION : PENALTY_WRONG;
            const penalty = basePenalty * confidence;

            stats.wrongCount++;
            stats.consecutiveWrong++;
            stats.consecutiveCorrect = 0;
            stats.creditScore = Math.max(MIN_SCORE, stats.creditScore + penalty);
            stats.recentHistory.push(0);

            if (result.fastInvalidation) {
                logWarn(`[CreditManager] ⚡ DOUBLE PENALTY cho ${result.agentId}: Sai Invalidation (Confidence: ${confidence.toFixed(2)})`);
            }

            // Kiểm tra Shadow Ban
            if (!stats.isShadowBanned && stats.creditScore < SHADOW_BAN_THRESHOLD) {
                stats.isShadowBanned = true;
                logWarn(`[CreditManager] 🔇 ${result.agentId} bị SHADOW BAN! Score: ${stats.creditScore.toFixed(2)}`);

                // Send Discord alert
                if (this.discordAlert) {
                    await this.discordAlert(
                        `🔇 Agent Shadow Ban: ${result.agentId}`,
                        `**Agent:** ${result.agentId}\n` +
                        `**Score:** ${stats.creditScore.toFixed(3)} (dưới ngưỡng ${SHADOW_BAN_THRESHOLD})\n` +
                        `**Lý do:** Sai ${stats.consecutiveWrong} lần liên tiếp\n` +
                        `**Voice Volume:** Giảm xuống ${MIN_VOICE_WEIGHT * 100}% (minimum)`
                    );
                }
            }
        }

        // Giới hạn kích thước Sliding Window
        while (stats.recentHistory.length > ROLLING_WINDOW_SIZE) {
            stats.recentHistory.shift();
        }

        stats.updatedAt = new Date().toISOString();

        // Persist
        if (this.store) {
            await this.store.upsertAgentStats(stats);
        }

        return stats;
    }

    /**
     * Kiểm tra Agent có đang bị Shadow Ban không
     */
    async isShadowBanned(agentId: string): Promise<boolean> {
        if (!this.store) return false;
        const stats = await this.store.getAgentStats(agentId);
        return stats?.isShadowBanned ?? false;
    }

    /**
     * Lấy credit score của Agent (mặc định 0.5 nếu chưa có)
     */
    async getCreditScore(agentId: string): Promise<number> {
        if (!this.store) return DEFAULT_CREDIT_SCORE;
        const stats = await this.store.getAgentStats(agentId);
        return stats?.creditScore ?? DEFAULT_CREDIT_SCORE;
    }

    /**
     * V2.1: Lấy toàn bộ stats của Agent (dùng cho FAST_TRACK ranking)
     */
    async getStatsForAgent(agentId: string): Promise<AgentCreditStats | null> {
        if (!this.store) return null;
        return await this.store.getAgentStats(agentId) ?? null;
    }

    /**
     * Lấy Win Rate từ Sliding Window (20 dự báo gần nhất)
     * Phản ánh "phong độ hiện tại" thay vì "thành tích toàn bộ lịch sử"
     */
    async getSlidingWindowWinRate(agentId: string): Promise<number> {
        if (!this.store) return 0;
        const stats = await this.store.getAgentStats(agentId);
        if (!stats || stats.recentHistory.length === 0) return 0;
        const wins = stats.recentHistory.filter(x => x === 1).length;
        return (wins / stats.recentHistory.length) * 100;
    }

    /**
     * Tính Weighted Voting Result dựa trên Credit Score & Regime Boost
     *
     * V2.1 Changes:
     * - Volume Voice: Agent bị ban giữ min weight 0.1 (thay vì 0)
     * - Regime Boost: Expert sở trường được nhân đôi trọng số
     */
    async computeWeightedVoting(votes: AgentResponse[], options: VotingOptions = {}): Promise<VotingResult> {
        let weightedLong = 0;
        let weightedShort = 0;
        let weightedSkip = 0;
        let totalWeight = 0;

        let rawLong = 0;
        let rawShort = 0;
        let rawSkip = 0;

        const { boostedAgents = [], boostMultiplier = 2.0 } = options;

        for (const vote of votes) {
            const agentId = vote.agentName.toLowerCase().replace(/\s+/g, '_');
            const banned = await this.isShadowBanned(agentId);

            // Volume Voice: Ban thì vẫn giữ tiếng nói nhỏ (0.1) thay vì câm hoàn toàn
            let weight = banned ? MIN_VOICE_WEIGHT : await this.getCreditScore(agentId);

            // Market Regime Boost: Nhân trọng số cho Expert đang "vào cầu"
            if (boostedAgents.includes(agentId)) {
                weight *= boostMultiplier;
            }

            totalWeight += weight;

            switch (vote.vote) {
                case 'LONG':
                    weightedLong += weight;
                    rawLong++;
                    break;
                case 'SHORT':
                    weightedShort += weight;
                    rawShort++;
                    break;
                case 'SKIP':
                    weightedSkip += weight;
                    rawSkip++;
                    break;
            }
        }

        // Tính hành động chiến thắng dựa trên weighted score
        let action: AgentVote = 'SKIP';
        let agreementPct = 0;

        if (totalWeight > 0) {
            const maxWeighted = Math.max(weightedLong, weightedShort, weightedSkip);

            if (maxWeighted === weightedLong) {
                action = 'LONG';
                agreementPct = (weightedLong / totalWeight) * 100;
            } else if (maxWeighted === weightedShort) {
                action = 'SHORT';
                agreementPct = (weightedShort / totalWeight) * 100;
            } else {
                action = 'SKIP';
                agreementPct = (weightedSkip / totalWeight) * 100;
            }
        }

        return {
            action,
            agreementPct,
            totalVotes: votes.length,
            longVotes: rawLong,
            shortVotes: rawShort,
            skipVotes: rawSkip,
            round: 1,
            consensusReached: agreementPct >= 70,
        };
    }

    /**
     * Format bảng xếp hạng uy tín cho prompt injection & Discord
     * V2.1: Thêm cột WR20 (Sliding Window Win Rate)
     */
    async formatLeaderboard(): Promise<string> {
        if (!this.store) return '🏆 Leaderboard: Chưa có dữ liệu.';

        const allStats = await this.store.getAllAgentStats();
        if (allStats.length === 0) return '🏆 Leaderboard: Chưa có dữ liệu.';

        // Sắp xếp theo credit score giảm dần
        const sorted = [...allStats].sort((a, b) => b.creditScore - a.creditScore);

        // Tính tổng score để tính % Voice Volume (agent bị ban vẫn có MIN_VOICE_WEIGHT)
        const totalScore = sorted.reduce((s, a) => s + (a.isShadowBanned ? MIN_VOICE_WEIGHT : a.creditScore), 0);

        const lines = [
            `🏆 Bảng Uy Tín Agent (${sorted.length} agents):`,
            `   Tên | Score | WR20 | Voice | Trạng thái`,
        ];

        for (const s of sorted) {
            const wr20 = s.recentHistory.length > 0
                ? `${((s.recentHistory.filter(x => x === 1).length / s.recentHistory.length) * 100).toFixed(0)}%`
                : '—';
            const voicePct = totalScore > 0
                ? (((s.isShadowBanned ? MIN_VOICE_WEIGHT : s.creditScore) / totalScore) * 100).toFixed(0)
                : '0';
            const status = s.isShadowBanned
                ? '🔇 MUTED (0.1)'
                : s.creditScore >= 0.7 ? '🟢 Uy tín cao' : s.creditScore >= 0.4 ? '🟡 Bình thường' : '🔴 Cảnh báo';

            lines.push(`   ${s.agentId} | ${s.creditScore.toFixed(2)} | ${wr20} | ${voicePct}% | ${status}`);
        }

        return lines.join('\n');
    }

    /**
     * Format leaderboard cho Discord embed (Markdown compact)
     * V2.13:
     * - Chỉ hiện các agent trong eligibleAgentIds (nếu có)
     * - Loại bỏ các agent trong excludeIds (vd: lead_analyst)
     * - Đảm bảo hiện đủ agent dù chưa có stats
     */
    async formatLeaderboardForDiscord(eligibleAgentIds?: string[], excludeIds: string[] = ['lead_analyst']): Promise<string> {
        if (!this.store) return '';

        let allStats = await this.store.getAllAgentStats();

        // Nếu có danh sách eligible, đảm bảo tất cả đều xuất hiện
        if (eligibleAgentIds && eligibleAgentIds.length > 0) {
            const statsMap = new Map(allStats.map(s => [s.agentId, s]));
            const missingIds = eligibleAgentIds.filter(id => !statsMap.has(id));

            for (const id of missingIds) {
                allStats.push(await this.getOrCreateStats(id));
            }

            // Chỉ giữ lại những agent trong eligible list
            allStats = allStats.filter(s => eligibleAgentIds.includes(s.agentId));
        }

        // Loại bỏ các agent bị loại trừ (vd: lead_analyst)
        if (excludeIds.length > 0) {
            allStats = allStats.filter(s => !excludeIds.includes(s.agentId));
        }

        if (allStats.length === 0) return '';

        const sorted = [...allStats].sort((a, b) => b.creditScore - a.creditScore);
        const totalScore = sorted.reduce((s, a) => s + (a.isShadowBanned ? MIN_VOICE_WEIGHT : a.creditScore), 0);

        const lines: string[] = [];
        for (const s of sorted) {
            const wr20 = s.recentHistory.length > 0
                ? `${((s.recentHistory.filter(x => x === 1).length / s.recentHistory.length) * 100).toFixed(0)}%`
                : '—';
            const voicePct = totalScore > 0
                ? `${(((s.isShadowBanned ? MIN_VOICE_WEIGHT : s.creditScore) / totalScore) * 100).toFixed(0)}%`
                : '0%';
            const icon = s.isShadowBanned ? '🔇' : s.creditScore >= 0.7 ? '🟢' : s.creditScore >= 0.4 ? '🟡' : '🔴';

            lines.push(`${icon} **${s.agentId}** — Score: ${s.creditScore.toFixed(2)} | WR20: ${wr20} | Voice: ${voicePct}`);
        }

        return lines.join('\n');
    }

    // ─── Private ────────────────────────────────────────

    private async getOrCreateStats(agentId: string): Promise<AgentCreditStats> {
        if (this.store) {
            const existing = await this.store.getAgentStats(agentId);
            if (existing) return { ...existing };
        }

        return {
            agentId,
            creditScore: DEFAULT_CREDIT_SCORE,
            totalProjections: 0,
            correctCount: 0,
            wrongCount: 0,
            consecutiveCorrect: 0,
            consecutiveWrong: 0,
            isShadowBanned: false,
            recentHistory: [],
        };
    }
}
