#!/usr/bin/env node
/**
 * Claude Code Monitor - Dynamic Interval với /schedule
 *
 * Usage: node scripts/monitor-claude.js
 * Output: JSON status + next interval (seconds)
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKEND_URL = 'http://localhost:3101/health';
const DB_PATH = path.join(__dirname, '../data/signal-gate.db');
const LOG_PATH = path.join(__dirname, '../logs/backend.log');
const STATE_FILE = path.join(__dirname, '../.claude-monitor.json');

/**
 * Run shell command safely
 */
function run(cmd, timeout = 5000) {
  try {
    return execSync(cmd, {
      encoding: 'utf-8',
      cwd: path.join(__dirname, '..'),
      timeout,
      stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
  } catch (err) {
    return '';
  }
}

/**
 * Calculate dynamic interval
 */
function calculateInterval(positions, pending, hasError, hasDuplicate) {
  if (hasError) return { seconds: 0, label: 'IMMEDIATE' };
  if (hasDuplicate) return { seconds: 30, label: '30s_DUPLICATE' };
  if (positions > 3 || pending > 5) return { seconds: 30, label: '30s_CRITICAL' };
  if (positions >= 1 || pending >= 1) return { seconds: 120, label: '2m_ACTIVE' };
  return { seconds: 300, label: '5m_NORMAL' };
}

// ============= MAIN =============

// Step 1: Check health
let isHealthy = false;
try {
  const healthRes = run(`curl -s --max-time 5 ${BACKEND_URL}`);
  const status = healthRes.includes('"status":"ok"') || healthRes.includes('"status": "ok"');
  isHealthy = status;
} catch (e) {
  isHealthy = false;
}

// Step 2: Query DB
let positions = 0, pending = 0;
try {
  const dbOutput = run(`sqlite3 ${DB_PATH} "SELECT COUNT(*) FROM open_positions; SELECT COUNT(*) FROM pending_predictions WHERE status='PENDING';"`);
  const [posStr, pendStr] = dbOutput.split('\n');
  positions = parseInt(posStr) || 0;
  pending = parseInt(pendStr) || 0;
} catch (e) {
  // DB query failed
}

// Step 3: Check logs — only actual ERRORs, not warnings
const errorLogs = run(`tail -50 ${LOG_PATH} 2>/dev/null | grep -iE "\\[ERROR\\]|\\[FATAL\\]|\\[CRITICAL\\]|exception|crash|oom|heap out" | tail -5`);
const hasError = errorLogs.toLowerCase().includes('[error]') || errorLogs.toLowerCase().includes('fatal') || errorLogs.toLowerCase().includes('exception');
const hasDuplicate = errorLogs.toLowerCase().includes('duplicate');

// Step 4: Calculate interval
const interval = calculateInterval(positions, pending, hasError, hasDuplicate);

// Step 5: Output JSON for Claude to parse
const result = {
  timestamp: new Date().toISOString(),
  healthy: isHealthy,
  positions,
  pending,
  hasError,
  hasDuplicate,
  interval: interval.seconds,
  intervalLabel: interval.label,
  summary: `Backend: ${isHealthy ? '✅' : '❌'} | Positions: ${positions} | Pending: ${pending} | Next: ${interval.label}`
};

console.log(JSON.stringify(result, null, 2));

// Step 6: Update state file
try {
  fs.writeFileSync(STATE_FILE, JSON.stringify({
    lastCheck: new Date().toISOString(),
    ...result
  }, null, 2));
} catch (e) {
  // Ignore state write errors
}

process.exit(0);

// Step 7: Output schedule instruction for Claude Code
// This will be parsed by the parent process to schedule next check
console.log(`\n[MONITOR_SCHEDULE] ${interval.seconds}`);
