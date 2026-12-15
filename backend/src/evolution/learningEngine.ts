/**
 * Learning Engine — Rút kinh nghiệm từ closed trades
 *
 * Phân tích trade đã đóng → extract insights:
 * - Setup nào thắng/thua?
 * - Market condition nào phù hợp?
 * - Agent nào dự đoán chính xác?
 *
 * Output: structured insights để inject vào AI prompts
 *
 * 🧠 LEARNING TO ACTION: Call DynamicThresholdManager để adjust thresholds
 */

import { logInfo, logWarn, logError } from '../observation/logger';
import * as fs from 'fs';
import * as path from 'path';
import { DynamicThresholdManager } from './dynamicThresholdManager';

// ─── Types ──────────────────────────────────────────────

/** Insight rút ra từ trade */
export interface TradeInsight {
    /** Symbol liên quan */
    symbol: string;
    /** Hướng lệnh (dùng cho Lead AI prompt) */
    side?: 'LONG' | 'SHORT';
    /** Strategy đã dùng (nếu xác định được) */
    strategy?: string;
    /** Loại setup: 'trend_follow' | 'reversal' | 'breakout' | 'scalp' */
    setupType: string;
    /** Kết quả */
    outcome: 'WIN' | 'LOSS' | 'BREAKEVEN';
    /** PnL % */
    pnlPct: number;
    /** Điều kiện thị trường lúc trade */
    marketCondition?: string;
    /** Indicators chính ảnh hưởng quyết định */
    keyIndicators?: string;
    /** Bài học rút ra */
    lesson: string;
    /** Confidence của insight (0-1) */
    confidence: number;
    /** Trade ID trong DB */
    tradeId?: string;
}

/** Context learn được từ nhiều trades */
export interface LearningContext {
    /** Top insights gần nhất */
    recentInsights: TradeInsight[];
    /** Pattern summary — "RSI oversold + Volume spike → 75% win" */
    patternSummary: string[];
    /** Strategies hoạt động tốt */
    strongStrategies: string[];
    /** Strategies cần cải thiện */
    weakStrategies: string[];
    /** Win rate tổng */
    overallWinRate: number;
    /** Số trades đã phân tích */
    totalAnalyzed: number;
}

/** Bài học đã nén (Golden Rule) */
export interface DistilledRule {
    ruleTag: string;
    conditionDesc: string;
    lesson: string;
    sourceCount: number;
    winRate?: number;
    lastConfirmed: string;
    expiresAt?: string;
    updatedAt?: string;
    isActive: boolean;
}

/** Interface cho Distilled Rules DB operations */
export interface DistilledRuleStore {
    insertRule(rule: DistilledRule): Promise<number>;
    getActiveRules(limit: number): DistilledRule[];
    deactivateExpiredRules(): Promise<number>;
    deactivateLowPerformanceRules(minTrades?: number, minWinRate?: number): number;
    updateRuleConfirmation(ruleTag: string): Promise<void>;
}

/** Raw trade data cho analysis */
export interface TradeForAnalysis {
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    exitPrice: number;
    pnlPct: number;
    pnlUsdt?: number;
    leverage: number;
    consensusPct: number;
    gatePath: string;
    openedAt: string;
    closedAt: string;
    entryContext?: string;
}

// ─── Learning Engine ────────────────────────────────────

export class LearningEngine {
    private insights: TradeInsight[] = [];
    private recentLosses: TradeInsight[] = [];  // Rolling buffer: last 5 losses max
    private maxRecentLosses: number = 5;        // Reduced from 15 — avoid prompt negativity overload
    private recentWins: TradeInsight[] = [];    // Rolling buffer: last 5 wins for balanced context
    private maxRecentWins: number = 5;
    private maxInsights: number;
    private rootPath: string;
    private thresholdManager: DynamicThresholdManager | null = null;

    constructor(
        rootPath: string,
        maxInsights: number = 100,
        thresholdManager?: DynamicThresholdManager
    ) {
        this.rootPath = rootPath;
        this.maxInsights = maxInsights;
        this.thresholdManager = thresholdManager || null;
    }

    /**
     * Phân tích trade đã đóng → extract insight (AI-First: ALWAYS LEARN)
     *
     * 🧠 AI-FIRST PRINCIPLE: Học từ MỌI trades, không bỏ phí bài học nào
     * - Significant loss (< -1.5%): Deep Forensic Analysis
     * - Small loss (-1.5% → 0%): Light Post-Mortem
     * - Big win (>= 1%): Win Pattern Extraction
     * - Small win/breakeven: Generic lesson
     */
    async analyzeClosedTrade(trade: TradeForAnalysis): Promise<TradeInsight> {
        const outcome = this.classifyOutcome(trade.pnlPct);
        const setupType = this.inferSetupType(trade);

        let lesson = '';

        const isSignificantLoss = outcome === 'LOSS' && trade.pnlPct < -1.5;
        const isSmallLoss = outcome === 'LOSS' && trade.pnlPct >= -1.5 && trade.pnlPct < 0;
        const isNotableWin = outcome === 'WIN' && trade.pnlPct >= 1.0;

        logInfo(`[LearningEngine] Analyzing ${trade.symbol}: outcome=${outcome}, pnl=${trade.pnlPct.toFixed(2)}%, gatePath=${trade.gatePath}`);
        logInfo(`[LearningEngine] Triggers: significantLoss=${isSignificantLoss}, smallLoss=${isSmallLoss}, notableWin=${isNotableWin}`);

        // ─── TIER 1: Significant Loss — Deep Forensic Analysis ───
        if (isSignificantLoss) {
            logInfo(`[LearningEngine] 🔥 Deep Post-Mortem: ${trade.pnlPct.toFixed(2)}% loss`);
            lesson = await this.runPostMortem(trade, 'heavy_loss');
        }

        // ─── TIER 2: Small Loss — Light Post-Mortem (fast, actionable) ───
        if (!lesson && isSmallLoss) {
            logInfo(`[LearningEngine] 📝 Light Post-Mortem: ${trade.pnlPct.toFixed(2)}% loss`);
            lesson = await this.runLightPostMortem(trade);
        }

        // ─── TIER 3: Notable Win — Pattern Extraction ───
        if (!lesson && isNotableWin) {
            logInfo(`[LearningEngine] ✅ Win Pattern Extract: ${trade.pnlPct.toFixed(2)}%`);
            lesson = await this.runWinPatternExtract(trade);
        }

        // ─── TIER 4: Heavy Loss Threshold Adjust ───
        if (isSignificantLoss && this.thresholdManager) {
            this.thresholdManager.onHeavyLoss(trade.pnlPct);
            logInfo(`[LearningEngine] 🎯 DynamicThreshold adjusted after heavy loss`);
        }

        // ─── FALLBACK: Generic lesson for breakeven/small-win noise ───
        if (!lesson) {
            lesson = this.generateLesson(trade, outcome);
        }

        const insight: TradeInsight = {
            symbol: trade.symbol,
            side: trade.side,
            strategy: this.inferStrategy(trade),
            setupType,
            outcome,
            pnlPct: trade.pnlPct,
            marketCondition: this.inferMarketCondition(trade),
            keyIndicators: this.extractKeyIndicators(trade),
            lesson,
            confidence: this.calculateConfidence(trade),
            tradeId: trade.id,
        };

        this.addInsight(insight);

        // Add to rolling recentLosses / recentWins buffer
        if (outcome === 'LOSS') {
            this.recentLosses.push(insight);
            if (this.recentLosses.length > this.maxRecentLosses) {
                this.recentLosses = this.recentLosses.slice(-this.maxRecentLosses);
            }
        } else if (outcome === 'WIN') {
            this.recentWins.push(insight);
            if (this.recentWins.length > this.maxRecentWins) {
                this.recentWins = this.recentWins.slice(-this.maxRecentWins);
            }
        }

        logInfo(`[LearningEngine] Insight: ${trade.symbol} ${outcome} (${trade.pnlPct.toFixed(2)}%) — ${lesson}`);
        return insight;
    }

    /**
     * Deterministic Post-Mortem — forensic analysis từ trade data (no LLM)
     */
    private runPostMortem(trade: TradeForAnalysis, reason: 'heavy_loss' | 'medium_loss' | 'big_win'): string {
        const isLoss = reason !== 'big_win';
        const pnlDesc = isLoss ? `lỗ ${trade.pnlPct.toFixed(2)}%` : `thắng ${trade.pnlPct.toFixed(2)}%`;
        const prefix = isLoss ? '🔥' : '✅';
        const type = isLoss ? '[Forensic]' : '[Win Forensic]';

        // Root cause analysis từ data thực tế
        const rootCause = this.analyzeRootCause(trade, reason);
        const marketContext = this.describeMarketContext(trade);
        const mistake = isLoss ? this.identifyMistake(trade) : '';
        const whatWentRight = !isLoss ? this.identifyWhatWentRight(trade) : '';
        const actionableRule = this.deriveActionableRule(trade, reason);

        const lines = [`${prefix} ${type}: ${trade.side} ${trade.symbol} ${pnlDesc}`, ''];
        lines.push(`**Root Cause:** ${rootCause}`);
        lines.push(`**Market Context:** ${marketContext}`);
        if (isLoss) {
            lines.push(`**Mistake:** ${mistake}`);
        } else {
            lines.push(`**What Went Right:** ${whatWentRight}`);
        }
        lines.push(`**Actionable Rule:** ${actionableRule}`);
        return lines.join('\n');
    }

    /**
     * Light Post-Mortem cho small losses — deterministic template (no LLM)
     */
    private runLightPostMortem(trade: TradeForAnalysis): string {
        const rootCause = this.analyzeRootCause(trade, 'medium_loss');
        const marketContext = this.describeMarketContext(trade);
        const mistake = this.identifyMistake(trade);
        const actionableRule = this.deriveActionableRule(trade, 'medium_loss');

        const lines = [
            `📝 [Light Post-Mortem]: ${trade.side} ${trade.symbol} lỗ ${trade.pnlPct.toFixed(2)}%`,
            '',
            `**Root Cause:** ${rootCause}`,
            `**Market Context:** ${marketContext}`,
            `**Mistake:** ${mistake}`,
            `**Actionable Rule:** ${actionableRule}`,
        ];
        return lines.join('\n');
    }

    /**
     * Win Pattern Extraction — deterministic template (no LLM)
     */
    private runWinPatternExtract(trade: TradeForAnalysis): string {
        const rootCause = this.analyzeRootCause(trade, 'big_win');
        const marketContext = this.describeMarketContext(trade);
        const whatWentRight = this.identifyWhatWentRight(trade);
        const actionableRule = this.deriveActionableRule(trade, 'big_win');

        const lines = [
            `✅ [Win Pattern]: ${trade.side} ${trade.symbol} thắng ${trade.pnlPct.toFixed(2)}%`,
            '',
            `**Root Cause:** ${rootCause}`,
            `**Market Context:** ${marketContext}`,
            `**What Went Right:** ${whatWentRight}`,
            `**Actionable Rule:** ${actionableRule}`,
        ];
        return lines.join('\n');
    }

    /**
     * Ghi chi tiết lệnh thua vào Distributed Graph Memory (skills/memory/...)
     * Lưu vào 2 nơi: theo Symbol và theo Setup Type.
     */
    private writeToGraphMemory(trade: TradeForAnalysis, autopsyReport: string): void {
        try {
            const memoryDir = path.join(this.rootPath, 'skills', 'memory');
            const symbolsDir = path.join(memoryDir, 'symbols');
            const setupsDir = path.join(memoryDir, 'setups');

            logInfo(`[LearningEngine] writeToGraphMemory: rootPath=${this.rootPath}, symbolsDir=${symbolsDir}`);

            // Đảm bảo thư mục tồn tại
            if (!fs.existsSync(symbolsDir)) fs.mkdirSync(symbolsDir, { recursive: true });
            if (!fs.existsSync(setupsDir)) fs.mkdirSync(setupsDir, { recursive: true });

            // 🐛 FIX: Sanitize symbol cho filename (BTC/USDT:USDT → BTC-USDT-USDT)
            const sanitizeSymbol = trade.symbol.replace(/[/:\s]+/g, '-');

            const dateStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
            const entryBlock = [
                `## Trade #${trade.id.slice(-6)}: ${trade.symbol} ${trade.side} | PnL: ${trade.pnlPct.toFixed(2)}%`,
                `**Thời gian đóng:** ${dateStr} | **Entry:** ${trade.entryPrice} | **Exit:** ${trade.exitPrice}`,
                `**Setup:** ${this.inferSetupType(trade)}`,
                ``,
                autopsyReport,
                `---`,
                ``
            ].join('\n');

            // 1. Ghi vào file Symbol (vd: symbols/BTC-USDT-USDT.md)
            const symbolFile = path.join(symbolsDir, `${sanitizeSymbol}.md`);
            const isNewSymbol = !fs.existsSync(symbolFile);
            if (isNewSymbol) {
                fs.writeFileSync(symbolFile, `# 💀 Memory Node: ${trade.symbol}\n\nNhật ký mổ xẻ chi tiết các lệnh thuộc về mã ${trade.symbol}.\n\n---\n\n${entryBlock}`, 'utf8');
            } else {
                fs.appendFileSync(symbolFile, entryBlock, 'utf8');
            }

            // 2. Ghi vào file Setup (vd: setups/reversal.md)
            const setupType = this.inferSetupType(trade);
            const setupFile = path.join(setupsDir, `${setupType}.md`);
            const isNewSetup = !fs.existsSync(setupFile);
            if (isNewSetup) {
                fs.writeFileSync(setupFile, `# 💀 Memory Node: Setup [${setupType}]\n\nKinh nghiệm khi trade theo phong cách ${setupType}.\n\n---\n\n${entryBlock}`, 'utf8');
            } else {
                fs.appendFileSync(setupFile, entryBlock, 'utf8');
            }

            logInfo(`[LearningEngine] ✅ Graph Memory updated: ${symbolFile} (${isNewSymbol ? 'new' : 'appended'}), ${setupFile} (${isNewSetup ? 'new' : 'appended'})`);
        } catch (err) {
            logError(`[LearningEngine] Failed to write to Graph Memory`, err);
        }
    }

    /**
     * Sanitize symbol cho filename (BTC/USDT:USDT → BTC-USDT-USDT)
     */
    private sanitizeFilename(symbol: string): string {
        return symbol.replace(/[/:\s]+/g, '-');
    }

    buildLearningContext(): LearningContext {
        const recentInsights = this.insights.slice(-20);
        const wins = this.insights.filter(i => i.outcome === 'WIN');
        const losses = this.insights.filter(i => i.outcome === 'LOSS');

        // Tìm patterns
        const patternSummary = this.findPatterns();

        // Strategy performance
        const strategyPerf = this.getStrategyPerformance();
        const strongStrategies = Object.entries(strategyPerf)
            .filter(([, stats]) => stats.winRate >= 0.6 && stats.total >= 3)
            .map(([name, stats]) => `${name} (${(stats.winRate * 100).toFixed(0)}% win, ${stats.total} trades)`);

        const weakStrategies = Object.entries(strategyPerf)
            .filter(([, stats]) => stats.winRate < 0.4 && stats.total >= 3)
            .map(([name, stats]) => `${name} (${(stats.winRate * 100).toFixed(0)}% win, ${stats.total} trades)`);

        const overallWinRate = this.insights.length > 0
            ? wins.length / this.insights.length
            : 0;

        return {
            recentInsights,
            patternSummary,
            strongStrategies,
            weakStrategies,
            overallWinRate,
            totalAnalyzed: this.insights.length,
        };
    }

    /**
     * Format context thành text cho AI prompt
     */
    formatForPrompt(): string {
        const ctx = this.buildLearningContext();

        if (ctx.totalAnalyzed === 0) {
            return '📚 Learning: No trades analyzed yet.';
        }

        const lines: string[] = [
            `📚 Learning Context (${ctx.totalAnalyzed} trades analyzed):`,
            `  Overall Win Rate: ${(ctx.overallWinRate * 100).toFixed(0)}%`,
        ];

        if (ctx.strongStrategies.length > 0) {
            lines.push(`  ✅ Strong: ${ctx.strongStrategies.join(', ')}`);
        }
        if (ctx.weakStrategies.length > 0) {
            lines.push(`  ⚠️ Weak: ${ctx.weakStrategies.join(', ')}`);
        }
        if (ctx.patternSummary.length > 0) {
            lines.push(`  🔍 Patterns: ${ctx.patternSummary.slice(0, 3).join(' | ')}`);
        }

        // Recent lessons (last 5)
        const recentLessons = ctx.recentInsights.slice(-5);
        if (recentLessons.length > 0) {
            lines.push(`  📝 Recent lessons:`);
            for (const ins of recentLessons) {
                const icon = ins.outcome === 'WIN' ? '✅' : ins.outcome === 'LOSS' ? '❌' : '➖';
                // Extract actionable rule from multi-line lesson for compact display
                const ruleMatch = ins.lesson.match(/\*\*Actionable Rule:\*\*\s*(.*)/i);
                const displayLesson = ruleMatch ? ruleMatch[1].trim() : ins.lesson.split('\n')[0];
                lines.push(`    ${icon} ${ins.symbol}: ${displayLesson}`);
            }
        }

        return lines.join('\n');
    }

    /**
     * Format learning context cho Lead AI prompt — compact, actionable
     * Hiển thị last N losses để Lead AI tránh lặp lại pattern sai
     * Với lesson đa dòng: extract chỉ Actionable Rule để giữ prompt gọn
     */
    formatForLeadAI(): string {
        const hasLosses = this.recentLosses.length > 0;
        const hasWins = this.recentWins.length > 0;
        if (!hasLosses && !hasWins) return '';

        const lines: string[] = [];

        // — WIN patterns first (positive framing) —
        if (hasWins) {
            lines.push(`## PATTERN THANG (${this.recentWins.length} trades gan day) — HOI THU DE LAP LAI`);
            for (const w of this.recentWins) {
                const ruleMatch = w.lesson.match(/\*\*Actionable Rule:\*\*\s*(.*)/i);
                const displayLesson = ruleMatch ? ruleMatch[1].trim() : w.lesson.split('\n')[0];
                lines.push(`- ${w.side || ''} ${w.symbol}: ${displayLesson} (PnL: +${w.pnlPct.toFixed(1)}%)`);
            }
            lines.push('');
        }

        // — LOSS patterns (avoid repeating) —
        if (hasLosses) {
            lines.push(`## BAI HOC (${this.recentLosses.length} trades thua gan day) — TRANH LAP LAI`);
            for (const l of this.recentLosses) {
                const ruleMatch = l.lesson.match(/\*\*Actionable Rule:\*\*\s*(.*)/i);
                const displayLesson = ruleMatch ? ruleMatch[1].trim() : l.lesson.split('\n')[0];
                lines.push(`- ${l.side || ''} ${l.symbol}: ${displayLesson} (PnL: ${l.pnlPct.toFixed(1)}%)`);
            }
            lines.push('');
        }

        lines.push('## NGUYEN TAC CAN BANG');
        lines.push('- Co pattern THANG va THUA — uu tien lap lai setup thang, tranh pattern thua');
        lines.push('- Khong vi so trade thua ma bo qua co hoi tot — danh gia doc lap tung setup');

        return lines.join('\n');
    }

    /**
     * Get count of recent losses in buffer
     */
    getRecentLossesCount(): number {
        return this.recentLosses.length;
    }

    /**
     * Load insights từ external source (DB)
     */
    loadInsights(insights: TradeInsight[]): void {
        this.insights = insights.slice(-this.maxInsights);
        // Populate recentLosses from loaded data
        this.recentLosses = insights
            .filter(i => i.outcome === 'LOSS')
            .slice(-this.maxRecentLosses);
        this.recentWins = insights
            .filter(i => i.outcome === 'WIN')
            .slice(-this.maxRecentWins);
        logInfo(`[LearningEngine] Loaded ${this.insights.length} insights, ${this.recentLosses.length} recent losses, ${this.recentWins.length} recent wins`);
    }

    /**
     * Get all insights (for persistence)
     */
    getInsights(): ReadonlyArray<TradeInsight> {
        return [...this.insights];
    }

    // ─── Distillation — Nén Tri Thức ────────────────────

    /**
     * Nén bài học thô thành Golden Rules.
     * Gộp insights có cùng pattern → gọi LLM tạo rule ngắn gọn.
     * Giới hạn tối đa 20 rules active.
     */
    async distillLessons(ruleStore: DistilledRuleStore): Promise<DistilledRule[]> {
        const MIN_INSIGHTS_TO_DISTILL = 5;

        if (this.insights.length < MIN_INSIGHTS_TO_DISTILL) {
            logInfo(`[LearningEngine] Chưa đủ insights để nén (${this.insights.length}/${MIN_INSIGHTS_TO_DISTILL})`);
            return [];
        }

        // 1. Nhóm insights theo setupType
        const grouped = new Map<string, TradeInsight[]>();
        for (const ins of this.insights) {
            const key = ins.setupType;
            const arr = grouped.get(key) || [];
            arr.push(ins);
            grouped.set(key, arr);
        }

        const newRules: DistilledRule[] = [];

        for (const [tag, insights] of grouped) {
            if (insights.length < 3) continue; // Bỏ qua nhóm quá ít

            const wins = insights.filter(i => i.outcome === 'WIN').length;
            const winRate = wins / insights.length;

            // 2. Generate deterministic rule from pattern stats (no LLM)
            const ruleTag = tag.toUpperCase().replace(/\s+/g, '_');
            const conditionDesc = this.buildConditionFromInsights(insights);
            const lesson = this.buildLessonFromStats(insights, winRate, tag);

            const rule: DistilledRule = {
                ruleTag,
                conditionDesc,
                lesson,
                sourceCount: insights.length,
                winRate,
                lastConfirmed: new Date().toISOString(),
                expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), // 30 ngày
                isActive: true,
            };

            await ruleStore.insertRule(rule);
            newRules.push(rule);

            logInfo(`[LearningEngine] Distilled rule: [${rule.ruleTag}] ${rule.lesson.slice(0, 80)}...`);
        }

        // 3. Vô hiệu hóa rules hết hạn
        const deactivated = await ruleStore.deactivateExpiredRules();
        if (deactivated > 0) {
            logInfo(`[LearningEngine] Deactivated ${deactivated} expired rules`);
        }

        // 4. Vô hiệu hóa rules win rate thấp
        const lowPer = ruleStore.deactivateLowPerformanceRules(10, 0.35);
        if (lowPer > 0) {
            logInfo(`[LearningEngine] 🗑️ Deactivated ${lowPer} low-performance rules (winRate < 35%)`);
        }

        logInfo(`[LearningEngine] Distillation complete: ${newRules.length} new rules created`);
        return newRules;
    }

    /**
     * Format distilled rules cho AI prompt injection
     * Giới hạn tối đa 20 rules để tránh over-context
     */
    formatDistilledRulesForPrompt(ruleStore: DistilledRuleStore): string {
        const MAX_RULES_IN_PROMPT = 20;
        const rules = ruleStore.getActiveRules(MAX_RULES_IN_PROMPT);

        if (rules.length === 0) {
            return '📜 Golden Rules: Chưa có quy tắc nào được đúc kết.';
        }

        const lines = [
            `📜 Golden Rules (${rules.length} quy tắc đang active):`,
        ];

        for (const r of rules) {
            const wrIcon = r.winRate !== undefined
                ? (r.winRate >= 0.6 ? '✅' : r.winRate >= 0.4 ? '⚠️' : '❌')
                : '❓';
            lines.push(`  ${wrIcon} [${r.ruleTag}] ${r.lesson} (${r.sourceCount} trades)`);
        }

        return lines.join('\n');
    }

    // ─── Private Methods ────────────────────────────────

    private addInsight(insight: TradeInsight): void {
        this.insights.push(insight);
        // Trim if exceeds max
        if (this.insights.length > this.maxInsights) {
            this.insights = this.insights.slice(-this.maxInsights);
        }
    }

    private classifyOutcome(pnlPct: number): 'WIN' | 'LOSS' | 'BREAKEVEN' {
        if (pnlPct > 0.1) { return 'WIN'; }
        if (pnlPct < -0.1) { return 'LOSS'; }
        return 'BREAKEVEN';
    }

    private inferSetupType(trade: TradeForAnalysis): string {
        // Infer từ market regime + direction thay vì consensusPct (deprecated)
        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        if (regimeMatch) {
            const regime = regimeMatch[1].toUpperCase();
            if ((regime === 'BULL' && trade.side === 'LONG') || (regime === 'BEAR' && trade.side === 'SHORT')) {
                return 'trend_follow';
            }
            return 'counter_trend';
        }
        return 'standard';
    }

    private inferStrategy(trade: TradeForAnalysis): string {
        const s = this.inferSetupType(trade);
        if (s === 'counter_trend') return 'counter_trend';
        if (s.includes('breakout')) return 'breakout';
        if (s.includes('scalp')) return 'scalp';
        if (s.includes('reversal')) return 'reversal';
        return 'trend_follow';
    }

    private inferMarketCondition(trade: TradeForAnalysis): string {
        const g = trade.gatePath;
        if (g === 'AI_MONITOR') return 'monitored';
        if (g === 'SYNC_CLOSE') return 'sync';
        if (g?.includes('RECOVERY')) return 'recovery';
        if (g === 'SCOUT') return 'scout';
        return 'unknown';
    }

    private extractKeyIndicators(trade: TradeForAnalysis): string {
        const p: string[] = [];
        if (trade.gatePath) p.push(`gate:${trade.gatePath}`);
        if (trade.pnlPct > 3) p.push('high_pnl_win');
        else if (trade.pnlPct < -3) p.push('heavy_loss');
        return p.length > 0 ? p.join(', ') : 'none';
    }

    private generateLesson(trade: TradeForAnalysis, outcome: 'WIN' | 'LOSS' | 'BREAKEVEN'): string {
        const dir = trade.side;
        const pnl = trade.pnlPct.toFixed(2);

        // Extract market regime from entryContext if available
        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        const marketRegime = regimeMatch ? regimeMatch[1].toUpperCase() : null;

        if (outcome === 'WIN') {
            // Regime-aligned win
            if (marketRegime) {
                if ((dir === 'LONG' && marketRegime === 'BULL') || (dir === 'SHORT' && marketRegime === 'BEAR')) {
                    return `${dir} ${trade.symbol} thắng ${pnl}% trong ${marketRegime} — trade thuận xu hướng hiệu quả`;
                }
                return `${dir} ${trade.symbol} thắng ${pnl}% trong ${marketRegime} — counter-trend thành công`;
            }
            // HIGH conviction win
            if (trade.gatePath === 'PREMIUM') {
                return `${dir} ${trade.symbol} thắng ${pnl}% qua PREMIUM gate — setup chất lượng cao`;
            }
            return `${dir} ${trade.symbol} thắng ${pnl}%`;
        }

        if (outcome === 'LOSS') {
            // Regime mismatch — most actionable signal
            if (marketRegime) {
                if ((dir === 'LONG' && marketRegime === 'BEAR') || (dir === 'SHORT' && marketRegime === 'BULL')) {
                    return `${dir} ${trade.symbol} thua ${pnl}% — đi ngược ${marketRegime} market, cần trade thuận xu hướng`;
                }
            }

            // Leverage too high
            if (trade.leverage > 5) {
                return `${dir} ${trade.symbol} thua ${pnl}% — leverage ${trade.leverage}x quá cao, dễ bị liquidation`;
            }

            // LOW conviction loss (via basic gate — likely noise)
            if (trade.gatePath && !trade.gatePath.includes('PREMIUM')) {
                return `${dir} ${trade.symbol} thua ${pnl}% — gate cơ bản (${trade.gatePath}), cần filter chặt hơn`;
            }

            // SHORT-specific loss (bull market bias makes SHORTs harder)
            if (dir === 'SHORT' && marketRegime === 'BULL') {
                return `${dir} ${trade.symbol} thua ${pnl}% — SHORT trong BULL market khó thắng, cần timing tốt hơn`;
            }

            return `${dir} ${trade.symbol} thua ${pnl}% — cần review lại setup`;
        }

        return `${dir} ${trade.symbol} hoà ${pnl}%`;
    }

    private calculateConfidence(trade: TradeForAnalysis): number {
        // Confidence dựa trên: data quality + trade significance
        let conf = 0.5;
        if (Math.abs(trade.pnlPct) > 2) { conf += 0.2; }       // Significant trade
        if (trade.gatePath === 'PREMIUM') { conf += 0.1; }      // Premium analysis
        if (trade.entryContext) { conf += 0.05; }                // Has entry context data
        return Math.min(1.0, conf);
    }

    private findPatterns(): string[] {
        const patterns: string[] = [];

        // Pattern: High consensus → win rate
        const highConsensus = this.insights.filter(i => i.setupType === 'high_conviction');
        if (highConsensus.length >= 3) {
            const wr = highConsensus.filter(i => i.outcome === 'WIN').length / highConsensus.length;
            patterns.push(`High conviction trades: ${(wr * 100).toFixed(0)}% win rate (${highConsensus.length} trades)`);
        }

        // Pattern: Symbol performance
        const symbolMap = new Map<string, { wins: number; total: number }>();
        for (const ins of this.insights) {
            const current = symbolMap.get(ins.symbol) || { wins: 0, total: 0 };
            current.total++;
            if (ins.outcome === 'WIN') { current.wins++; }
            symbolMap.set(ins.symbol, current);
        }

        for (const [symbol, stats] of symbolMap) {
            if (stats.total >= 5) {
                const wr = (stats.wins / stats.total * 100).toFixed(0);
                patterns.push(`${symbol}: ${wr}% win (${stats.total} trades)`);
            }
        }

        return patterns;
    }

    private getStrategyPerformance(): Record<string, { winRate: number; total: number }> {
        const map = new Map<string, { wins: number; total: number }>();

        for (const ins of this.insights) {
            const key = ins.setupType;
            const current = map.get(key) || { wins: 0, total: 0 };
            current.total++;
            if (ins.outcome === 'WIN') { current.wins++; }
            map.set(key, current);
        }

        const result: Record<string, { winRate: number; total: number }> = {};
        for (const [name, stats] of map) {
            result[name] = {
                winRate: stats.total > 0 ? stats.wins / stats.total : 0,
                total: stats.total,
            };
        }
        return result;
    }

    // ─── Deterministic Forensic Helpers (no LLM) ────────────────────

    /** Root cause analysis từ trade data */
    private analyzeRootCause(trade: TradeForAnalysis, reason: string): string {
        const parts: string[] = [];

        // Check leverage
        if (trade.leverage > 5) {
            parts.push(`Leverage cao (${trade.leverage}x) → biến động nhỏ khuếch đại thành lỗ lớn`);
        }

        // Check direction vs market regime
        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        if (regimeMatch) {
            const regime = regimeMatch[1].toUpperCase();
            if ((trade.side === 'LONG' && regime === 'BEAR') || (trade.side === 'SHORT' && regime === 'BULL')) {
                parts.push(`Counter-trend ${trade.side} trong ${regime} market — đi ngược xu hướng chính`);
            } else if (reason === 'big_win') {
                parts.push(`Thuận trend ${trade.side} trong ${regime} market — momentum ủng hộ`);
            }
        }

        // Check entry type
        if (trade.gatePath === 'SCOUT') {
            parts.push('SCOUT entry — conviction thấp, filter lỏng');
        } else if (trade.gatePath === 'PREMIUM') {
            parts.push('PREMIUM entry — filter chặt nhưng vẫn ' + (reason !== 'big_win' ? 'thua' : 'thắng'));
        }

        // Check PnL severity
        if (trade.pnlPct < -5) {
            parts.push(`Lỗ nặng ${trade.pnlPct.toFixed(1)}% — SL quá xa hoặc gap down`);
        } else if (trade.pnlPct > 5) {
            parts.push(`Thắng lớn ${trade.pnlPct.toFixed(1)}% — trend mạnh, hold đúng timing`);
        }

        return parts.length > 0 ? parts.join('; ') : 'Không xác định rõ root cause từ data hiện có';
    }

    /** Describe market context tại entry */
    private describeMarketContext(trade: TradeForAnalysis): string {
        const parts: string[] = [];
        if (trade.entryContext) {
            try {
                const regime = trade.entryContext.match(/Market Regime[:\s]+(\w+)/i)?.[1];
                if (regime) parts.push(`Regime: ${regime}`);
                const adx = trade.entryContext.match(/ADX[:\s]+(\d+)/i)?.[1];
                if (adx) parts.push(`ADX: ${adx}`);
                const rsi = trade.entryContext.match(/RSI[:\s]+(\d+\.?\d*)/i)?.[1];
                if (rsi) parts.push(`RSI: ${rsi}`);
            } catch {
                // entryContext format changed or corrupted — skip parsing
            }
        }
        if (parts.length === 0) {
            return 'Không có market context data';
        }
        return parts.join(', ');
    }

    /** Identify mistake for losing trades */
    private identifyMistake(trade: TradeForAnalysis): string {
        if (trade.leverage > 10) return `Leverage ${trade.leverage}x quá cao — cần giảm xuống ≤5x`;
        if (trade.pnlPct < -3) return `SL quá xa hoặc không có SL — cần tighten SL distance`;

        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        if (regimeMatch) {
            const regime = regimeMatch[1].toUpperCase();
            if ((trade.side === 'LONG' && regime === 'BEAR') || (trade.side === 'SHORT' && regime === 'BULL')) {
                return `Đi ngược trend ${regime} — nên đợi signal thuận hướng`;
            }
            if (regime === 'SIDEWAYS') {
                return 'Entry trong sideways market — signal unreliable, nên wait breakout';
            }
        }

        if (trade.gatePath === 'SCOUT') return 'SCOUT entry — conviction thấp, cần PREMIUM filter';
        return 'Không xác định rõ mistake — cần review manual';
    }

    /** Identify what went right for winning trades */
    private identifyWhatWentRight(trade: TradeForAnalysis): string {
        const parts: string[] = [];
        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        if (regimeMatch) {
            const regime = regimeMatch[1].toUpperCase();
            if ((trade.side === 'LONG' && regime === 'BULL') || (trade.side === 'SHORT' && regime === 'BEAR')) {
                parts.push('Thuận trend — momentum ủng hộ');
            }
        }
        if (trade.pnlPct > 3) parts.push(`Trend mạnh ${trade.pnlPct.toFixed(1)}% — hold lâu = đúng hướng`);
        if (trade.gatePath === 'PREMIUM') parts.push('PREMIUM gate — filter chặt confirm đúng setup');
        return parts.length > 0 ? parts.join('; ') : 'Setup hoạt động tốt trong điều kiện hiện tại';
    }

    /** Derive actionable rule từ trade data */
    private deriveActionableRule(trade: TradeForAnalysis, reason: string): string {
        if (reason === 'big_win') {
            const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
            const regime = regimeMatch ? regimeMatch[1].toUpperCase() : null;
            if (regime) {
                return `Khi ${trade.side} + ${regime} market + PREMIUM gate → ưu tiên entry (win PnL: ${trade.pnlPct.toFixed(1)}%)`;
            }
            return `Khi ${trade.side} ${trade.symbol} có signal mạnh → entry (PnL: ${trade.pnlPct.toFixed(1)}%)`;
        }

        // Loss cases
        const parts: string[] = [];
        if (trade.leverage > 5) parts.push(`Khi leverage >5x → giảm xuống ≤5x để tránh liquidation`);

        const regimeMatch = trade.entryContext?.match(/Market Regime[:\s]+(BULL|BEAR|SIDEWAYS)/i);
        if (regimeMatch) {
            const regime = regimeMatch[1].toUpperCase();
            if ((trade.side === 'LONG' && regime === 'BEAR') || (trade.side === 'SHORT' && regime === 'BULL')) {
                parts.push(`Khi counter-trend ${trade.side} trong ${regime} → SKIP hoặc đợi reversal confirm`);
            }
        }

        if (trade.gatePath === 'SCOUT') {
            parts.push('Khi SCOUT entry → yêu cầu thêm confirm (volume, ADX) trước khi vào lệnh');
        }

        return parts.length > 0
            ? parts.join('; ')
            : `Review manual: ${trade.side} ${trade.symbol} ${trade.pnlPct.toFixed(1)}% — gate=${trade.gatePath}`;
    }

    /** Build condition description from grouped insights */
    private buildConditionFromInsights(insights: TradeInsight[]): string {
        const symbols = [...new Set(insights.map(i => i.symbol))];
        const sides = insights.map(i => i.side);
        const longCount = sides.filter(s => s === 'LONG').length;
        const shortCount = sides.filter(s => s === 'SHORT').length;
        return `${symbols.length} symbol(s), ${longCount}L/${shortCount}S, ${insights.length} trades`;
    }

    /** Build lesson string from pattern stats (deterministic distillation) */
    private buildLessonFromStats(insights: TradeInsight[], winRate: number, tag: string): string {
        const losses = insights.filter(i => i.outcome === 'LOSS').length;
        const wins = insights.filter(i => i.outcome === 'WIN').length;

        if (winRate < 0.3) {
            return `Avoid ${tag} setup — ${(winRate * 100).toFixed(0)}% win rate over ${insights.length} trades (${wins}W/${losses}L)`;
        } else if (winRate > 0.7) {
            return `Prioritize ${tag} setup — ${(winRate * 100).toFixed(0)}% win rate over ${insights.length} trades (${wins}W/${losses}L)`;
        } else {
            return `${tag} setup mixed — ${(winRate * 100).toFixed(0)}% win rate, cần thêm data để confirm`;
        }
    }
}
