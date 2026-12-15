/**
 * Unit tests for SL Validation Gate — T-01 + T-02
 *
 * Covers:
 * - T-01: Block entry when SL=0, NaN, Infinity, too far (>15%), too tight (<0.5%)
 * - T-02: Reduced ATR multipliers (2.0/1.5/1.0) + 5% absolute hard cap
 *
 * These test the PURE LOGIC extracted from entryWorker.calculateStopLoss()
 * and the SL validation gates that run before entry.
 */

// ═══════════════════════════════════════════════════════════════════════════
// T-01: SL Validation Gate — Pure Logic
// ═══════════════════════════════════════════════════════════════════════════

interface SlValidationInput {
  stopLoss: number;
  currentPrice: number;
}

interface SlValidationResult {
  valid: boolean;
  reason: string | null;
  slDistancePct: number;
}

/**
 * SL Validation Gate — extracted from entryWorker.ts (T-01)
 * Blocks entry when SL is invalid or distance is outside acceptable range.
 */
function validateSlGate(input: SlValidationInput): SlValidationResult {
  const { stopLoss, currentPrice } = input;
  const slDistancePct = Math.abs(currentPrice - stopLoss) / currentPrice;

  // Gate 1: SL must be a valid, positive, finite number
  if (!stopLoss || stopLoss <= 0 || isNaN(stopLoss) || !isFinite(stopLoss)) {
    return { valid: false, reason: 'invalid_sl', slDistancePct };
  }

  // Gate 2: SL distance sanity checks
  const MAX_SL_DISTANCE_PCT = 0.15;  // 15% absolute max
  const MIN_SL_DISTANCE_PCT = 0.005; // 0.5% absolute min

  if (slDistancePct > MAX_SL_DISTANCE_PCT) {
    return { valid: false, reason: 'sl_too_far', slDistancePct };
  }

  if (slDistancePct < MIN_SL_DISTANCE_PCT) {
    return { valid: false, reason: 'sl_too_tight', slDistancePct };
  }

  return { valid: true, reason: null, slDistancePct };
}

// ═══════════════════════════════════════════════════════════════════════════
// T-02: SL Calculation with ATR Multipliers + Hard Cap
// ═══════════════════════════════════════════════════════════════════════════

interface SlCalcInput {
  currentPrice: number;
  invalidationLevel: number | null;
  atrPct: number;
  direction: 'LONG' | 'SHORT';
  gateScore: number | null; // 0-100 scale (or null)
  maxSlAtrConfig: {
    high_score: number;
    mid_score: number;
    low_score: number;
  };
}

interface SlCalcResult {
  slPrice: number;
  slDistancePct: number;
  cappedByAtr: boolean;
  cappedByAbsolute: boolean;
  atrMultiplierUsed: number;
}

/**
 * Calculate SL with ATR cap + 5% absolute hard cap — T-02
 * Mirrors entryWorker.calculateStopLoss() with reduced multipliers.
 */
function calculateStopLoss(input: SlCalcInput): SlCalcResult {
  const { currentPrice, invalidationLevel, atrPct, direction, gateScore, maxSlAtrConfig } = input;

  // Base SL from invalidation level or ATR fallback
  let slPrice: number;
  if (invalidationLevel) {
    slPrice = invalidationLevel;
  } else {
    const slDistPct = atrPct > 0 ? (atrPct / 100) * 1.5 : 0.035;
    slPrice = direction === 'LONG'
      ? currentPrice * (1 - slDistPct)
      : currentPrice * (1 + slDistPct);
  }

  let cappedByAtr = false;
  let cappedByAbsolute = false;
  let atrMultiplierUsed = 0;

  // ATR VOLATILITY CAP — T-02: Reduced multipliers
  if (atrPct > 0) {
    const normalizedScore = gateScore != null && gateScore > 15 ? gateScore / 10 : (gateScore ?? 5);

    let maxSlAtrMultiplier: number;
    if (normalizedScore >= 7) {
      maxSlAtrMultiplier = maxSlAtrConfig.high_score ?? 2.0;  // was 2.5
    } else if (normalizedScore >= 5) {
      maxSlAtrMultiplier = maxSlAtrConfig.mid_score ?? 1.5;  // was 3.5
    } else {
      maxSlAtrMultiplier = maxSlAtrConfig.low_score ?? 1.0;  // was 5.0
    }

    atrMultiplierUsed = maxSlAtrMultiplier;
    const maxSlDistancePct = (atrPct / 100) * maxSlAtrMultiplier;
    const actualSlDistancePct = Math.abs(slPrice - currentPrice) / currentPrice;

    if (actualSlDistancePct > maxSlDistancePct) {
      slPrice = direction === 'LONG'
        ? currentPrice * (1 - maxSlDistancePct)
        : currentPrice * (1 + maxSlDistancePct);
      cappedByAtr = true;
    }
  }

  // ABSOLUTE HARD CAP — T-02: 5% ceiling
  const ABSOLUTE_MAX_SL_PCT = 0.05;
  const currentSlDistance = Math.abs(slPrice - currentPrice) / currentPrice;
  if (currentSlDistance > ABSOLUTE_MAX_SL_PCT) {
    slPrice = direction === 'LONG'
      ? currentPrice * (1 - ABSOLUTE_MAX_SL_PCT)
      : currentPrice * (1 + ABSOLUTE_MAX_SL_PCT);
    cappedByAbsolute = true;
  }

  const slDistancePct = Math.abs(slPrice - currentPrice) / currentPrice;

  return { slPrice, slDistancePct, cappedByAtr, cappedByAbsolute, atrMultiplierUsed };
}

// ═══════════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════════

describe('T-01: SL Validation Gate', () => {
  it('valid SL within range — should PASS', () => {
    const result = validateSlGate({ stopLoss: 95, currentPrice: 100 });
    expect(result.valid).toBe(true);
    expect(result.reason).toBeNull();
    expect(result.slDistancePct).toBe(0.05);
  });

  it('SL = 0 — should REJECT (invalid_sl)', () => {
    const result = validateSlGate({ stopLoss: 0, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });

  it('SL = -5 — should REJECT (invalid_sl)', () => {
    const result = validateSlGate({ stopLoss: -5, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });

  it('SL = NaN — should REJECT (invalid_sl)', () => {
    const result = validateSlGate({ stopLoss: NaN, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });

  it('SL = Infinity — should REJECT (invalid_sl)', () => {
    const result = validateSlGate({ stopLoss: Infinity, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });

  it('SL distance = 20% — should REJECT (sl_too_far)', () => {
    const result = validateSlGate({ stopLoss: 80, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('sl_too_far');
    expect(result.slDistancePct).toBe(0.20);
  });

  it('SL distance = 15.01% — should REJECT (sl_too_far)', () => {
    const result = validateSlGate({ stopLoss: 84.99, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('sl_too_far');
  });

  it('SL distance = 15.00% — should PASS (boundary)', () => {
    const result = validateSlGate({ stopLoss: 85, currentPrice: 100 });
    expect(result.valid).toBe(true);
  });

  it('SL distance = 0.50% — should PASS (boundary)', () => {
    const result = validateSlGate({ stopLoss: 99.5, currentPrice: 100 });
    expect(result.valid).toBe(true);
  });

  it('SL distance = 0.49% — should REJECT (sl_too_tight)', () => {
    const result = validateSlGate({ stopLoss: 99.51, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('sl_too_tight');
  });

  it('SL distance = 0.01% — should REJECT (sl_too_tight)', () => {
    const result = validateSlGate({ stopLoss: 99.99, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('sl_too_tight');
  });

  it('SHORT position: SL = 120, price = 100 (20% above) — should REJECT (sl_too_far)', () => {
    const result = validateSlGate({ stopLoss: 120, currentPrice: 100 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('sl_too_far');
  });

  // Simulate historical SL=0 trades that caused -23.5% avg loss
  it('DRIFTUSDT scenario: SL=0, price=0.03422 — should REJECT', () => {
    const result = validateSlGate({ stopLoss: 0, currentPrice: 0.03422 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });

  it('TONUSDT scenario: SL=0, price=2.1741 — should REJECT', () => {
    const result = validateSlGate({ stopLoss: 0, currentPrice: 2.1741 });
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('invalid_sl');
  });
});

describe('T-02: SL ATR Multipliers + Hard Cap', () => {
  const defaultConfig = { high_score: 2.0, mid_score: 1.5, low_score: 1.0 };

  it('high score (70) → ATR multiplier = 2.0x', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 70,
      maxSlAtrConfig: defaultConfig,
    });
    expect(result.atrMultiplierUsed).toBe(2.0);
    // ATR cap: 2.0% × 2.0 = 4.0% — SL within limit (fallback 3% < 4%)
    expect(result.cappedByAtr).toBe(false);
    expect(result.slDistancePct).toBeLessThanOrEqual(0.04);
  });

  it('mid score (60) → ATR multiplier = 1.5x', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 60,
      maxSlAtrConfig: defaultConfig,
    });
    expect(result.atrMultiplierUsed).toBe(1.5);
  });

  it('low score (30) → ATR multiplier = 1.0x', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 30,
      maxSlAtrConfig: defaultConfig,
    });
    expect(result.atrMultiplierUsed).toBe(1.0);
  });

  it('null gateScore → defaults to mid_score (1.5x) since default normalizedScore = 5', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: null,
      maxSlAtrConfig: defaultConfig,
    });
    // gateScore=null → normalizedScore = 5 → mid_score → 1.5x
    expect(result.atrMultiplierUsed).toBe(1.5);
  });

  it('invalidation BELOW entry (LONG) 3% away → within ATR cap', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: 97, // 3% below entry (correct for LONG)
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 70,
      maxSlAtrConfig: defaultConfig,
    });
    // ATR cap: 2.0% × 2.0 = 4.0% — invalidation is 3% < 4%, not capped
    expect(result.cappedByAtr).toBe(false);
    expect(result.slPrice).toBe(97);
  });

  it('invalidation very far BELOW entry (LONG) 10% → ATR cap applies', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: 90, // 10% below entry (too far)
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 30, // low score → 1.0x ATR = 2% cap
      maxSlAtrConfig: defaultConfig,
    });
    // ATR cap: 2.0% × 1.0 = 2.0% → SL = 98
    expect(result.cappedByAtr).toBe(true);
    expect(result.cappedByAbsolute).toBe(false);
    expect(result.slPrice).toBe(98);
  });

  it('low ATR (0.5%) + high score → SL capped at 1.0% (2.0× ATR)', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 0.5,
      direction: 'LONG',
      gateScore: 80,
      maxSlAtrConfig: defaultConfig,
    });
    // No invalidation → ATR fallback: 0.5% × 1.5 = 0.75%
    // ATR cap: 0.5% × 2.0 = 1.0%
    // 0.75% < 1.0% → not capped
    expect(result.cappedByAtr).toBe(false);
    expect(Math.abs(result.slDistancePct - 0.0075)).toBeLessThan(0.0001);
  });

  it('SHORT position: invalidation ABOVE entry → ATR cap applies', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: 110, // 10% above (correct for SHORT)
      atrPct: 3.0,
      direction: 'SHORT',
      gateScore: 50, // mid score → 1.5x
      maxSlAtrConfig: defaultConfig,
    });
    // ATR cap: 3.0% × 1.5 = 4.5% → SL = 104.5
    expect(result.cappedByAtr).toBe(true);
    expect(result.slPrice).toBe(104.5);
  });

  it('no invalidation + ATR=0 → fallback 3.5% (not 0)', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: null,
      atrPct: 0, // no ATR data
      direction: 'LONG',
      gateScore: null,
      maxSlAtrConfig: defaultConfig,
    });
    // Fallback: 3.5% fixed
    expect(result.slPrice).toBe(96.5);
    expect(result.slDistancePct).toBe(0.035);
  });

  it('invalidation 10% below + ATR=0 → absolute hard cap (5%)', () => {
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: 90, // 10% below entry (too far for LONG)
      atrPct: 0, // no ATR → no ATR cap
      direction: 'LONG',
      gateScore: null,
      maxSlAtrConfig: defaultConfig,
    });
    // Without ATR cap, invalidation is used directly (10% below)
    // But absolute hard cap limits to 5%
    expect(result.cappedByAbsolute).toBe(true);
    expect(result.slPrice).toBe(95);
    expect(result.slDistancePct).toBe(0.05);
  });

  it('ESPORTS scenario: SL was 25.49% loss → new cap prevents this', () => {
    // Simulate: entry 0.0408, invalidation at +10% (resistance break)
    // This was the scenario that caused -25.49% loss
    const result = calculateStopLoss({
      currentPrice: 0.0408,
      invalidationLevel: 0.04488, // +10% invalidation (bad for LONG)
      atrPct: 2.5,
      direction: 'LONG',
      gateScore: 40, // low score → 1.0x
      maxSlAtrConfig: defaultConfig,
    });
    // ATR cap: 2.5% × 1.0 = 2.5% → SL capped
    expect(result.cappedByAtr).toBe(true);
    expect(result.slDistancePct).toBeLessThanOrEqual(0.025);
    // Even if ATR cap fails, absolute cap at 5%
    expect(result.slDistancePct).toBeLessThanOrEqual(0.05);
  });

  // Verify OLD multipliers would have caused problems
  it('OLD multipliers (5.0/3.5/2.5) vs NEW (1.0/1.5/2.0) — low score comparison', () => {
    // Old: low_score = 5.0x ATR → for 2% ATR = 10% SL distance
    // New: low_score = 1.0x ATR → for 2% ATR = 2% SL distance
    const result = calculateStopLoss({
      currentPrice: 100,
      invalidationLevel: 115, // 15% below (very far)
      atrPct: 2.0,
      direction: 'LONG',
      gateScore: 20, // very low → 1.0x
      maxSlAtrConfig: defaultConfig,
    });
    // NEW cap: 2.0% × 1.0 = 2.0% → SL = 98
    expect(result.slPrice).toBe(98);
    expect(result.slDistancePct).toBe(0.02);
  });
});
