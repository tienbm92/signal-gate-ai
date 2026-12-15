# DCA Strategy Implementation — 2026-03-30

## Overview
Implemented **Hybrid DCA Strategy** cho Signal Gate AI để kéo entry price xuống khi lệnh lỗ sâu, tăng khả năng win khi giá hồi.

## Architecture

### 1. DcaSpecialist Agent (`backend/src/agents/dcaSpecialist.ts`)

**Responsibilities:**
- Phân tích có nên DCA (mua thêm) khi PnL < -5%
- Tính toán DCA tier (1/2/3) dựa vào recovery score
- Đề xuất position size, exit target cho phần DCA
- Recommend action cho phần gốc (HOLD/SL breakeven/Close 50%)

**Hard Rules (Auto-reject, không gọi AI):**
```typescript
- funding_rate < -0.05% → Panic selling
- btc_24h_change < -5% → Market dump
- symbol_24h_change < -8% → Coin-specific bad news
- volume_24h_ratio < 0.3 → Illiquid
- dca_count >= 2 → Max tiers reached
- fear_greed < 20 → Extreme fear
```

**Recovery Score Calculation (0-100):**
| Factor | Max Points | Criteria |
|--------|------------|----------|
| Trend alignment | 20 | BTC 4H BULLISH → +20 |
| RSI oversold | 15 | RSI < 30 → +15 |
| Support proximity | 25 | < 1% từ support → +25 |
| Volume health | 15 | > 1.2x avg → +15 |
| Funding sentiment | 10 | > 0 → +10 |
| Historical DCA perf | 15 | Success rate > 60% → +15 |

**Decision Thresholds:**
| Score | Decision | DCA Size |
|-------|----------|----------|
| >= 85 | DCA_TIER_3 | 10% |
| 75-84 | DCA_TIER_2 | 15-20% |
| 65-74 | DCA_TIER_1 | 25-30% |
| < 65 | NO_DCA | 0% |

**Exit Strategy cho phần DCA:**
- Tier 1: Cut @ -2% từ entry DCA
- Tier 2: Cut @ -1% từ entry DCA
- Tier 3: Cut @ breakeven (0%)

### 2. PositionWorker Integration

**New Properties:**
```typescript
private dcaSpecialist: DcaSpecialist | null = null;
private dcaState = new Map<string, {
  tiers: Array<{ decision: string; size: number; entryPrice: number; exitTarget: number }>;
  totalDcaSize: number;
  originalPositionAction: string;
  lastDcaAt: number;
}>();
```

**New Methods:**
- `checkDcaOpportunity()` — Check và execute DCA
- `notifyDcaExecuted()` — Discord notification

**Flow Integration:**
```
runRecoveryMode()
    ↓
Check emergency cut
    ↓
Check max hold time
    ↓
Check dynamic exit levels
    ↓
checkDcaOpportunity() ← Only if recovery_probability = HIGH
    ↓
DCA or Continue holding
```

### 3. Model Configuration (`config/models.yaml`)

**New Profile:**
```yaml
dca_specialist:
  description: "DCA decision — mua thêm để kéo entry, tính toán tier & exit strategy"
  model: "bailian/glm-5"
  provider: "kilo_acp"
```

**Model Change:**
```yaml
# Đổi từ qwen3-max-2026-01-23 → qwen3.5-plus để tránh timeout
lead_analyst:
  model: "bailian/qwen3.5-plus"  # was: bailian/qwen3-max-2026-01-23
```

## Usage Example

```
Position: BTC/USDT LONG
Entry: $67,500
Current: $64,200
PnL: -4.8%

RecoverySpecialist → HIGH recovery probability
    ↓
DcaSpecialist.analyze()
    ↓
Recovery Score: 78/100
  - BTC 4H BULLISH: +20
  - RSI 4H: 38 (oversold): +10
  - Support distance: 1.2%: +20
  - Volume: 1.1x avg: +10
  - Funding: +0.01%: +10
  - DCA history: 55%: +8
    ↓
Decision: DCA_TIER_1 (25-30% size)
Target Entry: $65,500
DCA Exit Target: $66,800
Original Position: HOLD_UNTIL_TP
```

## Files Modified

| File | Changes |
|------|---------|
| `backend/src/agents/dcaSpecialist.ts` | CREATED — New agent class |
| `backend/src/workers/positionWorker.ts` | Added DCA integration |
| `config/models.yaml` | Added dca_specialist profile, updated lead_analyst model |
| `.claude/completed-tasks.md` | Documented stale tasks |

## Testing Checklist

- [ ] Backend build: `cd backend && npm run build`
- [ ] Test DCA hard rules (should reject in panic scenarios)
- [ ] Test DCA with HIGH recovery probability
- [ ] Verify Discord notifications
- [ ] Monitor DCA state persistence
- [ ] Test partial close logic (when Binance API supports)

## Next Steps

1. **Test với paper trading** trước khi deploy production
2. **Add learning context** — Calculate actual DCA success rate từ trade history
3. **Partial close support** — Khi Binance API cho phép close partial position
4. **Dynamic RSI/funding** — Fetch real-time data thay vì default values
5. **Backtest** — Test strategy với historical data

---

**Warning:** ⚠️ Mỗi lần DCA là tăng rủi ro x2. Chỉ sử dụng khi recovery_probability = HIGH và confidence > 70%.
