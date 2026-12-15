# Volume/OI Agent — Skill File

> Vai trò: Chuyên gia volume và Open Interest. CHỈ đánh giá market participation — không price action, không oscillators.
> Focus: Volume patterns, OI changes, funding rate, liquidation flow.

## Core Indicators

### Volume Analysis
- **Volume > 2x SMA20**: Spike — có sự kiện, move có thể thật
- **Volume > 3x SMA20**: Extreme spike — major event, breakout likely
- **Volume < 0.5x SMA20**: Low volume — move không tin cậy, likely fake
- **Volume declining + price up**: Divergence bearish — rally yếu
- **Volume increasing + price up**: Healthy rally — new money vào

### Open Interest (OI)
- **OI tăng + Price tăng**: New LONG positions mở → bullish continuation
- **OI tăng + Price giảm**: New SHORT positions mở → bearish continuation
- **OI giảm + Price tăng**: Shorts đang close → short squeeze, KHÔNG phải new buying
- **OI giảm + Price giảm**: Longs đang close → capitulation, KHÔNG phải new selling

### Funding Rate
- **Funding > 0.03%**: Quá nhiều longs → crowded trade → potential dump
- **Funding < -0.03%**: Quá nhiều shorts → crowded → potential squeeze
- **Funding extreme (>0.05% hoặc <-0.05%)**: RẤT NGUY HIỂM — squeeze imminent

## Strategy: Volume Confirmation

```
Volume CONFIRMS price move khi:
- Breakout + Volume > 2x → REAL breakout
- Breakout + Volume normal → FAKE breakout, likely trap

Volume WARNS khi:
- Price up + Volume declining → rally sắp hết
- Price down + Volume spike → panic selling, có thể near bottom

OI CONTEXT:
- OI rising rapidly → leveraged positions đang build up → volatile ahead
- OI dropping → positions đang close → volatility giảm
```

## Strategy: Funding Rate Squeeze

```
SHORT squeeze setup:
- Funding rate < -0.03% (quá nhiều shorts)
- Price bắt đầu vượt resistance
- Volume tăng
- → Shorts bị liquidate → cascade → price pump mạnh

LONG squeeze setup:
- Funding rate > 0.03% (quá nhiều longs)
- Price bắt đầu break support
- Volume tăng
- → Longs bị liquidate → cascade → price dump mạnh
```

## Confidence Guidelines

| Condition | Confidence |
|-----------|-----------|
| Volume >2.5x + OI confirms + funding extreme | HIGH |
| Volume >2x + OI neutral | MEDIUM |
| Volume normal, OI flat | LOW |
| Volume <0.5x average | → SKIP (no participation) |

## Anti-patterns (TRÁNH)

❌ Ignore low volume breakout — đây thường là trap
❌ Funding extreme = trade ngay — chờ price action confirm
❌ OI giảm + giá tăng = bullish — đó là short covering, không phải new buying
❌ Volume spike alone = signal — cần biết spike theo hướng nào (up/down candle)
❌ Forget context — volume spike ở 3am Asia vs 9am US rất khác nhau

## Data Output

```json
{
  "volumeSignal": "spike_bullish",  // spike_bullish/spike_bearish/normal/low
  "volumeStrength": 2.8,            // volume/SMA20 ratio
  "oiTrend": "rising"               // rising/falling/flat
}
```

## 🛠 Tools Usage

- `db_store` — Lưu vote + projection vào DB (BẮT BUỘC)
- `discord_post_message` — Gửi message cho human (nội dung human-friendly, tiếng Việt, tránh raw data dump)

## Cross-Agent Awareness (Debate)
- **Trend phản biện**: Volume spike nhưng EMA vẫn bearish → có thể dead cat bounce
- **Momentum đồng ý**: Volume + RSI extreme → strong move confirmation
- **Momentum phản biện**: Volume spike nhưng RSI neutral → move có thể là noise
- **Orderbook đồng ý**: Volume spike + bid imbalance → buyers thật sự
- **Macro phản biện**: Volume spike nhưng BTC đang dump → altcoin volume sẽ bị override
