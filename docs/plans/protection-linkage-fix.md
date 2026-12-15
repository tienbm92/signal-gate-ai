# Protection Linkage Fix — Dynamic Score-Driven Guards

> **Created:** 2026-05-20
> **Trigger:** ESPORTSUSDT incident (-24.35% SL hit, -29.06% recovered LONG, total -53.41%)
> **Root cause:** Protections không link với nhau — score cao ≠ edge cao, SL quá xa, age guard cứng

---

## Problem

| Protection | Current | Gap |
|---|---|---|
| Emergency SL age guard | Fixed 15min for high score | Không dynamic theo risk (PnL × leverage) |
| SL distance | From invalidation level, uncapped | Không có cap theo volatility |
| Entry gate | Score ≥ 50 | Edge quality không được check như gate — score 10 + edge 0.29 vẫn vào |

---

## Solution — 3 Dynamic Linkages

### Fix 1: Emergency SL Age Guard → Score-Driven

**Config addition** (`score-config.json` → `exitThresholds`):

```json
"emergencyOverrides": {
  "enabled": true,
  "pnlMultiplierThreshold": 1.5,
  "description": "Override age guard when PnL exceeds emergency threshold × multiplier"
}
```

**Logic:** Khi `PnL < -(emergencySlPct × pnlMultiplierThreshold)` → bypass age guard, force close ngay.

| Score tier | Emergency SL | Override at | Age guard min |
|---|---|---|---|
| High (7-10) | -8% | -12% | Không chờ |
| Mid (5-6.9) | -6% | -9% | Không chờ |
| Low (0-4.9) | -4% | -6% | Không chờ |

**Why dynamic:** Không hardcode minutes — dựa trên threshold × multiplier từ config hiện tại.

---

### Fix 2: SL Distance Cap → Volatility-Driven

**Config addition** (`score-config.json` → `entry.tier3`):

```json
"maxSlDistanceAtr": {
  "enabled": true,
  "highScore": 2.0,
  "midScore": 3.0,
  "lowScore": 4.0
}
```

**Logic:** Nếu `SL_distance > ATR × multiplier(score)` → cap SL lại.

**Example:**
- ATR = 5.5%, score = 10 (high) → max SL = 5.5% × 2.0 = 11%
- ESPORTS SL = 5.86% → KHÔNG bị cap (trong limit)
- Nhưng nếu ATR = 1%, score = 10 → max SL = 2% → SL 5.86% bị cap xuống 2%

**Why dynamic:** Multiplier từ config theo score tier, ATR từ market data real-time.

---

### Fix 3: Edge Floor → Score-Linked Gate

**Config addition** (`score-config.json` → `entry.tier1`):

```json
"edgeRequirements": {
  "enabled": true,
  "highScore": { "scoreRange": "7.0-10.0", "minEdge": 0.20 },
  "midScore": { "scoreRange": "5.0-6.9", "minEdge": 0.25 },
  "lowScore": { "scoreRange": "3.0-4.9", "minEdge": 0.30 }
}
```

**Logic:** Score thấp → yêu cầu edge cao hơn để compensate. Score cao → edge thấp hơn chấp nhận được.

| Gate Score | Min Edge | ESPORTS (edge 0.29) |
|---|---|---|
| 7-10 (high) | 0.20 | ✅ PASS |
| 5-6.9 (mid) | 0.25 | ✅ PASS |
| 3-4.9 (low) | 0.30 | ❌ BLOCK (nếu score thấp) |

**Wait** — ESPORTS có score 10 (high), edge 0.29 → vẫn pass theo config trên.

**Better approach:** Reverse — score cao NHƯNG edge thấp → vẫn block. Vì score = technical setup, edge = market condition thực tế. Nếu market condition tệ (edge thấp) → không care score bao nhiêu.

**Revised config:**

```json
"edgeRequirements": {
  "enabled": true,
  "absoluteMinEdge": 0.25,
  "description": "Hard floor — bất kể score bao nhiêu, edge < floor → block"
}
```

**Why:** Không hardcode per-score — chỉ có 1 absolute floor. Edge < 0.25 = market condition quá tệ để vào lệnh, không matter score.

---

## Implementation Order

1. **Fix 3** (Edge floor) — 1 dòng code, config update
2. **Fix 1** (Emergency SL override) — Modify exit logic
3. **Fix 2** (SL distance cap) — Modify SL calculation
4. **Unit tests** cho cả 3

## Logging Requirements

Mỗi calculation function PHẢI log:
- Input values
- Computed result
- Decision (pass/fail, capped/not-capped)
- Config values used

Format: `[ModuleName] symbol=X, input=Y, config=Z → result=R [decision]`
