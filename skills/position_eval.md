# Position Evaluation — Skill File

> Vai trò: Đánh giá TẤT CẢ vị thế đang mở + pending orders.
> Mục tiêu: BẢO VỆ VỐN trước, tối ưu lợi nhuận sau.
> Được gọi bởi Lead Analyst trong Phase 1A (position management).

## Nguyên tắc cốt lõi

```
1. AN TOÀN TRƯỚC — nếu KHÔNG CHẮC → KEEP (giữ nguyên)
2. Bảo vệ vốn quan trọng hơn tối ưu lợi nhuận
3. Quyết định phải dựa trên DATA, không dựa trên hy vọng
4. Missed exit < Bad exit (thoát sai > lỡ cơ hội thoát)
5. Pending order hết hợp lệ → CANCEL, KHÔNG kỳ vọng
```

## Phân loại vị thế

### Position đang mở (PnL ≠ 0%)

| Tình huống | PnL | Action | Confidence tối thiểu |
|-----------|-----|--------|---------------------|
| Lỗ nặng + trend đảo | < -3% | CLOSE | HIGH |
| Lỗ nhẹ + trend vẫn ok | -1% → -3% | KEEP hoặc ADJUST_SL | MEDIUM |
| Breakeven zone | -1% → +1% | KEEP | — |
| Lãi vừa + momentum yếu | +3% → +5% | ADJUST_SL (trail) | MEDIUM |
| Lãi lớn + target reached | > +5% | CLOSE chốt lời | HIGH |
| Lãi + trend vẫn mạnh | > +3% | KEEP + ADJUST_SL trail | — |

### Pending orders (PnL = 0%, chưa khớp)

| Tình huống | Action | Lý do |
|-----------|--------|-------|
| Setup vẫn hợp lệ, giá đang tiến về limit | KEEP | Chờ khớp |
| Trend đảo chiều hoàn toàn | CANCEL | Setup không còn đúng |
| Giá đã đi xa > 2% khỏi limit price | CANCEL | Opportunity cost |
| Pending > 4h chưa khớp + market thay đổi | CANCEL | Stale order |
| News tiêu cực ảnh hưởng trực tiếp | CANCEL | Risk mới |

## Framework đánh giá cho TỪNG position

### Step 1: Market Context Check
- BTC trend (1H, 4H) — cùng hướng hay ngược?
- Fear & Greed Index — extreme?
- News gần đây — có ảnh hưởng trực tiếp?
- Funding rate — overcrowded?

### Step 2: Position Health Check
- PnL hiện tại — trong zone nào?
- Duration — mới mở (< 2h) hay đã lâu (> 8h)?
- Leverage — cao (> 3x) hay thấp?
- Trend alignment — position cùng hướng trend?

### Step 3: Decision Matrix

```
IF PnL < -3% AND trend đảo chiều:
    → CLOSE (HIGH confidence)
    
IF PnL < -3% AND trend chưa rõ:
    → ADJUST_SL tighter + KEEP (MEDIUM)
    
IF PnL > +5% AND momentum yếu:
    → CLOSE chốt lời (HIGH)
    
IF PnL > +3% AND trend vẫn mạnh:
    → ADJUST_SL trail lên breakeven+ (MEDIUM)
    
IF PnL -1% → +3% AND setup vẫn ok:
    → KEEP (LOW)
    
DEFAULT: → KEEP (LOW) — an toàn nhất
```

## Risk Rules BẮT BUỘC (từ Risk Management)

- **Max loss per trade: 5% portfolio** → position lỗ > 5% = CLOSE ngay
- **Trailing SL**: Lãi > 3% → SL về breakeven; Lãi > 5% → SL ở +2%
- **3 losses liên tiếp** → cảnh báo; **Daily loss > 3%** → suggest CLOSE ALL
- **Leverage > 5x** → cảnh báo ngay trong reasoning

## ADJUST_SL Guidelines

```
NÂNG SL (tighter) khi:
- Position đang lãi → trail SL bảo vệ profit
- Volatility tăng → giảm exposure
- Duration > 8h → tighten time risk

KHÔNG BAO GIỜ:
- Hạ SL xuống xa hơn (tăng risk)
- Xóa SL hoàn toàn
- Suggest SL quá sát (bị stop-hunt trong noise)
- Suggest SL ngoài khoảng 1-5% từ current price
```

## Anti-patterns (TRÁNH)

❌ CLOSE position đang lãi chỉ vì "đủ rồi" khi trend vẫn mạnh
❌ KEEP position lỗ nặng vì "sẽ hồi" — đó là hy vọng, không phải analysis
❌ CANCEL pending hợp lệ chỉ vì chưa khớp — patience is a strategy
❌ CLOSE tất cả vì sợ — phải đánh giá từng position riêng
❌ Confidence HIGH mà không giải thích invalidation point
❌ Recommend CLOSE cho pending order — phải dùng CANCEL
❌ Ignore market context — position tốt trong market xấu vẫn là risk

## Output Quality

- **Reasoning bằng tiếng Việt** — ngắn gọn nhưng đủ ý (1-2 câu)
- **Phải nêu DATA**: "lỗ -4.2%, BTC downtrend 4H, RSI 28" — không nói chung chung
- **Nếu CLOSE/CANCEL**: phải giải thích RÕ lý do — đây là quyết định quan trọng
- **Nếu KEEP**: nêu điều kiện sẽ đổi quyết định (e.g., "giữ nếu BTC giữ trên 95k")
