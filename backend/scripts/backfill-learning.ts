/**
 * Backfill Learning Script — Sinh lessons từ lịch sử Binance 5 ngày
 *
 * Chạy 1 lần để backfill lessons cho trades đã xảy ra trên sàn nhưng chưa được analyze.
 *
 * Usage:
 *   npx ts-node -T scripts/backfill-learning.ts
 */

import path from 'path';

async function main() {
    console.log('🧠 Backfill Learning Script — Starting...\n');

    const rootDir = path.resolve(__dirname, '..');

    // ─── 1. Bootstrap core dependencies ───
    const { loadAllConfigs } = await import('../src/config/loader');
    const { loadSecrets } = await import('../src/config/secrets');
    const { createAdapter } = await import('../src/adapters/factory');
    const { Database } = await import('../src/memory/database');
    const { LearningEngine } = await import('../src/evolution/learningEngine');
    const { InsightCollector } = await import('../src/evolution/insightCollector');
    const { syncTradeHistory } = await import('../src/utils/syncTradeHistory');
    const { DynamicThresholdManager } = await import('../src/evolution/dynamicThresholdManager');
    const { ProviderFactory } = await import('../src/core/providers/providerFactory');
    const { resolveByProfile } = await import('../src/config/modelConfig');

    // Load config
    const configDir = path.join(rootDir, 'config');
    const config = loadAllConfigs(configDir);
    const secrets = loadSecrets();
    console.log(`📋 Config loaded: testnet=${config.exchange.testnet}`);

    // Init database
    const database = new Database();
    const dbPath = path.join(rootDir, 'data', 'signal-gate.db');
    await database.init(dbPath);
    console.log(`💾 Database initialized: ${dbPath}`);

    // Create adapter
    const adapter = createAdapter({
        name: config.exchange.name || 'binance',
        apiKey: secrets.exchange?.apiKey || config.exchange.apiKey,
        apiSecret: secrets.exchange?.apiSecret || config.exchange.apiSecret,
        testnet: config.exchange.testnet,
    });
    // Load markets on inner exchange
    const binanceAdapter = adapter as any;
    if (binanceAdapter.exchange) {
        await binanceAdapter.exchange.loadMarkets();
    }
    console.log(`📊 Exchange adapter: ${config.exchange.name} (${config.exchange.testnet ? 'testnet' : 'mainnet'})`);

    // Create Kilo ACP provider (giống controller.ts — spawn Kilo CLI stdio process)
    const factory = ProviderFactory.getInstance(rootDir);
    const kiloProvider = factory.get('kilo_acp');
    await kiloProvider.start?.();
    // Structural typing compat — IProvider.chat() === LLMProvider.chat()
    const llmProvider = kiloProvider as any;

    // Create threshold manager
    const thresholdManager = new DynamicThresholdManager(
        config.discussion?.limitConsensusThreshold ?? 0.7,
        config.discussion?.entryThreshold ?? 0.8,
        config.discussion?.skipDebateThresholdPct ?? 0.9,
    );

    // Create LearningEngine (deterministic — no LLM)
    const learningEngine = new LearningEngine(rootDir, 100, thresholdManager);
    console.log(`🧠 LearningEngine created (deterministic)\n`);

    // Create InsightCollector
    const insightCollector = new InsightCollector(learningEngine, database);
    console.log(`📝 InsightCollector created\n`);

    // ─── 2. Sync trade history 5 ngày + auto-learn ───
    console.log('📥 Step 1: Syncing 5 days of trade history from Binance...\n');
    const syncCount = await syncTradeHistory(adapter, database, 5, {
        learningEngine,
        insightCollector,
        maxTrades: 15,
        rateLimitDelayMs: 3000,
    });
    console.log(`\n✅ Sync complete: ${syncCount} trades synced`);

    // ─── 3. Check remaining orphans ───
    console.log('\n🔍 Step 2: Checking for remaining orphan trades...\n');

    const allClosedTrades = await database.getRecentTrades(undefined, 500);
    const closedTrades = allClosedTrades.filter(t => t.status === 'CLOSED' && t.exit_price);
    const analyzedIds = await database.getAnalyzedTradeIds();
    const remainingOrphans = closedTrades.filter(t => !analyzedIds.includes(t.id));

    if (remainingOrphans.length === 0) {
        console.log('✅ All closed trades already have insights. Nothing to backfill.\n');
    } else {
        console.log(`📚 Found ${remainingOrphans.length} orphan trades to analyze:\n`);

        let learned = 0;
        const failedTrades: Array<{ id: string; symbol: string; side: string; pnlPct: number; error: string }> = [];

        for (const trade of remainingOrphans.slice(0, 15)) {
            try {
                console.log(`  ⏳ Analyzing ${trade.symbol} ${trade.side} | PnL: ${(trade.pnl_pct ?? 0).toFixed(2)}%...`);

                const { buildTradeContext, formatContext } = await import('../src/utils/buildTradeContext');
                const entryTime = new Date(trade.opened_at).getTime();
                const ctx = await buildTradeContext(adapter, trade.symbol, entryTime);
                const entryContext = formatContext(ctx);

                await insightCollector.collectFromTrade({
                    id: trade.id,
                    symbol: trade.symbol,
                    side: trade.side as 'LONG' | 'SHORT',
                    entryPrice: trade.entry_price,
                    exitPrice: trade.exit_price,
                    pnlPct: trade.pnl_pct ?? 0,
                    leverage: trade.leverage ?? 5,
                    consensusPct: trade.consensus_pct ?? 0,
                    gatePath: trade.gate_path ?? 'HISTORY',
                    openedAt: trade.opened_at,
                    closedAt: trade.closed_at ?? new Date().toISOString(),
                    entryContext,
                });

                learned++;
                await new Promise(r => setTimeout(r, 3000));
            } catch (err) {
                const errMsg = err instanceof Error ? err.message : String(err);
                failedTrades.push({ id: trade.id, symbol: trade.symbol, side: trade.side as string, pnlPct: trade.pnl_pct ?? 0, error: errMsg });
                console.log(`  ❌ Failed: ${trade.symbol} ${trade.side} | PnL: ${(trade.pnl_pct ?? 0).toFixed(2)}% — ${errMsg}`);
            }
        }

        console.log(`\n📊 Backfill report: ${learned} lessons created, ${failedTrades.length} failed`);

        // Hard fail if any trades failed — no silent fallback
        if (failedTrades.length > 0) {
            console.log('\n❌ BACKFILL FAILED — The following trades could not be analyzed:');
            for (const ft of failedTrades) {
                console.log(`  - Trade ID: ${ft.id} | ${ft.symbol} ${ft.side} | PnL: ${ft.pnlPct.toFixed(2)}% | Error: ${ft.error}`);
            }
            console.log('\n  Fix the issue and re-run the backfill script to process these trades.');
            await factory.stopAll();
            await database.close();
            process.exit(1);
        }
    }

    // ─── 4. Summary ───
    const rows = await database.db?.all('SELECT COUNT(*) as cnt FROM trade_insights');
    const totalInsights = (rows as any[])?.[0]?.cnt ?? 0;
    console.log(`\n📈 Total insights in DB: ${totalInsights}`);
    console.log('🧠 Backfill complete!\n');

    // Cleanup
    await factory.stopAll();
    await database.close();
    process.exit(0);
}

main().catch(err => {
    console.error('❌ Backfill failed:', err);
    process.exit(1);
});
