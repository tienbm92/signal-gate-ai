/**
 * Bootstrap V3 — Entry point cho V3 trading system
 *
 * Thay thế index.ts bootstrap flow.
 * Giữ nguyên: log archive, health checks, memory monitoring, SIGINT handler.
 * Thay thế: Controller → bootstrapV3().
 */

import 'dotenv/config';
import { testConnection } from './db/connection';
import { loadSecrets } from './config/secrets';
import { logInfo, logWarn, logError, logExitAudit } from './observation/logger';
import { loadAllConfigs } from './config/loader';
import { startBackendServer, setProviderHealth, setV3Result } from './server';
import { bootstrapV3, BootstrapV3Result } from './bootstrapV3';
import * as path from 'path';
import * as fs from 'fs';

const PROJECT_ROOT = path.resolve(__dirname, '../../');
const EXTENSION_PATH = PROJECT_ROOT;

async function bootstrapV3Entry(): Promise<void> {
    logInfo('[BOOTSTRAP V3] Starting Signal Gate AI V3...');
    const startTime = Date.now();

    // 0. PostgreSQL connection
    await testConnection();
    logInfo('[BOOTSTRAP V3] PostgreSQL connection verified');

    // 1. Load config
    const rootConfigDir = path.join(PROJECT_ROOT, 'config');
    const backendConfigDir = path.join(PROJECT_ROOT, 'backend', 'config');
    const finalConfigDir = fs.existsSync(path.join(rootConfigDir, 'my-settings.yaml'))
        ? rootConfigDir
        : backendConfigDir;

    const config = loadAllConfigs(finalConfigDir);
    const secrets = loadSecrets();
    logInfo(`[BOOTSTRAP V3] Config loaded from: ${finalConfigDir}`);

    // 2. Bootstrap V3 — wire all components
    const result: BootstrapV3Result = await bootstrapV3(config, EXTENSION_PATH);
    logInfo('[BOOTSTRAP V3] All V3 components wired');

    // 4. Start backend server (Port 3101) + wire components
    setV3Result(result);
    startBackendServer(3101);

    // 5. Pre-flight: exchange connection
    try {
        await result.adapter.fetchTicker('BTC/USDT:USDT');
        logInfo('[BOOTSTRAP V3] Exchange connection OK');
    } catch (err: any) {
        logWarn(`[BOOTSTRAP V3] Exchange API issue (non-fatal): ${err.message}`);
    }

    // 7. Memory monitoring
    const MEMORY_WARNING = 1200 * 1024 * 1024;
    const MEMORY_CRITICAL = 1500 * 1024 * 1024;
    const memInterval = setInterval(() => {
        const mem = process.memoryUsage();
        const rss = mem.rss;
        logInfo(`[MemoryMonitor] RSS: ${(rss / 1024 / 1024).toFixed(0)} MB`);
        if (rss > MEMORY_CRITICAL) {
            logError('[MemoryMonitor] CRITICAL — RSS exceeds 1500MB threshold');
        } else if (rss > MEMORY_WARNING) {
            logWarn(`[MemoryMonitor] WARNING — RSS ${(rss / 1024 / 1024).toFixed(0)} MB exceeds 1200MB`);
        }
    }, 5 * 60 * 1000);
    logInfo('[BOOTSTRAP V3] Memory monitor started (5m interval)');

    // 9. Bootstrap report
    const duration = (Date.now() - startTime) / 1000;
    logInfo(`[BOOTSTRAP V3] Complete in ${duration.toFixed(1)}s`);

    // 9.5. Alert system ready
    result.alertManager.onSystemReady(
        config.exchange.testnet ? 'TESTNET' : 'MAINNET',
        config.exchange.name || 'unknown',
    );

    // Store global references for shutdown
    globalThis._v3Result = result;
    globalThis._cleanupIntervals = [memInterval];

    // 10. SIGINT handler
    process.on('SIGINT', async () => {
        logInfo('[BOOTSTRAP V3] Shutting down...');
        logExitAudit({ event: 'shutdown', trigger: 'SIGINT', uptime_ms: process.uptime() * 1000 });
        (globalThis._cleanupIntervals as NodeJS.Timeout[]).forEach(clearInterval);
        result.marketDataStore.stop();
        result.workers.manager.stopAll();
        logInfo('[BOOTSTRAP V3] All workers + MarketDataStore stopped');
        process.exit(0);
    });
}

// Export for testing
export { bootstrapV3Entry };

// Auto-start when run directly
if (require.main === module) {
    bootstrapV3Entry().catch(err => {
        logError('[BOOTSTRAP V3] Fatal error:', err);
        process.exit(1);
    });
}
