/**
 * Sync + Learn Script — Sync trade history từ Binance và trigger LearningEngine
 *
 * Usage: npx ts-node scripts/sync-and-learn.ts [days]
 * Default: 7 days
 */

import path from 'path';
import { Database } from '../src/memory/database';
import { BinanceFuturesAdapter } from '../src/adapters/crypto/binanceAdapter';
import { syncTradeHistory } from '../src/utils/syncTradeHistory';
import { LearningEngine } from '../src/evolution/learningEngine';
import { InsightCollector } from '../src/evolution/insightCollector';
import { DynamicThresholdManager } from '../src/evolution/dynamicThresholdManager';
import { logInfo, logError } from '../src/observation/logger';

async function main() {
    const days = parseInt(process.argv[2] || '7', 10);
    const rootPath = path.resolve(__dirname, '..');

    logInfo(`[SyncAndLearn] Starting sync + learn for ${days} days...`);

    // 1. Init database
    const database = new Database(path.join(rootPath, 'data', 'signal-gate.db'));
    await database.init();
    logInfo('[SyncAndLearn] Database initialized');

    // 2. Init Binance adapter
    const adapter = new BinanceFuturesAdapter({
        apiKey: process.env.BINANCE_API_KEY || '',
        secretKey: process.env.BINANCE_SECRET_KEY || '',
        testnet: process.env.NODE_ENV !== 'production',
    });
    logInfo('[SyncAndLearn] Binance adapter initialized');

    // 3. Sync trade history
    const syncedCount = await syncTradeHistory(adapter, database, days);
    logInfo(`[SyncAndLearn] Synced ${syncedCount} trades from Binance`);

    if (syncedCount === 0) {
        logInfo('[SyncAndLearn] No new trades to sync. Exiting.');
        return;
    }

    // 4. Init LearningEngine + InsightCollector (deterministic — no LLM)
    const thresholdManager = new DynamicThresholdManager();
    const learningEngine = new LearningEngine(rootPath, 100, thresholdManager);
    const insightCollector = new InsightCollector(learningEngine, database);

    // 5. Load existing insights
    await insightCollector.loadFromStore(100);

    // 6. Analyze ALL closed trades (not just newly synced)
    const allTrades = await database.getRecentTrades(undefined, 200);
    const closedTrades = allTrades.filter(t => t.status === 'CLOSED' && t.exit_price);

    logInfo(`[SyncAndLearn] Analyzing ${closedTrades.length} closed trades...`);

    let analyzedCount = 0;
    for (const trade of closedTrades) {
        try {
            await insightCollector.collectFromTrade({
                id: trade.id,
                symbol: trade.symbol,
                side: trade.side,
                entryPrice: trade.entry_price,
                exitPrice: trade.exit_price,
                pnlPct: trade.pnl_pct ?? 0,
                leverage: trade.leverage ?? 1,
                consensusPct: 0, // deprecated
                gatePath: 'HISTORY',
                openedAt: trade.opened_at || new Date().toISOString(),
                closedAt: trade.closed_at ?? new Date().toISOString(),
                entryContext: undefined, // not available from synced trades
            });
            analyzedCount++;
        } catch (err) {
            logError(`[SyncAndLearn] Failed to analyze trade ${trade.id}: ${err}`);
        }
    }

    logInfo(`[SyncAndLearn] ✅ Done! Analyzed ${analyzedCount}/${closedTrades.length} trades`);
    logInfo(`[SyncAndLearn] ${insightCollector.formatSummary()}`);
}

main().catch(err => {
    logError('[SyncAndLearn] Fatal error:', err);
    process.exit(1);
});
