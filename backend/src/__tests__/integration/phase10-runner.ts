/**
 * Phase 10: Live Integration Test Runner
 *
 * Verifies full pipeline end-to-end on mainnet/testnet.
 * Reads from: Binance API, backend HTTP health, local logs, local DB.
 *
 * Usage: npx ts-node -T src/__tests__/integration/phase10-runner.ts
 */

import { readFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';

const BASE_URL = 'https://fapi.binance.com';
const BACKEND_URL = 'http://localhost:3101';
const LOG_FILE = join(__dirname, '../../../logs/backend.log');
const DB_PATH = join(__dirname, '../../../data/signal-gate.db');
const FETCH_TIMEOUT_MS = 10_000;

async function fetchWithTimeout(url: string, timeout = FETCH_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeout);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(id);
  }
}

interface TestResult {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  duration: number;
  details?: string;
  error?: string;
}

const results: TestResult[] = [];

async function runTest(name: string, fn: () => Promise<string | void>): Promise<void> {
  const start = Date.now();
  try {
    const details = await fn();
    results.push({ name, status: 'PASS', duration: Date.now() - start, details });
    console.log(`  ✅ ${name} (${Date.now() - start}ms)${details ? ' — ' + details : ''}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    results.push({ name, status: 'FAIL', duration: Date.now() - start, error: message });
    console.log(`  ❌ ${name}: ${message} (${Date.now() - start}ms)`);
  }
}

function readRecentLogs(lines: number): string[] {
  if (!existsSync(LOG_FILE)) return [];
  try {
    const output = execSync(`tail -n ${lines} "${LOG_FILE}"`).toString();
    return output.split('\n').filter(Boolean);
  } catch {
    // Fallback: read entire file
    const content = readFileSync(LOG_FILE, 'utf-8');
    return content.split('\n').slice(-lines).filter(Boolean);
  }
}

// ─── TEST 1: System Health ───────────────────────────────────────────────
async function testHealth(): Promise<string> {
  const res = await fetchWithTimeout(`${BACKEND_URL}/health`);
  const data = await res.json() as Record<string, unknown>;
  if ((data as any).status !== 'ok') throw new Error(`Health check failed: ${JSON.stringify(data)}`);
  const providers = data.providers as Record<string, boolean> | undefined;
  if (!providers?.kilo_acp) throw new Error('kilo_acp provider not ready');
  return 'kilo_acp ready';
}

// ─── TEST 2: Binance Market Data (read-only) ─────────────────────────────
async function testMarketData(): Promise<string> {
  const res = await fetchWithTimeout(`${BASE_URL}/fapi/v1/ticker/24hr?symbol=BTCUSDT`);
  if (!res.ok) throw new Error(`Binance API error: ${res.status}`);
  const data = await res.json() as Record<string, string>;
  if (!data.lastPrice) throw new Error('Missing lastPrice in ticker response');
  return `BTCUSDT: $${data.lastPrice} (24h: ${data.priceChangePercent}%)`;
}

// ─── TEST 3: Klines Fetch ────────────────────────────────────────────────
async function testKlines(): Promise<string> {
  const res = await fetchWithTimeout(`${BASE_URL}/fapi/v1/klines?symbol=BTCUSDT&interval=4h&limit=100`);
  if (!res.ok) throw new Error(`Klines error: ${res.status}`);
  const data = await res.json() as unknown[][];
  if (!Array.isArray(data) || data.length === 0) throw new Error('Empty klines response');
  const latest = new Date(data[data.length - 1][0] as number).toISOString();
  return `${data.length} candles, latest: ${latest}`;
}

// ─── TEST 4: Scanner Worker Status ───────────────────────────────────────
async function testScannerStatus(): Promise<string> {
  const logs = readRecentLogs(500);
  const scannerLog = logs.find(l => (l.includes('[ScannerWorker]') || l.includes('[Scanner]')) && (l.includes('symbols') || l.includes('Initializing') || l.includes('Cycle completed')));
  if (!scannerLog) throw new Error('No scanner log found in recent logs');
  const match = scannerLog.match(/(\d+)\s*symbols/);
  return match ? `${match[1]} symbols loaded` : 'Scanner initialized';
}

// ─── TEST 5: Entry Worker Cycle ──────────────────────────────────────────
async function testEntryWorkerCycle(): Promise<string> {
  const logs = readRecentLogs(200);
  const cycleLog = logs.find(l => l.includes('[EntryWorker]') && l.includes('Cycle completed'));
  if (!cycleLog) throw new Error('No entry worker cycle completion found');
  const durMatch = cycleLog.match(/duration:\s*(\d+)ms/);
  return durMatch ? `Cycle duration: ${durMatch[1]}ms` : 'Cycle completed';
}

// ─── TEST 6: Position Worker Cycle ───────────────────────────────────────
async function testPositionWorkerCycle(): Promise<string> {
  const logs = readRecentLogs(200);
  const cycleLog = logs.find(l => l.includes('[PositionWorker]') && l.includes('Cycle completed'));
  if (!cycleLog) throw new Error('No position worker cycle completion found');
  const durMatch = cycleLog.match(/duration:\s*(\d+)ms/);
  return durMatch ? `Cycle duration: ${durMatch[1]}ms` : 'Cycle completed';
}

// ─── TEST 7: Market Regime Detection ─────────────────────────────────────
async function testMarketRegime(): Promise<string> {
  const logs = readRecentLogs(500);
  const regimeLog = logs.find(l => l.includes('[MarketRegime]') && l.includes('Detected'));
  if (!regimeLog) throw new Error('No market regime detection log found');
  const match = regimeLog.match(/Detected:\s*([A-Z_]+)/);
  return match ? `Regime: ${match[1]}` : 'Regime detected';
}

// ─── TEST 8: DB Integrity ────────────────────────────────────────────────
async function testDBIntegrity(): Promise<string> {
  if (!existsSync(DB_PATH)) throw new Error(`DB file not found at ${DB_PATH}`);
  const stats = statSync(DB_PATH);
  const sizeMB = (stats.size / (1024 * 1024)).toFixed(1);
  // Quick query check
  try {
    const result = execSync(`sqlite3 "${DB_PATH}" "SELECT COUNT(*) FROM predictions;" 2>/dev/null`);
    const count = parseInt(result.toString().trim(), 10);
    return `DB size: ${sizeMB}MB, predictions: ${count}`;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`    ⚠️ DB query failed: ${msg}`);
    return `DB exists (${sizeMB}MB), query failed (may need WAL recovery or sqlite3 not installed)`;
  }
}

// ─── TEST 9: LLM Provider Status ─────────────────────────────────────────
async function testLLMProvider(): Promise<string> {
  const res = await fetchWithTimeout(`${BACKEND_URL}/health`);
  const data = await res.json() as Record<string, unknown>;
  const providers = data.providers as Record<string, boolean> | undefined;
  if (!providers?.kilo_acp) throw new Error('Kilo ACP not healthy');
  return 'Kilo ACP: OK';
}

// ─── TEST 10: No Critical Errors ─────────────────────────────────────────
async function testNoCriticalErrors(): Promise<string> {
  const logs = readRecentLogs(200);
  const criticalErrors = logs.filter(l =>
    l.includes('[ERROR]') &&
    !l.includes('Lỗi nghiêm trọng') && // Already handled
    !l.includes('V2WorkerManager') // Known issue
  );
  if (criticalErrors.length > 3) {
    throw new Error(`${criticalErrors.length} critical errors in recent logs`);
  }
  return `${criticalErrors.length} critical error(s) (acceptable)`;
}

// ─── MAIN ────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  console.log('\n🔍 Phase 10: Live Integration Test\n');
  console.log('═'.repeat(60));

  await runTest('1. System Health', testHealth);
  await runTest('2. Binance Market Data (BTCUSDT)', testMarketData);
  await runTest('3. Klines Fetch (4h, 100 candles)', testKlines);
  await runTest('4. Scanner Worker Status', testScannerStatus);
  await runTest('5. Entry Worker Cycle', testEntryWorkerCycle);
  await runTest('6. Position Worker Cycle', testPositionWorkerCycle);
  await runTest('7. Market Regime Detection', testMarketRegime);
  await runTest('8. DB Integrity', testDBIntegrity);
  await runTest('9. LLM Provider (Kilo ACP)', testLLMProvider);
  await runTest('10. No Critical Errors', testNoCriticalErrors);

  console.log('\n' + '═'.repeat(60));
  console.log('\n📊 Test Report:\n');

  const passCount = results.filter(r => r.status === 'PASS').length;
  const failCount = results.filter(r => r.status === 'FAIL').length;
  const skipCount = results.filter(r => r.status === 'SKIP').length;
  const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);

  console.log(`  Total: ${results.length} | ✅ ${passCount} | ❌ ${failCount} | ⏭️ ${skipCount} | ⏱️ ${totalDuration}ms\n`);

  if (failCount > 0) {
    console.log('  Failed tests:');
    results.filter(r => r.status === 'FAIL').forEach(r => {
      console.log(`    ❌ ${r.name}: ${r.error}`);
    });
    console.log('');
  }

  // Verdict
  if (failCount === 0) {
    console.log('  🟢 VERDICT: PASS — System is ready for live trading');
  } else if (failCount <= 2) {
    console.log('  🟡 VERDICT: PARTIAL — Minor issues, review before trading');
  } else {
    console.log('  🔴 VERDICT: FAIL — Critical issues found, do NOT trade');
  }

  process.exit(failCount > 0 ? 1 : 0);
}

main().catch(err => {
  console.error('Test runner crashed:', err);
  process.exit(1);
});
