#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  Signal Gate AI — Stop Script (macOS)                    ║
# ║  Dừng hoàn toàn Backend, MCP và giải phóng tài nguyên    ║
# ╚══════════════════════════════════════════════════════════╝

GREEN='\033[0;32m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

CWD=$(pwd)
BACKEND_PID_FILE="$CWD/.backend.pid"
MCP_PID_FILE="$CWD/.mcp.pid"

# Check for --check-only flag
CHECK_ONLY=false
if [[ "$1" == "--check-only" ]]; then
    CHECK_ONLY=true
fi

# ─── PHASE 0: THRESHOLD CHECKS (CHỈ CHECK, KHÔNG STOP) ───────────────────────
EXIT_CODE=0

if [[ "$CHECK_ONLY" == true ]]; then
    echo -e "${BOLD}🔍 PHASE 0: Threshold Check (CHECK-ONLY MODE)${NC}"
    echo ""

    # 1. Memory Check
    BACKEND_PID=$(lsof -ti tcp:3101 2>/dev/null | head -1 || echo "")
    if [[ -n "$BACKEND_PID" ]]; then
        MEM_KB=$(ps -o rss= -p "$BACKEND_PID" 2>/dev/null || echo "0")
        MEM_MB=$((MEM_KB / 1024))
        if [[ $MEM_MB -gt 1500 ]]; then
            echo -e "${RED}🚨 CRITICAL: Memory = ${MEM_MB} MB (> 1500 MB)${NC}"
            EXIT_CODE=1
        elif [[ $MEM_MB -gt 1200 ]]; then
            echo -e "${YELLOW}⚠️  WARNING: Memory = ${MEM_MB} MB (> 1200 MB)${NC}"
            EXIT_CODE=1
        else
            echo -e "${GREEN}✅ Memory: ${MEM_MB} MB (OK)${NC}"
        fi
    else
        echo -e "${YELLOW}⚠️  Backend not running on port 3101${NC}"
        EXIT_CODE=1
    fi

    # 2. Double-Entry Check (PostgreSQL)
    if [[ -n "$DATABASE_URL" ]]; then
        DOUBLE_ENTRY=$(psql "$DATABASE_URL" -t -c "SELECT COUNT(*) FROM (SELECT symbol, direction, COUNT(*) as cnt FROM predictions WHERE status='PENDING' AND user_id = (SELECT id FROM users LIMIT 1) GROUP BY symbol, direction HAVING cnt > 1);" 2>/dev/null | tr -d '[:space:]' || echo "0")
        if [[ -z "$DOUBLE_ENTRY" ]] || ! [[ "$DOUBLE_ENTRY" =~ ^[0-9]+$ ]]; then
            DOUBLE_ENTRY=0
        fi
        if [[ "$DOUBLE_ENTRY" -gt 0 ]]; then
            echo -e "${RED}🚨 CRITICAL: Double-Entry = ${DOUBLE_ENTRY}${NC}"
            EXIT_CODE=1
        else
            echo -e "${GREEN}✅ Double-Entry: 0 (OK)${NC}"
        fi

        # 3. Stuck Predictions Check (>15min)
        STUCK=$(psql "$DATABASE_URL" -t -c "SELECT COUNT(*) FROM predictions WHERE status = 'PENDING' AND created_at < NOW() - INTERVAL '15 minutes' AND user_id = (SELECT id FROM users LIMIT 1);" 2>/dev/null | tr -d '[:space:]' || echo "0")
        if [[ -z "$STUCK" ]] || ! [[ "$STUCK" =~ ^[0-9]+$ ]]; then
            STUCK=0
        fi
        if [[ $STUCK -gt 3 ]]; then
            echo -e "${RED}🚨 CRITICAL: Stuck predictions = ${STUCK} (> 3)${NC}"
            EXIT_CODE=1
        else
            echo -e "${GREEN}✅ Stuck predictions: ${STUCK} (OK)${NC}"
        fi

        # 4. Open Positions Check
        POSITIONS=$(psql "$DATABASE_URL" -t -c "SELECT COUNT(*) FROM positions WHERE state NOT IN ('CLOSED', 'RECOVERED') AND user_id = (SELECT id FROM users LIMIT 1);" 2>/dev/null | tr -d '[:space:]' || echo "0")
        if [[ -z "$POSITIONS" ]] || ! [[ "$POSITIONS" =~ ^[0-9]+$ ]]; then
            POSITIONS=0
        fi
        echo -e "${GREEN}📊 Open positions: ${POSITIONS}${NC}"
    else
        echo -e "${YELLOW}⚠️  DATABASE_URL not set — skipping DB checks${NC}"
    fi

    # 5. Worker Crash-loop Check (restarts > 3 trong 10m)
    RECENT_RESTARTS=$(tail -1000 backend/logs/backend.log 2>/dev/null | grep -c "Worker.*restarted\|Worker.*crash\|process.*restart" 2>/dev/null || echo "0")
    RECENT_RESTARTS=$(echo "$RECENT_RESTARTS" | tr -d '[:space:]')
    if [[ -z "$RECENT_RESTARTS" ]] || ! [[ "$RECENT_RESTARTS" =~ ^[0-9]+$ ]]; then
        RECENT_RESTARTS=0
    fi
    if [[ $RECENT_RESTARTS -gt 3 ]]; then
        echo -e "${RED}🚨 CRITICAL: Worker restarts = ${RECENT_RESTARTS} (> 3)${NC}"
        EXIT_CODE=1
    else
        echo -e "${GREEN}✅ Worker restarts: ${RECENT_RESTARTS} (OK)${NC}"
    fi

    echo ""
    if [[ $EXIT_CODE -eq 0 ]]; then
        echo -e "${GREEN}✅ PHASE 0 PASS — All thresholds OK${NC}"
    else
        echo -e "${RED}🚨 PHASE 0 FAIL — Thresholds violated${NC}"
    fi

    exit $EXIT_CODE
fi

echo -e "${BOLD}🛑 Stopping Signal Gate AI Backend + MCP...${NC}"

# 1. Kill Backend via PID file
if [[ -f "$BACKEND_PID_FILE" ]]; then
    OLD_PID=$(cat "$BACKEND_PID_FILE")
    if kill -0 "$OLD_PID" 2>/dev/null; then
        echo -e "${YELLOW}[PID]${NC} Killing backend process $OLD_PID..."
        kill -9 "$OLD_PID" 2>/dev/null || true
        echo -e "${GREEN}[OK]${NC} Backend PID $OLD_PID đã dừng"
    fi
    rm -f "$BACKEND_PID_FILE"
fi

# 2. Kill MCP via PID file (nếu có)
if [[ -f "$MCP_PID_FILE" ]]; then
    OLD_PID=$(cat "$MCP_PID_FILE")
    if kill -0 "$OLD_PID" 2>/dev/null; then
        echo -e "${YELLOW}[MCP]${NC} Killing MCP process $OLD_PID..."
        kill -9 "$OLD_PID" 2>/dev/null || true
        echo -e "${GREEN}[OK]${NC} MCP PID $OLD_PID đã dừng"
    fi
    rm -f "$MCP_PID_FILE"
fi

# 3. Kill by port 3101 (Backend)
STALE=$(lsof -ti tcp:3101 2>/dev/null || true)
if [[ -n "$STALE" ]]; then
    echo -e "${YELLOW}[PORT]${NC} Port 3101 is busy (PID=$STALE) → killing..."
    kill -9 $STALE 2>/dev/null || true
    echo -e "${GREEN}[OK]${NC} Port 3101 đã được giải phóng"
fi

# 4. Kill by port 3002 (MCP)
STALE_MCP=$(lsof -ti tcp:3002 2>/dev/null || true)
if [[ -n "$STALE_MCP" ]]; then
    echo -e "${YELLOW}[PORT]${NC} Port 3002 is busy (PID=$STALE_MCP) → killing..."
    kill -9 $STALE_MCP 2>/dev/null || true
    echo -e "${GREEN}[OK]${NC} Port 3002 đã được giải phóng"
fi

# 5. Cleanup by pattern
PIDS_PATTERN=$(ps aux | grep -E "(ts-node.*src/index\.ts|node.*dist/index\.js)" | grep -v grep | awk '{print $2}' || true)
if [[ -n "$PIDS_PATTERN" ]]; then
    echo -e "${YELLOW}[PATTERN]${NC} Found matching processes → killing..."
    kill -9 $PIDS_PATTERN 2>/dev/null || true
    echo -e "${GREEN}[OK]${NC} Đã dọn dẹp các process liên quan"
fi

echo -e "${GREEN}${BOLD}✅ Backend + MCP stopped successfully.${NC}"
echo ""
