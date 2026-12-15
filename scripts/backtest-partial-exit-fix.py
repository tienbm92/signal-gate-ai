#!/usr/bin/env python3
"""
Backtest: PARTIAL_EXIT fix impact analysis.

Tests two fix scenarios against trades from the last 30 days:

1. SMALL POSITIONS (notional < $50):
   These would now SKIP ScaleInEngine entirely → no premature partial exit.
   If the trade had SCALE_OUT/SCALE_OUT_ESCALATION exit reason with tiny PnL,
   the simulated PnL = actual PnL (the fix prevents premature exit, but we
   cannot predict the counterfactual outcome; we assume same PnL for backtest).

2. BUG CASE (notional >= $50, SCALE_OUT, 100% close, ReScore decay only):
   The bug closes 100% instead of 30% on rescore decay exit.
   With the fix, only partialExitRatio (30%) closes here.
   Simulated PnL = actual PnL + (0.70 * actual PnL) = 1.70 * actual PnL.
   Profit-protection SCALE_OUTs are excluded (they're intentional).

Config: rescoreDecayExitRatio=0.30, minPositionNotional=50.
"""

import psycopg2

DB_URL = "postgresql://localhost:5432/signal_gate"
PARTIAL_EXIT_RATIO = 0.30
MIN_POSITION_NOTIONAL = 50.0

# ── helpers ──────────────────────────────────────────────────────────────────


def safe_float(val, default=0.0):
    if val is None:
        return default
    return float(val)


def load_trades():
    conn = psycopg2.connect(DB_URL)
    cur = conn.cursor()
    cur.execute(
        """
        SELECT
            id, symbol, side,
            size, closed_size,
            entry_price, exit_price,
            pnl_usdt, pnl_pct,
            leverage, exit_reason,
            created_at, closed_at, peak_pnl_pct
        FROM trades
        WHERE created_at::timestamp >= NOW() - INTERVAL '30 days'
        ORDER BY id
        """
    )
    cols = [d[0] for d in cur.description]
    rows = cur.fetchall()
    conn.close()
    return [dict(zip(cols, row)) for row in rows]


def analyse(trades):
    results = []  # each: dict with symbol, actual_pnl, simulated_pnl, affected, reason

    total_trades = len(trades)
    affected_count = 0
    total_actual_pnl = 0.0
    total_simulated_pnl = 0.0

    for t in trades:
        size = safe_float(t["size"])
        entry_price = safe_float(t["entry_price"])
        closed_size = safe_float(t["closed_size"])
        pnl_usdt = safe_float(t["pnl_usdt"])
        pnl_pct = safe_float(t["pnl_pct"])
        leverage = safe_float(t["leverage"], default=1.0)
        exit_reason = (t.get("exit_reason") or "")
        symbol = t["symbol"] or "UNKNOWN"
        notional = size * entry_price

        simulated_pnl = pnl_usdt
        affected = False
        affect_reason = ""

        # ── Case 1: Small positions skip ScaleInEngine ──
        if notional < MIN_POSITION_NOTIONAL and notional > 0:
            if "SCALE_OUT" in exit_reason:
                # This position would now SKIP ScaleInEngine entirely.
                # The premature partial exit would not have happened.
                # Simulated PnL = actual PnL (counterfactual unknowable).
                affected = True
                affect_reason = f"SMALL_NOTIONAL({notional:.2f})_SKIP_SCALEIN"

        # ── Case 2: Bug — 100% close on rescore-decay SCALE_OUT ──
        if (
            notional >= MIN_POSITION_NOTIONAL
            and "SCALE_OUT" in exit_reason
            and "SCALE_OUT_ESCALATION" not in exit_reason
            and closed_size > 0
            and abs(closed_size - size) < 1e-9  # 100% close
            and "ReScore decay" in exit_reason
            and "Profit protection" not in exit_reason
        ):
            # Bug: closed 100% instead of 30%
            # With fix: only 30% closes here, 70% stays
            # Remaining 70% gets same PnL as realized portion
            simulated_pnl = pnl_usdt + (0.70 * pnl_usdt)
            affected = True
            affect_reason = f"BUG_100PCT_RESCORE_DECAY(notional={notional:.2f})"

        total_actual_pnl += pnl_usdt
        total_simulated_pnl += simulated_pnl

        if affected:
            affected_count += 1

        results.append(
            {
                "symbol": symbol,
                "size": size,
                "notional": notional,
                "exit_reason": exit_reason,
                "actual_pnl": pnl_usdt,
                "simulated_pnl": simulated_pnl,
                "pnl_delta": simulated_pnl - pnl_usdt,
                "affected": affected,
                "affect_reason": affect_reason,
            }
        )

    return {
        "total_trades": total_trades,
        "affected_count": affected_count,
        "total_actual_pnl": total_actual_pnl,
        "total_simulated_pnl": total_simulated_pnl,
        "pnl_delta": total_simulated_pnl - total_actual_pnl,
        "results": results,
    }


def print_summary(report):
    print("=" * 72)
    print("  PARTIAL_EXIT FIX — BACKTEST REPORT")
    print("=" * 72)
    print(f"  Period:           Last 30 days")
    print(f"  Config:           rescoreDecayExitRatio={PARTIAL_EXIT_RATIO}, "
          f"minPositionNotional=${MIN_POSITION_NOTIONAL}")
    print()

    print(f"  Total trades analyzed:  {report['total_trades']:>6}")
    print(f"  Affected by fix:        {report['affected_count']:>6}")
    print()

    print(f"  Actual PnL:       ${report['total_actual_pnl']:>10.4f}")
    print(f"  Simulated PnL:    ${report['total_simulated_pnl']:>10.4f}")
    delta = report["pnl_delta"]
    pct = (delta / abs(report["total_actual_pnl"]) * 100) if abs(report["total_actual_pnl"]) > 0.001 else 0.0
    direction = "IMPROVES" if delta > 0 else "WORSENS"
    print(f"  PnL Difference:   ${delta:>+10.4f}  ({pct:+.2f}%)")
    print()

    # ── Breakdown by symbol ──
    by_symbol = {}
    for r in report["results"]:
        sym = r["symbol"]
        if sym not in by_symbol:
            by_symbol[sym] = {"count": 0, "affected": 0, "actual": 0.0, "simulated": 0.0, "delta": 0.0}
        by_symbol[sym]["count"] += 1
        by_symbol[sym]["actual"] += r["actual_pnl"]
        by_symbol[sym]["simulated"] += r["simulated_pnl"]
        by_symbol[sym]["delta"] += r["pnl_delta"]
        if r["affected"]:
            by_symbol[sym]["affected"] += 1

    # Show symbols with affected trades or top PnL impact
    print(f"  {'Symbol':<14s} {'Trades':>7s} {'Affected':>9s} {'Actual $':>11s} {'Simulated $':>12s} {'Delta $':>10s}")
    print(f"  {'─' * 14} {'─' * 7} {'─' * 9} {'─' * 11} {'─' * 12} {'─' * 10}")

    # Sort by absolute delta
    sorted_symbols = sorted(by_symbol.items(), key=lambda x: abs(x[1]["delta"]), reverse=True)
    for sym, data in sorted_symbols:
        marker = " ◀" if data["affected"] > 0 else ""
        print(
            f"  {sym:<14s} {data['count']:>7d} {data['affected']:>9d} "
            f"${data['actual']:>10.4f} ${data['simulated']:>11.4f} "
            f"${data['delta']:>+9.4f}{marker}"
        )
    print()

    # ── Affected trade details ──
    affected = [r for r in report["results"] if r["affected"]]
    if affected:
        print(f"  Affected trades ({len(affected)}):")
        print(f"  {'Symbol':<12s} {'Size':>10s} {'Notional':>10s} "
              f"{'Actual $':>10s} {'Sim $':>10s} {'Delta $':>10s}  Reason")
        print(f"  {'─' * 12} {'─' * 10} {'─' * 10} {'─' * 10} {'─' * 10} {'─' * 10}  {'─' * 50}")
        for r in sorted(affected, key=lambda x: abs(x["pnl_delta"]), reverse=True):
            print(
                f"  {r['symbol']:<12s} {r['size']:>10.4f} ${r['notional']:>9.2f} "
                f"${r['actual_pnl']:>9.4f} ${r['simulated_pnl']:>9.4f} "
                f"${r['pnl_delta']:>+9.4f}  {r['affect_reason']}"
            )
        print()

    # ── Verdict ──
    print("=" * 72)
    verdict = "✅ FIX IMPROVES PnL" if delta > 0 else "⚠️  FIX WORSENS PnL" if delta < 0 else "➡️  FIX HAS NO PnL IMPACT"
    print(f"  VERDICT: {verdict}")
    if delta > 0:
        print(f"  The fix would have added ${delta:+.4f} over the last 30 days.")
    elif delta < 0:
        print(f"  The fix would have lost ${delta:+.4f} over the last 30 days.")
    else:
        print("  No PnL impact detected. All affected trades have simulated PnL = actual PnL.")
    print("=" * 72)


def main():
    trades = load_trades()
    report = analyse(trades)
    print_summary(report)


if __name__ == "__main__":
    main()
