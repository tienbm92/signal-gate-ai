# 🚀 Pyramiding Implementation Plan

> **Version**: 1.0  
> **Date**: 2026-04-07  
> **Branch**: Current (feature/refactor_code-)  
> **Approach**: Hybrid (Code → Test Isolated → Deploy từng phase)

---

## 📋 OVERVIEW

| Attribute | Value |
|-----------|-------|
| **Purpose** | Thêm vị thế khi lệnh đang dương (maximize profit) |
| **Priority** | P1 — Offensive (sau khi Defensive ổn định) |
| **Timeline** | 8-10h total + 2 weeks testing |
| **Risk Level** | Medium (cần hard rules chặt chẽ) |
| **Deploy Mode** | Rolling deploy (Phase 1 → Monitor → Phase 2) |

---

## 🎯 OBJECTIVES

### Phase 1: Pyramiding Executor (4h)
- Add position khi PnL > +3% và trend còn đúng
- Max 2 adds per position
- Size giảm dần: 100% → 50% → 25%
- Move SL lên sau mỗi add

### Phase 2: AI Specialist (3h)
- dcaSpecialist.ts hiện đã có (research từ codebase)
- Integration với pyramiding executor
- Confidence threshold >70%

### Phase 3: DB Migration + Testing (3h)
- Add columns: `dca_count`, `dca_entries`, `total_exposure`
- Hard rules validation
- Unit test + integration test

---

## 📊 CONFIG PARAMETERS

```typescript
// backend/src/config/pyramidingConfig.ts
export const PYRAMIDING_CONFIG = {
  enabled: false,         // Default OFF, enable sau 2 weeks testing
  activationThreshold: 3.0,  // PnL > +3% mới xét add
  maxAdds: 2,             // Max 2 adds per position
  sizeReduction: 0.5,     // Mỗi add giảm 50% size
  minTrendConfidence: 0.7, // AI confidence >70%
  cooldownMs: 300000,     // 5 phút giữa mỗi add
  hardRules: {
    maxLeverage: 10,      // Hard cap leverage
    maxExposurePct: 50,   // Max 50% account equity per trade cluster
    fundingRateMin: -0.05, // Reject nếu funding < -5%
    btcCorrelationCheck: true, // Check BTC trend
    volumeLiquidityCheck: true, // Check 24h volume
  },
};
```

---

## 🛡️ HARD RULES (BẮT BUỘC)

### 1. Funding Rate Panic
```typescript
if (fundingRate < -0.05) {
  reject('Funding rate quá âm - market sentiment chống lại vị thế');
}
```

### 2. BTC Correlation Check
```typescript
if (btcChange24h < -5.0) {
  reject('BTC drop >5% - market-wide sell pressure');
}
```

### 3. Volume Liquidity Check
```typescript
if (volume24h < 0.3 * avgVolume7d) {
  reject('Volume quá thấp - risk không thoát được lệnh');
}
```

### 4. Max DCA Adds
```typescript
if (dca_count >= 2) {
  reject('Đã đạt max 2 adds');
}
```

### 5. PnL Zone Enforcement
```typescript
if (pnlPct < 3.0) {
  reject('PnL chưa đạt threshold +3%');
}
```

### 6. Key Level Proximity
```typescript
if (distanceToKeyLevel > 5.0) {
  reject('Giá quá xa key level - risk reversal cao');
}
```

### 7. Fear & Greed Filter
```typescript
if (fearGreedIndex < 20) {
  reject('Extreme fear - market panic');
}
```

### 8. Leverage Cap
```typescript
if (effectiveLeverage > 10) {
  reject('Leverage quá cao - risk liquidation');
}
```

---

## 🗺️ IMPLEMENTATION STEPS

### Step 1: Setup (0.5h)
- [ ] Backup DB hiện tại
- [ ] Verify current branch
- [ ] Create pyramidingConfig.ts

### Step 2: Phase 1 — Pyramiding Executor (4h)
- [ ] Create `pyramidingExecutor.ts` trong `src/execution/`
- [ ] Implement `checkAndAddPosition()` method
- [ ] Integrate vào PositionWorker loop
- [ ] Size calculation: originalSize * (0.5 ^ addCount)
- [ ] SL update sau mỗi add: move to entry của add mới
- [ ] **Deploy & Monitor 30 phút**

### Step 3: Phase 2 — AI Specialist (3h)
- [ ] Reuse `dcaSpecialist.ts` hiện có
- [ ] Update prompt cho pyramiding context (PnL dương vs âm)
- [ ] Confidence threshold validation (>70%)
- [ ] Recovery score calculation
- [ ] Integration test với executor

### Step 4: Phase 3 — DB Migration (3h)
- [ ] Add columns: `dca_count`, `dca_entries`, `total_exposure`
- [ ] Migration file: `003-pyramiding.sql`
- [ ] Update `OpenPosition` interface
- [ ] Unit test hard rules
- [ ] **Deploy & Monitor overnight**

### Step 5: Phase 4 — Integration Testing (2h)
- [ ] Mock position data → verify add logic
- [ ] Test với historical data
- [ ] Verify hard rules trigger correctly
- [ ] Test rate limiting (5 phút cooldown)
- [ ] Documentation update

---

## 📊 DATABASE MIGRATION

```sql
-- =============================================
-- Pyramiding Migration — DCA Tracking
-- Date: 2026-04-07
-- =============================================

-- Add dca_count column to track number of adds
ALTER TABLE trades ADD COLUMN dca_count INTEGER DEFAULT 0;
ALTER TABLE open_positions ADD COLUMN dca_count INTEGER DEFAULT 0;

-- Add dca_entries JSON array để track entry prices của mỗi add
ALTER TABLE trades ADD COLUMN dca_entries TEXT;  -- JSON: [{"price": 65000, "size": 0.5, "added_at": "..."}]
ALTER TABLE open_positions ADD COLUMN dca_entries TEXT;

-- Add total_exposure để track total USDT exposure (original + all adds)
ALTER TABLE trades ADD COLUMN total_exposure REAL;
ALTER TABLE open_positions ADD COLUMN total_exposure REAL;

-- Add pyramiding_active flag
ALTER TABLE trades ADD COLUMN pyramiding_active BOOLEAN DEFAULT FALSE;
ALTER TABLE open_positions ADD COLUMN pyramiding_active BOOLEAN DEFAULT FALSE;

-- Index cho fast lookup
CREATE INDEX IF NOT EXISTS idx_trades_pyramiding_active
ON trades(pyramiding_active, status, pnl_pct);

CREATE INDEX IF NOT EXISTS idx_open_positions_pyramiding_active
ON open_positions(pyramiding_active, unrealized_pnl_pct);
```

---

## 🧪 TESTING CHECKLIST

### Pre-Deploy Tests
- [ ] Unit test: PnL threshold trigger (+3%)
- [ ] Unit test: Max adds enforcement (2 adds)
- [ ] Unit test: Size calculation (100% → 50% → 25%)
- [ ] Unit test: All 8 hard rules
- [ ] Integration test: Mock position → verify add order on Binance
- [ ] Integration test: SL update sau add

### Post-Deploy Tests
- [ ] Verify Phase 1: Pyramiding executor chạy đúng interval
- [ ] Verify hard rules trigger correctly
- [ ] Verify DB columns updated
- [ ] Monitor 30 phút: No errors, no duplicate adds
- [ ] Discord alert received (nếu enable)

---

## 🚨 ROLLBACK PLAN

```bash
# 1. Stop backend
./scripts/stop.sh

# 2. Disable pyramiding trong config
# Update protectiveConfig.ts: pyramiding.enabled = false

# 3. Revert last commit
git revert HEAD

# 4. Restore DB backup (nếu cần)
cp data/backups/signal-gate-before-pyramiding.db data/signal-gate.db

# 5. Restart
./scripts/start.sh

# 6. Verify
curl http://localhost:3101/health
```

---

## 👥 TEAM ASSIGNMENTS

| Task | Agent | Estimated Time |
|------|-------|----------------|
| Config setup | @NodeDeveloper | 0.5h |
| Phase 1: Pyramiding Executor | @NodeDeveloper | 4h |
| Phase 2: AI Specialist | @BackendAI | 3h |
| Phase 3: DB Migration | @NodeDeveloper | 2h |
| Phase 4: Integration Testing | @BackendQA | 2h |
| Deploy & Monitor | @BackendDevOps | 2h |

---

## 📝 PROGRESS TRACKING

| Phase | Status | Start | End | Notes |
|-------|--------|-------|-----|-------|
| Setup | ⏳ Pending | - | - | - |
| Phase 1 | ⏳ Pending | - | - | Pyramiding Executor |
| Phase 2 | ⏳ Pending | - | - | AI Specialist |
| Phase 3 | ⏳ Pending | - | - | DB Migration |
| Phase 4 | ⏳ Pending | - | - | Integration Testing |

---

## 🔗 REFERENCES

### Internal Files
- `backend/src/agents/dcaSpecialist.ts` — AI decision engine (existing)
- `backend/src/execution/slGuardian.ts` — Trailing stop reference
- `backend/src/config/protectiveConfig.ts` — Config pattern
- `backend/plans/protective-sl-implementation.md` — Defensive implementation

### External Research
- [Investopedia: Pyramiding](https://www.investopedia.com/terms/p/pyramiding.asp)
- [TradingView: Pyramiding Strategy Guide](https://www.tradingview.com/ideas/pyramiding/)
- GitHub: freqtrade/freqtrade (open-source trading bot)
- GitHub: ccxt/ccxt (exchange API integration)

---

## 📌 INTEGRATION VỚI TRAILING STOP

### Priority Order

```
1. Breakeven SL (PnL > +2%)
   ↓
2. Trailing Stop (PnL > +4%)
   ↓
3. Pyramiding (PnL > +3% + trend check)
```

### Rationale
- **Defensive first**: Protect capital và profit trước
- **Offensive second**: Add position khi profit đã được lock
- **Risk mitigation**: Trailing stop bảo vệ cả original + add positions

---

## 📌 POST-IMPLEMENTATION

- [ ] Update CLAUDE.md với config parameters
- [ ] Add to memory: pyramiding implemented
- [ ] Commit với message rõ ràng
- [ ] Discord notification to #signal channel
- [ ] 2 weeks monitoring trước khi enable production

---

## 🎯 DEPLOYMENT TIMELINE

```
Week 1: Implementation
├─ Day 1: Phase 1 + 2 (Executor + AI)
├─ Day 2: Phase 3 + 4 (DB + Testing)
└─ Day 3: Deploy staging, monitor

Week 2-3: Staging Testing
├─ Monitor pyramiding triggers
├─ Verify hard rules
├─ Tune parameters (threshold, size, etc.)
└─ Fix issues

Week 4: Production Deploy
├─ Enable pyramiding.enabled = true
├─ Monitor closely first 48h
└─ Review after 1 week
```

---

## ⚠️ RISK ASSESSMENT

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Over-leveraging | Medium | High | Hard cap leverage 10x, max exposure 50% |
| Add at wrong time | Medium | Medium | AI confidence >70%, hard rules |
| Rate limit hit | Low | Low | 5 phút cooldown giữa adds |
| DB corruption | Low | High | Backup before deploy, WAL mode |
| Liquidation cascade | Low | Critical | Max 2 adds, decreasing size |

---

## 💡 KEY DECISIONS

### 1. Size Reduction: 50% per Add
- Add 1: 100% original size
- Add 2: 50% original size
- **Why**: Giảm risk exposure, tránh over-leveraging

### 2. Max 2 Adds
- Total positions: Original + 2 adds = 3
- **Why**: Đủ để maximize profit, không quá risky

### 3. PnL Threshold: +3%
- Không add quá sớm (risk reversal)
- Không add quá muộn (ít profit room)

### 4. Hard Rules First
- Validate trước khi gọi AI
- Save cost + reduce false positives
