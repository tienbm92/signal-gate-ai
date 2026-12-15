/**
 * PnL Calculation Utilities
 *
 * Centralized PnL calculation to prevent bugs like the leverage^2 multiplier
 * that inflated PnL by 5x and caused false circuit breaker triggers.
 *
 * FORMULAS (USDT-margined futures):
 * - pnl_usdt = size × |entry - exit| × sign   (actual USDT gained/lost)
 * - raw_pnl_pct = |entry - exit| / entry × 100 (price change %)
 * - pnl_pct = raw_pnl_pct × leverage           (return on margin %)
 *
 * CRITICAL: pnl_usdt does NOT include leverage multiplier.
 * Only pnl_pct (return %) is multiplied by leverage.
 */

export interface PnlCalculationInput {
  side: 'LONG' | 'SHORT';
  size: number;        // Number of contracts/units
  entryPrice: number;
  exitPrice: number;
  leverage: number;    // e.g., 5 for 5x
}

export interface PnlCalculationResult {
  pnlUsdt: number;       // Actual USDT gained/lost (NO leverage multiplier)
  rawPnlPct: number;     // Price change % (NO leverage)
  pnlPct: number;        // Return on margin % (WITH leverage)
  netPnlUsdt: number;    // Same as pnlUsdt (fees subtracted separately)
}

/**
 * Calculate PnL for a closed position.
 *
 * @param input - Trade parameters
 * @returns PnL calculation result
 *
 * @example
 * calculatePnl({ side: 'LONG', size: 100, entryPrice: 0.07, exitPrice: 0.069, leverage: 5 })
 * // => { pnlUsdt: -0.1, rawPnlPct: -1.43, pnlPct: -7.14, netPnlUsdt: -0.1 }
 */
export function calculatePnl(input: PnlCalculationInput): PnlCalculationResult {
  const { side, size, entryPrice, exitPrice, leverage } = input;

  if (entryPrice <= 0) {
    return { pnlUsdt: 0, rawPnlPct: 0, pnlPct: 0, netPnlUsdt: 0 };
  }

  // Raw price change percentage (no leverage)
  const rawPnlPct = side === 'LONG'
    ? ((exitPrice - entryPrice) / entryPrice) * 100
    : ((entryPrice - exitPrice) / entryPrice) * 100;

  // Return on margin percentage (with leverage)
  const pnlPct = rawPnlPct * leverage;

  // Actual USDT PnL = size × price difference
  // LONG: profit when exit > entry
  // SHORT: profit when exit < entry
  const pnlUsdt = side === 'LONG'
    ? size * (exitPrice - entryPrice)
    : size * (entryPrice - exitPrice);

  return {
    pnlUsdt: Math.round(pnlUsdt * 100) / 100, // Round to 2 decimal places
    rawPnlPct: Math.round(rawPnlPct * 100) / 100,
    pnlPct: Math.round(pnlPct * 100) / 100,
    netPnlUsdt: Math.round(pnlUsdt * 100) / 100,
  };
}

/**
 * Verify PnL calculation against exchange-reported values.
 * Useful for reconciliation and detecting calculation bugs.
 */
export function verifyPnlCalculation(
  input: PnlCalculationInput,
  expected: { pnlUsdt: number; pnlPct: number; rawPnlPct: number },
  tolerancePct: number = 1.0, // 1% tolerance for rounding differences
): { valid: boolean; discrepancies: string[] } {
  const result = calculatePnl(input);
  const discrepancies: string[] = [];

  const check = (name: string, actual: number, exp: number) => {
    if (exp === 0 && actual === 0) return;
    const diff = Math.abs(actual - exp);
    const pctDiff = Math.abs(exp) > 0 ? (diff / Math.abs(exp)) * 100 : diff * 100;
    if (pctDiff > tolerancePct) {
      discrepancies.push(`${name}: expected ${exp}, got ${actual} (${pctDiff.toFixed(1)}% diff)`);
    }
  };

  check('pnlUsdt', result.pnlUsdt, expected.pnlUsdt);
  check('pnlPct', result.pnlPct, expected.pnlPct);
  check('rawPnlPct', result.rawPnlPct, expected.rawPnlPct);

  return { valid: discrepancies.length === 0, discrepancies };
}

// ═══════════════════════════════════════════════════════════════
// PnL Reconciliation — detect balance vs trade PnL mismatch
// ═══════════════════════════════════════════════════════════════

export interface PnLReconciliationInput {
  balanceBefore: number;
  balanceAfter: number;
  tradePnlSum: number;  // SUM(net_pnl_usdt) from trades
  totalFees: number;
}

export interface PnLReconciliationResult {
  discrepancy: number;     // |expected delta - actual delta|
  expectedBalance: number;
  actualDelta: number;
  isConsistent: boolean;
  severity: 'low' | 'medium' | 'high';
}

/**
 * Reconcile trade PnL sum against actual balance change.
 * Detects when trade records over-report or under-report PnL.
 *
 * @example
 * reconcilePnL({ balanceBefore: 97.86, balanceAfter: 95.57, tradePnlSum: 13.16, totalFees: 0.16 })
 * // => { discrepancy: 15.29, isConsistent: false, severity: 'high' }
 */
export function reconcilePnL(input: PnLReconciliationInput): PnLReconciliationResult {
  const expectedDelta = input.tradePnlSum - input.totalFees;
  const actualDelta = input.balanceAfter - input.balanceBefore;
  const discrepancy = Math.abs(expectedDelta - actualDelta);

  let severity: 'low' | 'medium' | 'high';
  if (discrepancy <= 1) severity = 'low';
  else if (discrepancy <= 5) severity = 'medium';
  else severity = 'high';

  return {
    discrepancy: Math.round(discrepancy * 100) / 100,
    expectedBalance: Math.round((input.balanceBefore + expectedDelta) * 100) / 100,
    actualDelta: Math.round(actualDelta * 100) / 100,
    isConsistent: discrepancy <= 1,
    severity,
  };
}
