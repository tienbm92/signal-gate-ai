#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  Signal Gate AI V2 — Monitor Dashboard (PostgreSQL)      ║
# ║  Theo dõi logs + database trades real-time               ║
# ╚══════════════════════════════════════════════════════════╝

set -e

# Colors
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

# Project root
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
PROJECT_ROOT="$( cd "$SCRIPT_DIR/.." &> /dev/null && pwd )"
BACKEND_ROOT="$PROJECT_ROOT/backend"
LOGS_ROOT="$PROJECT_ROOT/logs"

echo -e "${BOLD}📊 Signal Gate AI V2 — Monitor Dashboard${NC}"
echo "════════════════════════════════════════"
echo ""

# Check if backend is running
if ! nc -z localhost 3101 2>/dev/null; then
    echo -e "${RED}❌ Backend Server không chạy (port 3101)${NC}"
    echo "  Chạy: ./scripts/start.sh"
    exit 1
fi

echo -e "${GREEN}✅ Backend Server: http://localhost:3101${NC}"
echo ""

# Create logs directory if not exists
mkdir -p "$LOGS_ROOT"

# Main menu
echo -e "${BOLD}Chọn chế độ monitor:${NC}"
echo "  1. Live logs (backend.log)"
echo "  2. LLM Debug (llm_debug.jsonl)"
echo "  3. Positions (PostgreSQL)"
echo "  4. Trades & PnL (PostgreSQL)"
echo "  5. Full Dashboard (tất cả)"
echo "  6. Health Check"
echo "  q. Thoát"
echo ""

read -p "Lựa chọn: " choice

# PostgreSQL helper
PG_CMD="psql $DATABASE_URL -t -A"

case $choice in
    1)
        echo -e "${BLUE}📋 Live Backend Logs...${NC}"
        echo "─────────────────────────────────────"
        if [[ -f "$LOGS_ROOT/backend.log" ]]; then
            tail -f "$LOGS_ROOT/backend.log"
        else
            echo "Log file chưa tồn tại..."
            exit 1
        fi
        ;;
    2)
        echo -e "${BLUE}🤖 LLM Debug Logs...${NC}"
        echo "─────────────────────────────────────"
        if [[ -f "$LOGS_ROOT/llm_debug.jsonl" ]]; then
            tail -f "$LOGS_ROOT/llm_debug.jsonl" | jq '{ts, agentId, loop, snippet: .response[:200]}'
        else
            echo "LLM debug log chưa tồn tại. Bật DEBUG_LLM=true khi start."
            exit 1
        fi
        ;;
    3)
        echo -e "${BLUE}📈 Open Positions (PostgreSQL)...${NC}"
        echo "─────────────────────────────────────"
        if [[ -n "$DATABASE_URL" ]]; then
            psql "$DATABASE_URL" -c "
                SELECT symbol, side, state, entry_price, size, leverage,
                       stop_loss, unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak,
                       time_in_position_min, created_at
                FROM positions
                WHERE state NOT IN ('CLOSED', 'RECOVERED')
                ORDER BY created_at DESC
                LIMIT 10;
            "
        else
            echo "DATABASE_URL not set"
        fi
        ;;
    4)
        echo -e "${BLUE}💰 Trades & PnL (PostgreSQL)...${NC}"
        echo "─────────────────────────────────────"
        if [[ -n "$DATABASE_URL" ]]; then
            echo ""
            echo "=== RECENT TRADES (10 lệnh cuối) ==="
            psql "$DATABASE_URL" -c "
                SELECT symbol, side, entry_price, exit_price, net_pnl_usdt as pnl,
                       exit_reason, duration_minutes, closed_at
                FROM trades
                WHERE is_partial = false
                ORDER BY closed_at DESC
                LIMIT 10;
            "
            echo ""
            echo "=== PnL SUMMARY (today) ==="
            psql "$DATABASE_URL" -c "
                SELECT COUNT(*) as trades,
                       SUM(net_pnl_usdt) as total_pnl,
                       SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) as wins,
                       ROUND(100.0 * SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) as win_rate_pct
                FROM trades
                WHERE is_partial = false AND closed_at >= CURRENT_DATE;
            "
        else
            echo "DATABASE_URL not set"
        fi
        ;;
    5)
        # Full dashboard mode
        clear
        echo -e "${BOLD}📊 Signal Gate AI V2 — Full Dashboard${NC}"
        echo "════════════════════════════════════════"
        echo "Updated: $(date '+%Y-%m-%d %H:%M:%S')"
        echo ""

        # Health check
        echo -e "${BOLD}HEALTH STATUS:${NC}"
        curl -s http://localhost:3101/health 2>/dev/null | jq '.' || echo "Không thể fetch health"
        echo ""

        # Open positions
        echo -e "${BOLD}OPEN POSITIONS:${NC}"
        if [[ -n "$DATABASE_URL" ]]; then
            psql "$DATABASE_URL" -c "
                SELECT symbol, side, state, entry_price, unrealized_pnl_pct, drawdown_from_peak, time_in_position_min
                FROM positions
                WHERE state NOT IN ('CLOSED', 'RECOVERED')
                ORDER BY created_at DESC;
            "
        fi
        echo ""

        # Recent trades
        echo -e "${BOLD}RECENT TRADES:${NC}"
        if [[ -n "$DATABASE_URL" ]]; then
            psql "$DATABASE_URL" -c "
                SELECT symbol, side, net_pnl_usdt as pnl, exit_reason, closed_at
                FROM trades
                WHERE is_partial = false
                ORDER BY closed_at DESC
                LIMIT 5;
            "
        fi
        echo ""

        # Predictions status
        echo -e "${BOLD}PREDICTIONS STATUS:${NC}"
        if [[ -n "$DATABASE_URL" ]]; then
            psql "$DATABASE_URL" -c "
                SELECT status, direction, COUNT(*) FROM predictions
                GROUP BY status, direction;
            "
        fi
        echo ""

        # LLM usage
        echo -e "${BOLD}LLM USAGE (last 1h):${NC}"
        if [[ -n "$DATABASE_URL" ]]; then
            psql "$DATABASE_URL" -c "
                SELECT model, provider, COUNT(*) as calls,
                       ROUND(AVG(latency_ms), 0) as avg_ms,
                       SUM(CASE WHEN success = false THEN 1 ELSE 0 END) as failures
                FROM llm_usage_logs
                WHERE created_at >= NOW() - INTERVAL '1 hour'
                GROUP BY model, provider;
            "
        fi
        echo ""

        # Live logs
        echo -e "${BOLD}LIVE LOGS (Ctrl+C để thoát):${NC}"
        echo "─────────────────────────────────────"
        if [[ -f "$LOGS_ROOT/backend.log" ]]; then
            tail -f "$LOGS_ROOT/backend.log"
        fi
        ;;
    6)
        echo -e "${BLUE}🏥 Health Check...${NC}"
        echo "─────────────────────────────────────"
        curl -s http://localhost:3101/health | jq '.'
        echo ""

        # Memory
        BACKEND_PID=$(lsof -ti tcp:3101 2>/dev/null | head -1 || echo "")
        if [[ -n "$BACKEND_PID" ]]; then
            MEM_KB=$(ps -o rss= -p "$BACKEND_PID" 2>/dev/null || echo "0")
            MEM_MB=$((MEM_KB / 1024))
            echo -e "  Memory RSS: ${MEM_MB} MB"
        fi
        ;;
    q|Q)
        echo "Bye!"
        exit 0
        ;;
    *)
        echo -e "${RED}❌ Lựa chọn không hợp lệ${NC}"
        exit 1
        ;;
esac
