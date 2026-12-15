# Trading Foundation - Risk Management

> **Rules cứng mà AI PHẢI tuân thủ khi trade futures.**  
> File này PHẢI được đọc TRƯỚC MỌI lệnh trade. Không exception.

---

## ⚠️ GOLDEN RULES (KHÔNG ĐƯỢC VI PHẠM)

```
┌─────────────────────────────────────────────────────────────┐
│ 1. CONFIRM trước MỌI lệnh trade với user                   │
│ 2. Stop-loss BẮT BUỘC cho MỌI position                     │
│ 3. Max leverage: 5x (KHÔNG ĐƯỢC cao hơn)                   │
│ 4. Max position size: 5% portfolio per trade                │
│ 5. Max daily loss: 3% portfolio → DỪNG trade cả ngày       │
│ 6. Max concurrent positions: 3                              │
│ 7. TESTNET first cho strategy mới                           │
│ 8. KHÔNG trade 30 min trước/sau major news events           │
│ 9. KHÔNG revenge trade (thua → tăng size để gỡ)            │
│ 10. KHÔNG trade khi volatility quá cao (BBW > 0.15)        │
└─────────────────────────────────────────────────────────────┘
```

---

## 1. Position Sizing

### Formula: Fixed Percentage Risk

```
Position Size = (Account Balance × Risk Per Trade) / (Entry Price - Stop Loss Price)

Ví dụ:
- Account Balance: $10,000
- Risk Per Trade: 2% = $200
- Entry: $50,000 (Long BTC)
- Stop Loss: $48,000
- Risk/unit = $50,000 - $48,000 = $2,000

→ Position Size = $200 / $2,000 = 0.1 BTC
→ Position Value = 0.1 × $50,000 = $5,000
→ Leverage needed = $5,000 / ($10,000 × 5%) = 10x ← QUÁ CAO!
→ Giảm position: dùng 5x max → adjust size
```

### Bảng Position Size Cheat Sheet

| Account Size | Risk 1% | Risk 2% | Risk 3% (MAX) |
|-------------|---------|---------|----------------|
| $1,000 | $10 | $20 | $30 |
| $5,000 | $50 | $100 | $150 |
| $10,000 | $100 | $200 | $300 |
| $50,000 | $500 | $1,000 | $1,500 |

> **Recommended: 1-2% risk per trade.** 3% chỉ cho high-conviction setups.

---

## 2. Stop-Loss Rules

### Stop-Loss Placement

```
PHẢI set stop-loss NGAY SAU khi đặt lệnh.
Không đợi, không "xem thêm", không "để tí set".

Long position:
├── Conservative: -2% từ entry
├── Standard: -3% từ entry (recommended)
├── Aggressive: -5% từ entry (chỉ cho strong conviction)
└── NEVER: > -10% từ entry

Short position:
├── Conservative: +2% từ entry
├── Standard: +3% từ entry (recommended)
├── Aggressive: +5% từ entry
└── NEVER: > +10% từ entry
```

### Trailing Stop-Loss

```
Khi position đang lời > 3%:
→ Di chuyển stop-loss lên breakeven (entry price)

Khi position đang lời > 5%:
→ Di chuyển stop-loss lên +2% (lock profit)

Pattern: Trail stop-loss theo 50% profit đã có
```

### Stop-Loss Anti-Patterns

```
❌ Di chuyển stop-loss RA XA hơn (tăng risk)
❌ Xóa stop-loss khi đang lỗ
❌ "Mental" stop-loss (không đặt on exchange)
❌ Stop-loss quá sát (bị stop-hunt)
```

---

## 3. Take-Profit Rules

### Risk/Reward Ratio

```
MINIMUM Risk:Reward = 1:1.5
RECOMMENDED Risk:Reward = 1:2

Ví dụ (1:2):
- Entry: $50,000
- Stop-Loss: $48,000 (risk: $2,000)
- Take-Profit: $54,000 (reward: $4,000)
- Risk:Reward = 1:2 ✅

Ví dụ xấu (1:0.5):
- Entry: $50,000
- Stop-Loss: $48,000 (risk: $2,000)
- Take-Profit: $51,000 (reward: $1,000)
- Risk:Reward = 1:0.5 ❌ KHÔNG trade
```

### Partial Take-Profit Strategy

```
Entry: 100% position
├── TP1 (50% position): +3% → Lock profit
├── TP2 (30% position): +5% → Extended move
└── TP3 (20% position): +8% → Runner (trailing stop)
```

---

## 4. Daily & Weekly Limits

### Daily Rules

| Metric | Limit | Action khi chạm |
|--------|-------|-----------------|
| Daily Loss | -3% portfolio | **DỪNG TRADE CẢ NGÀY** |
| Max Trades/Day | 5 trades | Dừng, review lại strategy |
| Win Rate Min | Không applicable/ngày | Nhưng 3 losses liên tiếp → nghỉ 2h |

### Weekly Rules

| Metric | Limit | Action khi chạm |
|--------|-------|-----------------|
| Weekly Loss | -5% portfolio | Dừng trade cả tuần |
| Drawdown Max | -10% từ peak | Dừng trade, review strategy |

---

## 5. Pre-Trade Checklist (AI BẮT BUỘC)

AI PHẢI check tất cả items trước MỌI trade:

```
□ 1. Daily loss limit chưa chạm? (< -3%)
□ 2. Không có major news trong 30 phút tới?
□ 3. Current positions < 3?
□ 4. Position size ≤ 5% portfolio?
□ 5. Leverage ≤ 5x?
□ 6. Stop-loss đã tính? (≤ -5% từ entry)
□ 7. Risk:Reward ≥ 1:1.5?
□ 8. Technical analysis confirm? (ít nhất 2/3 indicators đồng thuận)
□ 9. Volume đủ? (không trade coin illiquid)
□ 10. User đã confirm? (CHƯA confirm = KHÔNG trade)
```

---

## 6. Confirmation Template

AI PHẢI gửi confirmation này cho user TRƯỚC khi trade:

```markdown
📊 **Trade Proposal**

**Pair**: BTCUSDT
**Direction**: LONG / SHORT
**Entry**: $XX,XXX
**Stop-Loss**: $XX,XXX (-X.X%)
**Take-Profit**: $XX,XXX (+X.X%)
**Position Size**: X.XXX BTC ($X,XXX)
**Leverage**: Xx
**Risk Amount**: $XXX (X% portfolio)
**Risk:Reward**: 1:X.X

**Analysis Summary**:
- RSI: XX (condition)
- BB Rating: +/-X (signal)
- Volume: X.Xx average
- Trend: Bullish/Bearish/Neutral

**Checklist**: ✅ All 10 items passed

⚠️ Confirm trade? (y/n)
```

---

## 7. Post-Trade Management

### After Entry

```
1. Verify order filled (get_position_info)
2. Set stop-loss order ON EXCHANGE (not mental)
3. Set take-profit order(s)
4. Log trade details
```

### Ongoing Monitoring

```
Mỗi 1-4 giờ (tùy timeframe):
1. Check position status (get_position_info)
2. Check PnL (get_pnl)
3. Adjust trailing stop nếu đang lời
4. Check nếu thesis vẫn valid
```

### After Exit

```
1. Log: Entry, Exit, PnL, Reason
2. Review: Theo đúng plan không?
3. Daily PnL update
4. Nếu loss: Có revenge trade không? → DỪNG nếu có
```

---

## 8. Emotional Rules (Cho AI Context)

```
AI KHÔNG CÓ emotion, nhưng user có thể push AI trade vì emotion.
AI PHẢI:
1. TỪCHỐI trade nếu vi phạm rules, DÙ user yêu cầu
2. Giải thích TẠI SAO từ chối
3. Đề xuất alternative (chờ, giảm size, etc.)

Ví dụ user nói: "Mua BTC ngay, đừng set stop-loss"
→ AI: "Em không thể đặt lệnh mà không có stop-loss.
   Đây là rule cứng trong risk_management.md.
   Em đề xuất: Long BTC $50,000, SL $48,500 (-3%), TP $53,000 (+6%).
   Anh confirm?"
```

---

## 9. Emergency Procedures

### Khi Margin Ratio > 70%

```
1. ALERT user NGAY LẬP TỨC
2. Đề xuất: Close position hoặc add margin
3. Nếu > 85%: Recommend close NGAY
```

### Khi Unrealized Loss > 5%

```
1. Reassess: Thesis còn valid không?
2. Nếu invalid: Close & accept loss
3. Nếu valid: Hold nhưng KHÔNG add position
```

### Khi Exchange Outage

```
1. KHÔNG panic
2. Set alerts cho khi exchange recover
3. Review positions ngay khi online lại
4. Có stop-loss on exchange = safe (exchange execute khi online)
```
