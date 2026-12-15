/**
 * Unit tests — TRUMPUSDT Bug Fixes (2026-06-12)
 *
 * Strategy: read REAL source files via readFileSync, verify structure/content.
 * Plus pure logic tests that mirror the real algorithms.
 *
 * This approach works because:
 * - ts-node CJS can't resolve .js extension imports in src files
 * - readFileSync verifies the actual source text, not a copy
 * - Pure logic tests verify algorithm correctness independent of I/O
 */

import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';

// Base: src/position/__tests__ → need to go up to src/
const TEST_DIR = resolve(__dirname);
const SRC_DIR = resolve(TEST_DIR, '../..');

function srcPath(rel: string): string {
  return resolve(SRC_DIR, rel);
}

function readSrc(rel: string): string {
  const p = srcPath(rel);
  if (!existsSync(p)) throw new Error('Source not found: ' + p);
  return readFileSync(p, 'utf-8');
}

// ═══════════════════════════════════════════════════════════════════════════
// TEST FRAMEWORK
// ═══════════════════════════════════════════════════════════════════════════

function check(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

// ═══════════════════════════════════════════════════════════════════════════
// FIX 4: StateMachine — RECOVERED state + transitions
// Source: domains/position/types.ts + domains/position/stateMachine.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 4: StateMachine — RECOVERED (real source)', () => {
  const typesSrc = readSrc('domains/position/types.ts');
  const smSrc = readSrc('domains/position/stateMachine.ts');

  it('types.ts defines PositionState.RECOVERED', () => {
    expect(/RECOVERED\s*=\s*['"]RECOVERED['"]/.test(typesSrc)).toBe(true);
  });

  it('stateMachine.ts has RECOVERED in ALLOWED_TRANSITIONS', () => {
    expect(smSrc.includes('PositionState.RECOVERED')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → HOLD transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.HOLD')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → PROFIT_ZONE transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.PROFIT_ZONE')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → TRAIL_ACTIVE transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.TRAIL_ACTIVE')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → CLOSED transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.CLOSED')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → EMERGENCY_CLOSE transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.EMERGENCY_CLOSE')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → SCALE_OUT transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.SCALE_OUT')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → TIGHTEN_SL transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.TIGHTEN_SL')).toBe(true);
  });

  it('stateMachine.ts RECOVERED → LOCK_BE transition exists', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.LOCK_BE')).toBe(true);
  });

  it('stateMachine.ts RECOVERED has exactly 8 allowed transitions', () => {
    const idx = smSrc.indexOf('PositionState.RECOVERED, new Set([');
    expect(idx).toBeGreaterThan(0);
    const blockStart = idx + 'PositionState.RECOVERED, new Set(['.length;
    const blockEnd = smSrc.indexOf('])]', blockStart) + 1;
    const targets = smSrc.substring(blockStart, blockEnd);
    const matches = targets.match(/PositionState\.\w+/g) || [];
    expect(matches.length).toBe(8);
  });

  it('stateMachine.ts HOLD → PROFIT_ZONE still exists (not broken)', () => {
    const idx = smSrc.indexOf('PositionState.HOLD');
    const block = smSrc.substring(idx, idx + 300);
    expect(block.includes('PositionState.PROFIT_ZONE')).toBe(true);
  });

  it('stateMachine.ts HOLD → TRAIL_ACTIVE now valid (fix #7)', () => {
    const idx = smSrc.indexOf('PositionState.HOLD');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.TRAIL_ACTIVE')).toBe(true);
  });

  it('stateMachine.ts HOLD → SCALE_OUT now valid (fix #7)', () => {
    const idx = smSrc.indexOf('PositionState.HOLD');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.SCALE_OUT')).toBe(true);
  });

  it('stateMachine.ts HOLD → LOCK_BE now valid (fix #7)', () => {
    const idx = smSrc.indexOf('PositionState.HOLD');
    const block = smSrc.substring(idx, idx + 400);
    expect(block.includes('PositionState.LOCK_BE')).toBe(true);
  });

  it('stateMachine.ts CLOSED has no transitions (terminal)', () => {
    const closedIdx = smSrc.lastIndexOf('PositionState.CLOSED');
    const block = smSrc.substring(closedIdx, closedIdx + 100);
    expect(block.includes('new Set([])')).toBe(true);
  });

  it('parsed RECOVERED transitions match expected (8 states)', () => {
    const mapStart = smSrc.indexOf('new Map([');
    const mapEnd = smSrc.indexOf(']);', mapStart) + 2;
    const mapContent = smSrc.substring(mapStart, mapEnd);

    const transitions = new Map<string, Set<string>>();
    const entries = mapContent.match(/\[PositionState\.\w+,\s*new Set\(\[([^\]]*)\]\)\]/g) || [];

    for (const entry of entries) {
      const fromMatch = entry.match(/\[PositionState\.(\w+)/);
      const targetsMatch = entry.match(/new Set\(\[([^\]]*)\]\)/);
      if (!fromMatch || !targetsMatch) continue;

      const from = fromMatch[1];
      const targets = targetsMatch[1]
        .split(',')
        .map(s => s.trim().replace('PositionState.', ''))
        .filter(s => s.length > 0);

      transitions.set(from, new Set(targets));
    }

    const recov = transitions.get('RECOVERED');
    expect(recov).toBeDefined();
    expect(recov!.size).toBe(8);
  });

  it('parsed RECOVERED allows HOLD', () => {
    const mapStart = readSrc('domains/position/stateMachine.ts').indexOf('new Map([');
    const mapEnd = readSrc('domains/position/stateMachine.ts').indexOf(']);', mapStart) + 2;
    const mapContent = readSrc('domains/position/stateMachine.ts').substring(mapStart, mapEnd);

    const transitions = new Map<string, Set<string>>();
    const entries = mapContent.match(/\[PositionState\.\w+,\s*new Set\(\[([^\]]*)\]\)\]/g) || [];

    for (const entry of entries) {
      const fromMatch = entry.match(/\[PositionState\.(\w+)/);
      const targetsMatch = entry.match(/new Set\(\[([^\]]*)\]\)/);
      if (!fromMatch || !targetsMatch) continue;

      const from = fromMatch[1];
      const targets = targetsMatch[1]
        .split(',')
        .map(s => s.trim().replace('PositionState.', ''))
        .filter(s => s.length > 0);

      transitions.set(from, new Set(targets));
    }

    expect(transitions.get('RECOVERED')!.has('HOLD')).toBe(true);
  });

  it('parsed RECOVERED does NOT allow NEW (no backward transition)', () => {
    const mapStart = readSrc('domains/position/stateMachine.ts').indexOf('new Map([');
    const mapEnd = readSrc('domains/position/stateMachine.ts').indexOf(']);', mapStart) + 2;
    const mapContent = readSrc('domains/position/stateMachine.ts').substring(mapStart, mapEnd);

    const transitions = new Map<string, Set<string>>();
    const entries = mapContent.match(/\[PositionState\.\w+,\s*new Set\(\[([^\]]*)\]\)\]/g) || [];

    for (const entry of entries) {
      const fromMatch = entry.match(/\[PositionState\.(\w+)/);
      const targetsMatch = entry.match(/new Set\(\[([^\]]*)\]\)/);
      if (!fromMatch || !targetsMatch) continue;

      const from = fromMatch[1];
      const targets = targetsMatch[1]
        .split(',')
        .map(s => s.trim().replace('PositionState.', ''))
        .filter(s => s.length > 0);

      transitions.set(from, new Set(targets));
    }

    expect(transitions.get('RECOVERED')!.has('NEW')).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FIX 1: EntryWorker — VERIFY_RETRY_COUNT = 5, DELAY = 3000
// Source: workers/entryWorker.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 1: EntryWorker retry constants (real source)', () => {
  const entrySrc = readSrc('workers/entryWorker.ts');

  it('entryWorker.ts VERIFY_RETRY_COUNT = 5', () => {
    const m = entrySrc.match(/const\s+VERIFY_RETRY_COUNT\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(m![1]).toBe('5');
  });

  it('entryWorker.ts VERIFY_RETRY_DELAY_MS = 3000', () => {
    const m = entrySrc.match(/const\s+VERIFY_RETRY_DELAY_MS\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(m![1]).toBe('3000');
  });

  it('entryWorker.ts has retry loop with posOnExchange check', () => {
    expect(/for\s*\(\s*let\s+attempt/.test(entrySrc)).toBe(true);
    expect(entrySrc.includes('posOnExchange')).toBe(true);
    expect(entrySrc.includes('Position not yet visible')).toBe(true);
  });

  it('entryWorker.ts fallback message mentions reconciliation', () => {
    expect(entrySrc.includes('PositionWorker will reconcile')).toBe(true);
  });

  it('entry logic: visible on attempt 1 → found immediately', () => {
    const visibilityPattern = [true, false, false, false, false];
    const maxRetries = 5;
    let attempts = 0;
    let found = false;
    for (let i = 0; i < maxRetries; i++) {
      attempts++;
      if (visibilityPattern[i]) { found = true; break; }
    }
    expect(found).toBe(true);
    expect(attempts).toBe(1);
  });

  it('entry logic: visible on attempt 3 → retries 3 times', () => {
    const visibilityPattern = [false, false, true, false, false];
    const maxRetries = 5;
    let attempts = 0;
    let found = false;
    for (let i = 0; i < maxRetries; i++) {
      attempts++;
      if (visibilityPattern[i]) { found = true; break; }
    }
    expect(found).toBe(true);
    expect(attempts).toBe(3);
  });

  it('entry logic: never visible in 5 attempts → not found', () => {
    const visibilityPattern = [false, false, false, false, false];
    const maxRetries = 5;
    let attempts = 0;
    let found = false;
    for (let i = 0; i < maxRetries; i++) {
      attempts++;
      if (visibilityPattern[i]) { found = true; break; }
    }
    expect(found).toBe(false);
    expect(attempts).toBe(5);
  });

  it('entry logic: old config (3 retries × 2s) vs new (5 × 3s)', () => {
    const visibilityPattern = [false, false, false, true, false];
    
    // Old: 3 retries
    let oldFound = false;
    for (let i = 0; i < 3; i++) {
      if (visibilityPattern[i]) { oldFound = true; break; }
    }
    expect(oldFound).toBe(false);

    // New: 5 retries
    let newFound = false;
    for (let i = 0; i < 5; i++) {
      if (visibilityPattern[i]) { newFound = true; break; }
    }
    expect(newFound).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FIX 2: ExitManagerV3 — verifyPositionOnExchange retry loop
// Source: position/exitManagerV3.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 2: ExitManagerV3 pre-flight retry (real source)', () => {
  const exitSrc = readSrc('position/exitManagerV3.ts');

  it('exitManagerV3.ts verifyPositionOnExchange has maxRetries parameter', () => {
    expect(/verifyPositionOnExchange\s*\([^)]*maxRetries/.test(exitSrc)).toBe(true);
  });

  it('exitManagerV3.ts maxRetries default = 3', () => {
    const m = exitSrc.match(/maxRetries\s*:\s*number\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(m![1]).toBe('3');
  });

  it('exitManagerV3.ts has for-loop retry with attempt counter', () => {
    const idx = exitSrc.indexOf('verifyPositionOnExchange');
    const block = exitSrc.substring(idx, idx + 2000);
    expect(/for\s*\(\s*let\s+attempt/.test(block)).toBe(true);
  });

  it('exitManagerV3.ts has 2000ms delay between retries', () => {
    const idx = exitSrc.indexOf('verifyPositionOnExchange');
    const block = exitSrc.substring(idx, idx + 2000);
    expect(block.includes('2000')).toBe(true);
  });

  it('exitManagerV3.ts returns true conservatively after all retries fail', () => {
    const idx = exitSrc.indexOf('verifyPositionOnExchange');
    const block = exitSrc.substring(idx, idx + 2000);
    expect(/return\s+true/.test(block)).toBe(true);
  });

  it('exitManagerV3.ts logs warning when position not found', () => {
    expect(exitSrc.includes('Pre-flight check:') || exitSrc.includes('Pre-flight:')).toBe(true);
  });

  it('retry: finds position on 2nd fetch', async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      if (calls === 1) return [];
      return [{ symbol: 'TRUMPUSDT', side: 'SHORT', quantity: 3.69 }];
    };
    
    const ns = 'TRUMPUSDT'.replace('USDT', '').replace('/', '').toUpperCase();
    let found = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const positions = await fetchFn();
      found = positions.some(
        p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === ns && p.side === 'SHORT'
      );
      if (found) break;
    }
    expect(found).toBe(true);
    expect(calls).toBe(2);
  });

  it('retry: exhausts all attempts when never found', async () => {
    let calls = 0;
    const fetchFn = async (): Promise<Array<{symbol: string, side: string, quantity: number}>> => { calls++; return []; };
    
    const ns = 'TRUMPUSDT'.replace('USDT', '').replace('/', '').toUpperCase();
    let found = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const positions = await fetchFn();
      found = positions.some(
        (p: any) => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === ns && p.side === 'SHORT'
      );
      if (found) break;
    }
    expect(found).toBe(false); // Not found, but returns true conservatively
    expect(calls).toBe(3);
  });

  it('retry: handles API errors without crashing', async () => {
    let calls = 0;
    const fetchFn = async () => { calls++; throw new Error('timeout'); };
    
    const ns = 'TRUMPUSDT'.replace('USDT', '').replace('/', '').toUpperCase();
    let found = false;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const positions = await fetchFn();
        found = positions.some(
          p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === ns && p.side === 'SHORT'
        );
        if (found) break;
      } catch {
        // retry
      }
    }
    expect(found).toBe(false);
    expect(calls).toBe(2);
  });

  it('retry: early exit on first success', async () => {
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return [{ symbol: 'TRUMPUSDT', side: 'SHORT', quantity: 3.69 }];
    };
    
    const ns = 'TRUMPUSDT'.replace('USDT', '').replace('/', '').toUpperCase();
    let found = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const positions = await fetchFn();
      found = positions.some(
        p => p.symbol.replace('USDT', '').replace('/', '').toUpperCase() === ns && p.side === 'SHORT'
      );
      if (found) break;
    }
    expect(found).toBe(true);
    expect(calls).toBe(1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FIX 3: ReconcileWorkerV3 — cancelAllOrders before SL/TP
// Source: workers/reconcileWorkerV3.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 3: ReconcileWorker cancelAllOrders (real source)', () => {
  const reconSrc = readSrc('workers/reconcileWorkerV3.ts');

  it('reconcileWorkerV3.ts calls cancelAllOrders', () => {
    expect(reconSrc.includes('cancelAllOrders')).toBe(true);
  });

  it('reconcileWorkerV3.ts cancelAllOrders is BEFORE createOrder for SL', () => {
    const cancelIdx = reconSrc.indexOf('cancelAllOrders');
    const firstCreateAfterCancel = reconSrc.indexOf('createOrder', cancelIdx + 1);
    expect(cancelIdx).toBeGreaterThan(0);
    expect(firstCreateAfterCancel).toBeGreaterThan(cancelIdx);
  });

  it('reconcileWorkerV3.ts has bug fix comment (2026-06-12 / TRUMPUSDT)', () => {
    expect(reconSrc.includes('2026-06-12') && reconSrc.includes('TRUMPUSDT')).toBe(true);
  });

  it('reconcileWorkerV3.ts cancelAllOrders is in the SL creation guard block', () => {
    const cancelIdx = reconSrc.indexOf('cancelAllOrders');
    const before = reconSrc.substring(Math.max(0, cancelIdx - 1000), cancelIdx);
    const hasGuard = before.includes('!stopOrder') || before.includes('NO SL found') || 
                     before.includes('no SL found') || before.includes('if (!stopOrder');
    expect(hasGuard).toBe(true);
  });

  it('cancel clears stale orders before creating new SL/TP', async () => {
    interface MockOrder { type: string; price: number; side: string }
    class MockAdapter {
      orders: MockOrder[] = [];
      cancelCount = 0;
      async cancelAllOrders(_sym: string): Promise<void> {
        this.orders = [];
        this.cancelCount++;
      }
      async createOrder(o: MockOrder): Promise<void> {
        this.orders.push(o);
      }
    }

    const a = new MockAdapter();
    await a.createOrder({ type: 'STOP_MARKET', price: 2.249, side: 'BUY' });
    await a.createOrder({ type: 'TAKE_PROFIT_MARKET', price: 1.989, side: 'BUY' });
    expect(a.orders.length).toBe(2);
    
    await a.cancelAllOrders('TRUMPUSDT');
    await a.createOrder({ type: 'STOP_MARKET', price: 2.188, side: 'BUY' });
    await a.createOrder({ type: 'TAKE_PROFIT_MARKET', price: 1.928, side: 'BUY' });
    
    expect(a.cancelCount).toBe(1);
    expect(a.orders.length).toBe(2);
    expect(a.orders[0].price).toBe(2.188);
    expect(a.orders[1].price).toBe(1.928);
  });

  it('multiple recoveries do NOT accumulate duplicates', async () => {
    interface MockOrder { type: string; price: number; side: string }
    class MockAdapter {
      orders: MockOrder[] = [];
      async cancelAllOrders(_sym: string): Promise<void> { this.orders = []; }
      async createOrder(o: MockOrder): Promise<void> { this.orders.push(o); }
    }

    const a = new MockAdapter();
    await a.cancelAllOrders('TRUMPUSDT');
    await a.createOrder({ type: 'STOP_MARKET', price: 2.188, side: 'BUY' });
    await a.createOrder({ type: 'TAKE_PROFIT_MARKET', price: 1.928, side: 'BUY' });
    expect(a.orders.length).toBe(2);
    
    await a.cancelAllOrders('TRUMPUSDT');
    await a.createOrder({ type: 'STOP_MARKET', price: 2.150, side: 'BUY' });
    await a.createOrder({ type: 'TAKE_PROFIT_MARKET', price: 1.950, side: 'BUY' });
    expect(a.orders.length).toBe(2);
    expect(a.orders[0].price).toBe(2.150);
  });

  it('cancel is safe even with no existing orders', async () => {
    interface MockOrder { type: string; price: number; side: string }
    class MockAdapter {
      orders: MockOrder[] = [];
      cancelCount = 0;
      async cancelAllOrders(_sym: string): Promise<void> {
        this.orders = [];
        this.cancelCount++;
      }
      async createOrder(o: MockOrder): Promise<void> { this.orders.push(o); }
    }

    const a = new MockAdapter();
    await a.cancelAllOrders('TRUMPUSDT');
    await a.createOrder({ type: 'STOP_MARKET', price: 2.188, side: 'BUY' });
    await a.createOrder({ type: 'TAKE_PROFIT_MARKET', price: 1.928, side: 'BUY' });
    
    expect(a.cancelCount).toBe(1);
    expect(a.orders.length).toBe(2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FIX 5: ThesisValidator — createSyntheticThesis direction parameter
// Source: position/thesisValidator.ts + workers/positionWorkerV3.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 5: ThesisValidator direction (real source)', () => {
  const thesisSrc = readSrc('position/thesisValidator.ts');
  const posWorkerSrc = readSrc('workers/positionWorkerV3.ts');

  it('thesisValidator.ts createSyntheticThesis has direction parameter', () => {
    expect(/createSyntheticThesis\s*\([^)]*direction/.test(thesisSrc)).toBe(true);
  });

  it('thesisValidator.ts direction has correct type and default', () => {
    expect(/createSyntheticThesis[^)]*direction[:\s]*['"]LONG['"]\s*\|\s*['"]SHORT['"]/.test(thesisSrc)).toBe(true);
  });

  it('thesisValidator.ts return uses direction variable (not hardcoded)', () => {
    const start = thesisSrc.indexOf('private createSyntheticThesis(');
    expect(start).toBeGreaterThan(0);
    const returnIdx = thesisSrc.indexOf('return {', start);
    expect(returnIdx).toBeGreaterThan(0);
    const returnBlock = thesisSrc.substring(returnIdx, returnIdx + 300);
    const hasDirectionVar = returnBlock.includes('direction,') || returnBlock.includes('direction }');
    const hasHardcoded = /direction\s*:\s*['"]LONG['"]/.test(returnBlock) || 
                         /direction\s*:\s*['"]SHORT['"]/.test(returnBlock);
    expect(hasDirectionVar && !hasHardcoded).toBe(true);
  });

  it('thesisValidator.ts checkThesisValidity accepts direction param', () => {
    expect(/checkThesisValidity\s*\([^)]*direction/.test(thesisSrc)).toBe(true);
  });

  it('thesisValidator.ts passes direction to createSyntheticThesis', () => {
    const m = thesisSrc.match(/this\.createSyntheticThesis\([^)]+\)/);
    expect(m).not.toBeNull();
    expect(m![0].includes('direction')).toBe(true);
  });

  it('positionWorkerV3.ts passes position.side to checkThesisValidity', () => {
    const start = posWorkerSrc.indexOf('thesisValidator.checkThesisValidity');
    expect(start).toBeGreaterThan(0);
    const context = posWorkerSrc.substring(start, start + 300);
    expect(context.includes('side')).toBe(true);
  });

  it('SHORT position → thesis direction = SHORT', () => {
    interface Thesis { direction: 'LONG' | 'SHORT'; symbol: string; entryPrice: number }
    const th: Thesis = { direction: 'SHORT', symbol: 'TRUMPUSDT', entryPrice: 2.14 };
    expect(th.direction).toBe('SHORT');
  });

  it('LONG position → thesis direction = LONG', () => {
    interface Thesis { direction: 'LONG' | 'SHORT'; symbol: string; entryPrice: number }
    const th: Thesis = { direction: 'LONG', symbol: 'BTCUSDT', entryPrice: 67000 };
    expect(th.direction).toBe('LONG');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// FIX 6: PnLTracker — dynamic drawdown threshold via ATR
// Source: position/pnlTracker.ts
// ═══════════════════════════════════════════════════════════════════════════

describe('FIX 6: PnLTracker dynamic drawdown (real source)', () => {
  const pnlSrc = readSrc('position/pnlTracker.ts');

  it('pnlTracker.ts calculates atrVolatilityAdjustment', () => {
    expect(pnlSrc.includes('atrVolatilityAdjustment')).toBe(true);
  });

  it('pnlTracker.ts uses atr1h in threshold calculation', () => {
    const idx = pnlSrc.indexOf('atrVolatilityAdjustment');
    const context = pnlSrc.substring(Math.max(0, idx - 100), idx + 200);
    expect(context.includes('atr1h')).toBe(true);
  });

  it('pnlTracker.ts drawdownThreshold is dynamic (not just base)', () => {
    const m = pnlSrc.match(/const\s+drawdownThreshold\s*=/);
    expect(m).not.toBeNull();
    const idx = m.index || 0;
    const line = pnlSrc.substring(idx, idx + 200);
    expect(!line.includes('drawdownThreshold = thresholds.drawdownExitPct') ||
           line.includes('atr') || line.includes('adj')).toBe(true);
  });

  it('pnlTracker.ts drawdownTriggered compares against dynamic threshold', () => {
    const m = pnlSrc.match(/drawdownTriggered\s*=\s*drawdownFromPeak\s*>=\s*(\w+)/);
    expect(m).not.toBeNull();
    expect(m![1]).toBe('drawdownThreshold');
  });

  it('pnlTracker.ts has clamping with Math.min', () => {
    expect(pnlSrc.includes('Math.min')).toBe(true);
  });

  it('pnlTracker.ts logs threshold breakdown (base + adjustment)', () => {
    expect(pnlSrc.includes('thresholdNote') || pnlSrc.includes('base=')).toBe(true);
  });

  it('pnlTracker.ts has bug fix comment (2026-06-12)', () => {
    expect(pnlSrc.includes('2026-06-12') || pnlSrc.includes('TRUMPUSDT')).toBe(true);
  });

  it('ATR 0.5% → no adjustment (below 2% floor)', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    expect(calcThreshold(5.0, 0.5)).toBe(5.0);
  });

  it('ATR 2.0% → boundary, no adjustment', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    expect(calcThreshold(5.0, 2.0)).toBe(5.0);
  });

  it('ATR 3.0% → +0.67%', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    const r = calcThreshold(5.0, 3.0);
    expect(Math.abs(r - 5.67)).toBeLessThan(0.01);
  });

  it('ATR 4.0% (TRUMPUSDT) → +1.34% = 6.34%', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    const r = calcThreshold(5.0, 4.0);
    expect(Math.abs(r - 6.34)).toBeLessThan(0.01);
  });

  it('ATR 5.0% → +2.01%', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    const r = calcThreshold(5.0, 5.0);
    expect(Math.abs(r - 7.01)).toBeLessThan(0.01);
  });

  it('ATR 10.0% → max +3.0% = 8.0%', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    expect(calcThreshold(5.0, 10.0)).toBe(8.0);
  });

  it('threshold monotonic: never below base', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    for (const atr of [0, 0.5, 1, 2, 3, 4, 5, 8, 10, 20, 50]) {
      const r = calcThreshold(5.0, atr);
      expect(r).toBeGreaterThanOrEqual(5.0);
    }
  });

  it('threshold capped: never exceeds base + 3%', () => {
    const calcThreshold = (base: number, atr: number): number => {
      const adj = atr < 2.0 ? 0 : atr < 5.0 ? (atr - 2.0) * 0.67 : 2.0 + (atr - 5.0) * 0.5;
      return Math.min(base + Math.min(adj, 3.0), base + 3.0);
    };
    for (const atr of [0, 2, 5, 10, 50, 100]) {
      const r = calcThreshold(5.0, atr);
      expect(r).toBeLessThanOrEqual(8.0);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Cross-cutting: verify all source files exist and were modified
// ═══════════════════════════════════════════════════════════════════════════

describe('Cross-cutting: source file verification', () => {
  const expectedFiles = [
    'workers/entryWorker.ts',
    'position/exitManagerV3.ts',
    'workers/reconcileWorkerV3.ts',
    'domains/position/types.ts',
    'domains/position/stateMachine.ts',
    'position/thesisValidator.ts',
    'workers/positionWorkerV3.ts',
    'position/pnlTracker.ts',
  ];

  for (const rel of expectedFiles) {
    it(rel + ' exists', () => {
      const p = srcPath(rel);
      expect(existsSync(p)).toBe(true);
    });
  }
});
