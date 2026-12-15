/**
 * Standalone backtest — no project imports, uses CSV from DB
 * Run: npx ts-node src/scripts/backtest-gatescore.ts
 */

import * as fs from 'fs';
import * as path from 'path';

// Inline gateScoreGate logic (identical to src/config/gateScoreGate.ts)
// Config lockBeMinPct values from score-config.json (trust-based inversion, 2026-07-06):
const LOCK_BE = { HIGH: 8, MID: 5, LOW: 3 };

function gateScoreGate(input: {
  gateScore?: number;
  pnlPct: number;
  durationMinutes: number;
  thesisWeakening: boolean;
  thesisInvalid: boolean;
}) {
  if (input.gateScore === undefined || input.gateScore === null || input.gateScore <= 0) {
    return {
      allowScaleOut: input.thesisWeakening || input.thesisInvalid,
      overrideThesis: false,
      reason: 'no gateScore — default behavior',
      closePercent: 50,
      tier: 'NONE' as const,
    };
  }

  const score = input.gateScore > 15 ? input.gateScore / 10 : input.gateScore;
  const tier = score >= 7 ? 'HIGH' : score >= 5 ? 'MID' : 'LOW';
  const lockBeMinPct = tier === 'HIGH' ? LOCK_BE.HIGH : tier === 'MID' ? LOCK_BE.MID : LOCK_BE.LOW;

  if (tier === 'HIGH') {
    if (input.pnlPct < lockBeMinPct) {
      return { allowScaleOut: false, overrideThesis: true, reason: `HIGH (${score.toFixed(1)}), PnL ${input.pnlPct.toFixed(2)}% < lockBE ${lockBeMinPct}% — trusting signal`, closePercent: 0, tier };
    }
    return { allowScaleOut: true, overrideThesis: false, reason: `HIGH (${score.toFixed(1)}), PnL ${input.pnlPct.toFixed(2)}% >= lockBE — scale-out 30%`, closePercent: 30, tier };
  }

  if (tier === 'MID') {
    if (input.durationMinutes < 30) {
      return { allowScaleOut: false, overrideThesis: true, reason: `MID (${score.toFixed(1)}), ${input.durationMinutes.toFixed(0)}min < 30min — too early`, closePercent: 0, tier };
    }
    return { allowScaleOut: true, overrideThesis: false, reason: `MID (${score.toFixed(1)}), ${input.durationMinutes.toFixed(0)}min >= 30min — scale-out 40%`, closePercent: 40, tier };
  }

  return { allowScaleOut: input.thesisWeakening || input.thesisInvalid, overrideThesis: false, reason: `LOW (${score.toFixed(1)}) — tight protection, scale-out 50%`, closePercent: 50, tier };
}

// ─── Main ───

function main() {
  const csvPath = '/tmp/backtest_trades.csv';
  if (!fs.existsSync(csvPath)) {
    console.error('CSV not found. Run: psql signal_gate -c "COPY (...) TO ..." first');
    process.exit(1);
  }

  const raw = fs.readFileSync(csvPath, 'utf-8');
  const lines = raw.trim().split('\n');
  const headers = lines[0].split(',').map(h => h.trim());

  const rows = lines.slice(1).map(line => {
    // Simple CSV parse (no quoted fields expected in this data)
    const vals = line.split(',');
    const obj: any = {};
    headers.forEach((h, i) => { obj[h] = vals[i]; });
    return obj;
  });

  console.log('═══════════════════════════════════════════════');
  console.log('  GateScore Gate — Historical Backtest');
  console.log(`  ${rows.length} thesis-related exits analyzed`);
  console.log('═══════════════════════════════════════════════\n');

  // Categorize
  const scaleOutThesis: any[] = [];
  const scaleOutProfit: any[] = [];
  const earlyExitThesis: any[] = [];
  const earlyExitEdge: any[] = [];
  const other: any[] = [];

  for (const r of rows) {
    const reason = (r.exit_reason || '').trim();
    if (reason.includes('Profit protection')) {
      scaleOutProfit.push(r);
    } else if (reason.includes('SCALE_OUT')) {
      scaleOutThesis.push(r);
    } else if (reason.includes('Scale-out escalation') || reason.includes('SCALE_OUT_ESCALATION')) {
      earlyExitThesis.push(r);
    } else if (reason.includes('EDGE_EROSION') || reason.includes('MIN_EDGE')) {
      earlyExitEdge.push(r);
    } else {
      other.push(r);
    }
  }

  console.log('📊 Category breakdown:');
  console.log(`  SCALE_OUT (thesis weakening): ${scaleOutThesis.length}`);
  console.log(`  SCALE_OUT (profit protection): ${scaleOutProfit.length}`);
  console.log(`  EARLY_EXIT (escalation):      ${earlyExitThesis.length}`);
  console.log(`  EARLY_EXIT (edge erosion):    ${earlyExitEdge.length}`);
  console.log(`  Other:                        ${other.length}`);
  console.log();

  // Only simulate on thesis-weakening + escalation exits (profit protection is separate logic)
  const targets = [...scaleOutThesis, ...earlyExitThesis];
  console.log(`🔍 Simulating gateScoreGate on ${targets.length} thesis-weakening exits...\n`);

  const results: { trade: any; result: ReturnType<typeof gateScoreGate>; wouldPrevent: boolean }[] = [];

  for (const t of targets) {
    const gs = t.gate_score_at_entry ? Number(t.gate_score_at_entry) : undefined;
    const pnl = Number(t.pnl_pct || 0);
    const dur = Number(t.duration_minutes || 0);

    const result = gateScoreGate({
      gateScore: gs,
      pnlPct: pnl,
      durationMinutes: dur,
      thesisWeakening: true,
      thesisInvalid: false,
    });

    results.push({ trade: t, result, wouldPrevent: result.overrideThesis });
  }

  const prevented = results.filter(r => r.wouldPrevent);
  const notPrevented = results.filter(r => !r.wouldPrevent);

  const totalPnlPrevented = prevented.reduce((s, r) => s + Number(r.trade.net_pnl_usdt || 0), 0);
  const totalPnlNotPrevented = notPrevented.reduce((s, r) => s + Number(r.trade.net_pnl_usdt || 0), 0);

  // Calculate PnL of prevented trades (what we would have kept)
  const preventedPosPnl = prevented.filter(r => Number(r.trade.net_pnl_usdt || 0) > 0);
  const preventedNegPnl = prevented.filter(r => Number(r.trade.net_pnl_usdt || 0) <= 0);
  const preventedPosSum = preventedPosPnl.reduce((s, r) => s + Number(r.trade.net_pnl_usdt || 0), 0);
  const preventedNegSum = preventedNegPnl.reduce((s, r) => s + Number(r.trade.net_pnl_usdt || 0), 0);

  console.log('═══════════════════════════════════════════════');
  console.log('  RESULTS');
  console.log('═══════════════════════════════════════════════\n');

  console.log(`✅ Would KEEP position (overrideThesis=true):  ${prevented.length}/${targets.length} (${(prevented.length/targets.length*100).toFixed(1)}%)`);
  console.log(`❌ Would still exit (overrideThesis=false):    ${notPrevented.length}/${targets.length} (${(notPrevented.length/targets.length*100).toFixed(1)}%)`);
  console.log();

  // By tier
  console.log('📊 By GateScore tier:');
  for (const tier of ['HIGH', 'MID', 'LOW', 'NONE']) {
    const tierResults = results.filter(r => r.result.tier === tier);
    const tierPrevented = tierResults.filter(r => r.wouldPrevent);
    const pct = tierResults.length > 0 ? (tierPrevented.length / tierResults.length * 100).toFixed(0) : '0';
    console.log(`  ${tier.padEnd(4)}: ${String(tierPrevented.length).padStart(3)}/${String(tierResults.length).padStart(3)} prevented (${pct}%)`);
  }
  console.log();

  // PnL impact
  console.log('💰 PnL Impact:');
  console.log(`  Prevented exits — positive PnL trades: ${preventedPosPnl.length} trades, ${preventedPosSum.toFixed(2)} USDT`);
  console.log(`  Prevented exits — negative PnL trades: ${preventedNegPnl.length} trades, ${preventedNegSum.toFixed(2)} USDT`);
  console.log(`  Net PnL preserved: ${totalPnlPrevented.toFixed(2)} USDT`);
  console.log();

  // Conservative: these trades had positive PnL when closed → keeping them preserves that
  console.log('📈 Conservative estimate:');
  console.log(`  ${preventedPosPnl.length} trades closed at +${preventedPosSum.toFixed(2)} USDT total`);
  console.log(`  → Would be KEPT instead → profit preserved`);
  console.log();

  // Optimistic: avg peak PnL
  const peaks = prevented.map(r => Number(r.trade.peak_pnl_pct || 0)).filter(p => p > 0);
  const avgPeak = peaks.length > 0 ? peaks.reduce((a, b) => a + b, 0) / peaks.length : 0;
  console.log('📈 Optimistic (if positions ran to avg peak):');
  console.log(`  Avg peak PnL of prevented trades: ${avgPeak.toFixed(1)}%`);
  console.log(`  Current avg exit PnL of same trades: ${(prevented.length > 0 ? prevented.reduce((s, r) => s + Number(r.trade.pnl_pct || 0), 0) / prevented.length : 0).toFixed(1)}%`);
  console.log();

  // Top symbols
  const symbolCounts = new Map<string, { count: number; pnl: number }>();
  for (const r of prevented) {
    const sym = r.trade.symbol;
    const curr = symbolCounts.get(sym) || { count: 0, pnl: 0 };
    symbolCounts.set(sym, { count: curr.count + 1, pnl: curr.pnl + Number(r.trade.net_pnl_usdt || 0) });
  }
  const topSymbols = [...symbolCounts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 10);

  console.log('🔝 Top 10 symbols with prevented exits:');
  for (const [sym, { count, pnl }] of topSymbols) {
    console.log(`  ${sym.padEnd(12)}: ${String(count).padStart(2)} trades, ${pnl.toFixed(2)} USDT preserved`);
  }
  console.log();

  // Sample prevented trades
  console.log('📋 Sample prevented trades:');
  for (const r of prevented.slice(0, 5)) {
    const t = r.trade;
    const gs = Number(t.gate_score_at_entry || 0);
    const pnl = Number(t.pnl_pct || 0);
    console.log(`  ${t.symbol.padEnd(12)} ${t.side.padEnd(5)} gate=${gs.toFixed(1).padStart(5)} PnL=${String(pnl.toFixed(2)).padStart(7)}% dur=${String(t.duration_minutes).padStart(3)}min — ${r.result.reason}`);
  }

  console.log('\n═══════════════════════════════════════════════');
  console.log('  BACKTEST COMPLETE');
  console.log('═══════════════════════════════════════════════');
}

main();
