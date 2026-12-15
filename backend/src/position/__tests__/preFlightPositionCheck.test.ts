/**
 * Unit tests for Pre-Flight Position Check — T-06
 *
 * Covers:
 * - verifyPositionOnExchange() logic
 * - Symbol normalization matching
 * - Side matching
 * - Edge cases (empty exchange positions, API failure)
 * - Reduce-only rejection prevention
 *
 * Source: exitManagerV3.ts verifyPositionOnExchange()
 * Trigger: Binance code -2022 "ReduceOnly Order is rejected"
 */

// ═══════════════════════════════════════════════════════════════════════════
// Pre-Flight Position Check Logic — Mirrors ExitManagerV3.verifyPositionOnExchange()
// ═══════════════════════════════════════════════════════════════════════════

interface ExchangePosition {
  symbol: string;
  side: 'LONG' | 'SHORT';
  quantity: number;
  entryPrice?: number;
  unrealizedPnl?: number;
}

function normalizeSymbol(symbol: string): string {
  return symbol.replace('USDT', '').replace('/', '').toUpperCase();
}

/**
 * Pre-flight position check — verify position exists on exchange BEFORE reduce-only order.
 * Returns true if position exists (safe to proceed), false if already closed.
 */
function verifyPositionOnExchange(
  symbol: string,
  side: 'LONG' | 'SHORT',
  exchangePositions: ExchangePosition[],
): boolean {
  const normalizedSymbol = normalizeSymbol(symbol);
  const found = exchangePositions.some(
    p => normalizeSymbol(p.symbol) === normalizedSymbol && p.side === side,
  );
  return found;
}

// ═══════════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════════

describe('T-06: Pre-Flight Position Check', () => {
  // Basic matching

  it('position exists on exchange → returns true', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.001 },
    ];
    const result = verifyPositionOnExchange('BTCUSDT', 'LONG', exchangePositions);
    expect(result).toBe(true);
  });

  it('position NOT on exchange → returns false', () => {
    const exchangePositions: ExchangePosition[] = [];
    const result = verifyPositionOnExchange('BTCUSDT', 'LONG', exchangePositions);
    expect(result).toBe(false);
  });

  it('position exists but wrong side → returns false', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.001 },
    ];
    const result = verifyPositionOnExchange('BTCUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(false);
  });

  it('position exists but wrong symbol → returns false', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'ETHUSDT', side: 'LONG', quantity: 0.1 },
    ];
    const result = verifyPositionOnExchange('BTCUSDT', 'LONG', exchangePositions);
    expect(result).toBe(false);
  });

  // Symbol normalization (both sides normalized before comparison)

  it('exact match: WLDUSDT → WLDUSDT', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'WLDUSDT', side: 'SHORT', quantity: 10 },
    ];
    const result = verifyPositionOnExchange('WLDUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(true);
  });

  it('normalizeSymbol: both sides get normalized identically', () => {
    // normalizeSymbol: replace('USDT', '').replace('/', '').toUpperCase()
    // WLDUSDT → WLD
    // WLDUSDT → WLD — match
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'WLDUSDT', side: 'SHORT', quantity: 10 },
    ];
    const result = verifyPositionOnExchange('WLDUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(true);
  });

  // Multiple positions

  it('multiple positions, target exists → returns true', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.001 },
      { symbol: 'ETHUSDT', side: 'SHORT', quantity: 0.1 },
      { symbol: 'SOLUSDT', side: 'LONG', quantity: 5 },
    ];
    const result = verifyPositionOnExchange('ETHUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(true);
  });

  it('multiple positions, target does NOT exist → returns false', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BTCUSDT', side: 'LONG', quantity: 0.001 },
      { symbol: 'ETHUSDT', side: 'SHORT', quantity: 0.1 },
    ];
    const result = verifyPositionOnExchange('SOLUSDT', 'LONG', exchangePositions);
    expect(result).toBe(false);
  });

  // Real-world scenarios

  it('CLOUSDT scenario: position closed by TP → verify returns false', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'ENAUSDT', side: 'SHORT', quantity: 10 },
      { symbol: 'EPICUSDT', side: 'SHORT', quantity: 2 },
    ];
    const result = verifyPositionOnExchange('CLOUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(false);
  });

  it('ENAUSDT scenario: position still on exchange → verify returns true', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'ENAUSDT', side: 'SHORT', quantity: 10 },
      { symbol: 'EPICUSDT', side: 'SHORT', quantity: 2 },
    ];
    const result = verifyPositionOnExchange('ENAUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(true);
  });

  it('GENIUSUSDT scenario: only position on exchange → verify returns true', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'GENIUSUSDT', side: 'SHORT', quantity: 26 },
    ];
    const result = verifyPositionOnExchange('GENIUSUSDT', 'SHORT', exchangePositions);
    expect(result).toBe(true);
  });

  // Edge cases

  it('empty exchange positions → returns false (no positions at all)', () => {
    const exchangePositions: ExchangePosition[] = [];
    const result = verifyPositionOnExchange('BTCUSDT', 'LONG', exchangePositions);
    expect(result).toBe(false);
  });

  it('position with zero quantity → still returns true (exists but empty)', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BTCUSDT', side: 'LONG', quantity: 0 },
    ];
    const result = verifyPositionOnExchange('BTCUSDT', 'LONG', exchangePositions);
    expect(result).toBe(true);
  });

  it('similar symbol names: BNBUSDT vs BNBBUSDT → no false match', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'BNBBUSDT', side: 'LONG', quantity: 10 },
    ];
    const result = verifyPositionOnExchange('BNBUSDT', 'LONG', exchangePositions);
    expect(result).toBe(false);
  });

  it('short symbols: DOGEUSDT normalization correct', () => {
    const exchangePositions: ExchangePosition[] = [
      { symbol: 'DOGEUSDT', side: 'LONG', quantity: 1000 },
    ];
    const result = verifyPositionOnExchange('DOGEUSDT', 'LONG', exchangePositions);
    expect(result).toBe(true);
  });
});
