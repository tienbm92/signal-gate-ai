# Trading Foundation - Futures Basics

> **Kiến thức nền tảng về futures trading mà AI cần nắm trước khi trade.**  
> Covers: Perpetual contracts, margin, leverage, liquidation, funding rate.

---

## 1. Futures là gì?

### Spot vs Futures

| | Spot | Futures |
|---|------|---------|
| **Mua bán** | Mua/bán coin thật | Mua/bán hợp đồng (contract) |
| **Sở hữu** | Sở hữu coin | Không sở hữu coin |
| **Leverage** | Không (1x) | Có (1x - 125x) |
| **Short** | Không thể | Có thể |
| **Rủi ro** | Mất tối đa 100% vốn | Mất > 100% vốn (liquidation) |
| **Phí** | Trading fee | Trading fee + Funding rate |

### Perpetual Contract (Hợp đồng vĩnh viễn)

- Không có ngày hết hạn (khác với traditional futures)
- Giá track theo spot price nhờ **funding rate**
- Phổ biến nhất trên crypto exchanges (BTCUSDT, ETHUSDT)
- Có thể giữ vô hạn (nhưng trả funding fee mỗi 8h)

---

## 2. Margin Types

### Cross Margin vs Isolated Margin

| | Cross Margin | Isolated Margin |
|---|-------------|-----------------|
| **Collateral** | Toàn bộ balance | Chỉ margin assigned |
| **Liquidation** | Khi toàn bộ balance hết | Khi margin position hết |
| **Rủi ro** | Ảnh hưởng toàn bộ account | Chỉ ảnh hưởng 1 position |
| **Khi nào dùng** | Hedging, nhiều positions | Single trades, giới hạn risk |

> **⚠️ AI PHẢI dùng Isolated Margin** để giới hạn rủi ro mỗi trade.

### Margin Calculation

```
Initial Margin = Position Size / Leverage
Maintenance Margin = Position Size × Maintenance Rate

Ví dụ: Long BTCUSDT, Size = $10,000, Leverage = 5x
→ Initial Margin = $10,000 / 5 = $2,000
→ Maintenance Margin ≈ $10,000 × 0.4% = $40
```

---

## 3. Leverage

### Leverage hoạt động thế nào?

```
Leverage 5x = Mỗi 1% BTC tăng → PnL tăng 5%
             = Mỗi 1% BTC giảm → PnL giảm 5%

$1,000 vốn × 5x leverage = $5,000 position
BTC tăng 10% → Lời $500 (50% vốn)
BTC giảm 10% → Lỗ $500 (50% vốn)
BTC giảm 20% → Lỗ $1,000 = LIQUIDATED (mất hết vốn)
```

### Bảng Leverage & Liquidation Distance

| Leverage | Liquidation Distance (ước tính) | Risk Level |
|----------|--------------------------------|------------|
| 1x | Không bị liquidate | Thấp |
| 2x | -50% | Thấp |
| 3x | -33% | Trung bình |
| 5x | -20% | Trung bình-Cao |
| 10x | -10% | Cao |
| 20x | -5% | Rất cao |
| 50x | -2% | Cực kỳ cao |
| 125x | -0.8% | **KHÔNG BAO GIỜ dùng** |

> **⚠️ Rule cứng: AI KHÔNG ĐƯỢC dùng leverage > 5x**

---

## 4. Order Types

### Market Order

```
Mua/bán NGAY LẬP TỨC ở giá thị trường.
+ Ưu: Chắc chắn fill
- Nhược: Slippage (giá thực tế có thể khác giá nhìn thấy)

Dùng khi: Cần vào/ra nhanh, thị trường liquid
```

### Limit Order

```
Đặt lệnh ở giá CỤ THỂ, chờ fill.
+ Ưu: Kiểm soát giá entry, lower fee (maker)
- Nhược: Có thể không fill

Dùng khi: Không gấp, muốn giá tốt hơn
```

### Stop-Loss Order

```
Tự động bán khi giá chạm mức X (cut loss).
PHẢI có cho MỌI position.

Long: Stop-loss < Entry price
Short: Stop-loss > Entry price
```

### Take-Profit Order

```
Tự động bán khi giá chạm mức X (chốt lời).
Recommended nhưng không bắt buộc.

Long: Take-profit > Entry price
Short: Take-profit < Entry price
```

### Stop-Limit Order

```
Kết hợp Stop + Limit: Khi giá chạm stop price → đặt limit order.
+ Ưu: Kiểm soát giá exit
- Nhược: Có thể không fill nếu giá dump nhanh

Dùng khi: Muốn cut loss nhưng không chấp nhận slippage
```

---

## 5. Funding Rate

### Funding Rate là gì?

- Phí trả mỗi **8 giờ** (00:00, 08:00, 16:00 UTC) cho perpetual contracts
- Mục đích: Giữ giá futures sát spot
- **Positive rate**: Long trả Short (market bullish)
- **Negative rate**: Short trả Long (market bearish)

### Funding Rate Impact

```
Funding Fee = Position Size × Funding Rate

Ví dụ: Long $10,000 BTCUSDT, Funding Rate = 0.01%
→ Mỗi 8h trả: $10,000 × 0.01% = $1
→ Mỗi ngày trả: $3
→ Mỗi tháng trả: ~$90

Funding Rate cao (>0.05%) → Cân nhắc không long
Funding Rate âm → Long được trả phí (lợi thế)
```

### Strategy: Funding Rate Arbitrage

```
Khi funding rate RẤT CAO (>0.1%):
1. Short futures (nhận funding)
2. Long spot (hedge position)
→ Thu funding fee mà không chịu directional risk
⚠️ Advanced strategy, cần monitor liên tục
```

---

## 6. Liquidation

### Khi nào bị liquidate?

```
Khi Margin Ratio ≥ 100% (margin balance ≤ maintenance margin)
→ Exchange tự động đóng position
→ Mất toàn bộ margin (hoặc toàn bộ balance nếu cross margin)
```

### Cách tránh Liquidation

1. **Dùng leverage thấp** (≤ 5x)
2. **Dùng Isolated Margin** (giới hạn loss)
3. **Set Stop-Loss** TRƯỚC khi vào lệnh
4. **Không dùng hết margin** (giữ buffer ≥ 50%)
5. **Monitor Margin Ratio** liên tục

### Liquidation Price Estimation

```
Long position:
Liquidation Price ≈ Entry Price × (1 - 1/Leverage + Maintenance Rate)

Short position:
Liquidation Price ≈ Entry Price × (1 + 1/Leverage - Maintenance Rate)

Ví dụ: Long BTC @ $50,000, Leverage 5x
→ Liquidation ≈ $50,000 × (1 - 1/5 + 0.004)
→ Liquidation ≈ $50,000 × 0.804
→ Liquidation ≈ $40,200
→ Stop-loss PHẢI trên $40,200 (recommend $42,500 = -15%)
```

---

## 7. Key Metrics Cho AI

### Trước khi vào lệnh, AI PHẢI biết:

| Metric | Cách lấy | Vai trò |
|--------|----------|---------|
| Current Price | `get_ticker_price(symbol)` | Entry point reference |
| 24h Change | `get_ticker(symbol)` | Trend context |
| Order Book | `get_order_book(symbol)` | Liquidity check |
| Funding Rate | API call | Cost of holding |
| Open Interest | API call | Market participation |
| RSI | tradingview-mcp | Overbought/oversold |
| Bollinger Bands | tradingview-mcp | Volatility & position |
| Volume | tradingview-mcp | Confirmation strength |

### Sau khi vào lệnh, AI PHẢI monitor:

| Metric | Cách lấy | Action |
|--------|----------|--------|
| Position Info | `get_position_info()` | Check entry, size, unrealized PnL |
| Margin Ratio | `get_position_info()` | Alert nếu > 60% |
| PnL | `get_pnl()` | Track performance |
| Liquidation Price | `get_position_info()` | Ensure stop-loss < liq price |
