#!/bin/bash
# ╔══════════════════════════════════════════════════════════╗
# ║  Signal Gate AI — Launcher (macOS)                       ║
# ║  Tự động: Kill cũ → Build → Chạy Backend (ACP Mode)      ║
# ║  Providers: copilot_acp + kilo_acp (không cần extension) ║
# ╚══════════════════════════════════════════════════════════╝
set -e

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
BOLD='\033[1m'
NC='\033[0m'

CWD=$(pwd)
PID_FILE="$CWD/.backend.pid"

echo -e "${BOLD}🚀 Signal Gate AI — Standalone ACP Mode${NC}"
echo "========================================="

# ─── Kill instance cũ nếu đang chạy ─────────────────────
if [[ -f "$PID_FILE" ]]; then
    OLD_PID=$(cat "$PID_FILE")
    if kill -0 "$OLD_PID" 2>/dev/null; then
        echo -e "${YELLOW}[RESTART]${NC} Phát hiện instance cũ (PID=$OLD_PID) → đang kill..."
        kill -9 "$OLD_PID" 2>/dev/null || true
        sleep 1
        echo -e "${GREEN}[RESTART]${NC} Instance cũ đã dừng."
    fi
    rm -f "$PID_FILE"
fi

# Kill bất kỳ process nào đang giữ port 3101
STALE=$(lsof -ti tcp:3101 2>/dev/null || true)
if [[ -n "$STALE" ]]; then
    echo -e "${YELLOW}[PORT]${NC} Port 3101 đang bị giữ (PID=$STALE) → kill..."
    kill -9 $STALE 2>/dev/null || true
    sleep 2
fi

# Backup: kill processes theo pattern
PIDS_PATTERN=$(ps aux | grep -E "(ts-node.*src/index\.ts|node.*dist/index\.js)" | grep -v grep | awk '{print $2}' || true)
if [[ -n "$PIDS_PATTERN" ]]; then
    echo -e "${YELLOW}[PATTERN]${NC} Found matching processes → killing..."
    kill -9 $PIDS_PATTERN 2>/dev/null || true
    sleep 1
fi

# ─── Env defaults ────────────────────────────────────────
export DEBUG_LLM="${DEBUG_LLM:-true}"
export DEBUG_LLM_LOG="${DEBUG_LLM_LOG:-logs/llm_debug.jsonl}"

if [[ "$DEBUG_LLM" == "true" ]]; then
    echo -e "${YELLOW}[DEBUG]${NC} LLM debug logging BẬT → ${DEBUG_LLM_LOG}"
fi

# ─── Build ───────────────────────────────────────────────
echo -e "${BLUE}[1/2]${NC} Đang biên dịch dự án..."
npm run compile

# ─── Launch backend trong Terminal mới ───────────────────
echo -e "${BLUE}[2/2]${NC} Khởi động Backend trong cửa sổ mới..."

# Resolve node/npm từ môi trường hiện tại (trước khi mở Terminal mới)
# Terminal mới (osascript) là non-login shell → không có nvm, không có PATH của user
NODE_BIN=$(which node 2>/dev/null || echo "")
NPM_BIN=$(which npm 2>/dev/null || echo "")
NVM_DIR="${NVM_DIR:-$HOME/.nvm}"

if [[ -z "$NPM_BIN" ]]; then
    echo -e "${RED}[ERROR]${NC} Không tìm thấy npm trong PATH hiện tại."
    echo "  Chạy: source ~/.nvm/nvm.sh && npm run dev"
    exit 1
fi

# Viết launch script ra file tạm để tránh escaping hell trong osascript
LAUNCH_SCRIPT="/tmp/sg_backend_launch.sh"
cat > "$LAUNCH_SCRIPT" << LAUNCH
#!/bin/bash
# Load nvm nếu có (cho môi trường non-login)
export NVM_DIR="$NVM_DIR"
[[ -s "\$NVM_DIR/nvm.sh" ]] && source "\$NVM_DIR/nvm.sh"
# Fallback: dùng absolute path node/npm từ môi trường cha
export PATH="$(dirname $NODE_BIN):\$PATH"
cd '$CWD'
export DEBUG_LLM=$DEBUG_LLM
export DEBUG_LLM_LOG='$DEBUG_LLM_LOG'
"$NPM_BIN" run backend:start &
echo \$! > '$PID_FILE'
echo "PID=\$!"
wait
LAUNCH
chmod +x "$LAUNCH_SCRIPT"

osascript -e "tell application \"Terminal\" to do script \"bash $LAUNCH_SCRIPT\""

echo ""
echo -e "${GREEN}${BOLD}✅ Backend đang khởi động!${NC}"
echo "  📋 Log backend:   cửa sổ Terminal mới"
echo "  🔍 LLM debug:     ${DEBUG_LLM_LOG}"
echo "  📡 Port:          3101"
echo "  🔑 PID file:      ${PID_FILE}"
echo ""
echo -e "  ${YELLOW}Lần sau gọi lại 'npm run dev' sẽ tự động kill instance này.${NC}"
echo ""
