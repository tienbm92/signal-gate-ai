/**
 * Symbol Blacklist — Two-tier system for filtering bad symbols.
 *
 * Tier 1 — PERMANENT: Symbols that can NEVER be traded.
 *   (requires Binance agreement, delisted, regulatory issues)
 *
 * Tier 2 — PERFORMANCE: Temporarily banned due to poor recent performance.
 *   Auto-expires after 7 days. Re-evaluated weekly from trade data.
 *
 * Tier 3 — DYNAMIC: Auto-computed from symbol_profiles table.
 *   Blacklists symbols with win rate < 30% (configurable).
 *   Cached for 6 hours to avoid DB query spam.
 *
 * Used by:
 * - ScannerWorkerV3: filter symbols before scan
 * - EntryWorker: safety check before triggerEntry()
 */

import { logInfo, logError } from '../observation/logger';
import { getDb } from '../db/connection';
import { symbolProfiles } from '../db/schema';

// ─── Tier 1: Permanent Blacklist ──────────────────────────────────────────

/** Symbols that should NEVER be traded — not performance-based. */
export const PERMANENT_BLACKLIST: string[] = [
    'ZHIPUUSDT',   // Requires Binance risk agreement — cannot trade
];

// ─── Tier 2: Performance Blacklist (auto-expires) ─────────────────────────

export interface PerformanceBlacklistEntry {
    symbol: string;
    reason: string;
    bannedAt: string;    // ISO timestamp
    expiresAt: string;   // ISO timestamp (bannedAt + 7 days)
    loss7d?: number;     // Optional: 7-day PnL
}

/**
 * Performance-based temporary blacklist.
 * Auto-expires after 7 days. Review weekly.
 * Based on 2026-07-21 audit.
 */
export const PERFORMANCE_BLACKLIST: PerformanceBlacklistEntry[] = [
    { symbol: 'BUSDT',      reason: '0% WR, -$1.45 (7d)',         bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -1.45 },
    { symbol: 'TLMUSDT',    reason: '25% WR, -$1.34 (7d)',        bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -1.34 },
    { symbol: 'EVAAUSDT',   reason: '20% WR, -$1.25 (7d)',        bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -1.25 },
    { symbol: 'EDGEUSDT',   reason: '0% WR, -$0.89 (7d)',         bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -0.89 },
    { symbol: 'POWERUSDT',  reason: '0% WR, -$0.58 (7d)',         bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -0.58 },
    { symbol: 'ONDOUSDT',   reason: '5.9% WR, -$1.50',            bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -1.50 },
    { symbol: 'PUMPUSDT',   reason: '0% WR, -$0.78',              bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -0.78 },
    { symbol: 'HYPEUSDT',   reason: '95% SL rate, -$3.16 — SL=0 bug (22/07)', bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -3.16 },
    { symbol: 'NEARUSDT',   reason: '100% SL rate, -$1.46 — SL=0 bug (22/07)', bannedAt: '2026-07-22T00:00:00Z', expiresAt: '2026-07-29T00:00:00Z', loss7d: -1.46 },
    { symbol: 'WLDUSDT',    reason: '0% WR, SL=0 bug (22/07)',    bannedAt: '2026-07-22T12:00:00Z', expiresAt: '2026-07-29T12:00:00Z' },
    { symbol: 'WLFIUSDT',   reason: '0% WR, SL=0 bug (22/07)',    bannedAt: '2026-07-22T12:00:00Z', expiresAt: '2026-07-29T12:00:00Z' },
];

// ─── Legacy: Combined list for backward compat ────────────────────────────

/** @deprecated Use getActiveBlacklist() instead */
export const DEFAULT_BLACKLIST: string[] = [
    ...PERMANENT_BLACKLIST,
    ...PERFORMANCE_BLACKLIST.filter(e => new Date(e.expiresAt) > new Date()).map(e => e.symbol),
];

// ─── Cache Configuration ──────────────────────────────────────────────────

let cachedDynamicBlacklist: string[] | null = null;
let cacheTimestamp: number = 0;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

// ─── Utility: Get currently active blacklist ──────────────────────────────

/**
 * Get the currently active blacklist symbols.
 * Combines three tiers:
 * 1. Permanent blacklist (always active)
 * 2. Performance blacklist (non-expired entries only)
 * 3. Dynamic blacklist (auto-computed from symbol_profiles, cached 6h)
 *
 * Call this at runtime — auto-drops expired entries.
 * This is async because it may need to query the DB.
 */
export async function getActiveBlacklist(): Promise<string[]> {
    const now = new Date();
    
    // Tier 1 + Tier 2: Static blacklist
    const staticBlacklist = [
        ...PERMANENT_BLACKLIST,
        ...PERFORMANCE_BLACKLIST
            .filter(e => new Date(e.expiresAt) > now)
            .map(e => e.symbol),
    ];
    
    // Tier 3: Dynamic blacklist from symbol_profiles
    let dynamicBlacklist: string[] = [];
    
    if (cachedDynamicBlacklist && now.getTime() - cacheTimestamp < CACHE_TTL_MS) {
        // Use cache
        dynamicBlacklist = cachedDynamicBlacklist;
    } else {
        // Compute from DB
        try {
            const db = getDb();
            const profiles = await db.select().from(symbolProfiles);
            
            const summaries: SymbolProfileSummary[] = profiles.map(p => ({
                symbol: p.symbol,
                longWinRate: Number(p.longWinRate),
                shortWinRate: Number(p.shortWinRate),
                totalTrades: p.totalTrades,
                totalPnlUsdt: Number(p.totalPnlUsdt),
                lastTradeAt: p.lastTradeAt || new Date().toISOString(),
            }));
            
            const config: AutoBlacklistConfig = {
                minTrades: 5,        // Minimum 5 trades before considering
                maxWinRate: 0.30,    // Blacklist if win rate < 30%
                minLossUsdt: -1.0,   // Not used as hard filter currently
                lookbackDays: 30,    // Only consider trades in last 30 days
            };
            
            dynamicBlacklist = computeAutoBlacklist(summaries, config);
            
            // Cache result
            cachedDynamicBlacklist = dynamicBlacklist;
            cacheTimestamp = now.getTime();
            
            if (dynamicBlacklist.length > 0) {
                logInfo(`[SymbolBlacklist] Dynamic blacklist computed: ${dynamicBlacklist.length} symbols`);
            }
        } catch (error) {
            logError(`[SymbolBlacklist] Failed to compute dynamic blacklist:`, error);
            // Fallback to empty dynamic list, still use static
            dynamicBlacklist = [];
        }
    }
    
    // Merge and deduplicate
    return Array.from(new Set([...staticBlacklist, ...dynamicBlacklist]));
}

/**
 * Invalidate the dynamic blacklist cache.
 * Useful for testing or manual refresh.
 */
export function invalidateBlacklistCache(): void {
    cachedDynamicBlacklist = null;
    cacheTimestamp = 0;
    logInfo(`[SymbolBlacklist] Cache invalidated`);
}

// ─── Core Functions ───────────────────────────────────────────────────────

export interface FilterBlacklistResult {
    symbols: string[];
    filteredCount: number;
    filteredSymbols: string[];
}

/**
 * Filter out blacklisted symbols from a scan list.
 * Case-insensitive comparison. Uses currently active blacklist.
 */
export async function filterBlacklist(
    symbols: string[],
    blacklist?: string[],
): Promise<FilterBlacklistResult> {
    const active = blacklist ?? await getActiveBlacklist();
    if (!active || active.length === 0) {
        return { symbols, filteredCount: 0, filteredSymbols: [] };
    }

    const blacklistSet = new Set(active.map(s => s.toUpperCase()));
    const filtered: string[] = [];
    const removed: string[] = [];

    for (const symbol of symbols) {
        if (blacklistSet.has(symbol.toUpperCase())) {
            removed.push(symbol);
        } else {
            filtered.push(symbol);
        }
    }

    if (removed.length > 0) {
        logInfo(`[SymbolBlacklist] Filtered ${removed.length} symbols: ${removed.join(', ')}`);
    }

    return {
        symbols: filtered,
        filteredCount: removed.length,
        filteredSymbols: removed,
    };
}

/**
 * Check if a single symbol is in the blacklist.
 * Case-insensitive comparison.
 */
export async function isBlacklisted(symbol: string, blacklist?: string[]): Promise<boolean> {
    const active = blacklist ?? await getActiveBlacklist();
    if (!active || active.length === 0) {
        return false;
    }
    const symbolUpper = symbol.toUpperCase();
    return active.some(b => b.toUpperCase() === symbolUpper);
}

// ═══════════════════════════════════════════════════════════════
// Auto-Blacklist from symbol_profiles (2026-07-30 audit)
// ═══════════════════════════════════════════════════════════════

export interface SymbolProfileSummary {
    symbol: string;
    longWinRate: number;
    shortWinRate: number;
    totalTrades: number;
    totalPnlUsdt: number;
    lastTradeAt: string;
}

export interface AutoBlacklistConfig {
    minTrades: number;        // Minimum trades before considering blacklist
    maxWinRate: number;       // Win rate below this → blacklist (0.0-1.0)
    minLossUsdt: number;      // Not currently used as hard filter (reserved)
    lookbackDays: number;     // Max days since last trade to consider stale
}

/**
 * Compute auto-blacklist from symbol_profiles data.
 * Pure function — no DB access. Feed it profile rows.
 *
 * Rules:
 * - Worst of LONG/SHORT win rate below maxWinRate
 * - At least minTrades trades
 * - Last trade within lookbackDays
 */
export function computeAutoBlacklist(
    profiles: SymbolProfileSummary[],
    config: AutoBlacklistConfig,
): string[] {
    const cutoff = new Date(Date.now() - config.lookbackDays * 24 * 60 * 60 * 1000);
    const blacklist: string[] = [];

    for (const p of profiles) {
        // Skip symbols with insufficient data
        if (p.totalTrades < config.minTrades) continue;

        // Skip stale symbols (no recent activity)
        if (new Date(p.lastTradeAt) < cutoff) continue;

        // Use worst of LONG/SHORT win rate
        const worstWR = Math.min(p.longWinRate, p.shortWinRate);

        if (worstWR < config.maxWinRate) {
            blacklist.push(p.symbol);
        }
    }

    return blacklist;
}
