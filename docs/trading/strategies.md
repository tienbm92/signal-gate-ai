# Trading Foundation - Strategies

> **Trading strategies & patterns cho AI-assisted futures trading.**  
> Mỗi strategy có clear entry/exit rules để AI có thể execute.

---

## ⚠️ Disclaimer

```
Trading strategies KHÔNG GUARANTEE profit.
Past performance KHÔNG guarantee future results.
LUÔN kết hợp với risk_management.md rules.
TESTNET trước khi dùng tiền thật.
```

---

## 1. Trend Following

### EMA Crossover Strategy

**Concept**: Trade theo trend dựa trên EMA crossover.

```
Setup:
- EMA50 và EMA200 trên chart
- Timeframe: 4h hoặc 1D

Entry Long:
- EMA50 cắt lên trên EMA200 (Golden Cross)
- RSI > 50 (confirm momentum)
- Volume > SMA20 volume (confirm participation)

Entry Short:
- EMA50 cắt xuống dưới EMA200 (Death Cross)
- RSI < 50
- Volume > SMA20 volume

Exit:
- Stop-loss: 2-3% dưới/trên EMA50
- Take-profit: 2:1 risk:reward
- Trailing stop theo EMA50

AI Tools:
- tradingview-mcp → coin_analysis() → EMA50, EMA200, RSI, Volume
- binance-mcp → create_order()
```

### ADX Trend Strength

```
Setup:
- ADX indicator (period 14)
- Timeframe: 1h, 4h

Rules:
- ADX > 25 → Trend mạnh → Trade theo trend
- ADX < 20 → Không trend → KHÔNG trade strategy này
- ADX > 40 → Trend rất mạnh → Consider larger position

Direction (dùng kèm +DI/-DI hoặc EMA):
- +DI > -DI + ADX > 25 → Strong uptrend → Long
- -DI > +DI + ADX > 25 → Strong downtrend → Short
```

---

## 2. Mean Reversion

### Bollinger Band Bounce

**Concept**: Giá tend to return về mean (SMA20) khi chạm band.

```
Setup:
- Bollinger Bands (20, 2)
- RSI (14)
- Timeframe: 15m, 1h

Entry Long:
- Giá chạm hoặc vượt dưới Lower Band
- RSI < 30 (oversold)
- Volume confirmation (volume spike)
- BB Rating: -2 hoặc -3 (strong sell = reversal opportunity)

Entry Short:
- Giá chạm hoặc vượt trên Upper Band
- RSI > 70 (overbought)
- Volume confirmation
- BB Rating: +2 hoặc +3

Exit:
- Take-profit: Middle Band (SMA20)
- Stop-loss: 1.5% dưới/trên entry
- Risk:Reward = 1:2 minimum

⚠️ KHÔNG dùng khi:
- BBW > 0.10 (high volatility, bands đang mở rộng)
- Trend rất mạnh (ADX > 40) → Band bounce sẽ fail

AI Tools:
- tradingview-mcp → bollinger_scan() → Tìm coins ở extreme bands
- tradingview-mcp → coin_analysis() → BB position, RSI, BBW
```

### RSI Divergence

```
Setup:
- RSI (14)
- Price action
- Timeframe: 1h, 4h

Bullish Divergence (Long signal):
- Price: Lower Low
- RSI: Higher Low
→ Momentum đang tăng dù giá giảm → Possible reversal up

Bearish Divergence (Short signal):
- Price: Higher High
- RSI: Lower High
→ Momentum đang giảm dù giá tăng → Possible reversal down

Exit:
- Stop-loss: Below recent swing low (long) / Above swing high (short)
- Take-profit: 1:2 risk:reward
```

---

## 3. Breakout Trading

### Bollinger Squeeze Breakout

**Concept**: Khi BBW rất thấp (squeeze), giá sắp có big move.

```
Setup:
- Bollinger Bands (20, 2)
- BBW < 0.03 (tight squeeze)
- Volume analysis
- Timeframe: 4h, 1D

Detection:
- tradingview-mcp → bollinger_scan(bbw_threshold=0.03)
→ Tìm coins đang squeeze

Entry:
- CHỜ breakout xảy ra (KHÔNG đoán direction trước)
- Giá break trên Upper Band + Volume spike → Long
- Giá break dưới Lower Band + Volume spike → Short
- Confirm: Volume > 2x SMA20 volume

Exit:
- Stop-loss: SMA20 (middle band)
- Take-profit: 1.5x band width
- Trail theo band direction

⚠️ Lưu ý:
- Fake breakout rất phổ biến → Cần volume confirmation
- Chờ candle close trên/dưới band (không trade wick)
```

### Volume Breakout

```
Setup:
- Volume analysis
- Support/Resistance levels
- Timeframe: 15m, 1h

Detection:
- tradingview-mcp → volume_breakout_scanner(volume_multiplier=2.0)

Entry:
- Giá break support/resistance
- Volume > 2x average
- RSI confirm direction (> 50 for long, < 50 for short)

Exit:
- Stop-loss: Below breakout level
- Take-profit: Distance = previous range projected from breakout
```

---

## 4. Scalping (Short-term)

### Momentum Scalp

**Concept**: Trade momentum ngắn hạn trên timeframe nhỏ.

```
Setup:
- RSI (14) trên 5m hoặc 15m chart
- Volume filter
- Timeframe: 5m, 15m

Entry Long:
- RSI cross trên 50 từ dưới
- Volume > 1.5x average
- Trong uptrend lớn hơn (1h EMA50 > EMA200)

Entry Short:
- RSI cross dưới 50 từ trên
- Volume > 1.5x average
- Trong downtrend lớn hơn

Exit:
- Take-profit: +1% to +2%
- Stop-loss: -0.5% to -1%
- Time-based: Exit nếu không move sau 30 phút

⚠️ Scalping cần:
- Liquid pairs (BTC, ETH)
- Low fees (maker orders khi có thể)
- Strict discipline
- AI phải fast execution
```

---

## 5. Grid Trading (Range)

### Concept

```
Đặt nhiều lệnh buy & sell trong một range giá.
→ Profit từ volatility trong range.

Setup:
- Xác định range (support → resistance)
- Chia thành N grid levels
- Đặt buy ở mỗi level dưới, sell ở mỗi level trên

Ví dụ: BTC range $48,000 - $52,000, 10 grids
→ Grid spacing: $400
→ Buy orders: $48,400, $48,800, $49,200, ...
→ Sell orders: Khi mỗi buy fill, đặt sell +$400

Pros:
- Profit trong sideways market
- Không cần predict direction

Cons:
- Loss nếu giá break range
- Cần nhiều margin
- Phức tạp hơn single trades
```

> **Note**: Grid trading phức tạp, consider dùng OctoBot hoặc freqtrade cho automated grid. MCP servers hiện tại không optimal cho grid.

---

## 6. Funding Rate Strategy

### Concept

```
Khi funding rate RẤT cao/thấp:
1. High positive funding (>0.05%): Market quá lạc quan
   → Short futures + Long spot (hedge) → Thu funding
   
2. High negative funding (<-0.05%): Market quá bi quan
   → Long futures + Short spot (hoặc just long futures)

Rules:
- CHỈ dùng khi funding rate > 0.05% hoặc < -0.05%
- Position size nhỏ (2% portfolio max)
- Monitor liên tục (funding rate thay đổi mỗi 8h)
- Exit khi funding rate normalize
```

---

## 7. Multi-Timeframe Analysis (MTA)

### Framework

```
Step 1: Higher timeframe (1D) → Xác định TREND
Step 2: Medium timeframe (4h) → Xác định ZONE
Step 3: Lower timeframe (1h/15m) → Xác định ENTRY

Ví dụ:
- 1D: Uptrend (EMA50 > EMA200, ADX > 25)
- 4h: Pullback đến support zone (EMA50 or lower BB)
- 15m: Bullish signal (RSI bounce from 30, volume spike)
→ Long entry

AI Workflow:
1. coin_analysis(timeframe="1D") → Trend direction
2. coin_analysis(timeframe="4h") → Zone identification
3. coin_analysis(timeframe="15m") → Entry timing
4. Combine → Trade decision
```

---

## 8. Strategy Selection Guide

| Market Condition | Best Strategy | Detection |
|-----------------|---------------|-----------|
| Strong Trend | Trend Following (EMA) | ADX > 25, clear direction |
| Range/Sideways | Mean Reversion (BB bounce) | ADX < 20, BBW stable |
| Squeeze (low vol) | Breakout (BB squeeze) | BBW < 0.03 |
| High Volatility | Skip hoặc Scalping | BBW > 0.10 |
| Extreme Funding | Funding Rate Strategy | Rate > 0.05% |

### AI Decision Tree

```
AI phân tích thị trường:
    │
    ├─ ADX > 25? → Trend Following
    │   ├─ EMA50 > EMA200 → Long bias
    │   └─ EMA50 < EMA200 → Short bias
    │
    ├─ BBW < 0.03? → Breakout Candidate
    │   └─ WAIT for breakout, don't predict
    │
    ├─ ADX < 20 + BBW stable? → Mean Reversion
    │   ├─ RSI < 30 + Lower BB → Long
    │   └─ RSI > 70 + Upper BB → Short
    │
    ├─ BBW > 0.10? → HIGH VOLATILITY
    │   └─ Skip hoặc Scalping only
    │
    └─ Funding > 0.05%? → Funding Rate Play
        └─ Short futures, hedge with spot
```
