#!/usr/bin/env node
/**
 * Deep Heap Analyzer — Identify which source modules consume most memory
 */

const fs = require('fs');
const path = require('path');

const SNAPSHOT_DIR = path.join(__dirname, '..', 'heap-snapshots');

function deepAnalyze(filepath) {
  console.log(`\n=== Deep Analysis: ${path.basename(filepath)} ===\n`);

  const raw = fs.readFileSync(filepath, 'utf8');
  const data = JSON.parse(raw);
  const nodes = data.nodes;
  const strings = data.strings;
  const nodeFields = data.snapshot.meta.node_fields;
  const nodeSize = nodeFields.length;

  // ─── 1. Identify source modules from compiled JS strings ───
  const moduleMap = new Map(); // module_path → total_size
  
  for (let i = 0; i < nodes.length; i += nodeSize) {
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    
    if (selfSize <= 0) continue;
    
    const name = strings[nameIdx] || '';
    
    // Identify module by distinctive code patterns
    if (name.includes("Object.defineProperty(exports, '__esModule'") || 
        name.includes('var __defProp = Object.defineProperty')) {
      // Find the module name from source map hints
      let moduleName = '(unknown-module)';
      
      // Look for distinctive markers
      if (name.includes('moment.js')) moduleName = 'moment.js';
      else if (name.includes('ccxt')) moduleName = 'ccxt';
      else if (name.includes('express')) moduleName = 'express';
      else if (name.includes('binance')) moduleName = 'ccxt/binance';
      else if (name.includes('postgres') || name.includes('pg.') || name.includes('better-sqlite')) moduleName = 'database-driver';
      else if (name.includes('scannerWorker') || name.includes('ScannerWorker')) moduleName = 'scannerWorker';
      else if (name.includes('positionWorker') || name.includes('PositionWorker')) moduleName = 'positionWorker';
      else if (name.includes('entryWorker') || name.includes('EntryWorker')) moduleName = 'entryWorker';
      else if (name.includes('reconcileWorker') || name.includes('ReconcileWorker')) moduleName = 'reconcileWorker';
      else if (name.includes('archiveWorker') || name.includes('ArchiveWorker')) moduleName = 'archiveWorker';
      else if (name.includes('exitManager') || name.includes('ExitManager')) moduleName = 'exitManager';
      else if (name.includes('executor') || name.includes('Executor')) moduleName = 'executor';
      else if (name.includes('kiloAcp') || name.includes('KiloAcp')) moduleName = 'kiloAcpProvider';
      else if (name.includes('providerHealth') || name.includes('ProviderHealth')) moduleName = 'providerHealth';
      else if (name.includes('marketData') || name.includes('MarketData')) moduleName = 'marketData';
      else if (name.includes('agentRunner') || name.includes('AgentRunner')) moduleName = 'agentRunner';
      else if (name.includes('bootstrap') || name.includes('Bootstrap')) moduleName = 'bootstrap';
      else if (name.includes('server.ts') || name.includes('Backend Command Server')) moduleName = 'server';
      else if (name.includes('pnlTracker') || name.includes('PnLTracker')) moduleName = 'pnlTracker';
      else if (name.includes('llmProvider') || name.includes('LLMProvider')) moduleName = 'llmProvider';
      else if (name.includes('agentMemory') || name.includes('AgentMemory')) moduleName = 'agentMemory';
      else if (name.includes('tradeHistory') || name.includes('TradeHistory')) moduleName = 'tradeHistory';
      else if (name.includes('positionTracker') || name.includes('PositionTracker')) moduleName = 'positionTracker';
      else if (name.includes('stateTracker') || name.includes('StateTracker')) moduleName = 'stateTracker';
      else if (name.includes('orderExecutor') || name.includes('OrderExecutor')) moduleName = 'orderExecutor';
      else if (name.includes('orchestrator') || name.includes('Orchestrator')) moduleName = 'orchestrator';
      else if (name.includes('reconciliation') || name.includes('Reconciliation')) moduleName = 'reconciliation';
      else if (name.includes('proxyHealth') || name.includes('ProxyHealth')) moduleName = 'proxyHealthCheck';
      else if (name.includes('proxyRouter') || name.includes('ProxyRouter')) moduleName = 'proxyRouter';
      else if (name.includes('dynamicThreshold') || name.includes('DynamicThreshold')) moduleName = 'dynamicThresholdManager';
      else if (name.includes('learningEngine') || name.includes('LearningEngine')) moduleName = 'learningEngine';
      else if (name.includes('scanner') || name.includes('Scanner')) moduleName = 'scanner';
      else if (name.includes('news') || name.includes('News')) moduleName = 'newsService';
      else if (name.includes('alert') || name.includes('Alert')) moduleName = 'alertManager';
      else if (name.includes('balance') || name.includes('Balance')) moduleName = 'balanceTracker';
      else if (name.includes('discord') || name.includes('Discord')) moduleName = 'discordWebhook';
      else if (name.includes('telegram') || name.includes('Telegram')) moduleName = 'telegramBot';
      else if (name.includes('lru-cache') || name.includes('LRUCache')) moduleName = 'lru-cache';
      else if (name.includes('better-sqlite3') || name.includes('better_sqlite')) moduleName = 'better-sqlite3';
      else if (name.includes('node_modules')) moduleName = 'node_modules';
      else if (name.includes('v8') || name.includes('V8')) moduleName = 'v8-internal';
      
      if (!moduleMap.has(moduleName)) {
        moduleMap.set(moduleName, { count: 0, totalSize: 0, maxSize: 0 });
      }
      const entry = moduleMap.get(moduleName);
      entry.count++;
      entry.totalSize += selfSize;
      entry.maxSize = Math.max(entry.maxSize, selfSize);
    }
  }

  console.log('=== Memory by Source Module ===');
  console.log('Module'.padEnd(30) + 'Files'.padStart(8) + 'Total'.padStart(12) + 'Largest'.padStart(12));
  console.log('-'.repeat(62));
  
  const sorted = [...moduleMap.entries()].sort((a, b) => b[1].totalSize - a[1].totalSize);
  for (const [mod, data] of sorted) {
    console.log(
      mod.padEnd(30) +
      String(data.count).padStart(8) +
      `${(data.totalSize / 1024 / 1024).toFixed(2)} MB`.padStart(12) +
      `${(data.maxSize / 1024).toFixed(0)} KB`.padStart(12)
    );
  }

  // ─── 2. Identify unknown large modules ───
  console.log('\n=== Unknown Large Modules (identify by content) ===');
  for (let i = 0; i < nodes.length; i += nodeSize) {
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    
    if (selfSize < 50 * 1024) continue; // Only > 50KB
    
    const name = strings[nameIdx] || '';
    if (!name.includes("Object.defineProperty(exports, '__esModule'") && 
        !name.includes('var __defProp = Object.defineProperty')) continue;
    
    // Skip already identified
    let identified = false;
    for (const mod of moduleMap.keys()) {
      if (mod !== '(unknown-module)' && name.toLowerCase().includes(mod.toLowerCase().split('/')[0])) {
        identified = true;
        break;
      }
    }
    
    if (!identified) {
      // Find distinctive content
      const snippet = name.substring(0, 200).replace(/\n/g, '\\n');
      console.log(`  ${(selfSize / 1024).toFixed(0)} KB | ${snippet}`);
    }
  }

  // ─── 3. Categorize all memory ───
  const categories = {
    'Module Code (JS source)': 0,
    'V8 Internal (bytecode, shapes)': 0,
    'Objects': 0,
    'Arrays': 0,
    'Strings (data)': 0,
    'Closures': 0,
    'Numbers': 0,
    'Other': 0,
  };

  for (let i = 0; i < nodes.length; i += nodeSize) {
    const typeIdx = nodes[i + nodeFields.indexOf('type')];
    const selfSize = nodes[i + nodeFields.indexOf('self_size')];
    const nameIdx = nodes[i + nodeFields.indexOf('name')];
    const typeName = data.snapshot.meta.node_types[0][typeIdx] || '';
    const name = strings[nameIdx] || '';

    if (selfSize <= 0) continue;

    if (typeName === 'code' || 
        (typeName === 'string' && (name.includes("Object.defineProperty(exports") || name.includes('__defProp')))) {
      categories['Module Code (JS source)'] += selfSize;
    } else if (typeName === 'hidden' || typeName === 'object shape' || 
               name.includes('system /')) {
      categories['V8 Internal (bytecode, shapes)'] += selfSize;
    } else if (typeName === 'closure') {
      categories['Closures'] += selfSize;
    } else if (typeName === 'string') {
      categories['Strings (data)'] += selfSize;
    } else if (typeName === 'number') {
      categories['Numbers'] += selfSize;
    } else if (typeName === 'array') {
      categories['Arrays'] += selfSize;
    } else if (typeName === 'object') {
      categories['Objects'] += selfSize;
    } else {
      categories['Other'] += selfSize;
    }
  }

  console.log('\n=== Memory Categories ===');
  const totalCategorized = Object.values(categories).reduce((a, b) => a + b, 0);
  for (const [cat, size] of Object.entries(categories).sort((a, b) => b[1] - a[1])) {
    const pct = ((size / totalCategorized) * 100).toFixed(1);
    console.log(
      `${cat.padEnd(35)} ${(size / 1024 / 1024).toFixed(2)} MB`.padEnd(50) + `(${pct}%)`
    );
  }
  console.log(`\nTotal categorized: ${(totalCategorized / 1024 / 1024).toFixed(2)} MB`);
}

// Analyze specified file or latest
const args = process.argv.slice(2);
const snapshotDir = path.join(__dirname, '..', 'heap-snapshots');
const files = args.length > 0
  ? args.map(a => path.resolve(a))
  : fs.readdirSync(snapshotDir)
      .filter(f => f.endsWith('.heapsnapshot'))
      .sort()
      .slice(-1)
      .map(f => path.join(snapshotDir, f));

for (const f of files) {
  if (fs.existsSync(f)) deepAnalyze(f);
  else console.log(`Not found: ${f}`);
}
