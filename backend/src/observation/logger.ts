/**
 * Logger — Winston-based với correlation ID, dual format, durable flush
 *
 * Output:
 *   1. Console (stdout/stderr, colored)
 *   2. logs/backend.log — text format, tương thích log parsing/scripts cũ
 *   3. logs/structured.jsonl — JSON lines, machine-parseable, SOC monitoring
 *   4. logs/error.log — separate error file
 *   5. logs/security.jsonl — security events (auth, unauthorized)
 *   6. logs/performance.jsonl — latency metrics (LLM, exchange, DB)
 *   7. logs/exit-audit.log — trade exit events (JSON, 90d retention)
 *
 * Correlation ID: AsyncLocalStorage để track request xuyên suốt hệ thống
 * Durable: Flush on SIGTERM/SIGINT, sync flush cho critical events
 */

import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import * as path from 'path';
import * as fs from 'fs';
import { AsyncLocalStorage } from 'async_hooks';

// ─── Correlation ID (AsyncLocalStorage) ──────────────────────────────────────
export interface LogContext {
  correlationId?: string;
  userId?: string;
  requestId?: string;
  [key: string]: unknown;
}

const asyncLocalStorage = new AsyncLocalStorage<LogContext>();

/** Get current correlation context */
export function getLogContext(): LogContext {
  return asyncLocalStorage.getStore() || {};
}

/** Run a function with a specific correlation context */
export function withCorrelation<T>(ctx: LogContext, fn: () => T): T {
  return asyncLocalStorage.run(ctx, fn);
}

/** Set correlation ID for current async context */
export function setCorrelationId(id: string): void {
  const store = asyncLocalStorage.getStore() || {};
  store.correlationId = id;
  asyncLocalStorage.enterWith(store);
}

// ─── Config ──────────────────────────────────────────────────────────────────
const LOG_DIR = path.resolve(__dirname, '../../logs');
const ARCHIVE_DIR = path.resolve(__dirname, '../../logs/archive');

function ensureDirs(): void {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
  if (!fs.existsSync(ARCHIVE_DIR)) fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
}
ensureDirs();

// ─── Formats ─────────────────────────────────────────────────────────────────
/** Text format — tương thích với existing log parsing/scripts */
const textFormat = winston.format.printf(({ timestamp, level, message, label, correlationId }) => {
  const ts = (timestamp as string).replace('T', ' ').split('.')[0];
  const prefix = label ? `[${label}] ` : '';
  const corr = correlationId ? ` [${correlationId}]` : '';
  return `[${ts}] [${(level as string).toUpperCase()}]${corr} ${prefix}${message}`;
});

/** JSON format — cho structured logging (machine-parseable) */
const jsonFormat = winston.format.printf((info) => {
  const { timestamp, level, message, label, correlationId, userId, ...meta } = info;
  const entry: Record<string, unknown> = {
    ts: timestamp,
    level: level.toUpperCase(),
    msg: typeof message === 'string' ? message : JSON.stringify(message),
  };
  if (label) entry.component = label;
  if (correlationId) entry.correlationId = correlationId;
  if (userId) entry.userId = userId;
  if (Object.keys(meta).length > 0) {
    // Strip internal winston keys
    for (const key of Object.keys(meta)) {
      if (!key.startsWith('__') && key !== 'message' && key !== 'level') {
        entry[key] = meta[key];
      }
    }
  }
  return JSON.stringify(entry);
});

// ─── Winston Logger Instance ────────────────────────────────────────────────
const winstonLogger = winston.createLogger({
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
  ),
  exitOnError: false,
  transports: [
    // 1. Console output (stderr for error/warn, stdout for info/debug)
    new winston.transports.Console({
      format: textFormat,
      stderrLevels: ['error', 'warn'],
    }),

    // 2. backend.log — text, daily rotation, 10MB max per file, 7 days
    new DailyRotateFile({
      dirname: LOG_DIR,
      filename: 'backend.log',
      datePattern: 'YYYY-MM-DD',
      maxSize: '10m',
      maxFiles: '7d',
      zippedArchive: true,
      level: 'info',
      format: textFormat,
    }),

    // 3. structured.jsonl — JSON lines, machine-parseable, 30 days
    new DailyRotateFile({
      dirname: LOG_DIR,
      filename: 'structured.jsonl',
      datePattern: 'YYYY-MM-DD',
      maxSize: '20m',
      maxFiles: '30d',
      zippedArchive: true,
      level: 'info',
      format: jsonFormat,
    }),

    // 4. error.log — separate error file, 7 days
    new DailyRotateFile({
      dirname: LOG_DIR,
      filename: 'error.log',
      datePattern: 'YYYY-MM-DD',
      maxSize: '5m',
      maxFiles: '7d',
      zippedArchive: true,
      level: 'error',
      format: winston.format.combine(
        winston.format.errors({ stack: true }),
        textFormat,
      ),
    }),
  ],
});

// ─── Security Transport (security.jsonl) ─────────────────────────────────────
const securityFilter = winston.format((info) => {
  if (info.label === 'Security') return info;
  return false;
})();

winstonLogger.add(new DailyRotateFile({
  dirname: LOG_DIR,
  filename: 'security.jsonl',
  datePattern: 'YYYY-MM-DD',
  maxSize: '5m',
  maxFiles: '90d',
  zippedArchive: true,
  level: 'info',
  format: winston.format.combine(
    securityFilter,
    jsonFormat,
  ),
}));

// ─── Performance Transport (performance.jsonl) ───────────────────────────────
const perfFilter = winston.format((info) => {
  if (info.label === 'Performance') return info;
  return false;
})();

winstonLogger.add(new DailyRotateFile({
  dirname: LOG_DIR,
  filename: 'performance.jsonl',
  datePattern: 'YYYY-MM-DD',
  maxSize: '10m',
  maxFiles: '30d',
  zippedArchive: true,
  level: 'info',
  format: winston.format.combine(
    perfFilter,
    jsonFormat,
  ),
}));

// ─── Exit Audit Transport (exit-audit.log, JSON, 90d) ────────────────────────
const exitAuditFilter = winston.format((info) => {
  if (info.label === 'ExitAudit') return info;
  return false;
})();

const jsonExitFormat = winston.format.printf(({ timestamp, level, message }) => {
  try {
    const msg = typeof message === 'string' ? message : JSON.stringify(message);
    const data = JSON.parse(msg);
    return JSON.stringify({ ts: timestamp, level, ...data });
  } catch {
    const msg = typeof message === 'string' ? message : JSON.stringify(message);
    return JSON.stringify({ ts: timestamp, level, raw: msg });
  }
});

winstonLogger.add(new DailyRotateFile({
  dirname: LOG_DIR,
  filename: 'exit-audit.log',
  datePattern: 'YYYY-MM-DD',
  maxSize: '2m',
  maxFiles: '90d',
  zippedArchive: false,
  level: 'info',
  format: winston.format.combine(
    exitAuditFilter,
    jsonExitFormat,
  ),
}));

// ─── Durable: Flush on process exit ──────────────────────────────────────────
let isShuttingDown = false;
let _signalHandlersRegistered = false;

function flushAndExit(code: number): void {
  if (isShuttingDown) return;
  isShuttingDown = true;
  winstonLogger.on('finish', () => process.exit(code));
  winstonLogger.end();
  // Fallback: force exit after 2s if flush doesn't complete
  setTimeout(() => process.exit(code), 2000);
}

/**
 * Register process lifecycle handlers — called once at module load.
 * Global flag prevents duplicate handlers if logger is imported multiple times.
 */
function registerProcessHandlers(): void {
  if (_signalHandlersRegistered) return;
  _signalHandlersRegistered = true;

  process.on('SIGTERM', () => {
    logInfo('[Logger] SIGTERM received — flushing logs');
    flushAndExit(0);
  });
  process.on('SIGINT', () => {
    logInfo('[Logger] SIGINT received — flushing logs');
    flushAndExit(0);
  });
  process.on('uncaughtException', (err) => {
    if (!isShuttingDown) {
      logError('[Logger] Uncaught exception:', err);
      flushAndExit(1);
    }
  });
  process.on('unhandledRejection', (reason) => {
    if (!isShuttingDown) {
      logError('[Logger] Unhandled rejection:', reason instanceof Error ? reason : new Error(String(reason)));
      flushAndExit(1);
    }
  });
  process.on('SIGHUP', () => {
    logInfo('[Logger] SIGHUP received — reopening log transports');
    for (const transport of winstonLogger.transports) {
      if ('close' in transport && typeof transport.close === 'function') {
        transport.close();
      }
    }
  });
}

registerProcessHandlers();

// ─── Public API ──────────────────────────────────────────────────────────────

export function logInfo(message: string, ...args: unknown[]): void {
  if (isShuttingDown) { console.log(message, ...args); return; }
  const ctx = getLogContext();
  const extra = formatArgs(args);
  winstonLogger.info(`${message}${extra}`, ctx);
}

export function logWarn(message: string, ...args: unknown[]): void {
  if (isShuttingDown) { console.warn(message, ...args); return; }
  const ctx = getLogContext();
  const extra = formatArgs(args);
  winstonLogger.warn(`${message}${extra}`, ctx);
}

export function logError(message: string, ...args: unknown[]): void {
  if (isShuttingDown) { console.error(message, ...args); return; }
  const ctx = getLogContext();
  const extra = formatArgs(args);
  winstonLogger.error(`${message}${extra}`, ctx);
}

export function logDebug(message: string, ...args: unknown[]): void {
  if (isShuttingDown) { console.debug(message, ...args); return; }
  if (process.env.DEBUG !== 'true' && process.env.DEBUG_LLM !== 'true') return;
  const ctx = getLogContext();
  const extra = formatArgs(args);
  winstonLogger.debug(`${message}${extra}`, ctx);
}

export function logExitAudit(data: Record<string, unknown>): void {
  if (isShuttingDown) { console.log('[ExitAudit]', JSON.stringify(data)); return; }
  winstonLogger.info(JSON.stringify(data), { label: 'ExitAudit' });
}

export function getLogDir(): string {
  return LOG_DIR;
}

/**
 * Log a security event — writes to both backend.log and security.jsonl
 */
export function logSecurity(event: string, data: Record<string, unknown>): void {
  if (isShuttingDown) { console.log('[Security]', event, data); return; }
  const entry = { event, ...data, ts: new Date().toISOString() };
  winstonLogger.info(JSON.stringify(entry), { label: 'Security', ...data });
}

/**
 * Log a performance metric — writes to both backend.log and performance.jsonl
 */
export function logPerformance(operation: string, durationMs: number, meta: Record<string, unknown> = {}): void {
  if (isShuttingDown) { console.log(`[Perf] ${operation}: ${durationMs}ms`); return; }
  const entry = { operation, durationMs, ...meta, ts: new Date().toISOString() };
  const level = durationMs > 5000 ? 'warn' : 'info';
  const msg = `[Perf] ${operation}: ${durationMs}ms`;
  if (level === 'warn') {
    winstonLogger.warn(msg, { label: 'Performance', ...entry });
  } else {
    winstonLogger.info(msg, { label: 'Performance', ...entry });
  }
}

// ─── Internal Helpers ────────────────────────────────────────────────────────

function formatArgs(args: unknown[]): string {
  if (args.length === 0) return '';
  return ' ' + args.map(a => {
    if (a instanceof Error) {
      return `${a.message}\n${a.stack || ''}`;
    }
    return typeof a === 'string' ? a : JSON.stringify(a);
  }).join(' ');
}
