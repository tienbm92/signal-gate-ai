#!/bin/bash
# Memory Monitoring Script - Capture snapshots ở các thời điểm

BACKEND_DIR="~/TienBM/IOS-APP/signal-gate-ai/backend"
API_BASE="http://localhost:3101"
SNAPSHOT_DIR="$BACKEND_DIR/heap-snapshots"

echo "=== Signal Gate Memory Monitoring ==="
echo "Snapshot dir: $SNAPSHOT_DIR"
echo ""

# Wait for bot to start
echo "Waiting 10s for bot to start..."
sleep 10

# Check initial memory
echo "=== Initial Memory Check ==="
curl -s "$API_BASE/debug/memory" | jq '.'
echo ""

# Capture baseline snapshot
echo "=== Capturing Baseline Snapshot ==="
curl -s "$API_BASE/debug/heap/snapshot?label=baseline" | jq '.'
echo ""

# Wait và capture ở các intervals
echo "=== Monitoring Schedule ==="
echo "Will capture snapshots at: +5min, +15min, +30min, +1h, +2h"
echo ""

# Function to capture snapshot
capture_snapshot() {
    local label=$1
    echo "=== Capturing: $label ==="
    echo "Timestamp: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
    
    # Check memory first
    curl -s "$API_BASE/debug/memory" | jq '.memoryUsage, .heapStatistics, .globalState'
    echo ""
    
    # Capture snapshot
    curl -s "$API_BASE/debug/heap/snapshot?label=$label" | jq '.'
    echo ""
    
    # Trigger GC và check lại
    curl -s -X POST "$API_BASE/debug/gc" | jq '.'
    echo ""
    
    echo "=== Done: $label ==="
    echo ""
}

# Wait và capture ở intervals
sleep 300 && capture_snapshot "5min"
sleep 600 && capture_snapshot "15min"
sleep 900 && capture_snapshot "30min"
sleep 1800 && capture_snapshot "1h"
sleep 3600 && capture_snapshot "2h"

echo "=== Monitoring Complete ==="
echo "All snapshots saved to: $SNAPSHOT_DIR"
ls -lh "$SNAPSHOT_DIR"/*.heapsnapshot 2>/dev/null | tail -10
