#!/usr/bin/env node
/**
 * System Monitor - Trưởng Nhóm Ca Trực
 * Simple JS version
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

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

function log(color, message) {
    console.log(`${color}${message}${COLORS.reset}`);
}

function bold(message) {
    return `${COLORS.bold}${message}${COLORS.reset}`;
}

function checkBackendHealth() {
    try {
        const response = execSync('curl -s http://localhost:3101/health', { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
        const data = JSON.parse(response);
        return {
            running: data.status === 'ok',
            port: 3101,
            providers: data.providers || {},
        };
    } catch (error) {
        return { running: false, port: 3101, providers: {} };
    }
}

function checkWorkers(logPath) {
    const workers = {
        scanner: { status: 'unknown', lastCycle: null },
        entry: { status: 'unknown', lastCycle: null },
        position: { status: 'unknown', lastCycle: null },
    };

    try {
        if (!fs.existsSync(logPath)) return workers;

        const logContent = fs.readFileSync(logPath, 'utf-8');
        const lines = logContent.split('\n').slice(-500);

        ['ScannerWorker', 'EntryWorker', 'PositionWorker'].forEach(workerName => {
            const key = workerName.replace('Worker', '').toLowerCase();
            const pattern = new RegExp(`\\[(${workerName})\\].*?=== Cycle (started|completed)`);
            const matches = lines.filter(line => pattern.test(line));
            const lastMatch = matches[matches.length - 1];

            if (lastMatch) {
                const timestampMatch = lastMatch.match(/^\[([^\]]+)\]/);
                const timestamp = timestampMatch ? timestampMatch[1] : 'unknown';
                workers[key] = {
                    lastCycle: timestamp,
                    status: lastMatch.includes('started') ? 'running' : 'idle',
                };
            }
        });
    } catch (error) {
        // Ignore
    }

    return workers;
}

function checkDatabase(dbPath) {
    const result = { walMode: false, openPositions: 0, pendingPredictions: 0 };

    try {
        const walCheckPath = dbPath.replace('.db', '-wal');
        result.walMode = fs.existsSync(walCheckPath);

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
    } catch (error) {
        // Ignore
    }

    return result;
}

function getPendingPredictions(dbPath) {
    try {
        const output = execSync(
            `sqlite3 "${dbPath}" "SELECT symbol, direction, confidence, created_at FROM pending_predictions WHERE status='PENDING' ORDER BY created_at DESC LIMIT 5;"`,
            { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] }
        );
        const lines = output.trim().split('\n').filter(line => line);
        return lines.map(line => {
            const [symbol, direction, confidence, createdAt] = line.split('|');
            return { symbol, direction, confidence, createdAt };
        });
    } catch (e) {
        return [];
    }
}

function getRecentLogs(logPath) {
    const recentErrors = [];
    const recentWarnings = [];

    try {
        if (!fs.existsSync(logPath)) return { recentErrors, recentWarnings };

        const logContent = fs.readFileSync(logPath, 'utf-8');
        const lines = logContent.split('\n').slice(-200);

        return {
            recentErrors: lines.filter(line => line.includes('[ERROR]')).slice(-5),
            recentWarnings: lines.filter(line => line.includes('[WARN]')).slice(-5),
        };
    } catch (e) {
        return { recentErrors, recentWarnings };
    }
}

function runSystemMonitor() {
    log(COLORS.cyan, bold('\n═══════════════════════════════════════════════════════════'));
    log(COLORS.cyan, bold('🔍 SIGNAL GATE AI - HỆ THỐNG MONITOR'));
    log(COLORS.cyan, bold('═══════════════════════════════════════════════════════════\n'));

    const backendPath = path.join(__dirname, '../backend');
    const dbPath = path.join(backendPath, 'data/signal-gate.db');
    const logPath = path.join(backendPath, 'logs/backend.log');

    // 1. Backend Health
    log(COLORS.blue, bold('1. BACKEND HEALTH'));
    const backend = checkBackendHealth();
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
    const workers = checkWorkers(logPath);

    const workerInfo = [
        { name: 'ScannerWorker', key: 'scanner', interval: '15 phút' },
        { name: 'EntryWorker', key: 'entry', interval: '5 phút' },
        { name: 'PositionWorker', key: 'position', interval: '2 phút' },
    ];

    for (const worker of workerInfo) {
        const w = workers[worker.key];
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
    const db = checkDatabase(dbPath);
    log(COLORS.green, `✓ WAL Mode: ${db.walMode ? 'Enabled' : 'Disabled'}`);
    log(COLORS.green, `  Open Positions: ${db.openPositions}`);
    log(COLORS.green, `  Pending Predictions: ${db.pendingPredictions}`);
    console.log();

    // 4. Pending Predictions
    log(COLORS.blue, bold('4. PENDING PREDICTIONS'));
    const predictions = getPendingPredictions(dbPath);
    if (predictions.length > 0) {
        for (const p of predictions) {
            log(COLORS.green, `  ${p.symbol} | ${p.direction} | ${p.confidence} | ${p.createdAt}`);
        }
    } else {
        log(COLORS.yellow, '  No pending predictions');
    }
    console.log();

    // 5. Recent Logs
    log(COLORS.blue, bold('5. RECENT LOGS'));
    const logs = getRecentLogs(logPath);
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
runSystemMonitor();
