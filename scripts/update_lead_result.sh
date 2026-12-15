#!/bin/bash
# update_lead_result.sh - Lưu kết quả Lead Analyst vào DB
# Usage: bash scripts/update_lead_result.sh --symbol BTCUSDT --direction LONG --confidence HIGH --target-price 72800 --invalidation 68600 --reasoning "..."

# Parse arguments
SYMBOL=""
DIRECTION=""
CONFIDENCE="MEDIUM"
TARGET_PRICE=""
INVALIDATION=""
REASONING=""

while [[ "$#" -gt 0 ]]; do
    case $1 in
        --symbol) SYMBOL="$2"; shift ;;
        --direction) DIRECTION="$2"; shift ;;
        --confidence) CONFIDENCE="$2"; shift ;;
        --target-price) TARGET_PRICE="$2"; shift ;;
        --invalidation) INVALIDATION="$2"; shift ;;
        --reasoning) REASONING="$2"; shift ;;
        *) echo "Unknown parameter: $1" ;;
    esac
    shift
done

# Validate
if [ -z "$SYMBOL" ] || [ -z "$DIRECTION" ]; then
    echo "Error: Missing required parameters (--symbol, --direction)"
    exit 1
fi

# Log result
TIMESTAMP=$(date +"%Y-%m-%d %H:%M:%S")
echo "[$TIMESTAMP] Lead Result: $SYMBOL $DIRECTION (confidence: $CONFIDENCE)"
echo "  Target: $TARGET_PRICE, Invalidation: $INVALIDATION"
echo "  Reasoning: $REASONING"

# TODO: Add DB insert logic here
# sqlite3 backend/data/signal-gate.db "INSERT INTO predictions (...) VALUES (...);"

echo "✅ Result saved (mock)"
