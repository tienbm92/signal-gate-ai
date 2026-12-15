import { Database } from 'sqlite';
import { v4 as uuidv4 } from 'uuid';

// ─── Types cho Multi-Pair Memory System ───────────────────────────────────────

export interface TradeRecord {
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entry_price: number;
    sl_price: number;
    tp_price?: number;
    amount: number;
    leverage?: number;
    timeframe?: string;
    market_context_json?: string;
    agent_votes_json: string;
    session_id?: string;
}

export interface PostMortemData {
    trade_id: string;
    symbol: string;
    root_cause_tags: string[];
    agents_wrong: string[];
    agents_correct: string[];
    raw_lesson: string;
    evolution_confidence?: number;
    distilled_rule_id?: number;
}

export interface DistilledRuleV2 {
    symbol?: string;        // NULL = global
    rule_tag: string;
    condition_desc: string;
    lesson: string;
    action: string;
    source_trade_ids?: string[];
}

export class ChannelRepository {
    private db: Database;
    constructor(db: Database) { this.db = db; }

    async createChannel(type: string, title: string, project?: string, metadata?: any): Promise<string> {
        const id = uuidv4();
        await this.db.run(
            `INSERT INTO channels (id, type, title, project, metadata) VALUES (?, ?, ?, ?, ?)`,
            [id, type, title, project, metadata ? JSON.stringify(metadata) : null]
        );
        return id;
    }

    async addMessage(channelId: string, sender: string, content: string, role: string = 'assistant', toolCalls?: any): Promise<void> {
        await this.db.run(
            `INSERT INTO messages (channel_id, sender, content, role, tool_calls) VALUES (?, ?, ?, ?, ?)`,
            [channelId, sender, content, role, toolCalls ? JSON.stringify(toolCalls) : null]
        );
    }

    async getMessages(channelId: string, limit: number = 50): Promise<any[]> {
        return await this.db.all(
            `SELECT id, sender, content, role, tool_calls, created_at FROM messages WHERE channel_id = ? ORDER BY created_at LIMIT ?`,
            [channelId, limit]
        );
    }
}

export class AgentRepository {
    private db: Database;
    constructor(db: Database) { this.db = db; }

    async getAgent(id: string): Promise<any> {
        const row = await this.db.get(`SELECT * FROM agents WHERE id = ? AND is_active = 1`, [id]);
        if (row) {
            row.tools = JSON.parse(row.tools || '[]');
            row.skills = JSON.parse(row.skills || '[]');
        }
        return row;
    }

    async upsertAgent(agent: any): Promise<void> {
        await this.db.run(
            `INSERT INTO agents (id, display_name, division, system_prompt, model_profile, tools, personality, skills, updated_at) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now')) 
            ON CONFLICT(id) DO UPDATE SET 
            display_name=excluded.display_name, division=excluded.division, system_prompt=excluded.system_prompt,
            model_profile=excluded.model_profile, tools=excluded.tools, personality=excluded.personality, 
            skills=excluded.skills, updated_at=excluded.updated_at`,
            [
                agent.id, agent.display_name, agent.division ?? 'general', agent.system_prompt,
                agent.model_profile || 'analyst',
                JSON.stringify(agent.tools || []),
                agent.personality || null,
                JSON.stringify(agent.skills || [])
            ]
        );
    }
}

export class MarketRepository {
    private db: Database;
    constructor(db: Database) { this.db = db; }

    async ensureSymbolExists(symbol: string, baseAsset: string = '', quoteAsset: string = ''): Promise<void> {
        await this.db.run(
            `INSERT INTO symbols (symbol, base_asset, quote_asset, status, is_active, updated_at) 
            VALUES (?, ?, ?, 'TRADING', 1, datetime('now')) 
            ON CONFLICT(symbol) DO UPDATE SET updated_at=datetime('now')`,
            [symbol, baseAsset, quoteAsset]
        );
    }

    async getCachedMarketData(symbol: string, timeframe: string, maxAgeMinutes: number = 5): Promise<any | null> {
        // Query data that is newer than maxAgeMinutes
        const row = await this.db.get(
            `SELECT ohlcv_data, ticker_data, fetched_at FROM market_data_cache 
             WHERE symbol = ? AND timeframe = ? AND fetched_at >= datetime('now', '-' || ? || ' minutes')`,
            [symbol, timeframe, maxAgeMinutes]
        );

        if (row) {
            return {
                ohlcv: row.ohlcv_data ? JSON.parse(row.ohlcv_data) : null,
                ticker: row.ticker_data ? JSON.parse(row.ticker_data) : null,
                fetchedAt: row.fetched_at
            };
        }
        return null;
    }

    async setCachedMarketData(symbol: string, timeframe: string, ohlcvData: any, tickerData: any): Promise<void> {
        const id = `${symbol}_${timeframe}`;
        const ohlcvStr = ohlcvData ? JSON.stringify(ohlcvData) : null;
        const tickerStr = tickerData ? JSON.stringify(tickerData) : null;

        await this.ensureSymbolExists(symbol);

        await this.db.run(
            `INSERT INTO market_data_cache (id, symbol, timeframe, ohlcv_data, ticker_data, fetched_at) 
            VALUES (?, ?, ?, ?, ?, datetime('now')) 
            ON CONFLICT(id) DO UPDATE SET 
            ohlcv_data=excluded.ohlcv_data, ticker_data=excluded.ticker_data, fetched_at=excluded.fetched_at`,
            [id, symbol, timeframe, ohlcvStr, tickerStr]
        );
    }
}

// ─── MemoryRepository ─────────────────────────────────────────────────────────
// Quản lý toàn bộ bộ nhớ dài hạn: trade records, post-mortems,
// agent accuracy per symbol, symbol profiles, distilled rules
// ─────────────────────────────────────────────────────────────────────────────

export class MemoryRepository {
    private db: Database;
    constructor(db: Database) { this.db = db; }

    // ── Trade Records ──────────────────────────────────────────────────────────

    /**
     * Tạo bản ghi lệnh mới khi vừa khớp lệnh vào thị trường.
     * Trả về trade_id để theo dõi.
     */
    async createTradeRecord(data: TradeRecord): Promise<string> {
        // Format ID theo convention: T-YYYYMMDD-HHMMSS-{BASE}
        const base = data.symbol.replace('/', '').substring(0, 6);
        const now = new Date();
        const dateStr = now.toISOString().replace(/[-:T]/g, '').substring(0, 15);
        const id = data.id || `T-${dateStr}-${base}`;

        await this.db.run(
            `INSERT INTO trade_records (id, symbol, side, entry_price, sl_price, tp_price, amount, leverage,
             timeframe, market_context_json, agent_votes_json, session_id, status, opened_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', datetime('now'))`,
            [
                id, data.symbol, data.side, data.entry_price, data.sl_price,
                data.tp_price ?? null, data.amount, data.leverage ?? 1.0,
                data.timeframe ?? 'H1',
                data.market_context_json ?? null,
                data.agent_votes_json,
                data.session_id ?? null
            ]
        );

        // Đảm bảo symbol_profiles tồn tại cho cặp này
        await this.ensureSymbolProfile(data.symbol);

        return id;
    }

    /**
     * Đóng lệnh và cập nhật kết quả thực tế.
     * Nếu là lệnh thua (pnl < 0), trả về true để trigger Post-Mortem.
     */
    async closeTrade(tradeId: string, exitPrice: number, pnlUsdt: number, pnlPct: number, exitReason: string): Promise<{ isLoss: boolean; symbol: string }> {
        await this.db.run(
            `UPDATE trade_records SET
             exit_price=?, pnl_usdt=?, pnl_pct=?, exit_reason=?, status='CLOSED', closed_at=datetime('now')
             WHERE id=?`,
            [exitPrice, pnlUsdt, pnlPct, exitReason, tradeId]
        );

        const trade = await this.db.get(`SELECT symbol, side FROM trade_records WHERE id=?`, [tradeId]);
        if (trade) {
            await this.updateSymbolProfileAfterTrade(trade.symbol, pnlUsdt, pnlPct > 0);
        }

        return { isLoss: pnlUsdt < 0, symbol: trade?.symbol ?? '' };
    }

    async getOpenTrades(): Promise<any[]> {
        return await this.db.all(
            `SELECT * FROM trade_records WHERE status='OPEN' ORDER BY opened_at`
        );
    }

    async getTradeById(tradeId: string): Promise<any> {
        return await this.db.get(`SELECT * FROM trade_records WHERE id=?`, [tradeId]);
    }

    /**
     * Lấy lịch sử trade theo symbol với phân trang.
     */
    async getTradeHistory(symbol?: string, limit: number = 20, onlyLosses: boolean = false): Promise<any[]> {
        let query = `SELECT * FROM trade_records WHERE status='CLOSED'`;
        const params: any[] = [];
        if (symbol) { query += ` AND symbol=?`; params.push(symbol); }
        if (onlyLosses) { query += ` AND pnl_usdt < 0`; }
        query += ` ORDER BY closed_at DESC LIMIT ?`;
        params.push(limit);
        return await this.db.all(query, params);
    }

    // ── Post-Mortems ───────────────────────────────────────────────────────────

    /**
     * Lưu kết quả phân tích sau lệnh thua từ Evolution Agent.
     */
    async savePostMortem(data: PostMortemData): Promise<number> {
        const result = await this.db.run(
            `INSERT INTO post_mortems (trade_id, symbol, root_cause_tags, agents_wrong, agents_correct, raw_lesson, evolution_confidence, distilled_rule_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                data.trade_id, data.symbol,
                JSON.stringify(data.root_cause_tags),
                JSON.stringify(data.agents_wrong),
                JSON.stringify(data.agents_correct),
                data.raw_lesson,
                data.evolution_confidence ?? null,
                data.distilled_rule_id ?? null
            ]
        );
        return result.lastID!;
    }

    /**
     * Lấy post-mortems cho một cặp coin. Agent đọc trước debate.
     */
    async getPostMortemsBySymbol(symbol: string, limit: number = 10): Promise<any[]> {
        return await this.db.all(
            `SELECT pm.*, tr.side, tr.entry_price, tr.sl_price, tr.pnl_usdt, tr.pnl_pct, tr.market_context_json
             FROM post_mortems pm
             JOIN trade_records tr ON pm.trade_id = tr.id
             WHERE pm.symbol=? ORDER BY pm.created_at DESC LIMIT ?`,
            [symbol, limit]
        );
    }

    /**
     * Tìm lessons theo root_cause_tag — cross-symbol (học từ coin khác).
     */
    async getPostMortemsByTag(tag: string, limit: number = 5): Promise<any[]> {
        return await this.db.all(
            `SELECT pm.symbol, pm.raw_lesson, pm.root_cause_tags, tr.pnl_pct, pm.created_at
             FROM post_mortems pm
             JOIN trade_records tr ON pm.trade_id = tr.id
             WHERE pm.root_cause_tags LIKE ? ORDER BY pm.created_at DESC LIMIT ?`,
            [`%${tag}%`, limit]
        );
    }

    // ── Distilled Rules V2 (Symbol-aware) ─────────────────────────────────────

    /**
     * Lưu hoặc update Golden Rule — có thể global (symbol=null) hoặc per-symbol.
     */
    async upsertDistilledRule(data: DistilledRuleV2): Promise<number> {
        const result = await this.db.run(
            `INSERT INTO distilled_rules_v2 (symbol, rule_tag, condition_desc, lesson, action, source_trade_ids, source_count, expires_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 1, datetime('now', '+30 days'), datetime('now'))
             ON CONFLICT DO NOTHING`,
            [
                data.symbol ?? null,
                data.rule_tag, data.condition_desc, data.lesson, data.action,
                JSON.stringify(data.source_trade_ids ?? [])
            ]
        );

        // Nếu đã tồn tại rule cùng tag+symbol → increment source_count, refresh expires_at
        if (!result.lastID) {
            await this.db.run(
                `UPDATE distilled_rules_v2 SET
                 source_count = source_count + 1,
                 lesson = ?,
                 last_confirmed = datetime('now'),
                 expires_at = datetime('now', '+30 days'),
                 updated_at = datetime('now')
                 WHERE rule_tag=? AND (symbol=? OR (symbol IS NULL AND ? IS NULL))`,
                [data.lesson, data.rule_tag, data.symbol ?? null, data.symbol ?? null]
            );
        }

        const row = await this.db.get(
            `SELECT id FROM distilled_rules_v2 WHERE rule_tag=? AND (symbol=? OR (symbol IS NULL AND ? IS NULL))`,
            [data.rule_tag, data.symbol ?? null, data.symbol ?? null]
        );
        return row?.id ?? 0;
    }

    /**
     * Lấy rules active cho một symbol — bao gồm cả global rules.
     */
    async getActiveRulesForSymbol(symbol: string): Promise<any[]> {
        // symbol-specific rules (symbol=?) ưu tiên trước global rules (symbol IS NULL)
        return await this.db.all(
            `SELECT * FROM distilled_rules_v2
             WHERE is_active=1 AND (expires_at IS NULL OR expires_at > datetime('now'))
             AND (symbol=? OR symbol IS NULL)
             ORDER BY source_count DESC, symbol DESC`,
            [symbol]
        );
    }

    // ── Agent Symbol Stats ─────────────────────────────────────────────────────

    /**
     * Cập nhật accuracy của agent theo từng cặp coin sau khi kết quả có.
     * @param correct true = dự báo đúng, false = sai
     */
    async updateAgentSymbolStats(agentId: string, symbol: string, correct: boolean): Promise<void> {
        // Tạo nếu chưa có
        await this.db.run(
            `INSERT INTO agent_symbol_stats (agent_id, symbol) VALUES (?, ?)
             ON CONFLICT(agent_id, symbol) DO NOTHING`,
            [agentId, symbol]
        );

        const row = await this.db.get(
            `SELECT * FROM agent_symbol_stats WHERE agent_id=? AND symbol=?`,
            [agentId, symbol]
        );

        const last5: number[] = JSON.parse(row.last_5_results_json || '[]');
        last5.unshift(correct ? 1 : 0);
        if (last5.length > 5) last5.pop();

        const newTotal = row.total_votes + 1;
        const newCorrect = row.correct_votes + (correct ? 1 : 0);
        const newAccuracy = Math.round((newCorrect / newTotal) * 100 * 10) / 10;

        await this.db.run(
            `UPDATE agent_symbol_stats SET
             total_votes=?, correct_votes=?, wrong_votes=wrong_votes+?,
             accuracy_pct=?, last_5_results_json=?, updated_at=datetime('now')
             WHERE agent_id=? AND symbol=?`,
            [newTotal, newCorrect, correct ? 0 : 1, newAccuracy, JSON.stringify(last5), agentId, symbol]
        );
    }

    /**
     * Lấy bảng xếp hạng agent cho một symbol — Lead Agent đọc để weight votes.
     */
    async getAgentLeaderboardForSymbol(symbol: string): Promise<any[]> {
        return await this.db.all(
            `SELECT agent_id, accuracy_pct, total_votes, correct_votes, last_5_results_json
             FROM agent_symbol_stats
             WHERE symbol=? AND total_votes >= 3
             ORDER BY accuracy_pct DESC`,
            [symbol]
        );
    }

    // ── Symbol Profiles ────────────────────────────────────────────────────────

    async ensureSymbolProfile(symbol: string): Promise<void> {
        await this.db.run(
            `INSERT INTO symbol_profiles (symbol, display_name) VALUES (?, ?)
             ON CONFLICT(symbol) DO NOTHING`,
            [symbol, symbol.replace('/', ' ')]
        );
    }

    /**
     * Lấy hồ sơ đặc tính coin — Evolution Agent đọc để context-aware post-mortem.
     */
    async getSymbolProfile(symbol: string): Promise<any> {
        return await this.db.get(`SELECT * FROM symbol_profiles WHERE symbol=?`, [symbol]);
    }

    /**
     * Cập nhật win/loss stats của symbol sau khi đóng lệnh.
     */
    private async updateSymbolProfileAfterTrade(symbol: string, pnlUsdt: number, isWin: boolean): Promise<void> {
        await this.ensureSymbolProfile(symbol);
        await this.db.run(
            `UPDATE symbol_profiles SET
             total_trades = total_trades + 1,
             total_wins = total_wins + ?,
             total_losses = total_losses + ?,
             total_pnl_usdt = total_pnl_usdt + ?,
             long_win_rate = CASE WHEN total_trades > 0 THEN ROUND(CAST(total_wins AS REAL) / total_trades * 100, 1) ELSE 50.0 END,
             last_trade_at = datetime('now'),
             updated_at = datetime('now')
             WHERE symbol=?`,
            [isWin ? 1 : 0, isWin ? 0 : 1, pnlUsdt, symbol]
        );
    }

    /**
     * Lấy tóm tắt stats của tất cả symbols đang active — Dashboard overview.
     */
    async getAllSymbolSummaries(): Promise<any[]> {
        return await this.db.all(
            `SELECT sp.symbol, sp.volatility_tier, sp.total_trades, sp.total_wins, sp.total_losses,
             sp.total_pnl_usdt, sp.long_win_rate, sp.last_trade_at,
             (SELECT COUNT(*) FROM post_mortems pm JOIN trade_records tr ON pm.trade_id=tr.id WHERE tr.symbol=sp.symbol) AS total_postmortems
             FROM symbol_profiles sp
             WHERE sp.total_trades > 0
             ORDER BY sp.total_trades DESC`
        );
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// MemoryRepositoryPg — PostgreSQL version using pgAdapter
// Maps old table names: post_mortems → trade_insights, trade_records → trades
// ═══════════════════════════════════════════════════════════════════════════

import { pgAdapter } from './pgAdapter';

const LEGACY_USER_ID = 'legacy-default-001';

export class MemoryRepositoryPg {
    async savePostMortem(data: PostMortemData): Promise<number> {
        const id = Date.now();
        await pgAdapter.run(
            `INSERT INTO trade_insights (id, user_id, trade_id, symbol, root_cause_tags, agents_wrong, agents_correct, raw_lesson, evolution_confidence, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
            [
                id, LEGACY_USER_ID, data.trade_id, data.symbol,
                JSON.stringify(data.root_cause_tags),
                JSON.stringify(data.agents_wrong),
                JSON.stringify(data.agents_correct),
                data.raw_lesson,
                data.evolution_confidence ?? null,
            ],
        );
        return id;
    }

    async getPostMortemsBySymbol(symbol: string, limit: number = 10): Promise<any[]> {
        return pgAdapter.all(
            `SELECT ti.*, t.side, t.entry_price, t.sl_price, t.pnl_usdt, t.pnl_pct, t.entry_context as market_context_json
             FROM trade_insights ti
             JOIN trades t ON ti.trade_id = t.id
             WHERE ti.symbol = $1 AND ti.user_id = $2
             ORDER BY ti.created_at DESC LIMIT $3`,
            [symbol, LEGACY_USER_ID, limit],
        );
    }

    async getPostMortemsByTag(tag: string, limit: number = 5): Promise<any[]> {
        return pgAdapter.all(
            `SELECT ti.symbol, ti.raw_lesson, ti.root_cause_tags, t.pnl_pct, ti.created_at
             FROM trade_insights ti
             JOIN trades t ON ti.trade_id = t.id
             WHERE ti.root_cause_tags LIKE $1 AND ti.user_id = $2
             ORDER BY ti.created_at DESC LIMIT $3`,
            [`%${tag}%`, LEGACY_USER_ID, limit],
        );
    }

    async upsertDistilledRule(data: DistilledRuleV2): Promise<number> {
        const existing = await pgAdapter.get(
            `SELECT id, source_count FROM distilled_rules WHERE rule_tag = $1 AND (symbol = $2 OR (symbol IS NULL AND $2 IS NULL))`,
            [data.rule_tag, data.symbol ?? null],
        );

        if (existing) {
            await pgAdapter.run(
                `UPDATE distilled_rules SET
                 source_count = source_count + 1,
                 lesson = $1,
                 updated_at = NOW()
                 WHERE rule_tag = $2 AND (symbol = $3 OR (symbol IS NULL AND $3 IS NULL))`,
                [data.lesson, data.rule_tag, data.symbol ?? null],
            );
            return existing.id;
        }

        const id = Date.now();
        await pgAdapter.run(
            `INSERT INTO distilled_rules (id, symbol, rule_tag, condition_desc, lesson, action, source_trade_ids, source_count, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 1, NOW(), NOW())`,
            [
                id, data.symbol ?? null, data.rule_tag, data.condition_desc, data.lesson, data.action,
                JSON.stringify(data.source_trade_ids ?? []),
            ],
        );
        return id;
    }

    async getActiveRulesForSymbol(symbol: string): Promise<any[]> {
        return pgAdapter.all(
            `SELECT dr.*,
             (SELECT COUNT(*) FROM distilled_rules WHERE rule_tag = dr.rule_tag) as source_count
             FROM distilled_rules dr
             WHERE dr.symbol = $1 OR dr.symbol IS NULL
             ORDER BY source_count DESC, dr.symbol DESC`,
            [symbol],
        );
    }

    async updateAgentSymbolStats(agentId: string, symbol: string, correct: boolean): Promise<void> {
        const existing = await pgAdapter.get(
            `SELECT * FROM agent_symbol_stats WHERE agent_id = $1 AND symbol = $2`,
            [agentId, symbol],
        );

        if (!existing) {
            await pgAdapter.run(
                `INSERT INTO agent_symbol_stats (agent_id, symbol, total_votes, correct_votes, wrong_votes, accuracy_pct, last_5_results_json, created_at, updated_at)
                 VALUES ($1, $2, 1, $3, $4, $5, $6, NOW(), NOW())`,
                [
                    agentId, symbol,
                    correct ? 1 : 0, correct ? 0 : 1,
                    correct ? 100 : 0,
                    JSON.stringify([correct ? 1 : 0]),
                ],
            );
        } else {
            const last5: number[] = JSON.parse(existing.last_5_results_json || '[]');
            last5.unshift(correct ? 1 : 0);
            if (last5.length > 5) last5.pop();

            const newTotal = existing.total_votes + 1;
            const newCorrect = existing.correct_votes + (correct ? 1 : 0);
            const newAccuracy = Math.round((newCorrect / newTotal) * 100 * 10) / 10;

            await pgAdapter.run(
                `UPDATE agent_symbol_stats SET
                 total_votes = $1, correct_votes = $2, wrong_votes = $3,
                 accuracy_pct = $4, last_5_results_json = $5, updated_at = NOW()
                 WHERE agent_id = $6 AND symbol = $7`,
                [newTotal, newCorrect, existing.wrong_votes + (correct ? 0 : 1), newAccuracy, JSON.stringify(last5), agentId, symbol],
            );
        }
    }

    async getAgentLeaderboardForSymbol(symbol: string): Promise<any[]> {
        return pgAdapter.all(
            `SELECT agent_id, accuracy_pct, total_votes, correct_votes, last_5_results_json
             FROM agent_symbol_stats
             WHERE symbol = $1 AND total_votes >= 3
             ORDER BY accuracy_pct DESC`,
            [symbol],
        );
    }

    async ensureSymbolProfile(symbol: string): Promise<void> {
        const existing = await pgAdapter.get(
            `SELECT id FROM symbol_profiles WHERE symbol = $1`,
            [symbol],
        );
        if (!existing) {
            await pgAdapter.run(
                `INSERT INTO symbol_profiles (symbol, display_name, created_at) VALUES ($1, $2, NOW())`,
                [symbol, symbol.replace('/', ' ')],
            );
        }
    }

    async getSymbolProfile(symbol: string): Promise<any> {
        return pgAdapter.get(
            `SELECT * FROM symbol_profiles WHERE symbol = $1`,
            [symbol],
        );
    }

    async getAllSymbolSummaries(): Promise<any[]> {
        return pgAdapter.all(
            `SELECT sp.symbol, sp.volatility_tier, sp.total_trades, sp.total_wins, sp.total_losses,
             sp.total_pnl_usdt, sp.long_win_rate, sp.last_trade_at,
             (SELECT COUNT(*) FROM trade_insights ti WHERE ti.symbol = sp.symbol) AS total_postmortems
             FROM symbol_profiles sp
             WHERE sp.total_trades > 0
             ORDER BY sp.total_trades DESC`,
        );
    }
}
