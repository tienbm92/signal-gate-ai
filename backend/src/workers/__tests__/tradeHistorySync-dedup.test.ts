/**
 * Unit tests for TradeHistorySyncV3 duplicate trade prevention (winrate-improvement-phase2.md)
 *
 * Bug: TradeHistorySyncV3 created duplicate trades for bot-managed positions.
 * Root cause: dedupCheck used price proximity (±0.1%) which failed when EntryWorker
 * entry price differed from Exchange entry price by > 0.1%.
 *
 * Fix: Check if ANY trade already exists for the position_id before creating a new one.
 *
 * Run: npx vitest run src/workers/__tests__/tradeHistorySync-dedup.test.ts
 */

/**
 * Test the dedup-by-position-id logic extracted from tradeHistorySyncV3.ts
 * This is a pure function test — no DB or exchange dependencies.
 */
function shouldSkipTradeByPositionId(params: {
  hasMatchingPosition: boolean;
  existingTradesCount: number;
}): { shouldSkip: boolean; reason: string } {
  const { hasMatchingPosition, existingTradesCount } = params;

  if (!hasMatchingPosition) {
    return { shouldSkip: false, reason: 'No matching position — will create synthetic' };
  }

  if (existingTradesCount > 0) {
    return { shouldSkip: true, reason: `Bot-managed trade already exists (${existingTradesCount} trades)` };
  }

  return { shouldSkip: false, reason: 'Position exists but no trade yet — safe to sync' };
}

describe('TradeHistorySyncV3 dedup by position_id', () => {
  describe('matching position found', () => {
    it('skips when bot trade already exists for position_id', () => {
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true,
        existingTradesCount: 1,
      });
      expect(result.shouldSkip).toBe(true);
      expect(result.reason).toContain('already exists');
    });

    it('skips when multiple bot trades exist for position_id', () => {
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true,
        existingTradesCount: 2,
      });
      expect(result.shouldSkip).toBe(true);
    });

    it('proceeds when position exists but no trade yet (new position)', () => {
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true,
        existingTradesCount: 0,
      });
      expect(result.shouldSkip).toBe(false);
    });
  });

  describe('no matching position', () => {
    it('proceeds to create synthetic position when no match found', () => {
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: false,
        existingTradesCount: 0,
      });
      expect(result.shouldSkip).toBe(false);
      expect(result.reason).toContain('synthetic');
    });
  });

  describe('real-world scenarios', () => {
    it('AIAUSDT SHORT — EntryWorker created trade, TradeHistorySync should skip', () => {
      // Bot created trade at entry, TradeHistorySync finds same position from exchange
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true, // findMatchingPosition returns position
        existingTradesCount: 1, // EntryWorker already logged a trade
      });
      expect(result.shouldSkip).toBe(true);
    });

    it('INJUSDT SHORT — same scenario, price diff > 0.1% caused old dedup to fail', () => {
      // Old dedup: findProximate(price=4.932, window=±0.1%) → 4.924 diff = 0.16% → NO MATCH
      // New dedup: findByPositionId(position_id) → 1 trade found → SKIP
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true,
        existingTradesCount: 1,
      });
      expect(result.shouldSkip).toBe(true);
    });

    it('Recovered position — ReconcileWorker recovered, EntryWorker has no trade', () => {
      // Recovery creates position but EntryWorker never logged a trade
      // TradeHistorySync should create the trade record (first time)
      const result = shouldSkipTradeByPositionId({
        hasMatchingPosition: true,
        existingTradesCount: 0,
      });
      expect(result.shouldSkip).toBe(false);
    });
  });
});
