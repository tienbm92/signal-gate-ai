#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# start-and-monitor.sh — Restart Signal Gate AI + Monitor for AI Team Discussions
# ─────────────────────────────────────────────────────────────────────────────
# Kill TẤT CẢ processes cũ → Start backend + MCP mới → Monitor AI discussions
# ─────────────────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR/.."
LOG_DIR="$PROJECT_ROOT/logs"
DATA_DIR="$PROJECT_ROOT/data"
BACKEND_PORT=3101
MCP_PORT=3002

echo "═══════════════════════════════════════════════════════════════"
echo "  🚀 Signal Gate AI — Start & Monitor"
echo "═══════════════════════════════════════════════════════════════"
echo "  Project root: $PROJECT_ROOT"
echo "  Ports: Backend($BACKEND_PORT), MCP($MCP_PORT)"
echo "───────────────────────────────────────────────────────────────"

# Create directories if not exist
mkdir -p "$LOG_DIR"
mkdir -p "$DATA_DIR"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1: Kill ALL existing processes
# ─────────────────────────────────────────────────────────────────────────────
echo "[1/4] Stopping ALL existing processes..."

# Kill backend by port (MCP merged vào main process)
PIDS_BACKEND=$(lsof -ti :$BACKEND_PORT 2>/dev/null || true)
if [ -n "$PIDS_BACKEND" ]; then
    echo "  Killing processes on port $BACKEND_PORT..."
    kill -9 $PIDS_BACKEND 2>/dev/null || true
    sleep 1
fi

# Kill by pattern
PIDS_PATTERN=$(ps aux | grep -E "(ts-node.*src/index\.ts|node.*dist/index\.js)" | grep -v grep | awk '{print $2}' || true)
if [ -n "$PIDS_PATTERN" ]; then
    echo "  Killing matching processes..."
    kill -9 $PIDS_PATTERN 2>/dev/null || true
    sleep 1
fi

# Verify port is free

# Cleanup PID files
if [ -f "$DATA_DIR/backend.pid" ]; then
    rm -f "$DATA_DIR/backend.pid"
fi

echo "  ✅ Old processes stopped"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2: Start NEW backend
# ─────────────────────────────────────────────────────────────────────────────
echo "[2/4] Starting NEW backend server..."

cd "$PROJECT_ROOT"

# Set memory limit and expose GC for manual cleanup
export NODE_OPTIONS="--max-old-space-size=4096 --expose-gc"

# Compile to production mode
echo "  Compiling TypeScript..."
if npm run compile 2>&1 | tee "$LOG_DIR/compile.log"; then
    START_CMD="node dist/index.js"
else
    echo "  ⚠️  Compilation failed — falling back to ts-node"
    START_CMD="npx ts-node -T src/index.ts"
fi

nohup $START_CMD > "$LOG_DIR/backend.log" 2>&1 &
BACKEND_PID=$!

echo "  Backend PID: $BACKEND_PID"
echo $BACKEND_PID > "$DATA_DIR/backend.pid"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 3: MCP Server — merged vào main process (port 3002)
# ─────────────────────────────────────────────────────────────────────────────
echo "[3/4] MCP Server merged into main process (port 3002) — no separate process needed"
echo "  ✅ Skipping MCP Server startup"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 4: Verify services started
# ─────────────────────────────────────────────────────────────────────────────
echo "[4/4] Verifying services..."

MAX_RETRIES=30
RETRY_COUNT=0

while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
    if curl -s "http://localhost:$BACKEND_PORT/health" > /dev/null 2>&1; then
        echo "  ✅ Backend is healthy"
        break
    fi
    sleep 1
    RETRY_COUNT=$((RETRY_COUNT + 1))
done

if [ $RETRY_COUNT -eq $MAX_RETRIES ]; then
    echo "  ⚠️  Backend may not have started correctly"
    echo "  Check logs: $LOG_DIR/backend.log"
    tail -20 "$LOG_DIR/backend.log"
    exit 1
fi

# Final verification
echo "───────────────────────────────────────────────────────────────"
if lsof -ti :$BACKEND_PORT >/dev/null 2>&1; then
    echo "  ✅ Backend running on port $BACKEND_PORT (PID: $BACKEND_PID)"
else
    echo "  ❌ Backend failed to start"
    exit 1
fi

echo "═══════════════════════════════════════════════════════════════"
echo "  🎉 Backend started successfully!"
echo "  Health: http://localhost:$BACKEND_PORT/health"
echo "  MCP:    localhost:$MCP_PORT/sse (merged)"
echo "  Logs:   tail -f $LOG_DIR/backend.log"
echo "═══════════════════════════════════════════════════════════════"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 5: Monitor for AI discussion
# ─────────────────────────────────────────────────────────────────────────────
echo ""
echo "🔍 Starting monitoring for AI team discussion..."
echo "📝 Waiting for AI discussion activity (this may take a few minutes)..."
echo "📋 Will watch for keywords: 'DISCUSSION', 'ROUND', 'VOTE', 'analyze', 'Gate', 'Orchestrator', 'specialist'..."

# Function to handle Ctrl+C gracefully
cleanup() {
    echo ""
    echo "🛑 Monitoring stopped by user."
    if [ ! -z "$TAIL_PID" ]; then
        kill $TAIL_PID 2>/dev/null || true
    fi
    exit 0
}

# Set trap to handle Ctrl+C
trap cleanup INT

# Tail the log and search for AI discussion activity
tail -f "$LOG_DIR/backend.log" 2>/dev/null &
TAIL_PID=$!

# Continuously check for AI discussion keywords
while kill -0 $TAIL_PID 2>/dev/null; do
    # Read the latest log entries
    LOG_ENTRY=$(tail -n 20 "$LOG_DIR/backend.log" 2>/dev/null | grep -E "(DISCUSSION|ROUND|VOTE|analyze|Gate|Orchestrator|specialist|Trend|Momentum|Volume|Macro|Sentiment|Orderbook|Lead|debate|discussion|invite_specialists)" | tail -1)

    if [ -n "$LOG_ENTRY" ]; then
        echo ""
        echo "📢 AI TEAM DISCUSSION DETECTED:"
        echo "   $LOG_ENTRY"
        echo ""
        echo "🎯 Monitoring successful - AI team has started discussing!"
        kill $TAIL_PID 2>/dev/null || true
        break
    fi

    sleep 5
done

echo "✅ Monitoring complete. System is running and AI team discussion detected or stopped by user."