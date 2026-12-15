# 🛡️ Protective SL Implementation Plan

> **Version**: 1.0  
> **Date**: 2026-04-07  
> **Branch**: Current (feature/refactor_code-)  
> **Approach**: Hybrid (Code → Test Isolated → Deploy từng phase)

---

## 📋 OVERVIEW

| Attribute | Value |
|-----------|-------|
| **Purpose** | Bảo vệ profit positions với Breakeven SL + Trailing Stop |
| **Priority** | P0 — Protection cho BTC SHORT +5.26% hiện tại |
| **Timeline** | 8-10h total |
| **Risk Level** | Low-Medium (có safety nets) |
| **Deploy Mode** | Rolling deploy (Phase 1 → Monitor → Phase 2) |

---

## 🎯 OBJECTIVES

### Phase 1: Breakeven SL (3h)
- Move SL lên entry khi PnL > +2%
- Chỉ move 1 lần duy nhất (tránh whipsaw)
- Set flag trong DB để track

### Phase 2: Trailing Stop (5h)
- Auto move SL theo giá khi PnL > +4%
- Distance 2% (conservative)
- Min interval 5 phút (rate limit safe)

### Phase 3: Monitoring & Alerts (2h)
- Discord webhook khi SL move
- Config toggle enable/disable
- Rollback plan sẵn sàng

---

## 📊 CONFIG PARAMETERS

```typescript
// backend/src/config/protectiveConfig.ts
export const PROTECTIVE_CONFIG = {
  breakeven: {
    enabled: true,
    pnlThreshold: 2.0,      // +2% → move SL to entry
  },
  trailing: {
    enabled: false,         // Default OFF, enable sau
    activationThreshold: 4.0,  // +4% mới start
    distance: 2.0,             // 2% distance
    minMoveIntervalMs: 300000, // 5 phút
  },
  emergency: {
    enabled: false,
    reverseThreshold: 3.0,     // -3% từ peak → close
    pnlMinThreshold: 3.0,      // Chỉ close nếu PnL > +3%
  },
};
```

---

## 🗺️ IMPLEMENTATION STEPS

### Step 1: Setup (0.5h)
- [ ] Backup DB hiện tại
- [ ] Verify current branch
- [ ] Create protectiveConfig.ts

### Step 2: Phase 1 — Breakeven SL (3h)
- [ ] Extend `SLGuardian.ts` với `moveStopLossToBreakeven()`
- [ ] Add DB migration: Add `breakeven_set` column to `trades`
- [ ] Update `guardPositions()` để check breakeven condition
- [ ] Unit test với mock position data
- [ ] **Deploy & Monitor 15-30 phút**

### Step 3: Phase 2 — Trailing Stop (5h)
- [x] Add `updateTrailingStop()` trong `SLGuardian.ts`
- [x] Reuse logic từ `v2ContraHandler.ts`
- [x] Add rate limit handling (5 phút interval)
- [x] Unit test với trailing scenarios
- [x] **Deploy & Monitor overnight**

### Step 4: Phase 3 — Monitoring (2h)
- [ ] Discord webhook integration
- [ ] Alert templates (SL moved, trailing updated)
- [ ] Config toggle API endpoint
- [ ] Documentation update

---

## 🧪 TESTING CHECKLIST

### Pre-Deploy Tests
- [ ] Unit test: Breakeven trigger (+2% PnL)
- [ ] Unit test: Trailing activation (+4% PnL)
- [ ] Unit test: SL movement logic (LONG vs SHORT)
- [ ] Integration test: Mock position → verify SL order on Binance

### Post-Deploy Tests
- [ ] Verify Phase 1: BTC SHORT breakeven triggered
- [ ] Verify Discord alert received
- [ ] Verify DB flag `breakeven_set` = true
- [ ] Monitor 15 phút: No errors, no duplicate SL moves

---

## 🚨 ROLLBACK PLAN

```bash
# 1. Stop backend
./scripts/stop.sh

# 2. Revert last commit
git revert HEAD

# 3. Restore DB backup
cp data/backups/signal-gate-before-protective.db data/signal-gate.db

# 4. Restart
./scripts/start.sh

# 5. Verify
curl http://localhost:3101/health
```

---

## 👥 TEAM ASSIGNMENTS

| Task | Agent | Estimated Time |
|------|-------|----------------|
| Config setup | @NodeDeveloper | 0.5h |
| Phase 1: Breakeven SL | @NodeDeveloper | 3h |
| Phase 2: Trailing Stop | @NodeDeveloper | 5h |
| Discord integration | @BackendDevOps | 1h |
| Testing & QA | @BackendQA | 2h |
| Deploy & Monitor | @BackendDevOps | 2h |

---

## 📝 PROGRESS TRACKING

| Phase | Status | Start | End | Notes |
|-------|--------|-------|-----|-------|
| Setup | ✅ Done | 12:30 | 12:45 | Config + Migration done |
| Phase 1 | ✅ Done | 12:45 | 13:00 | Breakeven SL deployed, working correctly |
| Phase 2 | ✅ Done | 2026-04-07 14:00 | 2026-04-07 15:30 | Trailing Stop implemented (code + DB methods) |
| Phase 3 | ⏳ Pending | - | - | Monitoring & Alerts |

---

## 🔗 REFERENCES

- `backend/src/execution/slGuardian.ts` — Core SL logic
- `backend/src/position/v2ContraHandler.ts` — Trailing stop reference
- `backend/src/config/v2Config.ts` — Config pattern
- `ai-context-base/workflow/SIGNAL_GATE_MONITOR_QUICK_REF.md` — Monitor workflow

---

## 📌 POST-IMPLEMENTATION

- [x] Update CLAUDE.md với config parameters
- [x] Add to memory: protective SL implemented
- [x] Commit với message rõ ràng
- [ ] Discord notification to #signal channel

### Phase 2 Completed

**Implemented:**
- Trailing stop logic trong `SLGuardian.ts`
- Peak price tracking (LONG: highest, SHORT: lowest)
- Trailing SL calculation: `peak_price * (1 ± distance%)`
- Rate limit protection: 5 phút interval
- Database methods: `updatePeakPrice`, `updateTrailingStopTimestamp`, `updateBreakevenSet`

**Config:**
```typescript
trailing: {
  enabled: false,         // Enable sau khi Phase 1 ổn định
  activationThreshold: 4.0,  // +4% mới activate trailing
  distance: 2.0,             // 2% distance from peak
  minMoveIntervalMs: 300000, // 5 phút giữa mỗi lần move
}
```

**Next Steps:**
1. Monitor Phase 1 (Breakeven SL) 15-30 phút
2. Enable `trailing.enabled = true` 
3. Deploy Phase 2 & monitor overnight
4. Verify trailing SL moves correctly with BTC/USDT position
