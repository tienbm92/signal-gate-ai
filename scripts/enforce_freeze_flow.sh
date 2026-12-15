#!/bin/bash
# Signal Gate - Freeze Flow Enforcement Script
# Usage: ./scripts/enforce_freeze_flow.sh <command>

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOCK_FILE="$SCRIPT_DIR/../system_state.lock"
FIX_FLAG="$SCRIPT_DIR/../fix_complete.flag"
RCA_FLAG="$SCRIPT_DIR/../rca_required.flag"

case "$1" in
  "freeze")
    echo "🚨 FREEZE TRIGGERED at $(date)" > "$LOCK_FILE"
    echo "RCA_REQUIRED" > "$RCA_FLAG"

    # Stop backend via stop.sh (KHÔNG dùng pkill trực tiếp — Safety Rule #4)
    if [ -f "$SCRIPT_DIR/stop.sh" ]; then
      "$SCRIPT_DIR/stop.sh" 2>/dev/null || true
    else
      # Fallback: graceful kill via PID file + port cleanup
      PID_FILE="$SCRIPT_DIR/../.backend.pid"
      if [ -f "$PID_FILE" ]; then
        OLD_PID=$(cat "$PID_FILE")
        kill -9 "$OLD_PID" 2>/dev/null || true
        rm -f "$PID_FILE"
      fi
      STALE=$(lsof -ti tcp:3101 2>/dev/null || true)
      if [ -n "$STALE" ]; then
        kill -9 $STALE 2>/dev/null || true
      fi
    fi

    # Verify stop
    sleep 1
    if lsof -ti tcp:3101 >/dev/null 2>&1; then
      echo "⚠️ WARNING: Port 3101 still active after stop — backend may still be running"
    else
      echo "✅ Backend process verified stopped (port 3101 free)"
    fi

    echo "✅ System FROZEN"
    echo "   Lock file: $LOCK_FILE"
    echo "   RCA flag: $RCA_FLAG"
    echo ""
    echo "📋 Next steps:"
    echo "   1. Run RCA: ./scripts/enforce_freeze_flow.sh rca_done"
    echo "   2. Fix code (via @NodeDeveloper)"
    echo "   3. Mark fix complete: ./scripts/enforce_freeze_flow.sh fix_done"
    echo "   4. Restart: ./scripts/enforce_freeze_flow.sh restart"
    exit 0
    ;;

  "rca_done")
    if [ ! -f "$LOCK_FILE" ]; then
      echo "❌ Error: System not frozen (no lock file)"
      exit 1
    fi

    rm -f "$RCA_FLAG"
    echo "✅ RCA complete. Now fix the code."
    echo "   After fix + test, run: ./scripts/enforce_freeze_flow.sh fix_done"
    exit 0
    ;;

  "fix_done")
    if [ ! -f "$LOCK_FILE" ]; then
      echo "❌ Error: System not frozen (no lock file)"
      exit 1
    fi

    echo "FIX_COMPLETE: $(date)" > "$FIX_FLAG"
    echo "✅ Fix complete and marked for restart."
    echo ""
    echo "   To restart: ./scripts/enforce_freeze_flow.sh restart"
    echo "   To cancel freeze state: ./scripts/enforce_freeze_flow.sh cancel"
    exit 0
    ;;

  "restart")
    if [ ! -f "$FIX_FLAG" ]; then
      echo "⚠️ WARNING: fix_complete.flag not set. Restarting without verified fix."
    fi
    "$SCRIPT_DIR/start.sh"
    rm -f "$LOCK_FILE" "$FIX_FLAG" "$RCA_FLAG"
    echo "✅ System restarted. Lock files cleared."
    exit 0
    ;;

  "cancel")
    rm -f "$LOCK_FILE" "$FIX_FLAG" "$RCA_FLAG"
    echo "✅ Freeze state cancelled. All lock files removed."
    exit 0
    ;;

  "status")
    echo "=== System State ==="
    if [ -f "$LOCK_FILE" ]; then
      echo "🔒 LOCKED (FROZEN)"
      echo "   Reason: $(cat $LOCK_FILE)"
    else
      echo "🟢 RUNNING (not locked)"
    fi

    if [ -f "$RCA_FLAG" ]; then
      echo "   ⚠️  RCA required (rca_required.flag exists)"
    fi

    if [ -f "$FIX_FLAG" ]; then
      echo "   ✅ Fix complete (fix_complete.flag exists)"
      echo "   Ready to restart"
    fi
    exit 0
    ;;

  *)
    echo "Usage: $0 {freeze|rca_done|fix_done|restart|cancel|status}"
    echo ""
    echo "Commands:"
    echo "  freeze    - Stop system and create lock files"
    echo "  rca_done  - Mark RCA complete"
    echo "  fix_done  - Mark fix complete (requires manual restart)"
    echo "  restart   - Restart system (warns if fix not verified)"
    echo "  cancel    - Cancel freeze state"
    echo "  status    - Show current state"
    exit 1
    ;;
esac
