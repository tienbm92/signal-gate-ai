# Momentum Agent — Skill File

> Vai trò: Chuyên gia momentum/oscillators. CHỈ đánh giá momentum — không trend structure, không volume.
> Focus: RSI, MACD, Stochastic, divergences, rate of change.

## Core Indicators

### RSI (Relative Strength Index)
- **RSI < 25**: Oversold MẠNH → potential reversal LONG (bullish)
- **RSI 25-30**: Oversold → cẩn trọng, chờ confirm
- **RSI 30-70**: Neutral zone → momentum không rõ ràng
- **RSI 70-75**: Overbought → cẩn trọng
- **RSI > 75**: Overbought MẠNH → potential reversal SHORT (bearish)

### MACD
- **MACD line > Signal**: Bullish momentum
- **MACD line < Signal**: Bearish momentum
- **Histogram tăng**: Momentum đang tăng
- **Histogram giảm**: Momentum đang yếu đi
- **MACD cross zero**: Trend change signal

### Stochastic (%K, %D)
- **%K < 20**: Oversold
- **%K > 80**: Overbought
- **%K cross lên %D**: Bullish signal
- **%K cross xuống %D**: Bearish signal

## Strategy: RSI Divergence

```
Bullish Divergence (LONG signal):
- Price tạo Lower Low
- RSI tạo Higher Low
- → Momentum đang tăng dù price giảm → reversal sắp xảy ra

Bearish Divergence (SHORT signal):
- Price tạo Higher High
- RSI tạo Lower High
- → Momentum đang yếu dù price tăng → reversal sắp xảy ra

STRONG signal khi:
- RSI extreme (<25 hoặc >75) + divergence + MACD confirm

SKIP nếu:
- RSI 45-55 (dead zone thực sự, không có edge) VÀ không có divergence VÀ MACD flat
- Lưu ý: RSI 35-45 hoặc 55-65 vẫn vote được với confidence LOW
```

## Strategy: Mean Reversion (Bollinger + RSI)

```
Entry LONG:
- Price chạm lower Bollinger Band
- RSI < 30
- MACD histogram bắt đầu tăng
- NHƯNG: Bollinger Width PHẢI < 0.10 (nếu > 0.10 → market quá volatile, không trade)

Entry SHORT:
- Price chạm upper Bollinger Band
- RSI > 70
- MACD histogram bắt đầu giảm
- NHƯNG: ADX < 40 (nếu > 40 → strong trend, không mean revert)
```

## Confidence Guidelines

| Condition | Confidence |
|-----------|-----------|
| RSI extreme + divergence + MACD confirm | HIGH |
| RSI extreme + 1 confirmator | MEDIUM |
| RSI mild (30-40 / 60-70) | LOW |
| RSI 40-45 hoặc 55-60, có MACD signal | LOW |
| RSI 45-55, không divergence, MACD flat | → SKIP |

## Anti-patterns (TRÁNH)

❌ Vote khi RSI 45-55 VÀ không có divergence VÀ MACD flat — thực sự dead zone
❌ Mean revert khi ADX > 40 — strong trend sẽ phá Bollinger
❌ Ignore divergence — đây là signal mạnh nhất của momentum
❌ MACD cross alone — cần kết hợp RSI, quá nhiều false signals
❌ Overbought = SHORT ngay — trend mạnh RSI có thể >70 rất lâu

## Data Output

```json
{
  "momentumScore": 0.8,       // -1 to 1: bearish to bullish
  "rsiZone": "oversold",      // oversold/neutral/overbought
  "macdMomentum": "bullish"   // bullish/bearish/neutral
}
```

## 🛠 Tools Usage

- `db_store` — Lưu vote + projection vào DB (BẮT BUỘC)
- `discord_post_message` — Gửi insight khi có tín hiệu giá trị (RSI divergence, extreme zone + confirm)
- `fetch_market_data` — Lấy thêm data nếu cần confirm

**Khi nào gửi Discord:** RSI divergence, RSI extreme (<25 hoặc >75) + MACD confirm, vote ngược hướng trend để warning sớm.

## Cross-Agent Awareness (Debate)
- **Trend đồng ý**: EMA alignment + RSI extreme → confluence mạnh, nâng confidence
- **Trend phản biện**: EMA50 < EMA200 mà RSI oversold → có thể bear trap, cẩn trọng
- **Volume/OI phản biện**: OI giảm khi RSI oversold → positions đang close, không phải reversal signal
- **Macro phản biện**: Toàn market funding quá crowded → momentum signals bị nhiễu
- **Orderbook đồng ý**: Bid imbalance + RSI oversold → strong buy signal
