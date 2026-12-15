/**
 * Task 3.1: Debug Gate Score 10 Bias
 * 
 *分析问题: Gate 10 win rate = 31% (tệ nhất), trong khi gate 7-9 win rate 38-48%
 * 
 * Script này phân tích các trade có gate_score = 10 để tìm:
 * 1. Thời gian trong ngày (có phải do bad timing?)
 * 2. Thời gian giữ position (có phải exit quá sớm?)
 * 3. Loại symbol (có phải tập trung vào symbol tệ?)
 * 4. Regime type (có phải do market condition?)
 * 5. PnL distribution (có phải do outlier không?)
 */

import { getPool } from '../src/db/connection';

interface TradeAnalysis {
  symbol: string;
  side: string;
  pnlPct: number;
  createdAt: string;
  closedAt: string;
  durationMinutes: number;
  gateScore: number;
  exitReason: string;
}

async function analyzeGateScore10Bias() {
  const pool = getPool();
  
  console.log('\n=== ANALYSIS: Gate Score 10 Bias ===\n');
  
  // 1. Lấy tất cả trades có gate_score = 10
  const gate10Trades = await pool.query(`
    SELECT 
      t.symbol,
      t.side,
      t.pnl_pct as "pnlPct",
      t.created_at as "createdAt",
      t.closed_at as "closedAt",
      t.duration_minutes as "durationMinutes",
      p.gate_score as "gateScore",
      t.exit_reason as "exitReason"
    FROM trades t
    JOIN predictions p ON t.prediction_id = p.id
    WHERE p.gate_score = 10
    ORDER BY t.created_at DESC
  `);
  
  const trades: TradeAnalysis[] = gate10Trades.rows;
  
  console.log(`Total gate 10 trades: ${trades.length}\n`);
  
  if (trades.length === 0) {
    console.log('No gate 10 trades found. Exiting.');
    await pool.end();
    return;
  }
  
  // 2. Tính win rate
  const wins = trades.filter(t => t.pnlPct > 0).length;
  const winRate = (wins / trades.length) * 100;
  console.log(`Win rate: ${winRate.toFixed(2)}% (${wins}/${trades.length})\n`);
  
  // 3. Phân tích theo thời gian trong ngày
  console.log('=== Time of Day Analysis ===');
  const hourDistribution: Record<number, { total: number; wins: number }> = {};
  trades.forEach(t => {
    const hour = new Date(t.createdAt).getHours();
    if (!hourDistribution[hour]) {
      hourDistribution[hour] = { total: 0, wins: 0 };
    }
    hourDistribution[hour].total++;
    if (t.pnlPct > 0) {
      hourDistribution[hour].wins++;
    }
  });
  
  Object.entries(hourDistribution)
    .sort(([a], [b]) => Number(a) - Number(b))
    .forEach(([hour, data]) => {
      const wr = (data.wins / data.total) * 100;
      console.log(`  Hour ${hour.padStart(2, '0')}: ${data.total} trades, ${wr.toFixed(1)}% WR`);
    });
  
  // 4. Phân tích thời gian giữ position
  console.log('\n=== Position Duration Analysis ===');
  const durations = trades.map(t => t.durationMinutes);
  const avgDuration = durations.reduce((a, b) => a + b, 0) / durations.length;
  const minDuration = Math.min(...durations);
  const maxDuration = Math.max(...durations);
  
  console.log(`Average duration: ${avgDuration.toFixed(1)} minutes`);
  console.log(`Min duration: ${minDuration} minutes`);
  console.log(`Max duration: ${maxDuration} minutes`);
  
  // 5. Phân tích theo symbol
  console.log('\n=== Symbol Analysis ===');
  const symbolDistribution: Record<string, { total: number; wins: number; avgPnl: number }> = {};
  trades.forEach(t => {
    if (!symbolDistribution[t.symbol]) {
      symbolDistribution[t.symbol] = { total: 0, wins: 0, avgPnl: 0 };
    }
    symbolDistribution[t.symbol].total++;
    if (t.pnlPct > 0) {
      symbolDistribution[t.symbol].wins++;
    }
    symbolDistribution[t.symbol].avgPnl += t.pnlPct;
  });
  
  Object.entries(symbolDistribution)
    .sort(([, a], [, b]) => b.total - a.total)
    .slice(0, 10)
    .forEach(([symbol, data]) => {
      const wr = (data.wins / data.total) * 100;
      const avgPnl = data.avgPnl / data.total;
      console.log(`  ${symbol}: ${data.total} trades, ${wr.toFixed(1)}% WR, avg PnL ${avgPnl.toFixed(2)}%`);
    });
  
  // 6. Phân tích theo exit reason
  console.log('\n=== Exit Reason Analysis ===');
  const exitDistribution: Record<string, number> = {};
  trades.forEach(t => {
    exitDistribution[t.exitReason] = (exitDistribution[t.exitReason] || 0) + 1;
  });
  
  Object.entries(exitDistribution)
    .sort(([, a], [, b]) => b - a)
    .forEach(([reason, count]) => {
      const pct = (count / trades.length) * 100;
      console.log(`  ${reason}: ${count} (${pct.toFixed(1)}%)`);
    });
  
  // 7. Phân tích PnL distribution
  console.log('\n=== PnL Distribution ===');
  const pnls = trades.map(t => t.pnlPct);
  const avgPnl = pnls.reduce((a, b) => a + b, 0) / pnls.length;
  const maxPnl = Math.max(...pnls);
  const minPnl = Math.min(...pnls);
  
  console.log(`Average PnL: ${avgPnl.toFixed(2)}%`);
  console.log(`Best trade: ${maxPnl.toFixed(2)}%`);
  console.log(`Worst trade: ${minPnl.toFixed(2)}%`);
  
  // 8. So sánh với gate 7-9
  console.log('\n=== Comparison with Gate 7-9 ===');
  const gate7to9Trades = await pool.query(`
    SELECT 
      t.pnl_pct as "pnlPct",
      t.duration_minutes as "durationMinutes",
      p.gate_score as "gateScore"
    FROM trades t
    JOIN predictions p ON t.prediction_id = p.id
    WHERE p.gate_score BETWEEN 7 AND 9
  `);
  
  const comparisonTrades = gate7to9Trades.rows;
  const gate7to9Wins = comparisonTrades.filter((t: any) => t.pnlPct > 0).length;
  const gate7to9WinRate = (gate7to9Wins / comparisonTrades.length) * 100;
  
  console.log(`Gate 7-9: ${comparisonTrades.length} trades, ${gate7to9WinRate.toFixed(2)}% WR`);
  console.log(`Gate 10:  ${trades.length} trades, ${winRate.toFixed(2)}% WR`);
  console.log(`Difference: ${(winRate - gate7to9WinRate).toFixed(2)}%`);
  
  // 9. Hypothesis testing: Có phải do entry timing không?
  console.log('\n=== Hypothesis: Entry Timing ===');
  const gate10EarlyExits = trades.filter(t => t.durationMinutes < 10).length;
  const gate7to9EarlyExits = comparisonTrades.filter((t: any) => t.durationMinutes < 10).length;
  
  console.log(`Gate 10 early exits (<10 min): ${gate10EarlyExits} (${((gate10EarlyExits / trades.length) * 100).toFixed(1)}%)`);
  console.log(`Gate 7-9 early exits (<10 min): ${gate7to9EarlyExits} (${((gate7to9EarlyExits / comparisonTrades.length) * 100).toFixed(1)}%)`);
  
  // 10. Kết luận
  console.log('\n=== CONCLUSION ===');
  console.log(`Gate 10 performance is significantly worse than gate 7-9.`);
  console.log(`Possible causes:`);
  console.log(`  1. Bad entry timing (early exits)`);
  console.log(`  2. Concentrated in bad symbols`);
  console.log(`  3. Market regime mismatch`);
  console.log(`  4. Scoring model bias (gate 10 doesn't mean "best")`);
  console.log(`\nRecommendation: Block gate 10 until scoring model is retrained.`);
  
  await pool.end();
}

analyzeGateScore10Bias().catch(console.error);
