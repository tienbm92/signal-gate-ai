# Plan: Fix Premature Exit — GateScore + Thesis Confirmation

> **Created:** 2026-07-06 | **Status:** 🚀 DEPLOYED 2026-07-06 22:45
> **Root Cause:** BE lock without thesis confirmation + ThesisValidator overrides gateScore

---

## Problem Statement

System closes positions too early via two mechanisms:

### Root Cause 1: BE lock cơ học — SL move về entry rồi bị retrace stop out

**Flow hiện tại:**
```
Position PnL > X% + time > Y → move SL về entry (cơ học, không check thesis)
→ Thị trường retrace tự nhiên → stopped out @ 0% 
→ Giá hồi phục và tiếp tục trend → missed profit
```

**Vấn đề:** BE lock quyết định dựa trên PnL + time, không dựa trên chất lượng position. Một retrace tự nhiên 2-3% là bình thường trong uptrend.

### Root Cause 2: ThesisValidator flag thesis yếu → luôn scale-out, gateScore không được dùng để chặn

**Flow hiện tại:**
```
ThesisValidator → check volume/momentum/RSI → flag "Volume decline"
→ SCALE_OUT (không check gateScore)
→ Escalation → FORCE CLOSE remainder
```

**Vấn đề:** GateScore chỉ ảnh hưởng "close bao nhiêu %" (30/40/50), không ảnh hưởng "CÓ NÊN close không". HIGH score (8/10) position đang lời +3% bị volume decline → vẫn bị scale-out.

---

## Solution

### Fix 1: Thesis-confirmed BE lock

**Thay đổi:** Trước khi move SL về entry, check thesis còn valid không.

```
File: backend/src/execution/slGuardianV3.ts → checkBreakeven()
      backend/src/domains/position/breakeven.ts → calculateBreakeven()

Logic mới:
  IF PnL > lockBeMinPct AND time > lockBeMinTimeMin:
    checkThesisValidity(prediction_id)
    IF thesis_valid:
      move SL → entry + fee buffer  ✅
    ELSE (thesis weak):
      SKIP BE lock, giữ SL hiện tại  ❌
      → cho phép retrace không bị stopped out
      → nếu giá hồi phục, thesis có thể valid lại cycle sau
```

**Code change:**
- `breakeven.ts`: thêm `thesisValid?: boolean` vào `BreakevenInput`
- `slGuardianV3.ts`: `checkBreakeven()` fetch thesis status trước khi gọi `calculateBreakeven()`
- Nếu thesis KHÔNG valid → `shouldMove: false`

### Fix 2: GateScore gate trước ThesisValidator scale-out

**Thay đổi:** GateScore quyết định CÓ scale-out không, không chỉ "bao nhiêu %".

```
File: backend/src/workers/positionWorkerV3.ts (thesis evaluation section)

Logic mới:
  ThesisValidator → flag thesis weak (volume decline / momentum loss)
  → check gateScore:
  
  HIGH score (7-10):
    IF PnPct < lockBeMinPct:         IGNORE thesis flag, keep position
    IF PnPct > lockBeMinPct:         SCALE_OUT 30% (trust-based, partial only)
    IF PnPct > drawdownExitPct:      SCALE_OUT 30% (profit protection)
    
  MID score (5-6.9):
    IF PnPct < lockBeMinPct:         IGNORE nếu duration < 30min
    IF PnPct > lockBeMinPct:         SCALE_OUT 40% (current behavior)
    
  LOW score (3-4.9):
    SCALE_OUT 50% (current behavior — tight protection)
```

**Code change:**
- `positionWorkerV3.ts`: sau khi `thesisValidator.checkThesisValidity()` → check gateScore tier → quyết định skip/hold/scale-out
- `scaleOut.ts`: `shouldScaleOut()` nhận thêm param `ignoreThesis` flag

---

## Tasks

### Phase 1: BE Lock with Thesis Confirmation (Fix 1)

- [x] **T1.1** Add `thesisValid?: boolean` to `BreakevenInput` in `breakeven.ts`
- [x] **T1.2** Update `calculateBreakeven()` — return `shouldMove: false` when `thesisValid === false`
- [x] **T1.3** Update `checkBreakeven()` in `slGuardianV3.ts` — fetch thesis status via ThesisTracker
- [x] **T1.4** Unit tests: `breakeven-thesis.test.ts` — 8 tests, thesis invalid → skip BE lock

### Phase 2: GateScore as Gate (Fix 2)

- [x] **T2.1** Add `gateScoreGate()` function — HIGH/MID/LOW tier decision logic
- [x] **T2.2** Update `positionWorkerV3.ts` thesis evaluation — interpose gateScore before scale-out (fixed brace mismatch)
- [x] **T2.3** scaleOut.ts already has score-based close% — gating handled at gateScoreGate level
- [x] **T2.4** Unit tests: `gateScoreGate.test.ts` — 28 tests, all tiers + edge cases + real-world scenarios

### Phase 3: Verify & Deploy

- [x] **T3.1** TypeScript compile: 0 errors
- [x] **T3.2** All unit tests: 36/36 pass (gateScoreGate 28 + breakeven-thesis 8)
- [x] **T3.3** Backtest against 2,942 trades: 60/555 thesis exits prevented (61% HIGH score), 25 positive trades preserved
- [ ] **T3.4** Deploy + monitor ← IN PROGRESS

---

## Expected Impact

| Metric | Before | After | Change |
|--------|--------|-------|--------|
| BE lock stop-outs @ 0% | ~200-300 trades / period | ~50-80 (chỉ khi thesis thực sự yếu) | -70% |
| Scale-out @ < 3% PnL | 217 trades | ~60-80 (chỉ LOW/MID score) | -65% |
| Avg runner PnL | +1.6% at scale-out | +4-6% (runners stay longer) | +2-3x |
| Total PnL improvement | — | Estimated +15-25% | — |

---

## Design Decisions

1. **Thesis check khi BE lock:** Không fetch realtime market data trên mỗi BE check (performance). Dùng cached thesis status từ cycle gần nhất (≤ 2 phút).

2. **GateScore gate trước scale-out:** HIGH score position KHÔNG scale-out khi PnL < lockBeMinPct, kể cả thesis yếu. Lý do: trust signal → cho phép retrace tự nhiên.

3. **Không thay đổi EMERGENCY_SL:** Emergency close vẫn chạy bất kể gateScore — bảo vệ vốn vẫn ưu tiên #1.
