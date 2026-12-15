#!/bin/bash
# Signal Gate AI — V2 Monitoring Dashboard
# Usage: ./monitoring-v2.sh

DB_PATH="~/Tienbm92/IOS-APP/signal-gate-ai/backend/data/signal-gate.db"
LOG_PATH="~/Tienbm92/IOS-APP/signal-gate-ai/backend/logs/backend.log"

echo "═══════════════════════════════════════════════════════════════"
echo "  📊 SIGNAL GATE AI — V2 MONITORING DASHBOARD"
echo "═══════════════════════════════════════════════════════════════"
echo ""

# Check backend status
if lsof -ti:3101 > /dev/null 2>&1; then
    echo "✅ Backend: RUNNING (port 3101)"
else
    echo "❌ Backend: STOPPED"
fi
echo ""

# Check V2 Workers status from logs
echo "┌─────────────────────────────────────────────────────────────┐"
echo "│  V2 WORKERS STATUS (Last 10 cycles)                         │"
echo "└─────────────────────────────────────────────────────────────┘"
echo ""

echo "📡 ScannerWorker (15 phút/cycle):"
tail -100 "$LOG_PATH" | grep "ScannerWorker" | grep -E "cycle|candidates|prediction" | tail -5
echo ""

echo "🎯 EntryWorker (5 phút/cycle):"
tail -100 "$LOG_PATH" | grep "EntryWorker" | grep -E "cycle|pending|triggered" | tail -5
echo ""

echo "🛡️  PositionWorker (2 phút/cycle):"
tail -100 "$LOG_PATH" | grep "PositionWorker" | grep -E "cycle|positions" | tail -5
echo ""

# Database status
echo "┌─────────────────────────────────────────────────────────────┐"
echo "│  DATABASE STATUS                                            │"
echo "└─────────────────────────────────────────────────────────────┘"
echo ""

echo "📋 Pending Predictions:"
sqlite3 "$DB_PATH" "SELECT symbol, direction, confidence, status FROM pending_predictions ORDER BY created_at DESC LIMIT 5;" 2>/dev/null | while IFS='|' read symbol direction confidence status; do
    printf "  %-10s %-6s %-8s %s\n" "$symbol" "$direction" "$confidence" "$status"
done
echo ""

echo "🚀 Open Positions:"
sqlite3 "$DB_PATH" "SELECT symbol, side, entry_price, is_contra FROM open_positions ORDER BY opened_at DESC LIMIT 5;" 2>/dev/null | while IFS='|' read symbol side entry is_contra; do
    contra_flag=""
    if [ "$is_contra" = "1" ]; then contra_flag="⚠️ CONTRA"; fi
    printf "  %-10s %-6s %s %s\n" "$symbol" "$side" "$entry" "$contra_flag"
done
echo ""

echo "📊 Entry Score Logs (Last 5):"
sqlite3 "$DB_PATH" "SELECT pp.symbol, esl.total_score, esl.has_sr, esl.entry_triggered FROM entry_score_logs esl JOIN pending_predictions pp ON esl.prediction_id = pp.id ORDER BY esl.created_at DESC LIMIT 5;" 2>/dev/null | while IFS='|' read symbol score has_sr triggered; do
    sr_flag=""
    trig_flag=""
    if [ "$has_sr" = "1" ]; then sr_flag="S/R✓"; fi
    if [ "$triggered" = "1" ]; then trig_flag="ENTER✓"; fi
    printf "  %-10s Score: %-3s %s %s\n" "$symbol" "$score" "$sr_flag" "$trig_flag"
done
echo ""

echo "┌─────────────────────────────────────────────────────────────┐"
echo "│  HYBRID LOGIC STATUS                                        │"
echo "└─────────────────────────────────────────────────────────────┘"
echo ""

# Check entry thresholds from logs
echo "⚙️  Entry Threshold Config:"
echo "  - Threshold: 65 (dynamic)"
echo "  - S/R Required: 40 points (BẮT BUỘC)"
echo "  - Max Concurrent Positions: 3"
echo ""

echo "═══════════════════════════════════════════════════════════════"
echo "  Last updated: $(date '+%Y-%m-%d %H:%M:%S')"
echo "═══════════════════════════════════════════════════════════════"
