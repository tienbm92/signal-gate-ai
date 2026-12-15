#!/usr/bin/env node
/**
 * Overnight Monitor — Persistent process với tự schedule
 * Chạy liên tục, tự wake up đúng giờ không cần cron/at
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKEND_URL = 'http://localhost:3101';
const DB_PATH = path.join(__dirname, '../data/signal-gate.db');
const LOG_PATH = path.join(__dirname, '../logs/backend.log');
const STATE_FILE = path.join(__dirname, '../.monitor-state.json');

function run(cmd, timeout = 10000) {
  try {
    return execSync(cmd, {
      encoding: 'utf-8',
      cwd: path.join(__dirname, '..'),
      timeout: timeout,
      stdio: ['pipe', 'pipe', 'pipe']
    }).trim();
  } catch (err) {
    console.log(`[Monitor] Command failed: ${err.message}`);
    return '';
  }
}

function calculateInterval(positions, pending, hasError, hasDuplicate) {
  if (hasError) return { seconds: 30, label: '30s (Error)' };
  if (hasDuplicate) return { seconds: 30, label: '30s (Duplicate)' };
  if (positions > 3 || pending > 5) return { seconds: 30, label: '30s (Critical)' };
  if (positions >= 1 || pending >= 1) return { seconds: 120, label: '2m (Active)' };
  return { seconds: 300, label: '5m (Normal)' };
}

function now() {
  const d = new Date();
  return d.toTimeString().split(' ')[0];
}

let iteration = 0;

function runMonitor() {
  console.log('\n' + '='.repeat(60));
  console.log(`🌙 OVERNIGHT MONITOR — ${new Date().toISOString()}`);
  console.log('='.repeat(60) + '\n');

  // Read state
  let state = { iteration: 0 };
  try {
    state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
  } catch (e) {}

  iteration = state.iteration + 1;
  console.log(`[Monitor] Running iteration #${iteration}...`);

  // Check health
  const health = run(`curl -s ${BACKEND_URL}/health | jq -r '.status'`);
  const isHealthy = health === 'ok';

  // Query database
  const dbOutput = run(`sqlite3 ${DB_PATH} "SELECT COUNT(*) FROM open_positions; SELECT COUNT(*) FROM pending_predictions WHERE status='PENDING';"`);
  const [positionsStr, pendingStr] = dbOutput.split('\n');
  const positions = parseInt(positionsStr) || 0;
  const pending = parseInt(pendingStr) || 0;

  // Check errors
  const errorLogs = run(`tail -30 ${LOG_PATH} | grep -iE "error|warn|critical|duplicate" | head -3`);
  const hasError = errorLogs.toLowerCase().includes('error') || errorLogs.toLowerCase().includes('critical');
  const hasDuplicate = errorLogs.toLowerCase().includes('duplicate');

  // Calculate interval
  const interval = calculateInterval(positions, pending, hasError, hasDuplicate);

  // Report
  console.log(`
## 📊 MONITOR ITERATION #${iteration} — ${now()}
| Checkpoint | Kết Quả |
|------------|---------|
| Backend | ${isHealthy ? '✅ OK' : '❌ DOWN'} |
| Open Positions | ${positions} |
| Pending | ${pending} |
| Workers | ${isHealthy ? '✅ Running' : '❌ Stopped'} |
| Issues | ${hasError ? errorLogs.split('\\n')[0] : 'None'} |
| Next Check | ~${interval.label} |
`);

  // Handle crash
  if (!isHealthy) {
    console.log('🚨 Backend crashed! Restarting...');
    try {
      execSync(`cd ${path.join(__dirname, '..')} && ./scripts/start.sh`, { stdio: 'inherit' });
    } catch (err) {
      console.error('Failed to restart:', err.message);
    }
  }

  // Update state
  state.iteration = iteration;
  state.lastInterval = interval.seconds;
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

  // Schedule next run
  console.log(`⏰ Next check in ~${interval.seconds}s`);
  console.log(`[Monitor] Sleeping for ${interval.seconds}s...`);

  setTimeout(runMonitor, interval.seconds * 1000);
}

// Start
console.log('🚀 Overnight Monitor starting...');
console.log('Press Ctrl+C to stop');
runMonitor();
