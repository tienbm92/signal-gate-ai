# Trading Foundation - Getting Started

> **Hướng dẫn setup môi trường trading cho AI-assisted futures trading.**  
> Từ zero đến AI có thể trade trên Binance.

---

## 🎯 Mục Tiêu

Sau khi hoàn thành guide này, AI sẽ có thể:
1. Kết nối với Binance, Bybit, hoặc 100+ exchanges qua MCP servers
2. Phân tích thị trường qua TradingView MCP
3. Đặt/hủy lệnh futures
4. Xem balance, positions, PnL

---

## 📋 Prerequisites

```bash
# Python 3.10+
python3 --version

# pip hoặc uv (package manager)
pip --version
# hoặc
uv --version

# Node.js (cho một số MCP servers)
node --version
```

---

## 🚀 Step 1: Tạo Binance API Key

### 1.1 Tạo API Key trên Binance

1. Login [Binance](https://www.binance.com)
2. Vào **API Management** (Settings → API Management)
3. Tạo API key mới
4. **Permissions cần set**:
   - ✅ Enable Reading
   - ✅ Enable Spot & Margin Trading
   - ✅ Enable Futures
   - ❌ **KHÔNG enable Withdrawals** ← QUAN TRỌNG
5. **IP Restriction**: Set whitelist IP address
6. Save API Key + Secret

### 1.2 Tạo Testnet API Key (KHUYẾN NGHỊ)

1. Vào [Binance Testnet](https://testnet.binancefuture.com)
2. Login bằng GitHub account
3. Tạo API key (testnet key = tiền giả, an toàn để test)

### 1.3 Lưu API Keys An Toàn

```bash
# Tạo file .env (PHẢI gitignore)
cat > ~/.trading_env << 'EOF'
# Binance Production (CHỈ dùng khi đã test kỹ)
BINANCE_API_KEY="your_production_api_key"
BINANCE_API_SECRET="your_production_api_secret"

# Binance Testnet (Dùng cho development)
BINANCE_TESTNET_API_KEY="your_testnet_api_key"
BINANCE_TESTNET_API_SECRET="your_testnet_api_secret"
BINANCE_TESTNET="true"

# Bybit Production
BYBIT_API_KEY="your_bybit_api_key"
BYBIT_API_SECRET="your_bybit_api_secret"
BYBIT_ENVIRONMENT="testnet"
EOF

# Phân quyền
chmod 600 ~/.trading_env

# Load (thêm vào .zshrc)
echo 'source ~/.trading_env' >> ~/.zshrc
```

---

## 🚀 Step 2: Install MCP Servers

### 2.1 binance-mcp-server (Trading Execution)

```bash
# Install via pip
pip install binance-mcp-server

# Hoặc via uv
uv add binance-mcp-server

# Test connection (testnet)
BINANCE_TESTNET=true binance-mcp-server --transport streamable-http
```

**Config cho VS Code / Claude Desktop:**

```json
{
  "mcpServers": {
    "binance": {
      "command": "binance-mcp-server",
      "args": [],
      "env": {
        "BINANCE_API_KEY": "your_key",
        "BINANCE_API_SECRET": "your_secret",
        "BINANCE_TESTNET": "true"
      }
    }
  }
}
```

### 2.2 ccxt-mcp ⭐ (Universal — 100+ Exchanges)

```bash
# Run trực tiếp (KHÔNG cần install)
npx @lazydino/ccxt-mcp

# Hoặc install global
npm install -g @lazydino/ccxt-mcp

# Với config file
npx @lazydino/ccxt-mcp --config ~/ccxt-accounts.json
```

**Config cho VS Code / Claude Desktop:**

```json
{
  "mcpServers": {
    "ccxt-mcp": {
      "command": "npx",
      "args": ["-y", "@lazydino/ccxt-mcp"],
      "accounts": [
        {
          "name": "bybit_futures",
          "exchangeId": "bybit",
          "apiKey": "YOUR_API_KEY",
          "secret": "YOUR_SECRET_KEY",
          "defaultType": "swap"
        }
      ]
    }
  }
}
```

> **⭐ RECOMMENDATION**: Dùng ccxt-mcp nếu cần trade trên nhiều sàn.  
> Một MCP duy nhất hỗ trợ Binance + Bybit + OKX + 100 sàn khác.

### 2.3 bybit-mcp-server (Bybit Dedicated)

```bash
# Run trực tiếp
npx bybit-mcp-server

# Hoặc install global
npm install -g bybit-mcp-server
```

**Config:**

```json
{
  "mcpServers": {
    "bybit": {
      "command": "npx",
      "args": ["bybit-mcp-server"],
      "env": {
        "BYBIT_API_KEY": "your_key",
        "BYBIT_API_SECRET": "your_secret",
        "BYBIT_ENVIRONMENT": "testnet"
      }
    }
  }
}
```

### 2.4 tradingview-mcp (Market Analysis)

```bash
# Install via uv (recommended)
uv tool install git+https://github.com/atilaahmettaner/tradingview-mcp.git
```

**Config cho VS Code / Claude Desktop:**

```json
{
  "mcpServers": {
    "tradingview-mcp": {
      "command": "uv",
      "args": [
        "tool", "run", "--from",
        "git+https://github.com/atilaahmettaner/tradingview-mcp.git",
        "tradingview-mcp"
      ]
    }
  }
}
```

---

## 🚀 Step 3: Install ccxt (Backup/Custom Trading)

```bash
pip install ccxt

# Test connection
python3 -c "
import ccxt
exchange = ccxt.binance({
    'apiKey': 'your_key',
    'secret': 'your_secret',
    'options': {'defaultType': 'future'},
    'sandbox': True  # Testnet
})
balance = exchange.fetch_balance()
print('USDT Balance:', balance['USDT']['free'])
"
```

---

## 🚀 Step 4: Verify Setup

### Test Checklist

```bash
# 1. Binance MCP - Get price
# Qua Claude/VS Code: "What's the current price of BTCUSDT?"
# Expected: MCP trả về giá BTC real-time

# 2. TradingView MCP - Technical analysis
# "Analyze BTCUSDT with all indicators on Binance"
# Expected: Bollinger Bands, RSI, MACD, etc.

# 3. Binance MCP - Get balance  
# "Show my Binance testnet balance"
# Expected: USDT balance trên testnet

# 4. Binance MCP - Place order (TESTNET ONLY)
# "Buy 0.001 BTC at market price on testnet"
# Expected: Order executed trên testnet
```

### Troubleshooting

| Problem | Solution |
|---------|----------|
| API key bị reject | Check IP whitelist, permissions |
| MCP không connect | Check transport config (stdio vs http) |
| Testnet không có balance | Vào testnet website, claim faucet |
| Rate limit hit | Chờ 1 phút, reduce request frequency |

---

## 📐 Workflow Sau Setup

```
1. AI nhận request trade từ user
2. AI ĐỌC risk_management.md TRƯỚC
3. AI dùng tradingview-mcp phân tích thị trường
4. AI tính position size theo risk rules
5. AI CONFIRM lại với user trước khi đặt lệnh
6. AI dùng ccxt-mcp (hoặc binance-mcp/bybit-mcp) đặt lệnh
7. AI báo cáo kết quả + set stop-loss
```

---

## 🔗 Tiếp theo

- Cần hiểu futures? → [futures_basics.md](futures_basics.md)
- Cần config MCP chi tiết? → [mcp_setup.md](mcp_setup.md)
- Cần risk rules? → [risk_management.md](risk_management.md) ← ĐỌC TRƯỚC KHI TRADE
