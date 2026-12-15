# Trading Foundation - Exchange APIs Reference

> **Reference cho exchange APIs mà AI sử dụng khi trade.**  
> Covers: Binance Futures, Bybit v5, ccxt unified API.

---

## 1. Binance Futures API

### Base URLs

| Environment | URL |
|------------|-----|
| Production | `https://fapi.binance.com` |
| Testnet | `https://testnet.binancefuture.com` |

### Key Endpoints

#### Market Data (Public - Không cần API key)

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/fapi/v1/ticker/price` | GET | Giá hiện tại |
| `/fapi/v1/ticker/24hr` | GET | 24h statistics |
| `/fapi/v1/depth` | GET | Order book |
| `/fapi/v1/klines` | GET | Candlestick data |
| `/fapi/v1/premiumIndex` | GET | Mark price + funding rate |
| `/fapi/v1/openInterest` | GET | Open interest |

#### Account (Private - Cần API key)

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/fapi/v2/balance` | GET | Account balance |
| `/fapi/v2/account` | GET | Account info + positions |
| `/fapi/v2/positionRisk` | GET | Position info |
| `/fapi/v1/income` | GET | Income history (PnL) |

#### Trading (Private - Cần API key + Trade permission)

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/fapi/v1/order` | POST | Create order |
| `/fapi/v1/order` | DELETE | Cancel order |
| `/fapi/v1/allOpenOrders` | DELETE | Cancel all orders |
| `/fapi/v1/leverage` | POST | Set leverage |
| `/fapi/v1/marginType` | POST | Set margin type (cross/isolated) |

### Order Parameters (Binance Futures)

```json
{
  "symbol": "BTCUSDT",
  "side": "BUY",           // BUY hoặc SELL
  "type": "LIMIT",          // MARKET, LIMIT, STOP, STOP_MARKET, TAKE_PROFIT, TAKE_PROFIT_MARKET
  "timeInForce": "GTC",     // GTC (Good Till Cancel), IOC, FOK
  "quantity": "0.001",      // Amount in base asset
  "price": "50000",         // Chỉ cho LIMIT orders
  "stopPrice": "48000",     // Cho STOP orders
  "positionSide": "BOTH",   // BOTH (one-way), LONG/SHORT (hedge mode)
  "reduceOnly": "false",    // true = chỉ reduce, không mở position mới
  "newClientOrderId": "unique_id"
}
```

### Rate Limits (Binance)

| Type | Limit |
|------|-------|
| Request Weight | 2400/min |
| Order Rate | 300/10sec, 1200/min |
| IP Rate | Varies by endpoint |

---

## 2. Bybit API v5

### Base URLs

| Environment | URL |
|------------|-----|
| Production | `https://api.bybit.com` |
| Testnet | `https://api-testnet.bybit.com` |

### Key Endpoints

#### Market Data

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/v5/market/tickers` | GET | Ticker info |
| `/v5/market/kline` | GET | Candlestick/kline data |
| `/v5/market/orderbook` | GET | Order book |
| `/v5/market/funding/history` | GET | Funding rate history |
| `/v5/market/open-interest` | GET | Open interest |

#### Account & Position

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/v5/account/wallet-balance` | GET | Wallet balance |
| `/v5/position/list` | GET | Position list |
| `/v5/position/set-leverage` | POST | Set leverage |
| `/v5/position/switch-isolated` | POST | Switch margin mode |

#### Trading

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/v5/order/create` | POST | Create order |
| `/v5/order/cancel` | POST | Cancel order |
| `/v5/order/cancel-all` | POST | Cancel all orders |
| `/v5/order/realtime` | GET | Open/active orders |
| `/v5/order/history` | GET | Order history |

### Order Parameters (Bybit v5)

```json
{
  "category": "linear",      // linear (USDT perpetual), inverse
  "symbol": "BTCUSDT",
  "side": "Buy",             // Buy, Sell
  "orderType": "Limit",      // Market, Limit
  "qty": "0.001",
  "price": "50000",
  "timeInForce": "GTC",      // GTC, IOC, FOK, PostOnly
  "positionIdx": 0,          // 0 = one-way, 1 = buy-side (hedge), 2 = sell-side (hedge)
  "stopLoss": "48000",       // Built-in stop-loss
  "takeProfit": "54000",     // Built-in take-profit
  "reduceOnly": false,
  "orderLinkId": "unique_id"
}
```

### Rate Limits (Bybit)

| Type | Limit |
|------|-------|
| Read operations | 120/5sec per IP |
| Write operations | 10/sec per UID |
| Order operations | 10/sec per UID |

---

## 3. ccxt Unified API

### Tại sao dùng ccxt?

- **1 API cho 100+ exchanges** — Không cần học từng exchange API
- **Consistent interface** — Cùng function names, parameters
- **Handles auth, rate limiting, error handling**
- **Python, JavaScript, PHP**

### Setup

```python
import ccxt

# Binance Futures
binance = ccxt.binance({
    'apiKey': 'your_key',
    'secret': 'your_secret',
    'options': {'defaultType': 'future'},
    'sandbox': True  # Testnet
})

# Bybit Futures
bybit = ccxt.bybit({
    'apiKey': 'your_key',
    'secret': 'your_secret',
    'options': {'defaultType': 'future'},
    'sandbox': True
})
```

### Common Operations

```python
# 1. Lấy giá
ticker = exchange.fetch_ticker('BTC/USDT')
price = ticker['last']

# 2. Lấy balance
balance = exchange.fetch_balance()
usdt_free = balance['USDT']['free']

# 3. Lấy positions
positions = exchange.fetch_positions(['BTC/USDT'])

# 4. Set leverage
exchange.set_leverage(5, 'BTC/USDT')

# 5. Set margin mode
exchange.set_margin_mode('isolated', 'BTC/USDT')

# 6. Market order
order = exchange.create_order(
    symbol='BTC/USDT',
    type='market',
    side='buy',
    amount=0.001
)

# 7. Limit order
order = exchange.create_order(
    symbol='BTC/USDT',
    type='limit',
    side='buy',
    amount=0.001,
    price=48000
)

# 8. Stop-loss (stop market)
order = exchange.create_order(
    symbol='BTC/USDT',
    type='stop_market',
    side='sell',          # Sell to close long
    amount=0.001,
    params={'stopPrice': 47000}
)

# 9. Take-profit
order = exchange.create_order(
    symbol='BTC/USDT',
    type='take_profit_market',
    side='sell',
    amount=0.001,
    params={'stopPrice': 55000}
)

# 10. Cancel order
exchange.cancel_order(order_id, 'BTC/USDT')

# 11. Fetch OHLCV (candles)
ohlcv = exchange.fetch_ohlcv('BTC/USDT', '1h', limit=100)
# Returns: [[timestamp, open, high, low, close, volume], ...]

# 12. Fetch funding rate
funding = exchange.fetch_funding_rate('BTC/USDT')
rate = funding['fundingRate']
```

### Error Handling

```python
import ccxt

try:
    order = exchange.create_order(...)
except ccxt.InsufficientFunds as e:
    print(f"Không đủ balance: {e}")
except ccxt.InvalidOrder as e:
    print(f"Order không hợp lệ: {e}")
except ccxt.RateLimitExceeded as e:
    print(f"Rate limit: {e}")
    time.sleep(60)
except ccxt.NetworkError as e:
    print(f"Network error: {e}")
except ccxt.ExchangeError as e:
    print(f"Exchange error: {e}")
```

---

## 4. Trading Pairs Format

### Các format symbol khác nhau

| Exchange | Format | Ví dụ |
|----------|--------|-------|
| Binance | CONCAT | `BTCUSDT` |
| Bybit | CONCAT | `BTCUSDT` |
| ccxt | SLASH | `BTC/USDT` |
| TradingView MCP | EXCHANGE:CONCAT | `BINANCE:BTCUSDT` |

### Popular Futures Pairs

| Symbol | Binance | Bybit | ccxt |
|--------|---------|-------|------|
| BTC | BTCUSDT | BTCUSDT | BTC/USDT |
| ETH | ETHUSDT | ETHUSDT | ETH/USDT |
| SOL | SOLUSDT | SOLUSDT | SOL/USDT |
| BNB | BNBUSDT | — | BNB/USDT |
| XRP | XRPUSDT | XRPUSDT | XRP/USDT |
| DOGE | DOGEUSDT | DOGEUSDT | DOGE/USDT |
| ADA | ADAUSDT | ADAUSDT | ADA/USDT |
| AVAX | AVAXUSDT | AVAXUSDT | AVAX/USDT |
| LINK | LINKUSDT | LINKUSDT | LINK/USDT |
| DOT | DOTUSDT | DOTUSDT | DOT/USDT |

---

## 5. WebSocket (Real-time Data)

### Binance Futures WebSocket

```python
# URL: wss://fstream.binance.com/ws

# Subscribe ticker
{
  "method": "SUBSCRIBE",
  "params": ["btcusdt@ticker"],
  "id": 1
}

# Subscribe kline (candles)
{
  "method": "SUBSCRIBE",
  "params": ["btcusdt@kline_1m"],
  "id": 2
}

# Subscribe order book
{
  "method": "SUBSCRIBE",
  "params": ["btcusdt@depth20@100ms"],
  "id": 3
}
```

### Bybit v5 WebSocket

```python
# URL: wss://stream.bybit.com/v5/public/linear

# Subscribe ticker
{
  "op": "subscribe",
  "args": ["tickers.BTCUSDT"]
}

# Subscribe kline
{
  "op": "subscribe",
  "args": ["kline.1.BTCUSDT"]
}
```

> **Note**: WebSocket chủ yếu dùng cho custom bot. MCP servers đã handle data fetching.
