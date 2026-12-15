#!/usr/bin/env node
/**
 * Dynamic Monitor - Trigger-based, tự schedule lần check tiếp theo
 * Chạy mỗi 1 phút qua cron, chỉ thực thi khi đến thời gian
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const BACKEND_URL = 'http://localhost:3101';
const DB_PATH = path.join(__dirname, '../data/signal-gate.db');
const LOG_PATH = path.join(__dirname, '../logs/backend.log');
const STATE_FILE = path.join(__dirname, '../.monitor-state.json');

/**
 * Run shell command safely
 */
function run(cmd, timeout = 5000) {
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

/**
 * Calculate dynamic interval based on system state
 */
function calculateInterval(positions, pending, hasError, hasDuplicate) {
  if (hasError) return { seconds: 0, label: 'Immediate (Error)' };
  if (hasDuplicate) return { seconds: 30, label: '30s (Duplicate)' };
  if (positions > 3 || pending > 5) return { seconds: 30, label: '30s (Critical)' };
  if (positions >= 1 || pending >= 1) return { seconds: 120, label: '2m (Active)' };
  return { seconds: 300, label: '5m (Normal)' };
}

/**
 * Get current timestamp
 */
function now() {
  const d = new Date();
  return d.toTimeString().split(' ')[0];
}

/**
 * Format ISO timestamp
 */
function nowISO() {
  return new Date().toISOString();
}

// ============= MAIN =============

// Read state
let state = { nextMonitorTime: 0, iteration: 0, lastState: { positions: 0, pending: 0 } };
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
} catch (e) {
  console.log('[Monitor] First run or state file corrupted, initializing...');
}

const nowTs = Date.now();

// Check if it's time to run
if (nowTs < state.nextMonitorTime) {
  const waitSeconds = Math.round((state.nextMonitorTime - nowTs) / 1000);
  console.log(`[Monitor] Not yet. Next check in ~${waitSeconds}s (at ${new Date(state.nextMonitorTime).toTimeString().split(' ')[0]})`);
  process.exit(0);
}

// Time to run!
console.log('[Monitor] Triggered!');
state.iteration++;

// Step 1: Check health
const health = run(`curl -s ${BACKEND_URL}/health | jq -r '.status'`);
const isHealthy = health === 'ok';

// Step 2: Query database
const dbOutput = run(`sqlite3 ${DB_PATH} "SELECT COUNT(*) FROM open_positions; SELECT COUNT(*) FROM pending_predictions WHERE status='PENDING';"`);
const [positionsStr, pendingStr] = dbOutput.split('\n');
const positions = parseInt(positionsStr) || 0;
const pending = parseInt(pendingStr) || 0;

// Step 3: Check errors
const errorLogs = run(`tail -30 ${LOG_PATH} | grep -iE "error|warn|critical|duplicate" | head -3`);
const hasError = errorLogs.toLowerCase().includes('error') || errorLogs.toLowerCase().includes('critical');
const hasDuplicate = errorLogs.toLowerCase().includes('duplicate');

// Step 4: Calculate dynamic interval
const interval = calculateInterval(positions, pending, hasError, hasDuplicate);

// Step 5: Report
console.log(`
## 📊 MONITOR ITERATION #${state.iteration} — ${now()}
| Checkpoint | Kết Quả |
|------------|---------|
| Backend | ${isHealthy ? '✅ OK' : '❌ DOWN'} |
| Open Positions | ${positions} |
| Pending | ${pending} |
| Workers | ${isHealthy ? '✅ Running' : '❌ Stopped'} |
| Issues | ${hasError ? errorLogs.split('\\n')[0] : 'None'} |
| Next Check | ~${interval.label} |
`);

// Step 6: Handle errors
if (!isHealthy) {
  console.log('🚨 Backend crashed! Restarting...');
  try {
    execSync(`cd ${path.join(__dirname, '..')} && ./scripts/start.sh`, { stdio: 'inherit' });
    interval.seconds = 0; // Immediate recheck
  } catch (err) {
    console.error('Failed to restart backend:', err.message);
  }
}

// Step 7: Update state with next trigger time
state.nextMonitorTime = nowTs + (interval.seconds * 1000);
state.lastState = { positions, pending };
fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));

console.log(`⏰ Next check in ~${interval.seconds}s (at ${new Date(state.nextMonitorTime).toTimeString().split(' ')[0]})`);
console.log(`[Monitor] State updated. Iteration #${state.iteration} complete.`);

// Step 8: DISABLED - 'at' command requires admin permission
// Instead, rely on cronjob (* * * * *) to poll this script
// Script will exit early if not time yet (checked at line 72-76)
/*
const nextTime = new Date(state.nextMonitorTime);
const timeStr = nextTime.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit' });

console.log(`[Monitor] Scheduling next iteration via 'at' command...`);

try {
  const scriptPath = path.join(__dirname, 'monitor-trigger.js');
  const backendDir = path.join(__dirname, '..');

  const atScript = `cd ${backendDir} && node ${scriptPath}\n`;

  const { execSync } = require('child_process');
  execSync(`echo "${atScript.replace(/"/g, '\\\"')}" | at ${timeStr}`, {
    cwd: backendDir,
    encoding: 'utf-8'
  });

  console.log(`[Monitor] ✅ Scheduled for ${timeStr} (${interval.seconds}s from now)`);

} catch (err) {
  console.log(`[Monitor] ⚠️ 'at' command failed: ${err.message}`);
*/

console.log(`[Monitor] Next iteration will be triggered by cron at scheduled time.`);

console.log(`[Monitor] Next iteration scheduled. Script exiting.`);
process.exit(0);
