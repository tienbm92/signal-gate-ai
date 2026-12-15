#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# start.sh — Restart Signal Gate AI Backend (Kill Old → Start New)
# ─────────────────────────────────────────────────────────────────────────────
# Kill TẤT CẢ processes cũ → Start backend mới → Đảm bảo CHỈ 1 instance chạy
# ─────────────────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR/.."
LOG_DIR="$PROJECT_ROOT/logs"
DATA_DIR="$PROJECT_ROOT/data"
PORT=3101

echo "═══════════════════════════════════════════════════════════════"
echo "  🔄 Signal Gate AI — Restart Backend"
echo "═══════════════════════════════════════════════════════════════"
echo "  Project root: $PROJECT_ROOT"
echo "  Port: $PORT"
echo "───────────────────────────────────────────────────────────────"

# Create directories if not exist
mkdir -p "$LOG_DIR"
mkdir -p "$DATA_DIR"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1: Kill ALL existing backend processes
# ─────────────────────────────────────────────────────────────────────────────
echo "[1/3] Stopping ALL existing backend processes..."

# Kill by port
PIDS_PORT=$(lsof -ti :$PORT 2>/dev/null || true)
if [ -n "$PIDS_PORT" ]; then
    echo "  Killing processes on port $PORT..."
    kill -9 $PIDS_PORT 2>/dev/null || true
    sleep 1
fi

# Kill by pattern (ts-node src/index.ts or node dist/index.js)
PIDS_PATTERN=$(ps aux | grep -E "(ts-node.*src/index\.ts|node.*dist/index\.js)" | grep -v grep | awk '{print $2}' || true)
if [ -n "$PIDS_PATTERN" ]; then
    echo "  Killing matching backend processes..."
    kill -9 $PIDS_PATTERN 2>/dev/null || true
    sleep 1
fi

# Verify port is free
if lsof -ti :$PORT >/dev/null 2>&1; then
    echo "  Force killing port $PORT..."
    lsof -ti :$PORT | xargs kill -9 2>/dev/null || true
    sleep 2
fi

# Cleanup PID file
PID_FILE="$DATA_DIR/backend.pid"
if [ -f "$PID_FILE" ]; then
    rm -f "$PID_FILE"
fi

echo "  ✅ Old processes stopped"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1.5: Cleanup stale predictions (one-time migration)
# ─────────────────────────────────────────────────────────────────────────────
echo "[1.5/4] Cleaning up stale predictions..."
cd "$PROJECT_ROOT"
if npx ts-node -T src/db/migrations/cleanup-stale-data.ts 2>/dev/null; then
    echo "  ✅ Stale predictions cleaned"
else
    echo "  ⚠️  Cleanup skipped or failed (non-fatal)"
fi

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2: Start NEW backend
# ─────────────────────────────────────────────────────────────────────────────
echo "[2/4] Starting NEW backend server..."

cd "$PROJECT_ROOT"

# Check if PM2 is available
if command -v pm2 &>/dev/null; then
    echo "  ✅ PM2 detected — using PM2 for process management"

    # Compile first (PM2 runs dist/index.js)
    echo "  Compiling TypeScript..."
    if ! npm run compile 2>&1 | tee "$LOG_DIR/compile.log"; then
        echo "  ❌ Compilation failed — aborting PM2 start"
        echo "  Check: $LOG_DIR/compile.log"
        exit 1
    fi
    echo "  ✅ Compilation successful"

    # Stop existing PM2 app if running
    pm2 delete signal-gate 2>/dev/null || true
    sleep 1

    # Start with PM2
    pm2 start ecosystem.config.js
    PM2_PID=$(pm2 pid signal-gate 2>/dev/null || echo "0")
    echo "  Backend PID (PM2): $PM2_PID"
    echo "$PM2_PID" > "$PID_FILE"

    # No watchdog needed — PM2 handles restarts
    echo "  ✅ PM2 auto-restart enabled (max_memory_restart: 1G, restart_delay: 5s)"
else
    echo "  ⚠️  PM2 not found — using nohup fallback"
    echo "  Install: npm install -g pm2"

    # Set memory limit and expose GC for manual cleanup (prevent OOM crashes)
    export NODE_OPTIONS="--max-old-space-size=4096 --expose-gc"

    # ── Compile TypeScript to JavaScript (Production mode) ──
    echo "  Compiling TypeScript..."
    if npm run compile 2>&1 | tee "$LOG_DIR/compile.log"; then
        echo "  ✅ Compilation successful — using node dist/index.js"
        START_CMD="node dist/index.js"
    else
        echo "  ⚠️  Compilation failed — falling back to ts-node (development mode)"
        echo "  Check: $LOG_DIR/compile.log"
        START_CMD="npx ts-node -T src/index.ts"
    fi

    # Start backend
    # Append to log file (not truncate — preserves logs across restarts)
    echo "" >> "$LOG_DIR/backend.log"
    echo "=== Backend restarted $(date '+%Y-%m-%d %H:%M:%S') [$START_CMD] ===" >> "$LOG_DIR/backend.log"
    echo "" >> "$LOG_DIR/backend.log"

    nohup $START_CMD >> "$LOG_DIR/backend.log" 2>> "$LOG_DIR/stderr.log" &
    BACKEND_PID=$!

    # Crash watchdog — watches for silent process death, writes to crash.log
    # FIX: Poll RSS every 30s to temp file so we have memory at time of death
    (
        RSS_TEMP="$LOG_DIR/.rss-$BACKEND_PID.tmp"
        sleep 10  # Give backend time to start

        # Proactive RSS polling — write to temp file while process is alive
        while kill -0 $BACKEND_PID 2>/dev/null; do
            CURRENT_RSS=$(ps -o rss= -p $BACKEND_PID 2>/dev/null | tr -d ' ' || echo "unknown")
            if [ "$CURRENT_RSS" != "unknown" ] && [ -n "$CURRENT_RSS" ]; then
                echo "$CURRENT_RSS" > "$RSS_TEMP"
            fi
            sleep 30
        done

        # Process died — read last known RSS from temp file
        if [ -f "$RSS_TEMP" ]; then
            LAST_RSS="$(cat "$RSS_TEMP") KB"
            rm -f "$RSS_TEMP"
        else
            LAST_RSS="unknown (no RSS samples collected)"
        fi

        LAST_LOG=$(tail -1 "$LOG_DIR/backend.log" 2>/dev/null || echo "empty")
        STDERR_TAIL=$(tail -20 "$LOG_DIR/stderr.log" 2>/dev/null || echo "empty")
        cat >> "$LOG_DIR/crash.log" <<EOF
$(date '+%Y-%m-%d %H:%M:%S') WATCHDOG: Backend PID $BACKEND_PID died silently
RSS at death: $LAST_RSS
Last backend log: $LAST_LOG
Stderr tail:
$STDERR_TAIL
$(printf '%.0s─' {1..60})
EOF
    ) &
    disown 2>/dev/null || true

    echo "  Backend PID: $BACKEND_PID"
    echo $BACKEND_PID > "$PID_FILE"
fi

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2.5: MCP Server đã merge vào main server (port 3002)
# ─────────────────────────────────────────────────────────────────────────────
echo "[3/4] MCP Server merged into main process (port 3002)..."
echo "  ✅ No separate MCP process needed"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 3: Verify backend started
# ─────────────────────────────────────────────────────────────────────────────
echo "[4/4] Verifying backend..."

MAX_RETRIES=30
RETRY_COUNT=0

while [ $RETRY_COUNT -lt $MAX_RETRIES ]; do
    if curl -s "http://localhost:$PORT/health" > /dev/null 2>&1; then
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
if lsof -ti :$PORT >/dev/null 2>&1; then
    echo "  ✅ Backend running on port $PORT (PID: $BACKEND_PID)"
else
    echo "  ❌ Backend failed to start"
    exit 1
fi

echo "═══════════════════════════════════════════════════════════════"
echo "  🎉 Backend started successfully!"
echo "  Health:   http://localhost:$PORT/health"
echo "  MCP SSE:  http://localhost:3002/sse (merged)"
echo "  Logs:     tail -f $LOG_DIR/backend.log"
echo "═══════════════════════════════════════════════════════════════"
