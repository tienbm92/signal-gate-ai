#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# auto-restart.sh — Auto Restart Khi Backend Down
# ─────────────────────────────────────────────────────────────────────────────
# Kiểm tra backend process → Nếu không tồn tại → Restart tự động
# ─────────────────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR/.."
LOG_DIR="$PROJECT_ROOT/logs"
DATA_DIR="$PROJECT_DIR/data"
PORT=3101
PID_FILE="$DATA_DIR/backend.pid"

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1: Check if backend is running
# ─────────────────────────────────────────────────────────────────────────────
BACKEND_RUNNING=false

# Check by PID file
if [ -f "$PID_FILE" ]; then
    PID=$(cat "$PID_FILE")
    if ps -p "$PID" > /dev/null 2>&1; then
        BACKEND_RUNNING=true
        echo "[AutoRestart] ✅ Backend running (PID: $PID)"
        exit 0
    fi
fi

# Check by port
if lsof -ti :$PORT >/dev/null 2>&1; then
    BACKEND_RUNNING=true
    echo "[AutoRestart] ✅ Backend running on port $PORT"
    exit 0
fi

# Check by pattern
if ps aux | grep -E "(ts-node.*src/index\.ts|node.*dist/index\.js)" | grep -v grep > /dev/null 2>&1; then
    BACKEND_RUNNING=true
    echo "[AutoRestart] ✅ Backend process found"
    exit 0
fi

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2: Backend is DOWN — Restart
# ─────────────────────────────────────────────────────────────────────────────
echo "[AutoRestart] 🔴 Backend DOWN — Initiating auto restart..."

# Log timestamp
TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S')
echo "[$TIMESTAMP] [AutoRestart] Backend down detected — Restarting..." >> "$LOG_DIR/auto-restart.log"

# Execute restart
cd "$PROJECT_ROOT"
bash "$SCRIPT_DIR/start.sh" >> "$LOG_DIR/auto-restart.log" 2>&1
RESTART_EXIT_CODE=$?

# Log result
TIMESTAMP=$(date '+%Y-%m-%d %H:%M:%S')
if [ $RESTART_EXIT_CODE -eq 0 ]; then
    echo "[$TIMESTAMP] [AutoRestart] ✅ Restart successful" >> "$LOG_DIR/auto-restart.log"
    echo "[AutoRestart] ✅ Restart successful"
else
    echo "[$TIMESTAMP] [AutoRestart] ❌ Restart failed (exit code: $RESTART_EXIT_CODE)" >> "$LOG_DIR/auto-restart.log"
    echo "[AutoRestart] ❌ Restart failed (exit code: $RESTART_EXIT_CODE)"
fi

exit $RESTART_EXIT_CODE
