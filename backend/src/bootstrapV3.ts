/**
 * BootstrapV3 — Wire tất cả V3 components lại với nhau
 *
 * Thay thế V2 Database bootstrap trong controller.ts.
 * Giữ nguyên: ProviderFactory, AgentRouter, Discord, LearningEngine, MarketRegimeDetector.
 * Thay thế: Database → V3 repos, SLGuardian → V3, Executor → V3.
 */

import type { AppConfig } from './types/config';
import type { ExchangeAdapter } from './adapters/types';
import { createAdapter } from './adapters/factory';
import { BinanceAdapter } from './adapters/crypto/binanceAdapter';
import { getDb, testConnection, getSqliteCompat } from './db/connection';
import { pgAdapter } from './db/pgAdapter';
import { PredictionRepository } from './db/repositories/predictionRepository';
import { PositionRepository } from './db/repositories/positionRepository';
import { LearningRepository } from './db/repositories/learningRepository';
import { TradeRepository } from './db/repositories/tradeRepository';
import { CooldownRepository } from './db/repositories/cooldownRepository';
import { ExchangeBalanceRepository } from './db/repositories/exchangeBalanceRepository';
import { OrderExecutorV3 } from './execution/executorV3';
import { SLGuardianV3 } from './execution/slGuardianV3';
import { ExitManagerV3 } from './position/exitManagerV3';
import { PositionWorkerV3 } from './workers/positionWorkerV3';
// ScannerWorkerV3 đã có runCycle()
import { ScannerWorkerV3 } from './workers/scannerWorkerV3';
import { ReconcileWorkerV3 } from './workers/reconcileWorkerV3';
import { BalanceSnapshotWorker } from './workers/balanceSnapshotWorker';
import { TradeHistorySyncV3 } from './workers/tradeHistorySyncV3';
import { EntryWorker } from './workers/entryWorker';
import { V2WorkerManager, WorkerScheduler } from './workers/scheduler';
import { logInfo, logWarn, logError } from './observation/logger';
import { LogArchiveManager } from './observation/logArchive';
import { AlertManager } from './observation/alertManager';
import { DiscordWebhook } from './observation/discordWebhook';
import { ThesisTracker } from './position/thesisTracker';
import { MtfDataProvider } from './data/mtfDataProvider';
import { LearningEngine } from './evolution/learningEngine';
import { MarketRegimeDetector } from './market/marketRegimeDetector';
import { MarketDirectionDetector } from './market/marketDirection';
import { MarketDataStore } from './market/marketDataStore';
import { MarketDataRepository } from './db/repositories/marketDataRepository';
import { InsightCollector } from './evolution/insightCollector';
import { OutcomeTracker } from './learning/outcomeTracker';
import { auditService } from './audit/auditService';
import { symbolCooldownRegistry, SymbolCooldownRegistry, CooldownStorage, CooldownRecord } from './dataFilter/symbolCooldown';

const USER_ID = 'default';

// ═══════════════════════════════════════════════════════════════
// Startup Config Validation — BẮT BUỘC
// Validate critical safety params BEFORE system starts.
// Per architecture/index.md: "Mọi config file PHẢI được validate trước khi system start."
// ═══════════════════════════════════════════════════════════════

interface SafetyLimit {
    key: string;
    value: number;
    maxSafe: number;
    minSafe?: number;
}

function validateStartupConfig(config: AppConfig): void {
    const safety = config.trading?.execution?.safety;

    const checks: SafetyLimit[] = [
        {
            key: 'trading.execution.safety.maxLeverage',
            value: safety?.maxLeverage ?? 0,
            maxSafe: 50,
            minSafe: 1,
        },
        {
            key: 'trading.execution.safety.maxPositionPct',
            value: safety?.maxPositionPct ?? 0,
            maxSafe: 50,
            minSafe: 1,
        },
        {
            key: 'trading.execution.safety.maxOpenPositions',
            value: safety?.maxOpenPositions ?? 0,
            maxSafe: 20,
            minSafe: 1,
        },
    ];

    let warned = 0;
    const violations: string[] = [];

    for (const check of checks) {
        if (check.value === 0) {
            logWarn(`[StartupConfig] ${check.key}: not configured — using safe default`);
            warned++;
            continue;
        }

        if (check.value > check.maxSafe) {
            violations.push(`${check.key}: ${check.value} exceeds safe max ${check.maxSafe}`);
        }
    }

    if (violations.length > 0) {
        const msg = `Startup blocked: ${violations.join('; ')}`;
        logError(`[StartupConfig] ${msg}`);
        throw new Error(msg);
    }

    if (warned > 0) {
        logInfo(`[StartupConfig] Config loaded: ${warned} warning(s), proceeding with safe defaults`);
    } else {
        logInfo('[StartupConfig] All safety checks passed');
    }
}

// ═══════════════════════════════════════════════════════════════
// V3 Repositories
// ═══════════════════════════════════════════════════════════════

export interface V3Repos {
    prediction: PredictionRepository;
    position: PositionRepository;
    learning: LearningRepository;
    trade: TradeRepository;
    cooldown: CooldownRepository;
    exchangeBalance: ExchangeBalanceRepository;
}

export function createV3Repos(): V3Repos {
    const drizzleDb = getDb();
    return {
        prediction: new PredictionRepository(drizzleDb),
        position: new PositionRepository(drizzleDb),
        learning: new LearningRepository(drizzleDb),
        trade: new TradeRepository(drizzleDb),
        cooldown: new CooldownRepository(drizzleDb),
        exchangeBalance: new ExchangeBalanceRepository(drizzleDb),
    };
}

// ═══════════════════════════════════════════════════════════════
// V3 Services
// ═══════════════════════════════════════════════════════════════

export interface V3Services {
    executor: OrderExecutorV3;
    slGuardian: SLGuardianV3;
    exitManager: ExitManagerV3;
    thesisTracker: ThesisTracker;
}

export function createV3Services(
    repos: V3Repos,
    adapter: ExchangeAdapter,
    config: AppConfig,
): V3Services {
    const thesisTracker = new ThesisTracker();

    const executor = new OrderExecutorV3(
        adapter,
        {
            apiKey: config.exchange.apiKey,
            apiSecret: config.exchange.apiSecret,
            testnet: config.exchange.testnet,
            allowAutoMainnet: config.trading.execution.allowAutoMainnet ?? false,
        },
        repos.trade,
        repos.position,
        undefined, // capitalManager
        USER_ID,
    );

    const slGuardian = new SLGuardianV3(
        adapter,
        repos.position,
        repos.trade,
        USER_ID,
        {
            testnet: config.exchange.testnet,
            allowAutoMainnet: config.trading.execution.allowAutoMainnet ?? false,
        },
    );

    // ExitManager — cần executor cho emergency close
    const exitManager = new ExitManagerV3(
        repos.position,
        repos.trade,
        adapter,
        executor,
        thesisTracker,
        USER_ID,
        {
            testnet: config.exchange.testnet,
            allowAutoMainnet: config.trading.execution.allowAutoMainnet ?? false,
        },
    );

    return { executor, slGuardian, exitManager, thesisTracker };
}

// ═══════════════════════════════════════════════════════════════
// V3 Workers
// ═══════════════════════════════════════════════════════════════

export interface V3Workers {
    entryWorker: EntryWorker;
    positionWorker: PositionWorkerV3;
    scannerWorker: ScannerWorkerV3;
    tradeHistorySync: TradeHistorySyncV3;
    tradeSyncScheduler: WorkerScheduler;
    manager: V2WorkerManager;
}

export function createV3Workers(
    repos: V3Repos,
    services: V3Services,
    adapter: ExchangeAdapter,
    config: AppConfig,
    extensionPath: string,
    learningEngine: LearningEngine,
    regimeDetector: MarketRegimeDetector,
    discord: DiscordWebhook,
    insightCollector: InsightCollector,
): V3Workers {
    // EntryWorker (đã có V3 repos từ trước) — cần OrderExecutorV3 compatible
    // EntryWorker nhận OrderExecutor type — tạm thời cast vì interface tương thích
    const entryWorker = new EntryWorker(repos, adapter, services.executor);

    // PositionWorkerV3
    const positionWorker = new PositionWorkerV3(
        {
            position: repos.position,
            prediction: repos.prediction,
            learning: repos.learning,
            trade: repos.trade,
            cooldown: repos.cooldown,
        },
        getDb(),
        adapter,
        services.slGuardian,
        USER_ID,
        discord,
        insightCollector,
    );

    // ScannerWorkerV3
    const scannerWorker = new ScannerWorkerV3(
        { position: repos.position, prediction: repos.prediction },
        adapter,
        { config, extensionPath },
        USER_ID,
        'binance',
    );
    scannerWorker.setDiscordWebhook(discord);
    scannerWorker.setRegimeDetector(regimeDetector);
    scannerWorker.setLearningEngine(learningEngine);
    scannerWorker.setDirectionDetector(new MarketDirectionDetector());
    scannerWorker.setTradeRepo(repos.trade);

    // L8 Outcome Tracking — wire into scanner + position workers
    const outcomeTracker = OutcomeTracker.fromDb(getDb());
    scannerWorker.setOutcomeTracker(outcomeTracker);
    positionWorker.setOutcomeTracker(outcomeTracker);
    logInfo('[BootstrapV3] OutcomeTracker wired to ScannerWorker + PositionWorker');
    // NOTE: Không cần setControllerProxy — ScannerWorkerV3 tự xử lý scoring nội bộ

    // L8.1 Periodic Component Stats Rebuild — every 30 min
    const COMPONENT_STATS_INTERVAL = 30 * 60 * 1000;
    const rebuildStats = async () => {
      try {
        await outcomeTracker.rebuildComponentStats(USER_ID, 'binance');
        logInfo('[BootstrapV3] Component stats rebuilt successfully');
      } catch (err) {
        logWarn(`[BootstrapV3] Component stats rebuild skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
    // Initial build on startup (run in background, don't block)
    rebuildStats().catch(() => {});
    setInterval(rebuildStats, COMPONENT_STATS_INTERVAL);

    // Worker Manager
    const manager = new V2WorkerManager(
        async () => { await scannerWorker.runCycle(); },
        async () => { await entryWorker.runCycle(); },
        async () => { await positionWorker.runCycle(); },
    );

    // TradeHistorySyncV3
    const tradeHistorySync = new TradeHistorySyncV3(
        { trade: repos.trade, position: repos.position },
        adapter,
        USER_ID,
        discord,
    );

    const tradeSyncScheduler = new WorkerScheduler({
        name: 'TradeHistorySyncWorker',
        cycleDuration: 2 * 60 * 1000,
        cycleInterval: 30 * 60 * 1000,
        maxConsecutiveFailures: 5,
        cycleTimeoutMinutes: 15,
    }, async () => { await tradeHistorySync.runCycle(); });

    return { entryWorker, positionWorker, scannerWorker, tradeHistorySync, tradeSyncScheduler, manager };
}

// ═══════════════════════════════════════════════════════════════
// BootstrapV3 — Main entry point
// ═══════════════════════════════════════════════════════════════

export interface BootstrapV3Result {
    repos: V3Repos;
    services: V3Services;
    workers: V3Workers;
    reconcileWorker: ReconcileWorkerV3;
    reconcileScheduler: WorkerScheduler;
    tradeHistorySync: TradeHistorySyncV3;
    adapter: ExchangeAdapter;
    discord: DiscordWebhook;
    alertManager: AlertManager;
    learningEngine: LearningEngine;
    regimeDetector: MarketRegimeDetector;
    marketDataStore: MarketDataStore;
}

export async function bootstrapV3(
    config: AppConfig,
    extensionPath: string,
): Promise<BootstrapV3Result> {
    logInfo('[BootstrapV3] Starting V3 bootstrap...');

    // 0. Startup Config Validation — validate critical safety params BEFORE proceeding
    validateStartupConfig(config);

    // 1. Test PostgreSQL connection
    await testConnection();
    logInfo('[BootstrapV3] PostgreSQL connection verified');

    // 1.5. Initialize audit service for score system logging
    auditService.initialize();
    logInfo('[BootstrapV3] AuditService initialized for score system logging');

    // 2. Create adapter
    const adapter = createAdapter(config.exchange);
    logInfo('[BootstrapV3] Exchange adapter created');

    // 2.5. Initialize MarketDataStore (L1 lru-cache + L2 PostgreSQL)
    const marketDataRepo = new MarketDataRepository(getDb());
    MarketDataStore.init(adapter, marketDataRepo);
    const marketDataStore = MarketDataStore.getInstance();
    marketDataStore.startEviction();
    logInfo('[BootstrapV3] MarketDataStore initialized (L1 lru-cache + L2 PostgreSQL)');

    // 3. Init MTF Data Provider
    if (adapter instanceof BinanceAdapter) {
        MtfDataProvider.initialize(adapter);
        logInfo('[BootstrapV3] MTF Data Provider initialized');
    }

    // 3.5. Initialize pgAdapter singleton for legacy code (ThesisTracker, PnLTracker)
    await pgAdapter.initialize();
    logInfo('[BootstrapV3] PgAdapter singleton initialized');

    // 4. Create V3 repositories
    const repos = createV3Repos();
    logInfo('[BootstrapV3] V3 repositories created');

    // 5. Create Discord
    const discord = new DiscordWebhook(config.discord);
    logInfo('[BootstrapV3] Discord webhook created');

    // 6.5. Create AlertManager — system-level alerts (crash, balance drop, reconcile, entry streak)
    const alertManager = new AlertManager(discord);
    logInfo('[BootstrapV3] AlertManager initialized');

    // 7. Create LearningEngine (deterministic — no LLM)
    const learningEngine = new LearningEngine(
        extensionPath,
        100,
        undefined, // thresholdManager — optional
    );
    logInfo('[BootstrapV3] LearningEngine created (deterministic)');

    // 8. Create InsightCollector — wire LearningRepository as InsightStore
    const insightStoreAdapter: import('./evolution/insightCollector').InsightStore = {
        insertInsight: async (insight) => {
            const id = crypto.randomUUID();
            await repos.learning.createInsight({
                id,
                userId: USER_ID,
                tradeId: insight.tradeId && !insight.tradeId.startsWith('trade-') ? insight.tradeId : null,
                symbol: insight.symbol,
                side: insight.side,
                outcome: insight.outcome,
                pnlPct: insight.pnlPct?.toString(),
                lesson: insight.lesson,
                confidence: insight.confidence.toString(),
            });
            return 1;
        },
        getRecentInsights: async (limit) => {
            const rows = await repos.learning.getInsightsByUserId(USER_ID);
            return rows.slice(0, limit).map((row: any) => ({
                symbol: row.symbol,
                side: row.side as 'LONG' | 'SHORT',
                strategy: row.side === 'LONG' ? 'trend_follow' : undefined,
                setupType: 'trend_follow',
                outcome: row.outcome as 'WIN' | 'LOSS' | 'BREAKEVEN',
                pnlPct: parseFloat(row.pnlPct ?? '0'),
                marketCondition: row.marketCondition ? JSON.stringify(row.marketCondition) : undefined,
                keyIndicators: row.keyIndicators ? JSON.stringify(row.keyIndicators) : undefined,
                lesson: row.lesson,
                confidence: parseFloat(row.confidence ?? '0.5'),
                tradeId: row.tradeId,
            }));
        },
        getInsightsBySymbol: async (symbol, limit) => {
            const rows = await repos.learning.getInsightsBySymbol(USER_ID, symbol, limit);
            return rows.map((row: any) => ({
                symbol: row.symbol,
                side: row.side as 'LONG' | 'SHORT',
                strategy: undefined,
                setupType: 'trend_follow',
                outcome: row.outcome as 'WIN' | 'LOSS' | 'BREAKEVEN',
                pnlPct: parseFloat(row.pnlPct ?? '0'),
                lesson: row.lesson,
                confidence: parseFloat(row.confidence ?? '0.5'),
                tradeId: row.tradeId,
            }));
        },
    };
    const insightCollector = new InsightCollector(learningEngine, insightStoreAdapter);

    // 9. Create Market Regime Detector
    const regimeDetector = new MarketRegimeDetector(adapter);
    logInfo('[BootstrapV3] MarketRegimeDetector created');

    // 10. Create V3 services
    const services = createV3Services(repos, adapter, config);
    logInfo('[BootstrapV3] V3 services created (Executor, SLGuardian, ExitManager)');

    // 11. Create V3 workers
    const workers = createV3Workers(
        repos,
        services,
        adapter,
        config,
        extensionPath,
        learningEngine,
        regimeDetector,
        discord,
        insightCollector,
    );
    logInfo('[BootstrapV3] V3 workers created (Entry, Position, Scanner)');

    // ═══════════════════════════════════════════════════════════════
    // SymbolCooldownRegistry — init with DB-backed storage + wire to workers
    // BUG FIX: Previously never initialized → scanner/entryWorker
    // had no cooldown awareness for DB-inserted cooldowns (e.g., from cronjob)
    // ═══════════════════════════════════════════════════════════════
    const cooldownStorage: CooldownStorage = {
        async get(symbol: string): Promise<CooldownRecord | null> {
            const row = await repos.cooldown.findByUserExchangeSymbol(USER_ID, 'binance', symbol);
            if (!row) return null;
            return {
                symbol: row.symbol,
                cancelStreak: row.cancelStreak ?? 0,
                lossStreak: 0,
                cooldownUntil: row.cooldownUntil ? new Date(row.cooldownUntil) : null,
                lastCancelled: row.lastCancelled ? new Date(row.lastCancelled) : null,
            };
        },
        async upsert(record: CooldownRecord): Promise<void> {
            await repos.cooldown.upsert({
                userId: USER_ID,
                exchange: 'binance',
                symbol: record.symbol,
                cancelStreak: record.cancelStreak,
                cooldownUntil: record.cooldownUntil?.toISOString(),
                lastCancelled: record.lastCancelled?.toISOString(),
            });
        },
        async getAll(): Promise<CooldownRecord[]> {
            const rows = await repos.cooldown.getActiveCooldowns(USER_ID);
            return rows.map(row => ({
                symbol: row.symbol,
                cancelStreak: row.cancelStreak ?? 0,
                lossStreak: 0,
                cooldownUntil: row.cooldownUntil ? new Date(row.cooldownUntil) : null,
                lastCancelled: row.lastCancelled ? new Date(row.lastCancelled) : null,
            }));
        },
        async cleanupExpired(): Promise<void> {
            // Drizzle handles this via getActiveCooldowns filtering
        },
    };
    await symbolCooldownRegistry.init(cooldownStorage);
    logInfo('[BootstrapV3] SymbolCooldownRegistry initialized with DB-backed storage');

    workers.scannerWorker.setCooldownRegistry(symbolCooldownRegistry);
    workers.entryWorker.setCooldownRegistry(symbolCooldownRegistry);
    logInfo('[BootstrapV3] SymbolCooldownRegistry wired to ScannerWorkerV3 + EntryWorker');

    // Wire MarketDataStore to ScannerWorker
    workers.scannerWorker.setMarketDataStore(marketDataStore);
    logInfo('[BootstrapV3] MarketDataStore wired to ScannerWorker');

    // Wire MarketDataStore to EntryWorker + PositionWorker
    workers.entryWorker.setMarketDataStore(marketDataStore);
    workers.positionWorker.setMarketDataStore(marketDataStore);
    logInfo('[BootstrapV3] MarketDataStore wired to EntryWorker + PositionWorker');

    // Wire ExchangeBalanceRepository for balance persistence
    workers.entryWorker.setExchangeBalanceRepository(repos.exchangeBalance);
    logInfo('[BootstrapV3] ExchangeBalanceRepository wired to EntryWorker');

    // 11.5. Create BalanceSnapshotWorker — record balance snapshots for daily PnL tracking
    const balanceSnapshotWorker = new BalanceSnapshotWorker();
    workers.entryWorker.setBalanceSnapshotWorker(balanceSnapshotWorker);
    logInfo('[BootstrapV3] BalanceSnapshotWorker wired to EntryWorker');

    // 12. Create ReconcileWorkerV3
    const reconcileWorker = new ReconcileWorkerV3(
        { position: repos.position, trade: repos.trade },
        adapter,
        USER_ID,
        discord,
    );
    logInfo('[BootstrapV3] ReconcileWorkerV3 created');

    // Emergency reconcile — PositionWorker triggers ReconcileWorker on orphan detection
    workers.positionWorker.setEmergencyReconcile(async () => {
        logInfo('[BootstrapV3] Emergency reconcile triggered by PositionWorkerV3');
        await reconcileWorker.runCycle();
    });
    logInfo('[BootstrapV3] Emergency reconcile callback wired to PositionWorkerV3');

    // Orphan cleanup cooldown — EntryWorker clears reconcile cooldown on verify failure
    workers.entryWorker.setOrphanCleanupCallback((symbol, side) => {
        reconcileWorker.clearCooldown(symbol, side);
    });
    logInfo('[BootstrapV3] Orphan cleanup cooldown callback wired to EntryWorker');

    // 13. Startup reconcile
    const reconcileSummary = await reconcileWorker.startupReconcile();
    logInfo(`[BootstrapV3] Startup reconcile: ${reconcileSummary.checked} checked, ${reconcileSummary.discrepancies} discrepancies`);

    // 13.5. Startup trade history sync — run in background to avoid blocking server startup
    // FIX 2026-05-22: Previously blocked bootstrap for 583 symbols → server never bound to port
    (async () => {
        try {
            const tradeSyncResult = await workers.tradeHistorySync.startupSync();
            logInfo(
                `[BootstrapV3] Startup trade sync completed: ` +
                `${tradeSyncResult.usersSynced} user(s), ` +
                `${tradeSyncResult.exchangesSynced} exchange(s), ` +
                `${tradeSyncResult.fetchedFromExchange} fetched, ` +
                `${tradeSyncResult.inserted} inserted`,
            );
        } catch (err) {
            logError('[BootstrapV3] Background startup trade sync failed', err);
        }
    })();

    // 13.7. Log archive maintenance — move old .gz to archive/, delete expired
    const archiveResult = LogArchiveManager.runMaintenance();
    if (archiveResult.moved > 0 || archiveResult.deleted > 0) {
        logInfo(
            `[BootstrapV3] Log archive maintenance: ${archiveResult.moved} moved, ${archiveResult.deleted} deleted, ${(archiveResult.freedBytes / 1024 / 1024).toFixed(1)}MB freed`,
        );
    }

    // 14. Start workers
    workers.manager.startAll();
    logInfo('[BootstrapV3] V3 workers started');

    // 14.5. Start trade history sync scheduler
    workers.tradeSyncScheduler.start();
    logInfo('[BootstrapV3] TradeHistorySync scheduler started (30min interval)');

    // 14.6. Start reconcile worker scheduler (every 5 min — reduced from 30 min for faster orphan detection)
    const reconcileScheduler = new WorkerScheduler({
        name: 'ReconcileWorker',
        cycleDuration: 5 * 60 * 1000,
        cycleInterval: 5 * 60 * 1000,
        maxConsecutiveFailures: 5,
        cycleTimeoutMinutes: 15,
    }, async () => { await reconcileWorker.runCycle(); });
    reconcileScheduler.start();
    logInfo('[BootstrapV3] ReconcileWorker scheduler started (5min interval)');

    return {
        repos,
        services,
        workers,
        reconcileWorker,
        reconcileScheduler,
        tradeHistorySync: workers.tradeHistorySync,
        adapter,
        discord,
        alertManager,
        learningEngine,
        regimeDetector,
        marketDataStore,
    };
}
