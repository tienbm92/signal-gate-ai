#!/bin/bash
# Entry Flow Monitor — detects new orders and validates each step
# Usage: Run in background, alerts when entry flow deviates from design

LOGFILE="~/Tienbm92/IOS-APP/signal-gate-ai/backend/logs/backend.log"
LAST_LINE=$(wc -l < "$LOGFILE")

echo "=== Entry Flow Monitor Started ==="
echo "Monitoring from line $LAST_LINE in $LOGFILE"

while true; do
    NEW_LINES=$(wc -l < "$LOGFILE")
    if [ "$NEW_LINES" -gt "$LAST_LINE" ]; then
        # Check for new order placement
        ORDERS=$(sed -n "${LAST_LINE},${NEW_LINES}p" "$LOGFILE" | grep "EntryWorker.*placeMarketOrder result.*success=true")
        if [ -n "$ORDERS" ]; then
            echo ""
            echo "========================================="
            echo "🚨 NEW ORDER DETECTED at $(date '+%H:%M:%S')"
            echo "========================================="
            echo "$ORDERS"
            echo ""

            # Extract symbol from the log line
            SYMBOL=$(echo "$ORDERS" | grep -oP '\w+USDT' | head -1)

            echo "=== ENTRY FLOW VALIDATION for $SYMBOL ==="
            echo ""

            # Check last ~200 lines for full entry flow
            TAIL_LINES=$(tail -200 "$LOGFILE")

            # STEP 1: ExecutorV3 — Order fill confirmed
            FILL=$(echo "$TAIL_LINES" | grep -E "ExecutorV3.*${SYMBOL}.*Order fill confirmed" | tail -1)
            if [ -n "$FILL" ]; then
                echo "✅ STEP 1: Order fill confirmed — ExecutorV3"
                echo "   $FILL"
            else
                echo "❌ STEP 1 FAIL: Order fill NOT confirmed — investigate immediately!"
            fi

            # STEP 2: SL placed
            SL=$(echo "$TAIL_LINES" | grep -E "ExecutorV3.*SL placed.*${SYMBOL}" | tail -1)
            if [ -n "$SL" ]; then
                echo "✅ STEP 2: Stop Loss placed"
                echo "   $SL"
            else
                echo "🚨 STEP 2 FAIL: SL not placed — potential unlimited loss!"
            fi

            # STEP 3: TP placed
            TP=$(echo "$TAIL_LINES" | grep -E "ExecutorV3.*TP placed.*${SYMBOL}" | tail -1)
            if [ -n "$TP" ]; then
                echo "✅ STEP 3: Take Profit placed"
                echo "   $TP"
            else
                echo "⚠️  STEP 3: TP not placed (may be optional)"
            fi

            # STEP 4: EntryWorker — position exchange verify
            EXCHANGE_VERIFY=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*${SYMBOL}.*(Exchange position verified|Position not visible)" | tail -1)
            if [ -n "$EXCHANGE_VERIFY" ]; then
                if echo "$EXCHANGE_VERIFY" | grep -q "verified"; then
                    echo "✅ STEP 4: Exchange position verified (attempt 1)"
                else
                    echo "⚠️  STEP 4: Position not yet visible on exchange (proceeding anyway — PositionWorker will reconcile)"
                fi
                echo "   $EXCHANGE_VERIFY"
            else
                echo "❓ STEP 4: Exchange verify log not found"
            fi

            # STEP 5: Thesis built
            THESIS=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*Thesis built.*${SYMBOL}" | tail -1)
            if [ -n "$THESIS" ]; then
                echo "✅ STEP 5: Thesis built and saved"
                echo "   $THESIS"
            else
                echo "⚠️  STEP 5: Thesis not built (may not be critical)"
            fi

            # STEP 6: Position saved to DB
            POS_SAVED=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*Position saved.*${SYMBOL}" | tail -1)
            if [ -n "$POS_SAVED" ]; then
                echo "✅ STEP 6: Position saved to DB"
                echo "   $POS_SAVED"
            else
                POS_FAIL=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*CRITICAL.*Failed to save position.*${SYMBOL}" | tail -1)
                if [ -n "$POS_FAIL" ]; then
                    echo "🚨🚨🚨 STEP 6 CRITICAL FAIL: Position NOT saved to DB!"
                    echo "   $POS_FAIL"
                else
                    echo "⏳ STEP 6: Position save — checking..."
                fi
            fi

            # STEP 7: Trade log saved
            TRADE_LOG=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*Trade log.*${SYMBOL}" | tail -1)
            if [ -n "$TRADE_LOG" ]; then
                if echo "$TRADE_LOG" | grep -qi "fail"; then
                    echo "⚠️  STEP 7: Trade log failed (position exists, trade record missing)"
                else
                    echo "✅ STEP 7: Trade log saved"
                fi
                echo "   $TRADE_LOG"
            fi

            # STEP 8: Prediction marked FILLED
            FILLED=$(echo "$TAIL_LINES" | grep -E "EntryWorker.*Entry completed.*${SYMBOL}" | tail -1)
            if [ -n "$FILLED" ]; then
                echo "✅ STEP 8: Prediction marked FILLED — entry complete"
                echo "   $FILLED"
            else
                echo "⏳ STEP 8: Prediction status — checking..."
            fi

            echo ""
            echo "=== DB VERIFICATION ==="
            # Check DB for open position
            psql -d signal_gate -t -c "SELECT json_build_object(
                'open_positions', (SELECT count(*) FROM open_positions WHERE state = 'OPEN'),
                'pending_predictions', (SELECT count(*) FROM predictions WHERE status = 'PENDING'),
                'last_trade', (SELECT json_build_object('symbol', symbol, 'side', side, 'entry_price', entry_price, 'size', size, 'leverage', leverage) FROM trade_history ORDER BY created_at DESC LIMIT 1)
            );"

            echo ""
            echo "=== FULL ENTRY LOGS FOR $SYMBOL ==="
            grep "${SYMBOL}" "$LOGFILE" | tail -30

            echo ""
            echo "========================================="
            echo "Monitoring continues..."
            echo "========================================="
        fi
        LAST_LINE=$NEW_LINES
    fi
    sleep 3
done
