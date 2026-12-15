import { bootstrapV3Entry } from './indexV3';
import { logError, logInfo, logWarn } from './observation/logger';
import * as fs from 'fs';
import * as path from 'path';

// ═══════════════════════════════════════════════════════════════════════════
// Crash/Silent-Death Diagnostic Logging
// ═══════════════════════════════════════════════════════════════════════════

const CRASH_LOG = path.resolve(__dirname, '../../logs/crash.log');

function writeCrashLog(reason: string, detail?: unknown) {
    const ts = new Date().toISOString();
    const msg = `[${ts}] CRASH: ${reason}\nPID: ${process.pid}\nRSS: ${(process.memoryUsage().rss / 1024 / 1024).toFixed(0)} MB\n${detail ? JSON.stringify(detail, null, 2) : ''}\n${'─'.repeat(60)}\n`;
    fs.appendFileSync(CRASH_LOG, msg);
}

// NOTE: Process lifecycle handlers (SIGTERM, SIGINT, uncaughtException,
// unhandledRejection) are managed exclusively in logger.ts to avoid
// "write after end" conflicts from duplicate handlers.
// writeCrashLog() is called inline BEFORE logger.ts initiates shutdown.

// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// V3 Bootstrap — Entry point
// ═══════════════════════════════════════════════════════════════════════════

logInfo(`[BOOTSTRAP] Process started (PID: ${process.pid}, Node: ${process.version})`);

bootstrapV3Entry().catch(err => {
    logError(`[BOOTSTRAP] Fatal error: ${err.message}`);
    process.exit(1);
});
