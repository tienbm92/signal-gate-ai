#!/bin/bash
# ─────────────────────────────────────────────────────────────────────────────
# stop.sh — Stop Signal Gate AI Backend + MCP Server + All Workers
# ─────────────────────────────────────────────────────────────────────────────
# Kill TẤT CẢ processes: Backend (3101) + MCP Server (3002) + Workers
# ─────────────────────────────────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$SCRIPT_DIR/.."
DATA_DIR="$PROJECT_ROOT/data"
LOGS_DIR="$PROJECT_ROOT/logs"

echo "═══════════════════════════════════════════════════════════════"
echo "  🛑 Signal Gate AI — Stop All Services"
echo "═══════════════════════════════════════════════════════════════"
echo "  Project root: $PROJECT_ROOT"
echo "───────────────────────────────────────────────────────────────"

# Counter cho số processes killed
KILLED=0

# Helper function to kill processes
kill_procs() {
    local pids="$1"
    local desc="$2"
    if [ -n "$pids" ]; then
        echo "  Killing $desc..."
        echo "$pids" | xargs kill -9 2>/dev/null || true
        KILLED=$((KILLED + 1))
    fi
}

# ── PM2: stop via process manager if available ──
if command -v pm2 &>/dev/null; then
    PM2_STATUS=$(pm2 list 2>/dev/null | grep -c "signal-gate" || true)
    if [ "$PM2_STATUS" -gt 0 ]; then
        echo "[PM2] Stopping signal-gate via PM2..."
        pm2 stop signal-gate 2>/dev/null || true
        pm2 delete signal-gate 2>/dev/null || true
        echo "  ✅ PM2 process removed"
        echo "───────────────────────────────────────────────────────────────"
        echo "  ✅ All services stopped (via PM2)"
        echo "═══════════════════════════════════════════════════════════════"
        exit 0
    fi
fi

# 1. Kill backend on port 3101
echo "[1/7] Stopping Backend (port 3101)..."
PIDS_BACKEND=$(lsof -ti :3101 2>/dev/null || true)
kill_procs "$PIDS_BACKEND" "processes on port 3101"

# 2. Kill MCP Server on port 3002
echo "[2/7] Stopping MCP Server (port 3002)..."
PIDS_MCP=$(lsof -ti :3002 2>/dev/null || true)
kill_procs "$PIDS_MCP" "MCP Server on port 3002"

# 3. Kill by ts-node pattern (main backend + workers)
echo "[3/7] Finding ts-node backend processes..."
PIDS_TS=$(ps aux | grep -E "ts-node.*(src/index|src/workers|scannerWorker|entryWorker|positionWorker)" | grep -v grep | awk '{print $2}' || true)
kill_procs "$PIDS_TS" "ts-node worker processes"

# 4. Kill by node pattern (dist files)
echo "[4/7] Finding node backend processes..."
PIDS_NODE=$(ps aux | grep -E "node.*(dist/index|dist/workers)" | grep -v grep | awk '{print $2}' || true)
kill_procs "$PIDS_NODE" "node worker processes"

# 5. Kill by mcp pattern
echo "[5/7] Finding MCP Server processes..."
PIDS_MCP_PATTERN=$(ps aux | grep -E "ts-node.*mcp|mcp.*server|src/mcp" | grep -v grep | awk '{print $2}' || true)
kill_procs "$PIDS_MCP_PATTERN" "MCP processes"

# 6. Kill any node/ts-node processes in project directory
echo "[6/7] Finding any remaining node processes in project..."
PIDS_REMAINING=$(ps aux | grep "$PROJECT_ROOT" | grep -E "(node|ts-node)" | grep -v grep | awk '{print $2}' || true)
kill_procs "$PIDS_REMAINING" "remaining project processes"

# 7. Cleanup PID files
echo "[7/7] Cleaning up PID files..."
for pid_file in "$DATA_DIR/backend.pid" "$DATA_DIR/mcp-server.pid" "$DATA_DIR"/*.pid; do
    if [ -f "$pid_file" ]; then
        rm -f "$pid_file"
        echo "  Removed $pid_file"
    fi
done

# Wait for ports to be released
sleep 2

# Verify
echo "───────────────────────────────────────────────────────────────"
FAILED=0
if lsof -ti :3101 >/dev/null 2>&1; then
    echo "  ⚠️  WARNING: Port 3101 (Backend) still in use"
    FAILED=1
else
    echo "  ✅ Backend stopped"
fi

if lsof -ti :3002 >/dev/null 2>&1; then
    echo "  ⚠️  WARNING: Port 3002 (MCP) still in use"
    FAILED=1
else
    echo "  ✅ MCP Server stopped"
fi

# Check for remaining processes
REMAINING=$(ps aux | grep -E "ts-node.*signal-gate|node.*signal-gate" | grep -v grep | wc -l || echo "0")
if [ "$REMAINING" -gt 0 ]; then
    echo "  ⚠️  WARNING: $REMAINING backend processes still running"
    FAILED=1
fi

echo "═══════════════════════════════════════════════════════════════"
if [ $FAILED -eq 0 ]; then
    echo "  ✅ All services stopped successfully"
else
    echo "  ⚠️  Some services may still be running"
    echo "  Run again or manually: kill -9 \$(ps aux | grep signal-gate | grep -v grep | awk '{print \$2}')"
fi