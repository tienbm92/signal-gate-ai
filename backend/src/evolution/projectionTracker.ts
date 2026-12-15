/**
 * Projection Tracker — Chụp, Đối chiếu và Thống kê dự báo
 *
 * Core module cho Evolution Loop (V2.1 — Hybrid Triggers):
 * 1. captureSnapshot(): Lưu dự báo khi Orchestrator chốt lệnh (KỂ CẢ SKIP)
 * 2. evaluateProjection(): Flash Update — So sánh dự báo vs thực tế khi lệnh đóng
 * 3. evaluatePendingSnapshots(): Shadow + Emergency Update — Đánh giá dự báo chưa có lệnh
 * 4. getAgentAccuracy(): Thống kê tỷ lệ dự báo đúng của từng agent
 *
 * Hybrid Triggers:
 * - Flash: Khi lệnh trade ĐÓNG (PnL thực tế) — trọng số thưởng/phạt cao nhất
 * - Shadow: Định kỳ mỗi cycle quét, đối chiếu giá hiện tại với dự báo cũ
 * - Emergency: Khi giá chạm Invalidation Level → phạt ngay lập tức
 *
 * Database: projection_snapshots table
 */

import { logInfo, logWarn, logError } from '../observation/logger';
import type { AgentResponse, TradeDecision } from '../types/agent';
import type { CreditManager } from './creditManager';

// ─── Types ──────────────────────────────────────────────

/** Kết quả đánh giá projection */
export type ProjectionOutcome = 'CORRECT' | 'WRONG' | 'PARTIAL' | 'EXPIRED';

/** Snapshot dự báo lưu vào DB */
export interface ProjectionSnapshot {
    id?: number;
    sessionId: string;
    symbol: string;
    scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
    confidence: number;
    reasoning: string;
    entryPrice?: number;
    invalidation?: number;
    targetZone?: string;
    timeframe: number;
    actualOutcome?: ProjectionOutcome;
    actualMovePct?: number;
    agentVotesJson: string;
    createdAt?: string;
    evaluatedAt?: string;
}

/** Thống kê accuracy của từng agent */
export interface AgentAccuracyStats {
    agentName: string;
    totalProjections: number;
    correctCount: number;
    wrongCount: number;
    accuracyPct: number;
}

/** Interface nhỏ cho DB operations (decouple khỏi full Database class) */
export interface ProjectionStore {
    insertSnapshot(snapshot: ProjectionSnapshot): Promise<number>;
    updateOutcome(sessionId: string, outcome: ProjectionOutcome, movePct: number): Promise<void>;
    getRecentSnapshots(limit: number): Promise<ProjectionSnapshot[]>;
    getSnapshotBySession(sessionId: string): Promise<ProjectionSnapshot | null>;
    getSnapshotsBySymbol(symbol: string, limit: number): Promise<ProjectionSnapshot[]>;
    /** V2.1: Lấy các snapshot chưa được đánh giá (chưa có actual_outcome) */
    getUnevaluatedSnapshots(olderThanMinutes: number): Promise<ProjectionSnapshot[]>;
}

/** Callback lấy giá hiện tại của symbol — inject từ Controller */
export type PriceFetcher = (symbol: string) => Promise<number | null>;

// ─── Projection Tracker ─────────────────────────────────

export class ProjectionTracker {
    private store: ProjectionStore | null;
    private creditManager: CreditManager | null;

    constructor(store: ProjectionStore | null = null, creditManager: CreditManager | null = null) {
        this.store = store;
        this.creditManager = creditManager;
    }

    /**
     * Chụp snapshot dự báo khi Orchestrator chốt lệnh
     * V2.1: Lưu cả SKIP decisions để Shadow Update có thể đánh giá sau
     */
    async captureSnapshot(decision: TradeDecision): Promise<ProjectionSnapshot | null> {
        if (decision.action === 'SKIP' && (!decision.agentVotes || decision.agentVotes.length === 0)) {
            logInfo('[ProjectionTracker] SKIP không có agent votes — bỏ qua');
            return null;
        }

        // Tổng hợp projection từ tất cả agent votes
        const agentProjections = decision.agentVotes
            .filter(v => v.projection)
            .map(v => ({
                agent: v.agentName,
                scenario: v.projection!.scenario,
                confidence: v.projection!.confidence,
                reasoning: v.projection!.reasoning?.slice(0, 200),
                invalidation: v.projection!.invalidation_level,
            }));

        // V2.9: Ưu tiên projection từ Orchestrator (TradeDecision) nếu có
        let finalScenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
        let avgConfidence: number;
        let finalInvalidation: number | undefined;
        let finalTimeframe: number;

        if (decision.projection) {
            // Orchestrator đã chốt kịch bản cuối cùng
            finalScenario = decision.projection.scenario;
            avgConfidence = decision.projection.confidence;
            finalInvalidation = decision.projection.invalidation_level;
            finalTimeframe = decision.projection.timeframe_candles || 5;
            logInfo(`[ProjectionTracker] V2.9: Dùng projection từ Orchestrator: ${finalScenario} (${finalTimeframe} nến, inval: ${finalInvalidation || 'N/A'})`);
        } else {
            // Fallback: Tự aggregate từ agents (logic cũ)
            finalScenario = this.computeConsensusScenario(agentProjections);
            avgConfidence = agentProjections.length > 0
                ? agentProjections.reduce((s, p) => s + p.confidence, 0) / agentProjections.length
                : 0.5;
            finalInvalidation = this.findInvalidationLevel(agentProjections);
            finalTimeframe = this.findTimeframe(decision.agentVotes);
        }

        const snapshot: ProjectionSnapshot = {
            sessionId: decision.sessionId,
            symbol: decision.symbol,
            scenario: finalScenario,
            confidence: avgConfidence,
            reasoning: decision.projection
                ? `Orchestrator: ${decision.projection.reasoning?.slice(0, 200) || finalScenario}`
                : `Consensus từ ${agentProjections.length} agents: ${finalScenario}`,
            entryPrice: decision.entry,
            invalidation: finalInvalidation,
            timeframe: finalTimeframe,
            agentVotesJson: JSON.stringify(agentProjections),
        };

        // Persist vào DB
        if (this.store) {
            try {
                const id = await this.store.insertSnapshot(snapshot);
                snapshot.id = id;
                logInfo(`[ProjectionTracker] Snapshot saved: ${snapshot.symbol} → ${snapshot.scenario} (conf: ${avgConfidence.toFixed(2)}, tf: ${finalTimeframe} nến) | ID=${id}`);
            } catch (err) {
                logError('[ProjectionTracker] Failed to persist snapshot', err);
            }
        }

        return snapshot;
    }

    /**
     * Đối chiếu dự báo vs thực tế khi lệnh đóng
     * @param sessionId ID phiên giao dịch
     * @param exitPnlPct PnL % thực tế
     * @param entryAction Hướng lệnh (LONG/SHORT)
     */
    async evaluateProjection(
        sessionId: string,
        exitPnlPct: number,
        entryAction: 'LONG' | 'SHORT',
    ): Promise<ProjectionOutcome> {
        if (!this.store) {
            logWarn('[ProjectionTracker] No store — cannot evaluate');
            return 'EXPIRED';
        }

        const snapshot = await this.store.getSnapshotBySession(sessionId);
        if (!snapshot) {
            logWarn(`[ProjectionTracker] No snapshot found for session ${sessionId}`);
            return 'EXPIRED';
        }

        // Đánh giá kết quả
        const outcome = this.classifyOutcome(snapshot.scenario, exitPnlPct, entryAction);

        // Cập nhật DB
        try {
            await this.store.updateOutcome(sessionId, outcome, exitPnlPct);
            logInfo(`[ProjectionTracker] Evaluated: ${snapshot.symbol} ${snapshot.scenario} → ${outcome} (PnL: ${exitPnlPct.toFixed(2)}%)`);
        } catch (err) {
            logError('[ProjectionTracker] Failed to update outcome', err);
        }

        // ─── Chấm điểm từng Agent qua CreditManager ────
        if (this.creditManager && snapshot.agentVotesJson) {
            try {
                const agentVotes = JSON.parse(snapshot.agentVotesJson) as Array<{
                    agent: string;
                    scenario: string;
                    confidence: number;
                    invalidation?: number;
                }>;

                for (const vote of agentVotes) {
                    const agentId = vote.agent.toLowerCase().replace(/\s+/g, '_');
                    const agentWasCorrect = (outcome === 'CORRECT' && vote.scenario === snapshot.scenario)
                        || (outcome === 'WRONG' && vote.scenario !== snapshot.scenario);

                    // Double Penalty: nếu agent đưa ra invalidation nhưng giá chạm nó quá nhanh
                    const fastInvalidation = !agentWasCorrect
                        && vote.invalidation !== undefined
                        && vote.invalidation > 0
                        && Math.abs(exitPnlPct) > 2; // Lỗ nặng = sai bối cảnh

                    await this.creditManager.recordProjectionResult({
                        agentId,
                        wasCorrect: agentWasCorrect,
                        confidence: vote.confidence || 0.5,
                        fastInvalidation,
                    });
                }
            } catch {
                logWarn('[ProjectionTracker] Failed to score agents via CreditManager');
            }
        }

        return outcome;
    }

    /**
     * Thống kê accuracy dự báo của từng agent
     * Dùng để inject vào prompt: "Agent X có tỷ lệ dự báo đúng 75%"
     */
    async getAgentAccuracy(limit: number = 50): Promise<AgentAccuracyStats[]> {
        if (!this.store) { return []; }

        const snapshots = await this.store.getRecentSnapshots(limit);
        const agentMap = new Map<string, { correct: number; wrong: number; total: number }>();

        for (const snap of snapshots) {
            if (!snap.actualOutcome || !snap.agentVotesJson) continue;

            try {
                const votes = JSON.parse(snap.agentVotesJson) as Array<{
                    agent: string;
                    scenario: string;
                }>;

                for (const vote of votes) {
                    const stats = agentMap.get(vote.agent) || { correct: 0, wrong: 0, total: 0 };
                    stats.total++;

                    if (snap.actualOutcome === 'CORRECT' && vote.scenario === snap.scenario) {
                        stats.correct++;
                    } else if (snap.actualOutcome === 'WRONG') {
                        // agent theo phe sai -> wrong
                        if (vote.scenario === snap.scenario) {
                            stats.wrong++;
                        } else {
                            stats.correct++; // agent đã cảnh báo đúng
                        }
                    }
                    agentMap.set(vote.agent, stats);
                }
            } catch {
                // JSON parse thất bại → skip
            }
        }

        const result: AgentAccuracyStats[] = [];
        for (const [name, stats] of agentMap) {
            if (stats.total >= 3) { // Chỉ tính khi đủ mẫu
                result.push({
                    agentName: name,
                    totalProjections: stats.total,
                    correctCount: stats.correct,
                    wrongCount: stats.wrong,
                    accuracyPct: stats.total > 0 ? (stats.correct / stats.total) * 100 : 0,
                });
            }
        }

        return result.sort((a, b) => b.accuracyPct - a.accuracyPct);
    }

    /**
     * Format accuracy stats cho prompt injection
     */
    async formatAccuracyForPrompt(limit: number = 50): Promise<string> {
        const stats = await this.getAgentAccuracy(limit);
        if (stats.length === 0) {
            return '🎯 Accuracy: Chưa đủ dữ liệu thống kê.';
        }

        const lines = [
            `🎯 Độ chính xác dự báo (${stats.reduce((s, a) => s + a.totalProjections, 0)} projections analyzed):`,
        ];

        for (const s of stats) {
            const icon = s.accuracyPct >= 70 ? '🟢' : s.accuracyPct >= 50 ? '🟡' : '🔴';
            lines.push(`  ${icon} ${s.agentName}: ${s.accuracyPct.toFixed(0)}% đúng (${s.correctCount}/${s.totalProjections})`);
        }

        return lines.join('\n');
    }

    // ─── Private Methods ────────────────────────────────

    /**
     * Phân loại kết quả dự báo
     */
    private classifyOutcome(
        scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS',
        pnlPct: number,
        action: 'LONG' | 'SHORT',
    ): ProjectionOutcome {
        // Nếu dự báo Sideways → chỉ đúng khi PnL rất nhỏ (< 0.5%)
        if (scenario === 'SIDEWAYS') {
            return Math.abs(pnlPct) < 0.5 ? 'CORRECT' : 'WRONG';
        }

        // Dự báo Bullish + LONG thắng → CORRECT
        // Dự báo Bearish + SHORT thắng → CORRECT
        const isAligned = (scenario === 'BULLISH' && action === 'LONG') ||
            (scenario === 'BEARISH' && action === 'SHORT');

        if (isAligned && pnlPct > 0) { return 'CORRECT'; }
        if (isAligned && pnlPct < -1) { return 'WRONG'; }
        if (!isAligned && pnlPct > 0) { return 'PARTIAL'; } // Thắng nhưng projection sai hướng

        return 'WRONG';
    }

    /**
     * Tính scenario consensus từ projections của agents
     */
    private computeConsensusScenario(
        projections: Array<{ scenario: string; confidence: number }>,
    ): 'BULLISH' | 'BEARISH' | 'SIDEWAYS' {
        if (projections.length === 0) return 'SIDEWAYS';

        const scores = { BULLISH: 0, BEARISH: 0, SIDEWAYS: 0 };
        for (const p of projections) {
            const key = p.scenario as keyof typeof scores;
            if (key in scores) {
                scores[key] += p.confidence;
            }
        }

        const entries = Object.entries(scores) as [keyof typeof scores, number][];
        entries.sort((a, b) => b[1] - a[1]);
        return entries[0][0];
    }

    /**
     * Tìm invalidation level đại diện (lấy mean từ agents có report)
     */
    private findInvalidationLevel(
        projections: Array<{ invalidation?: number }>,
    ): number | undefined {
        const levels = projections
            .map(p => p.invalidation)
            .filter((v): v is number => v !== undefined && v > 0);

        if (levels.length === 0) return undefined;
        return levels.reduce((s, v) => s + v, 0) / levels.length;
    }

    /**
     * Tìm timeframe candles đại diện
     */
    private findTimeframe(votes: AgentResponse[]): number {
        const timeframes = votes
            .map(v => v.projection?.timeframe_candles)
            .filter((v): v is number => v !== undefined && v > 0);

        if (timeframes.length === 0) return 5; // Mặc định 5 nến
        return Math.round(timeframes.reduce((s, v) => s + v, 0) / timeframes.length);
    }

    // ─── V2.1: Shadow Update + Emergency Check ──────────

    /**
     * Shadow Update + Emergency Check — Đánh giá dự báo quá hạn chưa có lệnh
     *
     * Gọi mỗi cycle của ScanScheduler (~10 phút).
     * Logic:
     *   1. Lấy tất cả snapshot chưa đánh giá và đã quá N phút
     *   2. Với mỗi snapshot, lấy giá hiện tại của symbol
     *   3. Emergency: Nếu giá chạm Invalidation Level → Phạt ngay
     *   4. Shadow: Nếu đã quá timeframe nến → Đối chiếu hướng dự báo vs thực tế
     *
     * @param priceFetcher Callback lấy giá hiện tại (inject từ Controller/Scanner)
     * @param minAgeMinutes Chỉ đánh giá snapshot cũ hơn N phút (mặc định 30)
     * @returns Số snapshot đã được đánh giá
     */
    async evaluatePendingSnapshots(
        priceFetcher: PriceFetcher,
        minAgeMinutes: number = 30,
    ): Promise<number> {
        if (!this.store || !this.creditManager) return 0;

        const pendingSnapshots = await this.store.getUnevaluatedSnapshots(minAgeMinutes);
        if (pendingSnapshots.length === 0) return 0;

        logInfo(`[ProjectionTracker] Shadow Check: ${pendingSnapshots.length} dự báo đang chờ đánh giá`);
        let evaluatedCount = 0;

        for (const snapshot of pendingSnapshots) {
            try {
                const currentPrice = await priceFetcher(snapshot.symbol);
                if (!currentPrice || currentPrice <= 0) continue;

                // Tính % biến động so với thời điểm dự báo
                // Lưu ý: snapshot không lưu entryPrice, dùng invalidation làm tham chiếu
                const invalidation = snapshot.invalidation;

                // ─── Emergency Check: Giá chạm Invalidation ────
                if (invalidation && invalidation > 0) {
                    const hitInvalidation = this.checkInvalidationHit(
                        snapshot.scenario, currentPrice, invalidation,
                    );

                    if (hitInvalidation) {
                        logWarn(`[ProjectionTracker] 🚨 EMERGENCY: ${snapshot.symbol} chạm Invalidation ${invalidation}! Phạt ngay.`);
                        await this.scoreAgentsFromSnapshot(snapshot, 'WRONG', true);
                        await this.store.updateOutcome(snapshot.sessionId, 'WRONG', 0);
                        evaluatedCount++;
                        continue;
                    }
                }

                // ─── Shadow Check: Đối chiếu hướng dự báo ────
                // Chỉ đánh giá nếu đã đủ "chín" (quá timeframe nến)
                const snapshotAge = snapshot.createdAt
                    ? (Date.now() - new Date(snapshot.createdAt).getTime()) / 60000
                    : minAgeMinutes;
                const requiredAge = (snapshot.timeframe || 5) * 5; // timeframe nến × 5 phút/nến (5m chart)

                if (snapshotAge < requiredAge) continue; // Chưa đủ tuổi

                // Đánh giá dựa trên hướng giá
                const outcome = this.classifyShadowOutcome(snapshot, currentPrice);
                await this.scoreAgentsFromSnapshot(snapshot, outcome, false);
                await this.store.updateOutcome(snapshot.sessionId, outcome, 0);
                evaluatedCount++;

                logInfo(`[ProjectionTracker] Shadow Eval: ${snapshot.symbol} ${snapshot.scenario} → ${outcome}`);
            } catch (err) {
                logWarn(`[ProjectionTracker] Shadow Check lỗi cho ${snapshot.symbol}: ${err}`);
            }
        }

        if (evaluatedCount > 0) {
            logInfo(`[ProjectionTracker] ✅ Shadow Check hoàn tất: ${evaluatedCount}/${pendingSnapshots.length} đã đánh giá`);
        }
        return evaluatedCount;
    }

    /**
     * Kiểm tra giá có chạm Invalidation Level không
     */
    private checkInvalidationHit(
        scenario: 'BULLISH' | 'BEARISH' | 'SIDEWAYS',
        currentPrice: number,
        invalidation: number,
    ): boolean {
        // BULLISH: invalidation thường là giá dưới (support) → giá rơi dưới invalidation = sai
        if (scenario === 'BULLISH' && currentPrice <= invalidation) return true;
        // BEARISH: invalidation thường là giá trên (resistance) → giá vượt trên invalidation = sai
        if (scenario === 'BEARISH' && currentPrice >= invalidation) return true;
        return false;
    }

    /**
     * Phân loại kết quả Shadow (không có PnL thực tế, chỉ dựa trên hướng giá)
     */
    private classifyShadowOutcome(
        snapshot: ProjectionSnapshot,
        currentPrice: number,
    ): ProjectionOutcome {
        const entry = snapshot.entryPrice || 0;
        const invalidation = snapshot.invalidation || 0;

        // V2.9: Kiểm tra thời gian hết hạn (EXPIRED)
        const snapshotAge = snapshot.createdAt
            ? (Date.now() - new Date(snapshot.createdAt).getTime()) / 60000
            : 0;
        const maxAge = (snapshot.timeframe || 5) * 5; // timeframe nến × 5 phút/nến (5m chart)

        if (snapshot.scenario === 'BULLISH') {
            if (invalidation > 0 && currentPrice <= invalidation) return 'WRONG';
            if (entry > 0 && currentPrice > entry * 1.001) return 'CORRECT';
            // V2.9: Quá timeframe mà giá đi ngang → EXPIRED (phạt nhẹ)
            if (snapshotAge > maxAge * 1.5) return 'EXPIRED';
            return 'PARTIAL';
        }

        if (snapshot.scenario === 'BEARISH') {
            if (invalidation > 0 && currentPrice >= invalidation) return 'WRONG';
            if (entry > 0 && currentPrice < entry * 0.999) return 'CORRECT';
            if (snapshotAge > maxAge * 1.5) return 'EXPIRED';
            return 'PARTIAL';
        }

        // Sideways: không chạm invalidation (nếu có)
        if (snapshot.scenario === 'SIDEWAYS') {
            if (invalidation > 0) {
                const hit = this.checkInvalidationHit(snapshot.scenario, currentPrice, invalidation);
                if (hit) return 'WRONG';
            }
            return 'CORRECT';
        }

        return 'EXPIRED';
    }

    /**
     * Chấm điểm từng Agent từ snapshot (dùng chung cho cả Flash & Shadow)
     */
    private async scoreAgentsFromSnapshot(
        snapshot: ProjectionSnapshot,
        outcome: ProjectionOutcome,
        isEmergency: boolean,
    ): Promise<void> {
        if (!this.creditManager || !snapshot.agentVotesJson) return;
        // V2.9: EXPIRED → phạt nhẹ (30-50% so với WRONG), PARTIAL → skip
        if (outcome === 'PARTIAL') return;

        try {
            const agentVotes = JSON.parse(snapshot.agentVotesJson) as Array<{
                agent: string;
                scenario: string;
                confidence: number;
                invalidation?: number;
            }>;

            for (const vote of agentVotes) {
                const agentId = vote.agent.toLowerCase().replace(/\s+/g, '_');
                const agentWasCorrect = (outcome === 'CORRECT' && vote.scenario === snapshot.scenario)
                    || (outcome === 'WRONG' && vote.scenario !== snapshot.scenario);

                // V2.9: EXPIRED → phạt nhẹ bằng cách giảm confidence xuống 40%
                // (Sai thời điểm ≠ Sai bối cảnh, penalty ~40% so với WRONG)
                const effectiveConfidence = outcome === 'EXPIRED'
                    ? Math.min(0.4, (vote.confidence || 0.5) * 0.4)
                    : (vote.confidence || 0.5);

                await this.creditManager.recordProjectionResult({
                    agentId,
                    wasCorrect: outcome === 'EXPIRED' ? false : agentWasCorrect,
                    confidence: effectiveConfidence,
                    fastInvalidation: isEmergency && !agentWasCorrect,
                });
            }
        } catch {
            logWarn('[ProjectionTracker] Failed to score agents from snapshot');
        }
    }
}
