import express = require('express');
import cors = require('cors');
import { logInfo, logError, logExitAudit } from './observation/logger';
import { requestLogger } from './observation/requestLogger';
import type { BootstrapV3Result } from './bootstrapV3';
import tradingRouter from './routes/trading';

const app = express();
app.use(express.json());
app.use(cors());
app.use(requestLogger);

// Mount trading router
app.use(tradingRouter);

// V3 component references — set after bootstrap
let v3Result: BootstrapV3Result | null = null;

export function setV3Result(result: BootstrapV3Result) { v3Result = result; }
export function getV3Result() { return v3Result; }

// ─── Command Endpoint (legacy — V3 uses worker system) ──────────────────────
app.post('/command', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const { command } = req.body;
        logInfo(`[Server] Command '${command}' — use V3 worker system`);
        return res.json({ content: `Command '${command}' not available. Use V3 worker system.` });
    } catch (error: any) {
        logError('[Server] Command Error:', error);
        return res.status(500).json({ error: error.message || 'Internal Server Error' });
    }
});

// ─── Health Endpoint ────────────────────────────────────────────────────────
app.get('/health', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const mem = process.memoryUsage();
        const v8 = require('v8');
        const heapStats = v8.getHeapStatistics();
        const heapUsedMB = Math.round(mem.heapUsed / 1024 / 1024);
        const heapSizeLimitMB = Math.round(heapStats.heap_size_limit / 1024 / 1024);
        const heapUsagePercent = Math.round((heapUsedMB / heapSizeLimitMB) * 100 * 100) / 100;

        return res.json({
            status: 'ok',
            type: 'backend_server',
            providers: null,
            memory: {
                heapUsedMB: heapUsedMB,
                heapSizeLimitMB: heapSizeLimitMB,
                heapUsagePercent: heapUsagePercent,
                rssMB: Math.round(mem.rss / 1024 / 1024),
            }
        });
    } catch {
        return res.json({ status: 'ok', type: 'backend_server', providers: null });
    }
});

// ─── Balance Endpoint (V3) — fetch from exchange, persist to DB, return from DB ──
app.get('/balance', async (req: express.Request, res: express.Response): Promise<any> => {
    if (!v3Result) {
        return res.status(503).json({ error: 'System not initialized' });
    }
    try {
        // 1. Fetch latest from exchange (single source of truth)
        const balance = await v3Result.adapter.fetchBalance();

        // 2. Persist to DB (fire-and-forget, don't block response on DB)
        const userId = 'default';
        try {
            await v3Result.repos.exchangeBalance.upsert({
                id: `eb-${userId}-binance-USDT`,
                userId,
                exchange: 'binance',
                asset: 'USDT',
                free: String(balance.free),
                locked: String(balance.used),
                total: String(balance.total),
            });
        } catch (dbErr: any) {
            logError('[Balance] DB upsert failed (non-fatal):', dbErr.message);
        }

        // 3. Return exchange balance directly (never stale DB value)
        return res.json({
            status: 'ok',
            total: parseFloat(String(balance.total)),
            free: parseFloat(String(balance.free)),
            used: parseFloat(String(balance.used)),
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Balance fetch failed' });
    }
});

// ─── Admin: Manual Trade History Sync ────────────────────────────────────────
app.post('/api/admin/sync/trades', async (req: express.Request, res: express.Response): Promise<any> => {
    if (!v3Result) {
        return res.status(503).json({ error: 'System not initialized' });
    }
    try {
        const days = (req.body.days as number) || 5;
        logInfo(`[Admin] Manual trade history sync: ${days} days`);
        // V3: Use trade repo directly
        const count = 0; // TODO: implement via TradeRepository
        return res.json({ status: 'ok', synced: count, days });
    } catch (err: any) {
        logError('[Admin] Trade history sync failed:', err);
        return res.status(500).json({ error: err.message || 'Sync failed' });
    }
});

// ─── Admin: Manual Position Reconciliation ───────────────────────────────────
app.post('/api/admin/reconcile/positions', async (req: express.Request, res: express.Response): Promise<any> => {
    if (!v3Result) {
        return res.status(503).json({ error: 'System not initialized' });
    }
    try {
        logInfo('[Admin] Manual position reconcile requested');
        const summary = await v3Result.reconcileWorker.runCycle();
        return res.json({ status: 'ok', ...summary });
    } catch (err: any) {
        logError('[Admin] Position reconcile failed:', err);
        return res.status(500).json({ error: err.message || 'Reconcile failed' });
    }
});

// ─── Admin: Log Disk Usage ──────────────────────────────────────────────────
app.get('/api/admin/logs/disk-usage', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const { LogArchiveManager } = await import('./observation/logArchive');
        const usage = LogArchiveManager.getDiskUsage();
        return res.json({ status: 'ok', ...usage });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Disk usage check failed' });
    }
});

// ─── Rolling Performance per Symbol+Side ─────────────────────────────────────
app.get('/api/rolling-performance', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const { rollingPerformanceTracker } = await import('./dataFilter/rollingPerformanceScore');
        const performances = rollingPerformanceTracker.getAllPerformances();
        
        return res.json({
            status: 'ok',
            count: performances.length,
            performances: performances.map(p => {
                const wins = p.recentTrades.filter(t => t.pnlPct > 0).length;
                const losses = p.recentTrades.filter(t => t.pnlPct <= 0).length;
                return {
                    symbol: p.symbol,
                    side: p.side,
                    tradeCount: p.recentTrades.length,
                    winCount: wins,
                    lossCount: losses,
                    winRate: parseFloat(p.rollingWinRate.toFixed(4)),
                    avgPnlPct: parseFloat(p.rollingAvgPnlPct.toFixed(2)),
                    avgPnlUsdt: parseFloat(p.rollingAvgPnlUsdt.toFixed(2)),
                    performanceScore: parseFloat(p.performanceScore.toFixed(2)),
                    sizeMultiplier: p.sizeMultiplier,
                    lastTradeAt: p.lastTradeAt,
                };
            })
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Rolling performance fetch failed' });
    }
});

// Get rolling performance for specific symbol+side
app.get('/api/rolling-performance/:symbol/:side', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const { rollingPerformanceTracker } = await import('./dataFilter/rollingPerformanceScore');
        const symbol = String(req.params.symbol).toUpperCase();
        const side = String(req.params.side).toUpperCase() as 'LONG' | 'SHORT';
        
        const perf = rollingPerformanceTracker.getPerformance(symbol, side);
        
        if (!perf) {
            return res.json({
                status: 'ok',
                found: false,
                message: `No performance data for ${symbol} ${side}`
            });
        }
        
        return res.json({
            status: 'ok',
            found: true,
            performance: {
                symbol: perf.symbol,
                side: perf.side,
                tradeCount: perf.recentTrades.length,
                winCount: perf.recentTrades.filter(t => t.pnlPct > 0).length,
                lossCount: perf.recentTrades.filter(t => t.pnlPct <= 0).length,
                winRate: parseFloat(perf.rollingWinRate.toFixed(4)),
                avgPnlPct: parseFloat(perf.rollingAvgPnlPct.toFixed(2)),
                avgPnlUsdt: parseFloat(perf.rollingAvgPnlUsdt.toFixed(2)),
                performanceScore: parseFloat(perf.performanceScore.toFixed(2)),
                sizeMultiplier: perf.sizeMultiplier,
                lastTradeAt: perf.lastTradeAt,
                recentTrades: perf.recentTrades
            }
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message || 'Rolling performance fetch failed' });
    }
});

// ─── Debug: Memory & Heap Analysis ──────────────────────────────────────────
import * as v8 from 'v8';
import * as fs from 'fs';
import * as path from 'path';

const HEAP_SNAPSHOT_DIR = path.join(__dirname, '..', 'heap-snapshots');
if (!fs.existsSync(HEAP_SNAPSHOT_DIR)) {
    fs.mkdirSync(HEAP_SNAPSHOT_DIR, { recursive: true });
}

// GET /debug/memory — chi tiết memory stats
app.get('/debug/memory', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const mem = process.memoryUsage();
        const heapStats = v8.getHeapStatistics();
        const heapSpaceStats = v8.getHeapSpaceStatistics();
        
        // Collect known global state sizes
        const globalStateInfo: any = {};
        
        if (v3Result) {
            // PnLTracker cache size
            try {
                const { PnLTracker } = await import('./position/pnlTracker');
                // Note: need to access via v3Result or global reference
                // For now, check if we can access workers
                if ((v3Result as any).workers?.positionWorker) {
                    const worker = (v3Result as any).workers.positionWorker;
                    if (worker.pnlTracker && worker.pnlTracker.peakPnlCache) {
                        globalStateInfo.pnlTrackerCacheSize = worker.pnlTracker.peakPnlCache.size;
                    }
                }
            } catch {}
            
            // MarketDataStore stats
            try {
                const { MarketDataStore } = await import('./market/marketDataStore');
                if (MarketDataStore.hasInstance()) {
                    const mds = MarketDataStore.getInstance();
                    const stats = mds.stats();
                    globalStateInfo.marketDataStore = {
                        l1Size: stats.l1Size,
                        l1MemoryMB: (stats.l1Memory / 1024 / 1024).toFixed(2),
                        pendingFetches: stats.pendingFetches,
                    };
                }
            } catch {}
        }
        
        return res.json({
            status: 'ok',
            timestamp: new Date().toISOString(),
            uptime: process.uptime(),
            memoryUsage: {
                rss: `${(mem.rss / 1024 / 1024).toFixed(2)} MB`,
                heapTotal: `${(mem.heapTotal / 1024 / 1024).toFixed(2)} MB`,
                heapUsed: `${(mem.heapUsed / 1024 / 1024).toFixed(2)} MB`,
                external: `${(mem.external / 1024 / 1024).toFixed(2)} MB`,
                arrayBuffers: `${(mem.arrayBuffers / 1024 / 1024).toFixed(2)} MB`,
            },
            heapStatistics: {
                totalHeapSizeMB: (heapStats.total_heap_size / 1024 / 1024).toFixed(2),
                usedHeapSizeMB: (heapStats.used_heap_size / 1024 / 1024).toFixed(2),
                heapSizeLimitMB: (heapStats.heap_size_limit / 1024 / 1024).toFixed(2),
                heapUtilization: `${((heapStats.used_heap_size / heapStats.total_heap_size) * 100).toFixed(2)}%`,
            },
            heapSpaceStats: heapSpaceStats.map(s => ({
                name: s.space_name,
                usedMB: (s.space_used_size / 1024 / 1024).toFixed(2),
                availableMB: (s.space_available_size / 1024 / 1024).toFixed(2),
            })),
            globalState: globalStateInfo,
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// GET /debug/heap/snapshot?label=baseline — capture heap snapshot
app.get('/debug/heap/snapshot', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const label = (req.query.label as string) || `snapshot-${Date.now()}`;
        const filename = `heap-${label}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.heapsnapshot`;
        const filepath = path.join(HEAP_SNAPSHOT_DIR, filename);
        
        logInfo(`[Debug] Capturing heap snapshot: ${filename}`);
        
        // Trigger GC if available
        if (typeof global.gc === 'function') {
            global.gc();
            logInfo('[Debug] GC triggered before snapshot');
        }
        
        // Write heap snapshot (blocking, but that's ok for debug)
        v8.writeHeapSnapshot(filepath);
        
        const fileSize = fs.statSync(filepath).size;
        logInfo(`[Debug] Snapshot saved: ${(fileSize / 1024 / 1024).toFixed(2)} MB`);
        
        return res.json({
            status: 'ok',
            filename,
            filepath,
            sizeMB: (fileSize / 1024 / 1024).toFixed(2),
            message: `Heap snapshot captured. Load in Chrome DevTools: Memory > Load`,
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// GET /debug/heap/snapshots — list all captured snapshots
app.get('/debug/heap/snapshots', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        const files = fs.readdirSync(HEAP_SNAPSHOT_DIR)
            .filter(f => f.endsWith('.heapsnapshot'))
            .map(f => {
                const stat = fs.statSync(path.join(HEAP_SNAPSHOT_DIR, f));
                return {
                    filename: f,
                    sizeMB: (stat.size / 1024 / 1024).toFixed(2),
                    created: stat.mtime.toISOString(),
                };
            })
            .sort((a, b) => b.created.localeCompare(a.created));
        
        return res.json({ status: 'ok', count: files.length, snapshots: files });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

// POST /debug/gc — trigger garbage collection (cần --expose-gc)
app.post('/debug/gc', async (req: express.Request, res: express.Response): Promise<any> => {
    try {
        if (typeof global.gc !== 'function') {
            return res.status(503).json({ 
                error: 'GC not exposed. Restart with --expose-gc flag',
                tip: 'Add --expose-gc to node_args in ecosystem.config.js'
            });
        }
        
        const before = process.memoryUsage();
        global.gc();
        const after = process.memoryUsage();
        
        return res.json({
            status: 'ok',
            gcTriggered: true,
            before: {
                heapUsed: `${(before.heapUsed / 1024 / 1024).toFixed(2)} MB`,
                heapTotal: `${(before.heapTotal / 1024 / 1024).toFixed(2)} MB`,
            },
            after: {
                heapUsed: `${(after.heapUsed / 1024 / 1024).toFixed(2)} MB`,
                heapTotal: `${(after.heapTotal / 1024 / 1024).toFixed(2)} MB`,
            },
            freed: `${((before.heapUsed - after.heapUsed) / 1024 / 1024).toFixed(2)} MB`,
        });
    } catch (err: any) {
        return res.status(500).json({ error: err.message });
    }
});

let serverInstance: any = null;

export function startBackendServer(port: number = 3101) {
    if (serverInstance) return;
    serverInstance = app.listen(port, () => {
        logInfo(`[Server] Backend Command Server started on port ${port}`);
    });
}

export function stopBackendServer() {
    if (serverInstance) {
        logExitAudit({ event: 'server_stop', reason: 'explicit_shutdown' });
        serverInstance.close();
        serverInstance = null;
        logInfo('[Server] Backend Command Server stopped');
    }
}
