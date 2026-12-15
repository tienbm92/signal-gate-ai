#!/usr/bin/env python3
"""
Backtest: Compare breakeven threshold 1.0% (current) vs 1.5% (proposed) unleveraged PnL.

Methodology:
  - Query trades in last 30 days with peak_pnl_pct > 0 (positions that went into profit).
  - unleveraged_peak = peak_pnl_pct / leverage
  - Affected group: 1.0% <= unleveraged_peak < 1.5%
    These would have moved SL to breakeven at current (1.0%) but NOT at proposed (1.5%).
  - For affected trades that LOST (pnl_usdt <= 0): conservatively assume they would have
    hit the ORIGINAL SL instead of breakeven → simulated PnL = original SL loss.
  - For affected trades that WON (pnl_usdt > 0): breakeven timing doesn't matter.
  - For all other trades: simulated = actual.
"""

import psycopg2
from decimal import Decimal
from collections import defaultdict

DB_URL = "postgresql://localhost:5432/signal_gate"
CURRENT_THRESHOLD = 1.0
PROPOSED_THRESHOLD = 1.5


def connect():
    return psycopg2.connect(DB_URL)


def run():
    conn = connect()
    cur = conn.cursor()

    # Query trades in the last 30 days that went into profit at some point
    cur.execute("""
        SELECT
            id, symbol, side, entry_price, exit_price, sl_price,
            size, leverage, pnl_usdt, pnl_pct, raw_pnl_pct,
            peak_pnl_pct, exit_reason
        FROM trades
        WHERE peak_pnl_pct::numeric > 0
          AND created_at::timestamptz >= NOW() - INTERVAL '30 days'
        ORDER BY created_at
    """)

    rows = cur.fetchall()
    cur.close()
    conn.close()

    total = len(rows)
    affected = []
    unaffected = []

    for row in rows:
        (id_, symbol, side, entry_price, exit_price, sl_price,
         size, leverage, pnl_usdt, pnl_pct, raw_pnl_pct,
         peak_pnl_pct, exit_reason) = row

        # Convert to float for calculations
        peak = float(peak_pnl_pct)
        lev = float(leverage)
        unleveraged_peak = peak / lev if lev > 0 else 0.0

        actual_pnl = float(pnl_usdt)
        trade = {
            'id': id_,
            'symbol': symbol,
            'side': side,
            'entry_price': float(entry_price),
            'exit_price': float(exit_price),
            'sl_price': float(sl_price),
            'size': float(size),
            'leverage': lev,
            'pnl_usdt': actual_pnl,
            'pnl_pct': float(pnl_pct),
            'raw_pnl_pct': float(raw_pnl_pct),
            'peak_pnl_pct': peak,
            'unleveraged_peak': unleveraged_peak,
            'exit_reason': exit_reason,
        }

        if CURRENT_THRESHOLD <= unleveraged_peak < PROPOSED_THRESHOLD:
            # AFFECTED: breakeven triggers at 1.0% but not at 1.5%
            trade['affected'] = True

            if actual_pnl > 0:
                # Trade won regardless → no difference
                trade['simulated_pnl'] = actual_pnl
                trade['simulation_note'] = 'WIN (no impact)'
            else:
                # Trade lost. With 1.5% threshold, SL stays at original.
                # Conservatively assume it hits the original SL.
                entry = float(entry_price)
                sl = float(sl_price)
                sz = float(size)

                if side.upper() == 'LONG':
                    # SL below entry → loss if hit
                    sl_loss = sz * (sl - entry)
                else:  # SHORT
                    # SL above entry → loss if hit
                    sl_loss = sz * (entry - sl)

                trade['simulated_pnl'] = sl_loss
                trade['simulation_note'] = f'ORIG_SL ({sl_loss:+.2f} vs actual {actual_pnl:+.2f})'
            affected.append(trade)
        else:
            # Not affected: unleveraged_peak < 1.0% or >= 1.5%
            trade['affected'] = False
            trade['simulated_pnl'] = actual_pnl
            if unleveraged_peak >= PROPOSED_THRESHOLD:
                trade['simulation_note'] = '>= 1.5% (no difference)'
            else:
                trade['simulation_note'] = '< 1.0% (no breakeven at either threshold)'
            unaffected.append(trade)

    # Compute totals
    actual_total = sum(t['pnl_usdt'] for t in affected) + sum(t['pnl_usdt'] for t in unaffected)
    simulated_total = sum(t['simulated_pnl'] for t in affected) + sum(t['simulated_pnl'] for t in unaffected)

    # Breakdown by symbol for affected trades
    by_symbol = defaultdict(lambda: {'count': 0, 'actual_pnl': 0.0, 'simulated_pnl': 0.0})
    for t in affected:
        sym = t['symbol']
        by_symbol[sym]['count'] += 1
        by_symbol[sym]['actual_pnl'] += t['pnl_usdt']
        by_symbol[sym]['simulated_pnl'] += t['simulated_pnl']

    # --- OUTPUT ---
    print("=" * 70)
    print("  BREAKEVEN THRESHOLD BACKTEST: 1.0% vs 1.5% (unleveraged)")
    print("=" * 70)
    print(f"\n  Total trades analyzed (peak > 0, last 30 days): {total}")
    print(f"  Affected trades (unleveraged peak 1.0%–1.5%):   {len(affected)}")
    print(f"  Unaffected trades:                               {len(unaffected)}")

    print(f"\n  --- P&L Comparison ---")
    print(f"  Actual total PnL (1.0% threshold):    {actual_total:+.2f} USDT")
    print(f"  Simulated total PnL (1.5% threshold):  {simulated_total:+.2f} USDT")
    diff = simulated_total - actual_total
    print(f"  Difference:                             {diff:+.2f} USDT")

    if diff > 0:
        verdict = "1.5% IMPROVES PnL (by {:.2f} USDT)".format(diff)
    elif diff < 0:
        verdict = "1.5% WORSENS PnL (by {:.2f} USDT)".format(abs(diff))
    else:
        verdict = "NO CHANGE"
    print(f"  VERDICT: {verdict}")

    if affected:
        print(f"\n  --- Affected Trades Breakdown by Symbol ---")
        print(f"  {'Symbol':<12} {'Count':>6} {'Actual PnL':>12} {'Sim PnL':>12} {'Delta':>10}")
        print(f"  {'-'*12} {'-'*6} {'-'*12} {'-'*12} {'-'*10}")
        for sym in sorted(by_symbol.keys()):
            d = by_symbol[sym]
            delta = d['simulated_pnl'] - d['actual_pnl']
            print(f"  {sym:<12} {d['count']:>6} {d['actual_pnl']:>+12.2f} {d['simulated_pnl']:>+12.2f} {delta:>+10.2f}")

        # Show individual affected trades (top 20 by peak)
        print(f"\n  --- Top Affected Trades (by unleveraged peak %) ---")
        affected_sorted = sorted(affected, key=lambda t: t['unleveraged_peak'], reverse=True)
        print(f"  {'Symbol':<12} {'Side':<6} {'Lev':>4} {'Unlev.Peak%':>12} {'Actual PnL':>12} {'Sim PnL':>12} {'Note'}")
        print(f"  {'-'*12} {'-'*6} {'-'*4} {'-'*12} {'-'*12} {'-'*12} {'-'*40}")
        for t in affected_sorted[:20]:
            print(f"  {t['symbol']:<12} {t['side']:<6} {t['leverage']:>4.0f}x {t['unleveraged_peak']:>11.2f}% {t['pnl_usdt']:>+12.2f} {t['simulated_pnl']:>+12.2f} {t['simulation_note']}")

    print("\n" + "=" * 70)


if __name__ == "__main__":
    run()
