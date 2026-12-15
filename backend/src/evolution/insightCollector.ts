/**
 * Insight Collector — Thu thập và persist insights vào DB
 *
 * Bridge giữa LearningEngine (in-memory analysis) và Database (persistence).
 * Tự động collect insights khi trade close, feed vào LearningEngine.
 */

import { logInfo, logWarn } from '../observation/logger';
import type { LearningEngine, TradeInsight, TradeForAnalysis } from './learningEngine';

// ─── Types ──────────────────────────────────────────────

/** Interface nhỏ cho DB operations (để decouple khỏi full Database class) */
export interface InsightStore {
    /** Insert insight vào trade_insights table */
    insertInsight(insight: TradeInsight): Promise<number>;
    /** Load recent insights */
    getRecentInsights(limit: number): Promise<TradeInsight[]>;
    /** Get insights by symbol */
    getInsightsBySymbol(symbol: string, limit: number): Promise<TradeInsight[]>;
}

/** Summary report sau khi collect */
export interface CollectionReport {
    /** Trade ID vừa analyze */
    tradeId: string;
    /** Insight được tạo */
    insight: TradeInsight;
    /** Đã persist vào DB chưa */
    persisted: boolean;
    /** Thời gian tạo */
    timestamp: string;
}

// ─── Insight Collector ──────────────────────────────────

export class InsightCollector {
    private engine: LearningEngine;
    private store: InsightStore | null;
    private reports: CollectionReport[] = [];
    private maxReports: number;

    constructor(
        engine: LearningEngine,
        store: InsightStore | null = null,
        maxReports: number = 50,
    ) {
        this.engine = engine;
        this.store = store;
        this.maxReports = maxReports;
    }

    /**
     * Collect insight từ trade vừa đóng
     * Main entry point — gọi khi trade CLOSED
     */
    async collectFromTrade(trade: TradeForAnalysis): Promise<CollectionReport> {
        // 1. Analyze trade
        const insight = await this.engine.analyzeClosedTrade(trade);

        // 2. Persist nếu có store
        let persisted = false;
        if (this.store) {
            try {
                await this.store.insertInsight(insight);
                persisted = true;
            } catch (err) {
                logWarn(`[InsightCollector] Failed to persist insight: ${err}`);
            }
        }

        // 3. Create report
        const report: CollectionReport = {
            tradeId: trade.id,
            insight,
            persisted,
            timestamp: new Date().toISOString(),
        };

        this.addReport(report);
        logInfo(`[InsightCollector] Collected: ${trade.symbol} ${insight.outcome} — persisted=${persisted}`);
        return report;
    }

    /**
     * Batch collect từ nhiều trades
     */
    async collectBatch(trades: TradeForAnalysis[]): Promise<CollectionReport[]> {
        const reports: CollectionReport[] = [];
        for (const trade of trades) {
            const report = await this.collectFromTrade(trade);
            reports.push(report);
        }
        logInfo(`[InsightCollector] Batch collected ${reports.length} insights`);
        return reports;
    }

    /**
     * Load existing insights từ DB vào LearningEngine
     * Gọi khi khởi tạo để engine có context
     */
    async loadFromStore(limit: number = 100): Promise<number> {
        if (!this.store) { return 0; }

        try {
            const stored = await this.store.getRecentInsights(limit);
            this.engine.loadInsights(stored);
            logInfo(`[InsightCollector] Loaded ${stored.length} insights from store`);
            return stored.length;
        } catch (err) {
            logWarn(`[InsightCollector] Failed to load from store: ${err}`);
            return 0;
        }
    }

    /**
     * Get symbol-specific insights từ store
     */
    async getSymbolInsights(symbol: string, limit: number = 10): Promise<TradeInsight[]> {
        if (!this.store) { return []; }
        return await this.store.getInsightsBySymbol(symbol, limit);
    }

    /**
     * Get recent collection reports
     */
    getReports(): ReadonlyArray<CollectionReport> {
        return [...this.reports];
    }

    /**
     * Get total insight count (from collected reports)
     */
    getInsightCount(): number {
        return this.reports.length;
    }

    /**
     * Format summary cho status display
     */
    formatSummary(): string {
        const total = this.reports.length;
        if (total === 0) { return '📊 Insights: None collected yet'; }

        const persisted = this.reports.filter(r => r.persisted).length;
        const wins = this.reports.filter(r => r.insight.outcome === 'WIN').length;
        const losses = this.reports.filter(r => r.insight.outcome === 'LOSS').length;

        return [
            `📊 Insights: ${total} collected (${persisted} persisted)`,
            `  ✅ ${wins} wins | ❌ ${losses} losses`,
        ].join('\n');
    }

    // ─── Private ────────────────────────────────────────

    private addReport(report: CollectionReport): void {
        this.reports.push(report);
        if (this.reports.length > this.maxReports) {
            this.reports = this.reports.slice(-this.maxReports);
        }
    }
}
