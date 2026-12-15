/**
 * TradeHistorySyncV3 — Sync closed trade history from Exchange → DB
 *
 * Spec: docs/architecture/workflows/trade-history-sync.md
 * Pattern: Follows reconcileWorkerV3 structure — repo injection, logging, Discord alerts.
 *
 * Scope: Sync trades from exchange, reconstruct closed positions, dedup, insert,
 * then aggregate + purge synced data immediately.
 */

import type { PositionRepository } from '../db/repositories/positionRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { ExchangeAdapter, TradeInfo } from '../adapters/types';
import type { DiscordWebhook } from '../observation/discordWebhook';
import { logInfo, logWarn, logError } from '../observation/logger';
import * as fs from 'fs';
import * as path from 'path';

// ─── Constants ───────────────────────────────────────────────────────────────

// Binance fetchMyTrades only returns ~6 months of history.
// Use dynamic start date — limit to 7 days to avoid slow startup.
const SYNC_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SYNC_START_DATE = Date.now() - SYNC_WINDOW_MS;
const CURSOR_FILE = path.join(process.cwd(), 'data', '.trade_sync_cursor.json');
const DEDUP_PRICE_TOLERANCE = 0.001; // ±0.1%
const DEDUP_TIME_WINDOW_MS = 5 * 60 * 1000; // ±5 minutes

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TradeHistorySyncSummary {
    usersSynced: number;
    exchangesSynced: number;
    fetchedFromExchange: number;
    inserted: number;
    skipped: number;
    syntheticPositionsCreated: number;
    errors: number;
}

interface UserExchangePair {
    userId: string;
    exchange: string;
    adapter: ExchangeAdapter;
    leverage: number;
}

interface ReconstructedTrade {
    id: string;
    userId: string;
    exchange: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    avgEntryPrice: number;
    avgExitPrice: number;
    totalEntryQty: number;
    totalExitQty: number;
    leverage: number;
    rawPnlPct: number;
    pnlPct: number;
    pnlUsdt: number;
    durationMinutes: number;
    openedAt: number;
    closedAt: number;
    totalEntryFee: number;
    totalExitFee: number;
    entryTradeIds: string[];
    exitTradeIds: string[];
}

// ─── Cursor helpers ──────────────────────────────────────────────────────────

function readCursorFile(): Record<string, { lastTimestamp: number; updatedAt: string }> {
    try {
        if (!fs.existsSync(CURSOR_FILE)) return {};
        const raw = fs.readFileSync(CURSOR_FILE, 'utf-8');
        return JSON.parse(raw);
    } catch {
        return {};
    }
}

function writeCursorFile(data: Record<string, { lastTimestamp: number; updatedAt: string }>): void {
    const dir = path.dirname(CURSOR_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(CURSOR_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

// ─── Main class ──────────────────────────────────────────────────────────────

export class TradeHistorySyncV3 {
    private tradeRepo: TradeRepository;
    private positionRepo: PositionRepository;
    private defaultAdapter: ExchangeAdapter;
    private defaultUserId: string;
    private discord?: DiscordWebhook;

    constructor(
        repos: { trade: TradeRepository; position: PositionRepository },
        defaultAdapter: ExchangeAdapter,
        defaultUserId: string,
        discord?: DiscordWebhook,
    ) {
        this.tradeRepo = repos.trade;
        this.positionRepo = repos.position;
        this.defaultAdapter = defaultAdapter;
        this.defaultUserId = defaultUserId;
        this.discord = discord;
    }

    /**
     * Startup sync — fetch all trades from 7 days ago to now.
     * Called once during bootstrap, after startupReconcile.
     */
    async startupSync(): Promise<TradeHistorySyncSummary> {
        logInfo('[TradeHistorySyncV3] Starting startup sync (full history from 7 days ago)...');
        return this.runSync(true);
    }

    /**
     * Periodic sync cycle — fetch trades since last cursor.
     * Called every 30 minutes via WorkerScheduler.
     */
    async runCycle(): Promise<TradeHistorySyncSummary> {
        logInfo('[TradeHistorySyncV3] Starting periodic sync cycle...');
        return this.runSync(false);
    }

    /**
     * Core sync logic — shared between startup and periodic.
     */
    private async runSync(isStartup: boolean): Promise<TradeHistorySyncSummary> {
        const summary: TradeHistorySyncSummary = {
            usersSynced: 0,
            exchangesSynced: 0,
            fetchedFromExchange: 0,
            inserted: 0,
            skipped: 0,
            syntheticPositionsCreated: 0,
            errors: 0,
        };

        try {
            // Discover user-exchange pairs
            const pairs = await this.discoverUserExchangePairs();
            logInfo(`[TradeHistorySyncV3] Discovered ${pairs.length} user-exchange pair(s)`);

            if (pairs.length === 0) {
                logWarn('[TradeHistorySyncV3] No enabled user-exchange pairs — skipping sync');
                return summary;
            }

            // Sync each pair (sequential to avoid rate limits)
            const seenUsers = new Set<string>();
            const seenExchanges = new Set<string>();

            for (const pair of pairs) {
                try {
                    const result = await this.fetchAndSyncOnePair(pair, isStartup);
                    summary.fetchedFromExchange += result.fetched;
                    summary.inserted += result.inserted;
                    summary.skipped += result.skipped;
                    summary.syntheticPositionsCreated += result.syntheticPositions;
                    seenUsers.add(pair.userId);
                    seenExchanges.add(pair.exchange);
                } catch (err) {
                    summary.errors++;
                    const msg = err instanceof Error ? err.message : String(err);
                    logError(`[TradeHistorySyncV3] Failed: ${pair.userId}@${pair.exchange} — ${msg}`);
                }
            }

            summary.usersSynced = seenUsers.size;
            summary.exchangesSynced = seenExchanges.size;

            // Summary log
            logInfo(
                `[TradeHistorySyncV3] Sync complete: ` +
                `${summary.usersSynced} user(s), ${summary.exchangesSynced} exchange(s), ` +
                `${summary.fetchedFromExchange} fetched, ${summary.inserted} inserted, ` +
                `${summary.skipped} skipped, ${summary.syntheticPositionsCreated} synthetic positions, ` +
                `${summary.errors} error(s)`,
            );

            // Discord alert if trades were synced
            if (summary.inserted > 0) {
                await this.notifySyncResult(summary);
            }

            return summary;
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            logError('[TradeHistorySyncV3] Sync failed', err);
            summary.errors++;
            return summary;
        }
    }

    /**
     * Discover active user-exchange pairs.
     * Falls back to default adapter + user if no user_exchanges table/data.
     */
    private async discoverUserExchangePairs(): Promise<UserExchangePair[]> {
        // For now: use default adapter + user (single-user mode)
        // TODO: Query user_exchanges table when multi-tenant is implemented
        return [
            {
                userId: this.defaultUserId,
                exchange: 'binance',
                adapter: this.defaultAdapter,
                leverage: 5, // default leverage, can be overridden per-user later
            },
        ];
    }

    /**
     * Sync trades for one user-exchange pair.
     */
    private async fetchAndSyncOnePair(
        pair: UserExchangePair,
        isStartup: boolean,
    ): Promise<{ fetched: number; inserted: number; skipped: number; syntheticPositions: number }> {
        const cursorKey = `${pair.userId}_${pair.exchange}`;
        const cursors = readCursorFile();
        const cursorEntry = cursors[cursorKey];

        // Determine since timestamp
        let since: number;
        if (cursorEntry) {
            since = cursorEntry.lastTimestamp;
        } else if (isStartup) {
            // First run — sync from 7 days ago
            since = SYNC_START_DATE;
            logInfo(`[TradeHistorySyncV3] ${cursorKey}: First run, syncing from 7 days ago (${new Date(since).toISOString()})`);
        } else {
            since = SYNC_START_DATE;
        }

        // Get USDT futures symbols
        let symbols: string[] = [];
        try {
            const markets = (pair.adapter as any).exchange?.markets;
            if (markets) {
                symbols = Object.keys(markets).filter(
                    (s: string) =>
                        s.includes('USDT') &&
                        markets[s]?.active === true &&
                        (markets[s]?.swap === true || markets[s]?.future === true),
                );
            }
        } catch {
            // Fallback: common symbols
            symbols = ['BTC/USDT:USDT', 'ETH/USDT:USDT', 'SOL/USDT:USDT'];
        }

        if (symbols.length === 0) {
            logWarn(`[TradeHistorySyncV3] ${cursorKey}: No USDT futures symbols found`);
            return { fetched: 0, inserted: 0, skipped: 0, syntheticPositions: 0 };
        }

        logInfo(`[TradeHistorySyncV3] ${cursorKey}: Fetching trades for ${symbols.length} symbols (since=${new Date(since).toISOString()})`);

        // Fetch trades per symbol
        const allTrades: TradeInfo[] = [];
        const batchSize = 5;

        for (let i = 0; i < symbols.length; i += batchSize) {
            const batch = symbols.slice(i, i + batchSize);
            const results = await Promise.allSettled(
                batch.map(async (symbol) => {
                    try {
                        return await pair.adapter.fetchMyTrades!(symbol, since, 1000);
                    } catch (err) {
                        logWarn(`[TradeHistorySyncV3] ${cursorKey}: Failed to fetch ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
                        return [];
                    }
                }),
            );

            for (const result of results) {
                if (result.status === 'fulfilled') {
                    allTrades.push(...result.value);
                }
            }
        }

        // Filter out trades before sync start date
        const filteredTrades = allTrades.filter((t) => t.timestamp >= SYNC_START_DATE);
        logInfo(`[TradeHistorySyncV3] ${cursorKey}: Fetched ${allTrades.length} trades, ${filteredTrades.length} after date filter`);

        if (filteredTrades.length === 0) {
            // CRITICAL: Do NOT advance cursor when 0 trades fetched.
            // If we advance cursor with 0 data, we lose the window forever.
            // Next cycle will retry from the same `since` timestamp.
            logWarn(`[TradeHistorySyncV3] ${cursorKey}: 0 trades fetched — cursor NOT advanced, next cycle will retry`);
            return { fetched: allTrades.length, inserted: 0, skipped: 0, syntheticPositions: 0 };
        }

        // Reconstruct closed positions from individual fills
        const reconstructed = this.reconstructPositions(filteredTrades, pair, since);
        logInfo(`[TradeHistorySyncV3] ${cursorKey}: Reconstructed ${reconstructed.length} closed position(s)`);

        // Dedup + insert
        let inserted = 0;
        let skipped = 0;
        let syntheticPositions = 0;

        for (const trade of reconstructed) {
            const exists = await this.dedupCheck(trade);
            if (exists) {
                skipped++;
                continue;
            }

            // Check if matching position exists (bot-managed position)
            let positionId = trade.entryTradeIds[0]; // fallback
            const matchingPosition = await this.findMatchingPosition(trade);

            if (matchingPosition) {
                positionId = matchingPosition.id;

                // FIX: If a bot-managed trade already exists for this position_id → skip
                // Prevents duplicate trades from TradeHistorySync when EntryWorker already logged the trade
                const existingTrades = await this.tradeRepo.findByPositionId(positionId);
                if (existingTrades && existingTrades.length > 0) {
                    const existingTrade = existingTrades[0];
                    logInfo(
                        `[TradeHistorySyncV3] ${trade.symbol}: Bot-managed trade already exists for position_id=${positionId} ` +
                        `(exit_reason=${existingTrade.exitReason}) — skipping EXTERNAL duplicate`,
                    );
                    skipped++;
                    continue;
                }
            } else {
                // Create synthetic position
                positionId = await this.createSyntheticPosition(trade);
                syntheticPositions++;
            }

            // BUG FIX #2: Check if this trade was already recorded by the bot
            // When bot manages exit, trade record exists on original position_id.
            // TradeHistorySync creates synthetic position (new id) → must dedup by symbol/side/time
            // to avoid creating duplicate EXTERNAL trades
            const proximate = await this.tradeRepo.findProximate(
                trade.userId,
                trade.symbol,
                trade.side,
                trade.avgEntryPrice,
                new Date(trade.closedAt).toISOString(),
            );
            if (proximate) {
                // Check if the proximate trade already has a bot-managed exit reason
                const existingTrade = await this.tradeRepo.findById(proximate.id);
                if (existingTrade && existingTrade.exitReason && existingTrade.exitReason !== 'EXTERNAL') {
                    logInfo(`[TradeHistorySyncV3] ${trade.symbol}: Bot-managed exit already recorded (exit_reason=${existingTrade.exitReason}) — skipping EXTERNAL duplicate`);
                    skipped++;
                    continue;
                }
            }

            // Insert trade (EXTERNAL — not bot-managed)
            await this.tradeRepo.create({
                id: trade.id,
                userId: trade.userId,
                exchange: pair.exchange,
                positionId,
                predictionId: null, // External trade — no associated prediction
                symbol: trade.symbol,
                side: trade.side,
                entryPrice: String(trade.avgEntryPrice),
                exitPrice: String(trade.avgExitPrice),
                slPrice: '0',
                size: String(trade.totalEntryQty),
                closedSize: String(trade.totalExitQty),
                leverage: String(trade.leverage),
                pnlUsdt: String(trade.pnlUsdt),
                pnlPct: String(trade.pnlPct),
                rawPnlPct: String(trade.rawPnlPct),
                netPnlUsdt: String(trade.pnlUsdt),
                exitReason: 'EXTERNAL',
                durationMinutes: trade.durationMinutes,
                peakPnlPct: String(Math.max(0, trade.pnlPct)),
                maxDrawdownPct: '0',
                closedAt: new Date(trade.closedAt).toISOString(),
                entryFeeUsdt: String(trade.totalEntryFee),
                exitFeeUsdt: String(trade.totalExitFee),
                totalFundingUsdt: '0',
                totalFeesUsdt: String(trade.totalEntryFee + trade.totalExitFee),
            });

            inserted++;
        }

        // Update cursor — only reached when filteredTrades.length > 0
        // (0-trade case returns early above without advancing cursor)
        const maxTimestamp = filteredTrades.length > 0
            ? Math.max(...filteredTrades.map((t) => t.timestamp))
            : since;
        const updatedCursors = readCursorFile();
        updatedCursors[cursorKey] = {
            lastTimestamp: maxTimestamp + 1,
            updatedAt: new Date().toISOString(),
        };
        writeCursorFile(updatedCursors);

        return { fetched: allTrades.length, inserted, skipped, syntheticPositions };
    }

    /**
     * Reconstruct closed positions from individual fills.
     * Groups BUY/SELL pairs into round-trip trades.
     */
    private reconstructPositions(
        trades: TradeInfo[],
        pair: UserExchangePair,
        since: number,
    ): ReconstructedTrade[] {
        // Group by symbol
        const bySymbol = new Map<string, TradeInfo[]>();
        for (const trade of trades) {
            if (!bySymbol.has(trade.symbol)) {
                bySymbol.set(trade.symbol, []);
            }
            bySymbol.get(trade.symbol)!.push(trade);
        }

        const reconstructed: ReconstructedTrade[] = [];

        for (const [symbol, symbolTrades] of bySymbol) {
            // Sort by timestamp
            symbolTrades.sort((a, b) => a.timestamp - b.timestamp);

            let entryTrades: TradeInfo[] = [];
            let isLong: boolean | null = null;

            for (const trade of symbolTrades) {
                if (entryTrades.length === 0) {
                    // Start new entry group
                    isLong = trade.side === 'BUY';
                    entryTrades = [trade];
                } else if (trade.side === (isLong ? 'BUY' : 'SELL')) {
                    // Same direction — add to entry (DCA)
                    entryTrades.push(trade);
                } else {
                    // Opposite direction — exit, complete round trip
                    const exitTrades = [trade];
                    const result = this.buildRoundTrip(entryTrades, exitTrades, isLong!, pair, symbol);
                    if (result) reconstructed.push(result);
                    entryTrades = [];
                    isLong = null;
                }
            }
        }

        return reconstructed;
    }

    /**
     * Build a round-trip trade from entry and exit fills.
     */
    private buildRoundTrip(
        entryTrades: TradeInfo[],
        exitTrades: TradeInfo[],
        isLong: boolean,
        pair: UserExchangePair,
        symbol: string,
    ): ReconstructedTrade | null {
        if (entryTrades.length === 0 || exitTrades.length === 0) return null;

        // Weighted average prices
        const totalEntryQty = entryTrades.reduce((sum, t) => sum + t.quantity, 0);
        const totalExitQty = exitTrades.reduce((sum, t) => sum + t.quantity, 0);
        const avgEntryPrice = entryTrades.reduce((sum, t) => sum + t.price * t.quantity, 0) / totalEntryQty;
        const avgExitPrice = exitTrades.reduce((sum, t) => sum + t.price * t.quantity, 0) / totalExitQty;
        const totalEntryFee = entryTrades.reduce((sum, t) => sum + t.fee, 0);
        const totalExitFee = exitTrades.reduce((sum, t) => sum + t.fee, 0);

        // PnL calculation
        const rawPnlPct = isLong
            ? ((avgExitPrice - avgEntryPrice) / avgEntryPrice) * 100
            : ((avgEntryPrice - avgExitPrice) / avgEntryPrice) * 100;

        const leverage = pair.leverage;
        const pnlPct = rawPnlPct * leverage;
        const pnlUsdt = (totalEntryQty * avgEntryPrice) * (rawPnlPct / 100); // FIX: use rawPnlPct

        // Duration
        const openedAt = entryTrades[0].timestamp;
        const closedAt = exitTrades[0].timestamp;
        const durationMinutes = Math.round((closedAt - openedAt) / 60000);

        // Trade ID for dedup
        const firstEntryOrderId = entryTrades[0].orderId || entryTrades[0].tradeId;
        const id = `sync-${firstEntryOrderId}-${closedAt}`;

        // Normalize symbol: remove CCXT format (e.g., "BTC/USDT:USDT" → "BTCUSDT")
        const normalizedSymbol = symbol.replace('/', '').replace(':USDT', '');

        const side: 'LONG' | 'SHORT' = isLong ? 'LONG' : 'SHORT';

        return {
            id,
            userId: pair.userId,
            exchange: pair.exchange,
            symbol: normalizedSymbol,
            side,
            avgEntryPrice,
            avgExitPrice,
            totalEntryQty,
            totalExitQty,
            leverage,
            rawPnlPct,
            pnlPct,
            pnlUsdt,
            durationMinutes,
            openedAt,
            closedAt,
            totalEntryFee,
            totalExitFee,
            entryTradeIds: entryTrades.map((t) => t.tradeId),
            exitTradeIds: exitTrades.map((t) => t.tradeId),
        };
    }

    /**
     * Check if a trade already exists in DB (exact ID + proximity match).
     */
    private async dedupCheck(trade: ReconstructedTrade): Promise<boolean> {
        // Exact ID match
        const exact = await this.tradeRepo.findById(trade.id);
        if (exact) return true;

        // Proximity match (±5 min, ±0.1% price)
        const proximate = await this.tradeRepo.findProximate(
            trade.userId,
            trade.symbol,
            trade.side,
            trade.avgEntryPrice,
            new Date(trade.closedAt).toISOString(),
        );
        if (proximate) return true;

        return false;
    }

    /**
     * Find a matching open/existing position for this trade.
     */
    private async findMatchingPosition(trade: ReconstructedTrade): Promise<{ id: string } | null> {
        // Check all positions for this user+symbol — include CLOSED positions
        // FIX: Previously only matched OPEN positions (stateMatch filter), which caused
        // TradeHistorySync to create syn-default duplicates for trades where the bot-managed
        // position was already closed (e.g., FIDAUSDT closed → new syn-default created).
        const allPositions = await this.positionRepo.findAllByUserId(trade.userId);
        const match = allPositions.find((p: any) => {
            const symbolMatch = this.symbolsMatch(p.symbol, trade.symbol);
            const sideMatch = p.side === trade.side;
            if (!symbolMatch || !sideMatch) return false;

            // Check if the position entry price matches
            const posEntryPrice = parseFloat(String(p.entryPrice));
            const priceDiff = Math.abs(posEntryPrice - trade.avgEntryPrice) / trade.avgEntryPrice;
            return priceDiff < 0.01; // ±1% tolerance
        });

        return match ? { id: match.id } : null;
    }

    /**
     * Create a synthetic position for an external trade with no matching position.
     */
    private async createSyntheticPosition(trade: ReconstructedTrade): Promise<string> {
        const id = `syn-${trade.userId}-${trade.symbol}-${trade.side}-${trade.closedAt}`;

        // Use insertRecoveredPosition to satisfy FK constraint (creates dummy prediction first)
        await this.positionRepo.insertRecoveredPosition({
            id,
            userId: trade.userId,
            exchange: trade.exchange,
            symbol: trade.symbol,
            side: trade.side,
            size: String(trade.totalEntryQty),
            entryPrice: String(trade.avgEntryPrice),
            leverage: String(trade.leverage),
        });

        // Immediately set to CLOSED since this is a synced historical trade
        await this.positionRepo.updateState(id, 'CLOSED', {
            peakPrice: String(trade.avgEntryPrice),
            unrealizedPnlPct: String(trade.pnlPct),
            peakPnlPct: String(Math.max(0, trade.pnlPct)),
            drawdownFromPeak: '0',
            breakevenSet: false,
            timeInPositionMin: trade.durationMinutes,
        });

        return id;
    }

    /** Symbol comparison — handles different formats */
    private symbolsMatch(a: string, b: string): boolean {
        return a === b ||
            a.replace('/USDT:USDT', '') === b.replace('USDT', '') ||
            a.replace('USDT', '') === b.replace('/USDT:USDT', '') ||
            a.replace('/', '').replace(':USDT', '') === b.replace('/', '').replace(':USDT', '');
    }

    /** Discord notification for sync results */
    private async notifySyncResult(summary: TradeHistorySyncSummary): Promise<void> {
        if (!this.discord) return;
        try {
            const msg = `Trade sync: ${summary.inserted} trades inserted, ` +
                `${summary.syntheticPositionsCreated} synthetic positions, ` +
                `${summary.errors} error(s)`;
            await (this.discord as any).send((this.discord as any).signalsUrl || (this.discord as any).discussionUrl, {
                embeds: [{
                    title: 'Trade History Sync',
                    description: msg,
                    color: summary.errors > 0 ? 0xff0000 : 0x00ff00,
                    footer: { text: 'TradeHistorySyncV3' },
                    timestamp: new Date().toISOString(),
                }],
            });
        } catch {
            // Discord notification non-critical
        }
    }
}
