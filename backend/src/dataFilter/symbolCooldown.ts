/**
 * SymbolCooldownRegistry — theo dõi symbols bị reject/lose liên tiếp
 *
 * Flow:
 * - EntryWorker cancel prediction → recordCancel(symbol) → tăng cancel_streak, set cooldown_until
 * - Trade closed with loss → recordLoss(symbol, pnl) → tăng loss_streak, set cooldown_until
 * - ScannerWorker tạo prediction → isInCooldown(symbol) → nếu đang cooldown thì SKIP
 * - EntryWorker entry thành công → resetCooldown(symbol) → streak = 0
 *
 * Cooldown rules:
 *   Streak 1     → 30 phút
 *   Streak 2-3   → 2 giờ
 *   Streak >= 4  → 8 giờ
 *
 * KHÔNG áp dụng cooldown cho symbols đã entry thành công / hit TP / hit SL.
 *
 * P1-4 Enhancement (2026-05-15): Loss tracking + dynamic min_score boost per symbol
 * - recordLoss() tracks losing trades, separate from cancel streak
 * - get24hWinRate() calculates win rate from in-memory recent trades
 */

import { getScoreConfig } from '../config/scoreConfigLoader.js';
import { logInfo, logWarn, logError } from '../observation/logger';

export interface CooldownRecord {
    symbol: string;
    cancelStreak: number;
    lossStreak: number; // P1-4: Track consecutive losses
    cooldownUntil: Date | null;
    lastCancelled: Date | null;
}

/** P1-4: In-memory trade history for win rate calculation */
interface TradeRecord {
    symbol: string;
    isWin: boolean;
    pnl: number;
    closedAt: Date;
}

export interface CooldownStorage {
    get(symbol: string): Promise<CooldownRecord | null>;
    upsert(record: CooldownRecord): Promise<void>;
    getAll(): Promise<CooldownRecord[]>;
    cleanupExpired(): Promise<void>;
}

/**
 * In-memory cache + DB-backed cooldown registry.
 * Cache được rebuild từ DB khi init.
 */
import { CooldownRepository } from '../db/repositories/cooldownRepository';

export class SymbolCooldownRegistry {
    private cache: Map<string, CooldownRecord> = new Map();
    private recoveryFailCache: Map<string, number> = new Map(); // symbol → timestamp
    private cooldownRepo: CooldownRepository | null = null;
    
    constructor(cooldownRepo?: CooldownRepository) {
        if (cooldownRepo) {
            this.cooldownRepo = cooldownRepo;
        }
    }

    /**
     * Check if symbol is recovery banned (DB-backed with in-memory cache)
     */
    async isRecoveryBanned(symbol: string): Promise<boolean> {
        // Check in-memory cache first
        const cached = this.recoveryFailCache.get(symbol);
        if (cached) {
            const elapsed = Date.now() - cached;
            if (elapsed < 4 * 60 * 60 * 1000) {
                return true;
            }
            // Cache expired
            this.recoveryFailCache.delete(symbol);
        }
        
        // Check DB if available
        if (this.cooldownRepo) {
            const isBanned = await this.cooldownRepo.isRecoveryBanned(
                'system', // TODO: Pass userId from context
                'binance', // TODO: Pass exchange from context
                symbol
            );
            if (isBanned) {
                // Update in-memory cache
                this.recoveryFailCache.set(symbol, Date.now());
                return true;
            }
        }
        
        return false;
    }

    /**
     * Record recovery failure (write-through to DB)
     */
    async recordRecoveryFail(symbol: string): Promise<void> {
        // Update in-memory cache
        this.recoveryFailCache.set(symbol, Date.now());
        
        // Persist to DB
        if (this.cooldownRepo) {
            try {
                await this.cooldownRepo.persistRecoveryFail(
                    'system', // TODO: Pass userId from context
                    'binance', // TODO: Pass exchange from context
                    symbol,
                    4 // 4 hours
                );
                logInfo(`[Cooldown] Persisted recovery fail for ${symbol} to DB`);
            } catch (err) {
                logError(`[Cooldown] Failed to persist recovery fail for ${symbol}:`, err);
            }
        }
    }
    private storage: CooldownStorage | null = null;
    private initialized = false;

    // P1-4: In-memory trade history for win rate tracking (last 24h)
    private tradeHistory: TradeRecord[] = [];
    private static readonly TRADE_HISTORY_TTL_MS = 24 * 60 * 60 * 1000; // 24h

    // Cooldown durations theo streak (exponential backoff — 2026-07-30 audit)
    private static readonly COOLDOWN_MS = {
        STREAK_1: 30 * 60 * 1000,          // 30 phút
        STREAK_2: 2 * 60 * 60 * 1000,      // 2 giờ
        STREAK_3: 4 * 60 * 60 * 1000,      // 4 giờ (NEW)
        STREAK_4: 8 * 60 * 60 * 1000,      // 8 giờ
        STREAK_5_6: 24 * 60 * 60 * 1000,   // 24 giờ (NEW)
        STREAK_7_PLUS: 72 * 60 * 60 * 1000, // 72 giờ (NEW — hard blacklist tier)
    };

    /** Recovery trade cooldown: 4h after RECOVERY_EMERGENCY_PNL */
    private static readonly RECOVERY_COOLDOWN_MS = 4 * 60 * 60 * 1000;

    /** In-memory map: symbol → recovery fail timestamp */
    private recoveryFails: Map<string, number> = new Map();

    /**
     * Khởi tạo — load từ DB vào cache.
     */
    async init(storage: CooldownStorage): Promise<void> {
        this.storage = storage;
        try {
            const records = await storage.getAll();
            for (const r of records) {
                this.cache.set(r.symbol, r);
            }
            this.initialized = true;
            logInfo(`[SymbolCooldown] Initialized with ${this.cache.size} records from DB`);
        } catch (err) {
            logWarn('[SymbolCooldown] Failed to load from DB, using empty cache', err);
            this.initialized = true; // Vẫn mark init để system chạy được
        }
    }

    /**
     * Reload all cooldowns from DB into cache.
     * Called periodically to sync with external cooldown inserts (e.g., cronjob).
     */
    async reload(): Promise<void> {
        if (!this.storage) return;
        try {
            const records = await this.storage.getAll();
            // Merge: overwrite cache with DB state, keep in-memory entries not yet persisted
            for (const r of records) {
                const existing = this.cache.get(r.symbol);
                // Always update if DB has newer cooldownUntil, or if symbol not in cache
                if (!existing || (r.cooldownUntil && (!existing.cooldownUntil || new Date(r.cooldownUntil) > new Date(existing.cooldownUntil)))) {
                    this.cache.set(r.symbol, r);
                }
            }
            logInfo(`[SymbolCooldown] Reloaded: ${this.cache.size} records in cache`);
        } catch (err) {
            logWarn('[SymbolCooldown] Failed to reload from DB', err);
        }
    }

    /**
     * Check xem symbol có đang trong cooldown không.
     */
    isInCooldown(symbol: string): boolean {
        const record = this.cache.get(symbol);
        if (!record) return false;
        if (!record.cooldownUntil) return false;

        if (new Date() < record.cooldownUntil) {
            return true;
        }

        // Hết cooldown → clear
        this.cache.delete(symbol);
        this.storage?.upsert({
            symbol,
            cancelStreak: 0,
            lossStreak: 0,
            cooldownUntil: null,
            lastCancelled: record.lastCancelled,
        }).catch(() => {});

        return false;
    }

    /**
     * Ghi nhận prediction bị cancel — tăng streak, set cooldown_until.
     */
    async recordCancel(symbol: string, _predictionId?: string): Promise<void> {
        const existing = this.cache.get(symbol);
        const now = new Date();

        let streak = (existing?.cancelStreak ?? 0) + 1;
        let cooldownUntil: Date;

        if (streak === 1) {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_1);
        } else if (streak === 2) {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_2);
        } else if (streak === 3) {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_3);
        } else if (streak === 4) {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_4);
        } else if (streak <= 6) {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_5_6);
        } else {
            cooldownUntil = new Date(now.getTime() + SymbolCooldownRegistry.COOLDOWN_MS.STREAK_7_PLUS);
        }

        const record: CooldownRecord = {
            symbol,
            cancelStreak: streak,
            lossStreak: existing?.lossStreak ?? 0,
            cooldownUntil,
            lastCancelled: now,
        };

        this.cache.set(symbol, record);

        if (this.storage) {
            try {
                await this.storage.upsert(record);
            } catch (err) {
                logWarn(`[SymbolCooldown] Failed to persist cancel for ${symbol}`, err);
            }
        }

        logInfo(`[SymbolCooldown] ${symbol}: cancel streak=${streak}, cooldown until ${cooldownUntil.toISOString()} (${this.formatDuration(cooldownUntil.getTime() - now.getTime())})`);
    }

    /**
     * Reset cooldown — entry thành công, streak = 0.
     */
    async resetCooldown(symbol: string): Promise<void> {
        this.cache.delete(symbol);

        if (this.storage) {
            try {
                await this.storage.upsert({
                    symbol,
                    cancelStreak: 0,
                    lossStreak: 0,
                    cooldownUntil: null,
                    lastCancelled: null,
                });
            } catch (err) {
                logWarn(`[SymbolCooldown] Failed to reset cooldown for ${symbol}`, err);
            }
        }

        logInfo(`[SymbolCooldown] ${symbol}: cooldown reset (entry successful)`);
    }

    // ═══════════════════════════════════════════════════════════════
    // P1-4: Loss tracking + win rate calculation
    // ═══════════════════════════════════════════════════════════════

    /**
     * Record a losing trade — tracks loss streak separately from cancel streak.
     * If lossStreak >= 3 within 2h → trigger cooldown.
     */
    async recordLoss(symbol: string, pnlUsdt: number): Promise<void> {
        const now = new Date();

        // Record in trade history
        this.tradeHistory.push({ symbol, isWin: pnlUsdt > 0, pnl: pnlUsdt, closedAt: now });
        this._cleanupTradeHistory();

        if (pnlUsdt > 0) {
            // Win → reset loss streak
            const existing = this.cache.get(symbol);
            if (existing?.lossStreak && existing.lossStreak > 0) {
                const updated = { ...existing, lossStreak: 0 };
                this.cache.set(symbol, updated);
                logInfo(`[SymbolCooldown] ${symbol}: win (pnl=${pnlUsdt.toFixed(2)}) → loss streak reset`);
            }
            return;
        }

        // Loss → increment loss streak
        const existing = this.cache.get(symbol);
        const lossStreak = (existing?.lossStreak ?? 0) + 1;

        // Check if 3+ losses within 2h
        const recentLosses = this.tradeHistory.filter(
            t => t.symbol === symbol && !t.isWin && (now.getTime() - t.closedAt.getTime()) < 2 * 60 * 60 * 1000
        );

        let cooldownUntil: Date | null = null;
        if (recentLosses.length >= 3) {
            cooldownUntil = new Date(now.getTime() + 2 * 60 * 60 * 1000); // 2h cooldown
            logInfo(`[SymbolCooldown] ${symbol}: ${recentLosses.length} losses in 2h → cooldown until ${cooldownUntil.toISOString()}`);
        }

        const record: CooldownRecord = {
            symbol,
            cancelStreak: existing?.cancelStreak ?? 0,
            lossStreak,
            cooldownUntil,
            lastCancelled: existing?.lastCancelled ?? null,
        };
        this.cache.set(symbol, record);

        if (this.storage && cooldownUntil) {
            try { await this.storage.upsert(record); } catch {}
        }

        logInfo(`[SymbolCooldown] ${symbol}: loss (pnl=${pnlUsdt.toFixed(2)}), lossStreak=${lossStreak}`);
    }

    /**
     * Calculate 24h win rate for a symbol (from in-memory trade history).
     * Returns { winRate, totalTrades } — if < 3 trades, winRate = 0 (insufficient data).
     */
    get24hWinRate(symbol: string): { winRate: number; totalTrades: number } {
        const now = new Date();
        const cutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        const symbolTrades = this.tradeHistory.filter(t => t.symbol === symbol && t.closedAt >= cutoff);

        if (symbolTrades.length < 3) {
            return { winRate: 0, totalTrades: symbolTrades.length };
        }

        const wins = symbolTrades.filter(t => t.isWin).length;
        return { winRate: wins / symbolTrades.length, totalTrades: symbolTrades.length };
    }

    /**
     * Get min_score adjustment for a symbol.
     * Config loaded from unified score-config.json.
     * Winrate < maxWinRate (with >= minTrades) → +scoreBoost min_score boost.
     */
    getMinScoreAdjustment(symbol: string): number {
        const scoreCfg = getScoreConfig();
        const cfg = scoreCfg.dynamicAdjustments.symbolCooldown.lossStreakBoost;
        const { winRate, totalTrades } = this.get24hWinRate(symbol);
        if (totalTrades >= cfg.minTrades && winRate < cfg.maxWinRate) {
            return cfg.scoreBoost;
        }
        return 0;
    }

    /** Cleanup old trade history entries (> 24h) */
    private _cleanupTradeHistory(): void {
        const cutoff = Date.now() - SymbolCooldownRegistry.TRADE_HISTORY_TTL_MS;
        // Only cleanup periodically — don't scan on every push
        if (this.tradeHistory.length > 200 && this.tradeHistory[0]?.closedAt.getTime() < cutoff) {
            this.tradeHistory = this.tradeHistory.filter(t => t.closedAt.getTime() >= cutoff);
        }
    }

    /**
     * Lấy record cooldown của symbol.
     */
    getRecord(symbol: string): CooldownRecord | null {
        return this.cache.get(symbol) ?? null;
    }

    /**
     * Cleanup các cooldown đã hết hạn.
     */
    async cleanupExpired(): Promise<void> {
        if (!this.storage) return;

        let cleaned = 0;
        for (const [symbol, record] of this.cache.entries()) {
            if (record.cooldownUntil && new Date() >= record.cooldownUntil) {
                this.cache.delete(symbol);
                cleaned++;
            }
        }

        if (cleaned > 0) {
            try {
                await this.storage.cleanupExpired();
            } catch (err) {
                logWarn('[SymbolCooldown] Failed to cleanup expired cooldowns', err);
            }
            logInfo(`[SymbolCooldown] Cleaned up ${cleaned} expired cooldowns`);
        }
    }

    /**
     * Thống kê cooldown hiện tại.
     */
    getStats(): { total: number; active: number; byStreak: Record<number, number> } {
        let active = 0;
        const byStreak: Record<number, number> = {};

        for (const record of this.cache.values()) {
            const isExpired = record.cooldownUntil && new Date() >= record.cooldownUntil;
            if (!isExpired) active++;
            byStreak[record.cancelStreak] = (byStreak[record.cancelStreak] || 0) + 1;
        }

        return {
            total: this.cache.size,
            active,
            byStreak,
        };
    }

    private formatDuration(ms: number): string {
        if (ms < 60_000) return `${Math.round(ms / 1000)}s`;
        if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`;
        return `${Math.round(ms / 3_600_000)}h`;
    }
}

// Singleton instance
export const symbolCooldownRegistry = new SymbolCooldownRegistry();
