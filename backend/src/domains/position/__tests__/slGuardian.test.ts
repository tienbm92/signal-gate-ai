import { calculateChandelierSL, type MtfAtrData } from '../slGuardian';
import { shouldUpdateSl } from '../trailingRules';
import { calculateBreakeven } from '../breakeven';
import { checkScaleOut } from '../scaleOut';

const sampleMtf: MtfAtrData = {
  atr15m: 50,
  atr1h: 100,
  atr4h: 200,
  highestHigh: 1050,
  lowestLow: 950,
};

describe('SL Guardian — Chandelier', () => {
  test('LONG: highestHigh - min(ATR)*multiplier', () => {
    const sl = calculateChandelierSL('LONG', sampleMtf, 2.5);
    // min(50,100,200)=50 → 50*2.5=125 → 1050-125=925
    expect(sl).toBe(925);
  });

  test('SHORT: lowestLow + min(ATR)*multiplier', () => {
    const sl = calculateChandelierSL('SHORT', sampleMtf, 2.5);
    expect(sl).toBe(1075); // 950 + 125
  });

  test('uses tightest ATR (15m wins here)', () => {
    const mtf: MtfAtrData = { ...sampleMtf, atr15m: 10, atr1h: 5, atr4h: 100 };
    const sl = calculateChandelierSL('LONG', mtf, 2.0);
    // min(10,5,100)=5 → 5*2=10 → 1050-10=1040
    expect(sl).toBe(1040);
  });

  test('custom multiplier', () => {
    const sl = calculateChandelierSL('LONG', sampleMtf, 3.0);
    // 50*3=150 → 1050-150=900
    expect(sl).toBe(900);
  });

  test('default multiplier is 2.5', () => {
    const slDefault = calculateChandelierSL('LONG', sampleMtf);
    const slExplicit = calculateChandelierSL('LONG', sampleMtf, 2.5);
    expect(slDefault).toBe(slExplicit);
  });
});

describe('Trailing Rules', () => {
  test('LONG: SL moves up when new is higher', () => {
    const result = shouldUpdateSl('LONG', 100, 110, 1000, 120, 0.001);
    expect(result.shouldUpdate).toBe(true);
    expect(result.updatedSl).toBe(110);
  });

  test('LONG: SL does not move down', () => {
    const result = shouldUpdateSl('LONG', 100, 90, 1000, 120, 0.001);
    expect(result.shouldUpdate).toBe(false);
    expect(result.updatedSl).toBe(100);
  });

  test('LONG: SL must move by min threshold', () => {
    // currentSl=100, newSl=101, price=1000, entryPrice=120, minMovePct=0.005 (0.5%)
    // threshold: 1000*0.005=5, so newSl must be > 100+5=105
    const result = shouldUpdateSl('LONG', 100, 101, 1000, 120, 0.005);
    expect(result.shouldUpdate).toBe(false);

    const result2 = shouldUpdateSl('LONG', 100, 106, 1000, 120, 0.005);
    expect(result2.shouldUpdate).toBe(true);
  });

  test('SHORT: SL moves down when new is lower', () => {
    const result = shouldUpdateSl('SHORT', 110, 100, 1000, 90, 0.001);
    expect(result.shouldUpdate).toBe(true);
    expect(result.updatedSl).toBe(100);
  });

  test('SHORT: SL does not move up', () => {
    const result = shouldUpdateSl('SHORT', 100, 110, 1000, 90, 0.001);
    expect(result.shouldUpdate).toBe(false);
    expect(result.updatedSl).toBe(100);
  });

  test('default minMovePct is 0.001', () => {
    const result = shouldUpdateSl('LONG', 100, 102, 1000, 120);
    // 1000*0.001=1, newSl must be > 100+1=101 → 102 > 101 → true
    expect(result.shouldUpdate).toBe(true);
  });

  test('LONG: SL clamped to entry price when chandelier exceeds entry', () => {
    // Simulates pump-and-dump: chandelier SL=1030 but entry=1000
    const result = shouldUpdateSl('LONG', 900, 1030, 1000, 1000, 0.001);
    expect(result.shouldUpdate).toBe(true);
    expect(result.updatedSl).toBe(1000); // clamped to entry
  });

  test('LONG: SL rejected when clamped value below threshold', () => {
    // currentSl=999, chandelier=1050, entry=1000 → clamped=1000
    // threshold: 1000*0.001=1, so clamped must be > 999+1=1000 → 1000 is NOT > 1000
    const result = shouldUpdateSl('LONG', 999, 1050, 1000, 1000, 0.001);
    expect(result.shouldUpdate).toBe(false);
    expect(result.updatedSl).toBe(999);
  });

  test('SHORT: SL clamped to entry price when chandelier goes below entry', () => {
    // chandelier SL=970 but entry=1000 for SHORT → clamped to 1000
    const result = shouldUpdateSl('SHORT', 1100, 970, 1000, 1000, 0.001);
    expect(result.shouldUpdate).toBe(true);
    expect(result.updatedSl).toBe(1000); // clamped to entry
  });
});

describe('Breakeven Logic', () => {
  test('moves to breakeven when conditions met (LONG)', () => {
    // No gateScore → default thresholds: minPnl=1.0%, minTime=5min
    // pnlPct=6.0 >= 1.0, timeInPositionMin=35 >= 5 → should move
    const result = calculateBreakeven({
      pnlPct: 6.0,
      timeInPositionMin: 35,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(true);
    expect(result.newSl).toBe(99.9); // 100 * (1 - 0.1/100) — LONG SL below entry
  });

  test('does not move if PnL below threshold', () => {
    // No gateScore → default thresholds: minPnl=1.0%, minTime=5min
    // pnlPct=0.5 < 1.0 → should NOT move
    const result = calculateBreakeven({
      pnlPct: 0.5,
      timeInPositionMin: 35,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(false);
    expect(result.newSl).toBe(95);
  });

  test('does not move if time below threshold', () => {
    // No gateScore → default thresholds: minPnl=1.0%, minTime=5min
    // timeInPositionMin=3 < 5 → should NOT move
    const result = calculateBreakeven({
      pnlPct: 6.0,
      timeInPositionMin: 3,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(false);
  });

  test('does not move if breakeven SL is worse than current (LONG)', () => {
    // entry=100, fee=0.1 → beSl=99.9, but currentSl=101 (already better)
    const result = calculateBreakeven({
      pnlPct: 6.0,
      timeInPositionMin: 35,
      entryPrice: 100,
      currentSl: 101,
      feePct: 0.1,
      side: 'LONG',
    });
    expect(result.shouldMove).toBe(false);
    expect(result.newSl).toBe(101);
  });

  test('SHORT breakeven calculation', () => {
    const result = calculateBreakeven({
      pnlPct: 6.0,
      timeInPositionMin: 35,
      entryPrice: 100,
      currentSl: 105,
      feePct: 0.1,
      side: 'SHORT',
    });
    expect(result.shouldMove).toBe(true);
    expect(result.newSl).toBe(100.1); // 100 * (1 + 0.1/100) — SHORT SL above entry
  });

  test('custom config overrides', () => {
    const result = calculateBreakeven({
      pnlPct: 8.0,
      timeInPositionMin: 45,
      entryPrice: 100,
      currentSl: 95,
      feePct: 0.2,
      side: 'LONG',
      config: {
        lock_breakeven_min_pct: 10.0,
        lock_breakeven_min_time_min: 60,
        breakeven_add_fee_pct: 0.2,
      },
    });
    // PnL=8 < minPnl=10 → no move
    expect(result.shouldMove).toBe(false);
  });
});

describe('Scale Out', () => {
  test('scales out when all conditions met', () => {
    const result = checkScaleOut({
      pnlPct: 12.0,
      drawdown: 10.0,
      timeInPositionMin: 90,
      positionSize: 100,
    });
    expect(result.shouldScaleOut).toBe(true);
    expect(result.closeSize).toBe(50);
    expect(result.remainingSize).toBe(50);
  });

  test('does not scale out if PnL too low', () => {
    const result = checkScaleOut({
      pnlPct: 8.0,
      drawdown: 10.0,
      timeInPositionMin: 90,
      positionSize: 100,
    });
    expect(result.shouldScaleOut).toBe(false);
    expect(result.closeSize).toBe(0);
    expect(result.remainingSize).toBe(100);
  });

  test('does not scale out if drawdown too high', () => {
    const result = checkScaleOut({
      pnlPct: 12.0,
      drawdown: 25.0,
      timeInPositionMin: 90,
      positionSize: 100,
    });
    expect(result.shouldScaleOut).toBe(false);
  });

  test('does not scale out if time too short', () => {
    const result = checkScaleOut({
      pnlPct: 12.0,
      drawdown: 10.0,
      timeInPositionMin: 30,
      positionSize: 100,
    });
    expect(result.shouldScaleOut).toBe(false);
  });

  test('custom config overrides', () => {
    const result = checkScaleOut({
      pnlPct: 15.0,
      drawdown: 5.0,
      timeInPositionMin: 120,
      positionSize: 200,
      config: {
        scale_out_min_pct: 20.0,
        scale_out_max_drawdown_pct: 10.0,
        scale_out_min_time_min: 60,
        scale_out_close_pct: 75,
      },
    });
    // PnL=15 < minPnl=20 → no scale out
    expect(result.shouldScaleOut).toBe(false);
  });

  test('boundary: PnL exactly at threshold', () => {
    const result = checkScaleOut({
      pnlPct: 10.0,
      drawdown: 20.0,
      timeInPositionMin: 60,
      positionSize: 100,
    });
    expect(result.shouldScaleOut).toBe(true);
  });
});
