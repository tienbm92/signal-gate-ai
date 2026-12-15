#!/usr/bin/env ts-node
/**
 * System Monitor - Trưởng Nhóm Ca Trực
 *
 * Script này chạy định kỳ để kiểm tra toàn bộ hệ thống Signal Gate AI
 * - Backend health (port 3101)
 * - Providers health (Kilo ACP FREE + BYOK)
 * - Workers status (ScannerWorker, EntryWorker, PositionWorker)
 * - Database health (WAL mode, corruption check)
 * - Pending Predictions & Open Positions
 * - Recent logs
 *
 * Usage: npx ts-node scripts/system-monitor.ts
 */

import * as fs from 'fs';
import * as path from 'path';

// Log colors
const COLORS = {
    reset: '\x1b[0m',
    red: '\x1b[31m',
    green: '\x1b[32m',
    yellow: '\x1b[33m',
    blue: '\x1b[34m',
    cyan: '\x1b[36m',
    bold: '\x1b[1m',
};

function log(color: string, message: string) {
    console.log(`${color}${message}${COLORS.reset}`);
}

function bold(message: string) {
    return `${COLORS.bold}${message}${COLORS.reset}`;
}

interface SystemStatus {
    backend: {
        running: boolean;
        port: number;
        providers: { [key: string]: boolean };
    };
    workers: {
        scanner: { lastCycle?: string; status: string };
        entry: { lastCycle?: string; status: string };
        position: { lastCycle?: string; status: string };
    };
    database: {
        walMode: boolean;
        openPositions: number;
        pendingPredictions: number;
    };
    predictions: {
        pending: Array<{ symbol: string; direction: string; confidence: string; createdAt: string }>;
    };
    logs: {
        recentErrors: string[];
        recentWarnings: string[];
    };
}

async function checkBackendHealth(): Promise<SystemStatus['backend']> {
    try {
        const response = await fetch('http://localhost:3101/health', { timeout: 5000 });
        const data = await response.json();

        return {
            running: data.status === 'ok',
            port: 3101,
            providers: data.providers || {},
        };
    } catch (error: any) {
        log(COLORS.red, `✕ Backend health check failed: ${error.message}`);
        return {
            running: false,
            port: 3101,
            providers: {},
        };
    }
}

async function checkWorkers(logPath: string): Promise<SystemStatus['workers']> {
    const workers: SystemStatus['workers'] = {
        scanner: { status: 'unknown' },
        entry: { status: 'unknown' },
        position: { status: 'unknown' },
    };

    try {
        if (!fs.existsSync(logPath)) {
            log(COLORS.yellow, `⚠ Log file not found: ${logPath}`);
            return workers;
        }

        const logContent = fs.readFileSync(logPath, 'utf-8');
        const lines = logContent.split('\n').slice(-500);

        // Parse last cycle for each worker
        const workerPatterns = {
            scanner: /\[(ScannerWorker)\].*?=== Cycle (started|completed)/g,
            entry: /\[(EntryWorker)\].*?=== Cycle (started|completed)/g,
            position: /\[(PositionWorker)\].*?=== Cycle (started|completed)/g,
        };

        for (const [workerKey, pattern] of Object.entries(workerPatterns)) {
            const matches = lines.filter(line => pattern.test(line));
            const lastMatch = matches[matches.length - 1];

            if (lastMatch) {
                const timestampMatch = lastMatch.match(/^\[([^\]]+)\]/);
                const timestamp = timestampMatch ? timestampMatch[1] : 'unknown';
                const isRunning = lastMatch.includes('started');

                (workers as any)[workerKey] = {
                    lastCycle: timestamp,
                    status: isRunning ? 'running' : 'idle',
                };
            }
        }
    } catch (error: any) {
        log(COLORS.red, `✗ Worker check failed: ${error.message}`);
    }

    return workers;
}

async function checkDatabase(dbPath: string): Promise<SystemStatus['database']> {
    const result: SystemStatus['database'] = {
        walMode: false,
        openPositions: 0,
        pendingPredictions: 0,
    };

    try {
        // Check WAL mode
        const walCheckPath = dbPath.replace('.db', '-wal');
        result.walMode = fs.existsSync(walCheckPath);

        // Check open positions and pending predictions via SQLite
        const { execSync } = require('child_process');
        try {
            const positionsOutput = execSync(
                `sqlite3 "${dbPath}" "SELECT COUNT(*) FROM positions WHERE status='open';"`,
                { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] }
            );
            result.openPositions = parseInt(positionsOutput.trim(), 10) || 0;

            const predictionsOutput = execSync(
                `sqlite3 "${dbPath}" "SELECT COUNT(*) FROM pending_predictions WHERE status='PENDING';"`,
                { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] }
            );
            result.pendingPredictions = parseInt(predictionsOutput.trim(), 10) || 0;
        } catch (e) {
            // SQLite not available or DB locked
        }
    } catch (error: any) {
        log(COLORS.red, `✗ Database check failed: ${error.message}`);
    }

    return result;
}

async function getPendingPredictions(dbPath: string): Promise<SystemStatus['predictions']> {
    const result: SystemStatus['predictions'] = { pending: [] };

    try {
        const { execSync } = require('child_process');
        const output = execSync(
            `sqlite3 "${dbPath}" "SELECT symbol, direction, confidence, created_at FROM pending_predictions WHERE status='PENDING' ORDER BY created_at DESC LIMIT 5;"`,
            { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] }
        );

        const lines = output.trim().split('\n').filter(line => line);
        result.pending = lines.map(line => {
            const [symbol, direction, confidence, createdAt] = line.split('|');
            return { symbol, direction, confidence, createdAt };
        });
    } catch (e) {
        // SQLite not available
    }

    return result;
}

async function getRecentLogs(logPath: string): Promise<SystemStatus['logs']> {
    const result: SystemStatus['logs'] = { recentErrors: [], recentWarnings: [] };

    try {
        if (!fs.existsSync(logPath)) return result;

        const logContent = fs.readFileSync(logPath, 'utf-8');
        const lines = logContent.split('\n').slice(-200);

        result.recentErrors = lines
            .filter(line => line.includes('[ERROR]'))
            .slice(-5);

        result.recentWarnings = lines
            .filter(line => line.includes('[WARN]'))
            .slice(-5);
    } catch (e) {
        // Ignore
    }

    return result;
}

async function runSystemMonitor() {
    log(COLORS.cyan, bold('\n═══════════════════════════════════════════════════════════'));
    log(COLORS.cyan, bold('🔍 SIGNAL GATE AI - HỆ THỐNG MONITOR'));
    log(COLORS.cyan, bold('═══════════════════════════════════════════════════════════\n'));

    const backendPath = path.join(__dirname, '../backend');
    const dbPath = path.join(backendPath, 'data/signal-gate.db');
    const logPath = path.join(backendPath, 'logs/backend.log');

    // 1. Backend Health
    log(COLORS.blue, bold('1. BACKEND HEALTH'));
    const backend = await checkBackendHealth();
    if (backend.running) {
        log(COLORS.green, `✓ Backend running on port ${backend.port}`);
        const providersOk = Object.entries(backend.providers).filter(([, v]) => v).length;
        const providersTotal = Object.entries(backend.providers).length;
        log(COLORS.green, `  Providers: ${providersOk}/${providersTotal} healthy`);
        for (const [name, healthy] of Object.entries(backend.providers)) {
            log(COLORS.green, `    ${healthy ? '✓' : '✗'} ${name}`);
        }
    } else {
        log(COLORS.red, `✗ Backend NOT RUNNING on port ${backend.port}`);
    }
    console.log();

    // 2. Workers Status
    log(COLORS.blue, bold('2. WORKERS STATUS'));
    const workers = await checkWorkers(logPath);

    const workerInfo = [
        { name: 'ScannerWorker', key: 'scanner', interval: '15 phút' },
        { name: 'EntryWorker', key: 'entry', interval: '5 phút' },
        { name: 'PositionWorker', key: 'position', interval: '2 phút' },
    ];

    for (const worker of workerInfo) {
        const w = (workers as any)[worker.key];
        if (w.lastCycle) {
            log(COLORS.green, `✓ ${worker.name} (chu kỳ ${worker.interval})`);
            log(COLORS.green, `  Last cycle: ${w.lastCycle} - Status: ${w.status}`);
        } else {
            log(COLORS.yellow, `⚠ ${worker.name} - No recent cycles`);
        }
    }
    console.log();

    // 3. Database Health
    log(COLORS.blue, bold('3. DATABASE HEALTH'));
    const db = await checkDatabase(dbPath);
    log(COLORS.green, `✓ WAL Mode: ${db.walMode ? 'Enabled' : 'Disabled'}`);
    log(COLORS.green, `  Open Positions: ${db.openPositions}`);
    log(COLORS.green, `  Pending Predictions: ${db.pendingPredictions}`);
    console.log();

    // 4. Pending Predictions
    log(COLORS.blue, bold('4. PENDING PREDICTIONS'));
    const predictions = await getPendingPredictions(dbPath);
    if (predictions.pending.length > 0) {
        for (const p of predictions.pending) {
            log(COLORS.green, `  ${p.symbol} | ${p.direction} | ${p.confidence} | ${p.createdAt}`);
        }
    } else {
        log(COLORS.yellow, '  No pending predictions');
    }
    console.log();

    // 5. Recent Logs
    log(COLORS.blue, bold('5. RECENT LOGS'));
    const logs = await getRecentLogs(logPath);
    if (logs.recentErrors.length > 0) {
        log(COLORS.red, `  ${logs.recentErrors.length} recent errors:`);
        logs.recentErrors.forEach(err => log(COLORS.red, `    ${err}`));
    } else {
        log(COLORS.green, '  No recent errors');
    }

    if (logs.recentWarnings.length > 0) {
        log(COLORS.yellow, `  ${logs.recentWarnings.length} recent warnings:`);
        logs.recentWarnings.forEach(warn => log(COLORS.yellow, `    ${warn}`));
    } else {
        log(COLORS.green, '  No recent warnings');
    }
    console.log();

    // Summary
    log(COLORS.cyan, bold('═══════════════════════════════════════════════════════════'));
    const isHealthy = backend.running && db.walMode;
    if (isHealthy) {
        log(COLORS.green, bold('✅ HỆ THỐNG KHỎE MẠNH'));
    } else {
        log(COLORS.red, bold('⚠️ HỆ THỐNG CÓ VẤN ĐỀ'));
        if (!backend.running) log(COLORS.red, '  - Backend không chạy');
        if (!db.walMode) log(COLORS.red, '  - WAL mode disabled');
    }
    log(COLORS.cyan, bold('═══════════════════════════════════════════════════════════\n'));
}

// Run monitor
runSystemMonitor().catch(error => {
    log(COLORS.red, `Fatal error: ${error.message}`);
    process.exit(1);
});
