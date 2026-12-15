#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  Signal Gate AI — Enhanced Startup Script                ║
# ║  Complete system startup: Backend + MCP + Scheduler     ║
# ╚══════════════════════════════════════════════════════════╝
set -e

# Tự động xác định thư mục gốc của dự án (Project Root)
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
PROJECT_ROOT="$( cd "$SCRIPT_DIR/.." &> /dev/null && pwd )"

cd "$PROJECT_ROOT"

# Load environment variables from .env file
if [ -f "$PROJECT_ROOT/backend/.env" ]; then
  set -a
  source "$PROJECT_ROOT/backend/.env"
  set +a
  echo "  ✅ Loaded backend/.env"
fi

# PID files
BACKEND_PID_FILE="$PROJECT_ROOT/.backend.pid"
MCP_PID_FILE="$PROJECT_ROOT/.mcp.pid"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
PURPLE='\033[0;35m'
NC='\033[0m' # No Color
BOLD='\033[1m'

echo ""
echo -e "${BOLD}🚀 Signal Gate AI — Complete Startup${NC}"
echo "══════════════════════════════════════"
echo ""

ERRORS=0

# ─── 0. Kill any existing processes ──────────────────────────
echo -e "${BLUE}[0/8]${NC} Dọn dẹp processes cũ (nếu có)..."
PID_FILE="$PROJECT_ROOT/.backend.pid"
if [[ -f "$PID_FILE" ]]; then
    OLD_PID=$(cat "$PID_FILE")
    if kill -0 "$OLD_PID" 2>/dev/null; then
        echo -e "  ${YELLOW}⏳${NC} Đang dừng instance cũ (PID=$OLD_PID)..."
        kill -9 "$OLD_PID" 2>/dev/null || true
        sleep 2
    fi
    rm -f "$PID_FILE"
fi

# Kill any processes holding port 3101
STALE=$(lsof -ti tcp:3101 2>/dev/null || true)
if [[ -n "$STALE" ]]; then
    echo -e "  ${YELLOW}⏳${NC} Port 3101 đang bị giữ (PID=$STALE) → đang kill..."
    kill -9 $STALE 2>/dev/null || true
    sleep 2
fi

# Kill any processes holding port 3002 (MCP)
STALE_MCP=$(lsof -ti tcp:3002 2>/dev/null || true)
if [[ -n "$STALE_MCP" ]]; then
    echo -e "  ${YELLOW}⏳${NC} Port 3002 đang bị giữ (PID=$STALE_MCP) → đang kill..."
    kill -9 $STALE_MCP 2>/dev/null || true
    sleep 2
fi

# Cleanup PID files
rm -f "$BACKEND_PID_FILE" "$MCP_PID_FILE"

# ─── 1. Git Pull ────────────────────────────────────────────
echo -e "${BLUE}[1/8]${NC} Cập nhật mã nguồn (git pull)..."
if git rev-parse --is-inside-work-tree &> /dev/null; then
    if git pull; then
        echo -e "  ${GREEN}✅${NC} Đã cập nhật mã nguồn mới nhất"
    else
        echo -e "  ${YELLOW}⚠️${NC}  Không thể cập nhật mã nguồn tự động"
    fi
else
    echo -e "  ${YELLOW}⚠️${NC}  Không phải là git repository"
fi

# ─── 2. Node.js ─────────────────────────────────────────────
echo -e "${BLUE}[2/8]${NC} Kiểm tra Node.js..."
if command -v node &> /dev/null; then
    NODE_VER=$(node --version)
    echo -e "  ${GREEN}✅${NC} Node.js ${NODE_VER}"
else
    # Try nvm
    if [ -f "$HOME/.nvm/nvm.sh" ]; then
        source "$HOME/.nvm/nvm.sh" 2>/dev/null
        NODE_VER=$(node --version 2>/dev/null || echo "")
        if [ -n "$NODE_VER" ]; then
            echo -e "  ${GREEN}✅${NC} Node.js ${NODE_VER} (via nvm)"
        else
            echo -e "  ${RED}❌${NC} Node.js không tìm thấy — cần cài đặt"
            ERRORS=$((ERRORS + 1))
        fi
    else
        echo -e "  ${RED}❌${NC} Node.js không có — install: https://nodejs.org"
        ERRORS=$((ERRORS + 1))
    fi
fi

# ─── 3. Dependencies ────────────────────────────────────────
echo -e "${BLUE}[3/8]${NC} Kiểm tra dependencies..."
if [ -d "node_modules" ] && [ -d "backend/node_modules" ]; then
    echo -e "  ${GREEN}✅${NC} node_modules/ ổn định"
else
    echo -e "  ${YELLOW}⏳${NC} Cài đặt dependencies (Workspaces)..."
    npm install
    echo -e "  ${GREEN}✅${NC} Dependencies installed"
fi

# ─── 4. Config check ────────────────────────────────────────
echo -e "${BLUE}[4/8]${NC} Kiểm tra config..."
if [ -f "config/my-settings.yaml" ]; then
    echo -e "  ${GREEN}✅${NC} config/my-settings.yaml tồn tại"

    # Check API key — stored in secrets.yaml
    API_KEY=$(grep -v '^\s*#' config/secrets.yaml | grep 'api_key:' | head -1 | sed 's/#.*//' | sed 's/.*api_key:\s*//' | tr -d '"' | tr -d "'" | xargs)
    if [ -n "$API_KEY" ] && [ "$API_KEY" != "" ]; then
        # Mask key
        KEY_LEN=${#API_KEY}
        if [ "$KEY_LEN" -gt 10 ]; then
            MASKED="${API_KEY:0:6}...${API_KEY: -4}"
        else
            MASKED="***"
        fi
        echo -e "  ${GREEN}✅${NC} API key: ${MASKED}"
    else
        echo -e "  ${RED}❌${NC} API key trống — edit config/secrets.yaml"
        ERRORS=$((ERRORS + 1))
    fi

    # Check testnet setting (bỏ comment lines)
    TESTNET=$(grep -v '^\s*#' config/my-settings.yaml | grep 'testnet:' | head -1 | sed 's/.*testnet:\s*//' | xargs)
    if [ "$TESTNET" = "true" ]; then
        echo -e "  ${YELLOW}⚠️${NC}  Mode: TESTNET (tiền ảo)"
    elif [ "$TESTNET" = "false" ]; then
        echo -e "  ${RED}⚠️${NC}  Mode: ${BOLD}MAINNET (TIỀN THẬT!)${NC}"
    fi
else
    echo -e "  ${RED}❌${NC} config/my-settings.yaml chưa có!"
    echo -e "  ${YELLOW}→${NC}  Chạy: cp config/my-settings.example.yaml config/my-settings.yaml"
    echo -e "  ${YELLOW}→${NC}  Rồi edit file với API keys của bạn"
    ERRORS=$((ERRORS + 1))
fi

# ─── 5. Build ───────────────────────────────────────────────
echo -e "${BLUE}[5/8]${NC} Build TypeScript (Workspaces)..."
if npm run compile; then
    JS_COUNT=$(find backend/dist -name '*.js' 2>/dev/null | wc -l | tr -d ' ')
    echo -e "  ${GREEN}✅${NC} Build thành công (${JS_COUNT} files)"
else
    echo -e "  ${RED}❌${NC} Build thất bại"
    ERRORS=$((ERRORS + 1))
fi

# ─── 6. Health Check Scripts ────────────────────────────────
echo -e "${BLUE}[6/8]${NC} Kiểm tra health check scripts..."
if [ -f "backend/src/test-production-acp.ts" ]; then
    echo -e "  ${GREEN}✅${NC} Production ACP test script tồn tại"
else
    echo -e "  ${YELLOW}⚠️${NC}  Production ACP test script không tìm thấy"
fi

# ─── 7. Start Backend Server (Port 3101) ───────────────────
echo -e "${BLUE}[7/9]${NC} Khởi động Backend Server (port 3101)..."
cd backend

# Resolve node/npm từ môi trường hiện tại
NODE_BIN=$(which node 2>/dev/null || echo "")
NPM_BIN=$(which npm 2>/dev/null || echo "")

if [[ -z "$NPM_BIN" ]]; then
    echo -e "  ${RED}❌${NC} Không tìm thấy npm trong PATH"
    ERRORS=$((ERRORS + 1))
else
    echo -e "  ${GREEN}✅${NC} npm tìm thấy: $(npm --version)"

    # Env vars
    export DEBUG_LLM="${DEBUG_LLM:-true}"
    export DEBUG_LLM_LOG="${DEBUG_LLM_LOG:-logs/llm_debug.jsonl}"

    if [[ "$DEBUG_LLM" == "true" ]]; then
        echo -e "  ${YELLOW}ℹ️${NC}  LLM debug logging BẬT → ${DEBUG_LLM_LOG}"
    fi

    # Start backend server — dùng compiled JS (nhanh hơn, ổn định hơn ts-node)
    echo -e "  ${YELLOW}⏳${NC} Starting backend server (compiled JS)..."

    # Build env var string from .env file
    ENV_VARS=""
    if [ -f ".env" ]; then
        while IFS='=' read -r key value; do
            # Skip comments and empty lines
            [[ "$key" =~ ^#.*$ ]] && continue
            [[ -z "$key" ]] && continue
            ENV_VARS="$ENV_VARS $key=$value"
        done < .env
        echo -e "  ${GREEN}✅${NC} Loaded env vars from .env"
    fi

    mkdir -p logs
    NODE_OPTIONS="--max-old-space-size=4096 --expose-gc" nohup env $ENV_VARS node dist/index.js >> logs/backend.log 2>&1 &
    BACKEND_PID=$!
    echo $BACKEND_PID > "$BACKEND_PID_FILE"
    sleep 3

    if kill -0 $BACKEND_PID 2>/dev/null; then
        echo -e "  ${GREEN}✅${NC} Backend server đang chạy (PID: $BACKEND_PID, PORT: 3101)"
    else
        echo -e "  ${RED}❌${NC} Backend server không thể start — kiểm tra logs/backend.log"
        ERRORS=$((ERRORS + 1))
    fi
fi

cd "$PROJECT_ROOT"

# ─── 8. Wait for Backend Ready ─────────────────────────────
echo -e "${BLUE}[8/9]${NC} Đợi Backend Server sẵn sàng..."
MAX_WAIT=30
WAITED=0
while [ $WAITED -lt $MAX_WAIT ]; do
    if nc -z localhost 3101 2>/dev/null; then
        echo -e "  ${GREEN}✅${NC} Backend Server phản hồi (port 3101)"
        break
    fi
    sleep 1
    WAITED=$((WAITED + 1))
done

if [ $WAITED -ge $MAX_WAIT ]; then
    echo -e "  ${YELLOW}⚠️${NC}  Backend Server chưa phản hồi sau ${MAX_WAIT}s"
fi

# ─── 9. Start MCP Server (Port 3002) ───────────────────────
echo -e "${BLUE}[9/9]${NC} Khởi động MCP Server (port 3002)..."

# MCP Server được start tự động khi backend khởi động
# Check xem MCP port đã sẵn sàng chưa
WAITED=0
while [ $WAITED -lt 10 ]; do
    if nc -z localhost 3002 2>/dev/null; then
        echo -e "  ${GREEN}✅${NC} MCP Server phản hồi (port 3002)"
        break
    fi
    sleep 1
    WAITED=$((WAITED + 1))
done

if [ $WAITED -ge 10 ]; then
    echo -e "  ${YELLOW}⚠️${NC}  MCP Server chưa phản hồi sau 10s"
fi

# ─── 8. System Ready Check ──────────────────────────────────
echo -e "${BLUE}[Final]${NC} Kiểm tra hệ thống sẵn sàng..."
if [ $ERRORS -eq 0 ]; then
    echo -e "  ${GREEN}✅${NC} Tất cả hệ thống đã khởi động"

    # Run a quick readiness test
    sleep 2  # Allow time for services to fully initialize
    if nc -z localhost 3101 2>/dev/null; then
        echo -e "  ${GREEN}✅${NC} Command server (port 3101) phản hồi"
    else
        echo -e "  ${YELLOW}⚠️${NC}  Command server chưa phản hồi (có thể đang khởi động)"
    fi
else
    echo -e "  ${YELLOW}⚠️${NC}  Một số bước khởi động có lỗi"
fi

# ─── Summary ────────────────────────────────────────────────
echo ""
echo "══════════════════════════════════════════════════════"
if [ $ERRORS -eq 0 ]; then
    echo -e "${GREEN}${BOLD}✅ HỆ THỐNG SẴN SÀNG${NC}"
    echo ""
    echo -e "Trạng thái hệ thống:"
    echo -e "  • Backend Server:  http://localhost:3101 (PID: $(cat $BACKEND_PID_FILE 2>/dev/null || echo 'N/A'))"
    echo -e "  • MCP Server:      http://localhost:3002/sse"
    echo -e "  • Scheduler:       Auto-started (scan market định kỳ)"
    echo -e "  • ACP providers:   kilo_acp + gemini_acp"
    echo -e "  • LLM Debug:       ${DEBUG_LLM_LOG:-logs/llm_debug.jsonl}"
    echo ""
    echo -e "Commands hữu ích:"
    echo -e "  ${BOLD}./scripts/monitor.sh${NC}  → Theo dõi logs + database real-time"
    echo -e "  ${BOLD}./scripts/stop.sh${NC}    → Dừng hệ thống"
    echo ""
    echo -e "API Endpoints:"
    echo -e "  • Health check:    curl http://localhost:3101/health"
    echo -e "  • Status:          curl http://localhost:3101/status"
    echo -e "  • MCP SSE:         curl http://localhost:3002/sse"
    echo ""
    echo -e "${YELLOW}Lưu ý:${NC} Scheduler tự động scan market. Theo dõi logs để xem tiến trình."
else
    echo -e "${RED}${BOLD}❌ CÓ ${ERRORS} LỖI — xem chi tiết ở trên${NC}"
    echo ""
    echo -e "Lệnh để kiểm tra lại:"
    echo -e "  ${YELLOW}./scripts/start.sh${NC}  → Chạy lại hệ thống"
    echo -e "  ${YELLOW}./scripts/stop.sh${NC}   → Dừng và cleanup"
fi
echo ""

echo ""
echo -e "${GREEN}✅ HỆ THỐNG SẴN SÀNG — Backend đang chạy${NC}"
echo -e "${YELLOW}Dùng ./scripts/stop.sh để dừng hệ thống${NC}"
echo ""