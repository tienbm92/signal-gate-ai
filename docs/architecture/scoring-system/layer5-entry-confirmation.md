# Layer 5 — Entry Confirmation (5-Tier Gate)

> **Question:** "Entry NGAY hay chờ?"
> **Method:** Cascade Pass/Fail — 5 tiers, mỗi tier là gate, không score

---

## Architecture

EntryConfirmation là **cascade** — mỗi tier là gate pass/fail. Nếu fail tier nào → skip ngay, không check tier sau.

```
Tier 0 → Tier 0.5 → Tier 1 → Tier 2 → Tier 3 → Place Order
  ↓         ↓         ↓        ↓        ↓
  FAIL?    FAIL?     FAIL?    FAIL?    FAIL?
    → SKIP  → SKIP    → SKIP   → SKIP   → SKIP
```

## Tier 0: Market Trend Filter

**Câu hỏi:** "Market condition có cho phép entry không?"

| Condition | Result |
|-----------|--------|
| Fear & Greed < 15 (Extreme Fear) | FAIL — panic market |
| BTC 4h change < -5% (BTC dump) | FAIL — market crash risk |
| MFR = HIGH | FAIL — market too risky |
| Otherwise | PASS |

## Tier 0.5: Learning Context

**Câu hỏi:** "Historical patterns có cảnh báo gì không?"

- Load distilled rules từ L7 Learning (DB)
- Mỗi rule có `action`, `condition_desc`, `confidence`
- Matching algorithm:

```
1. Filter rules: lấy rules với action = 'filter' AND confidence >= 0.6
2. For each rule, check if current setup matches condition_desc:
   - condition_desc chứa pattern ID → check current patterns
   - condition chứa MFR label → compare MFR
   - condition chứa RSI threshold → compare current RSI
   - condition chứa signal type → compare current signalType
3. Nếu ANY rule match → FAIL
```

**Rule matching dùng structured conditions** (không string matching):

```typescript
interface DistilledRule {
  rule: string;
  source: string;           // pattern ID: 'regime_mismatch', 'quick_loss', ...
  action: 'filter' | 'boost' | 'warning';
  confidence: number;
  conditions: {             // Structured matching
    pattern?: string;       // Match nếu current pattern === this
    mfrLabel?: string;      // Match nếu MFR label === this
    signalType?: string;    // Match nếu signalType === this
    rsiMin?: number;        // Match nếu current RSI >= this
    rsiMax?: number;        // Match nếu current RSI <= this
    direction?: string;     // Match nếu trade direction === this
  };
}

function matchRule(rule: DistilledRule, context: EntryContext): boolean {
  const { mfr, signalType, rsi, direction } = context;
  if (rule.conditions.pattern && context.activePatterns.includes(rule.conditions.pattern)) return true;
  if (rule.conditions.mfrLabel && rule.conditions.mfrLabel === mfr) return true;
  if (rule.conditions.signalType && rule.conditions.signalType === signalType) return true;
  if (rule.conditions.rsiMin !== undefined && rsi >= rule.conditions.rsiMin) return true;
  if (rule.conditions.rsiMax !== undefined && rsi <= rule.conditions.rsiMax) return true;
  return false;
}
```

Ví dụ:
```
Rule: "Avoid regime_mismatch — 25% win rate over 8 trades"
conditions: { pattern: 'regime_mismatch', confidence: 0.7 }
Current: activePatterns includes 'regime_mismatch' → FAIL
```

## Tier 1: Technical Entry Score (UPDATED 2026-05-26)

**Câu hỏi:** "Technical setup có đủ mạnh để entry?"

| Criteria | Threshold | Source |
|----------|-----------|--------|
| Technical Score | >= **50** (was 35, changed P1-2 2026-05-15) | L3 Gate score × 10 (scale [0,10] → [0,100]) |
| S/R Proximity | <= 15% from level | EMA distance |
| RSI | >= 50 (for LONG) / <= 50 (for SHORT) | Current RSI |
| Volume | >= 1.0x average | Volume ratio |

> **⚠️ gate_score DB conversion:** gate_score from L3 is stored on a 0–100 scale in the database. Tier 1 uses a 0–10 scale internally. Conversion logic: `gateScore > 15 ? gateScore / 10 : gateScore`. Values ≤15 are already on the 0–10 scale (older predictions); values >15 are on the 0–100 scale and need dividing.

**Dynamic Adjustments applied to requiredScore (additive):**
- Performance tier scoreBoost: -10 (excellent) to +999 (critical) — based on 24h WR + daily PnL + consecutive losses
- **entryThresholdResolver** adjusts base requiredScore: high=0, mid=+5, low=+15
- Symbol winrate boost: +15 if WR < 30% (3+ trades)
- Time-based: +10 during 21h-23h VN

Tất cả criteria phải pass → PASS, fail 1 cái → FAIL.

## Tier 2: Risk Filter

**Câu hỏi:** "Risk parameters có hợp lệ?"

| Criteria | Threshold |
|----------|-----------|
| Min volume | >= $1M 24h volume |
| ATR % | >= 1% (đủ volatility để có profit) |
| Position size | <= max allowed per config |
| Open positions count | < max concurrent |
| Symbol cooldown | Not in cooldown |

## Tier 3: Thesis Validation

**Câu hỏi:** "Prediction từ L4 còn valid không?"

| Check | Criteria |
|-------|----------|
| TTL expired | Current time < prediction.created_at + thesisTtl |
| Price in zone | Current price within entryZone [low, high] |
| Direction still valid | Market direction hasn't flipped |
| SL distance | Invalidation level still reasonable |

## Output

```typescript
{
  passed: true,
  tier: 3,                    // Last tier passed
  entryPrice: 65000,
  stopLoss: 64000,
  takeProfit: 65500,
  leverage: 5,
  reasoning: 'All tiers passed — strong setup'
}
```

## Performance Tier Integration (2026-05-26)

Before Tier 0 runs, `runCycle()` checks:

1. **Daily Loss Guard** — today's cumulative PnL% vs config thresholds
   - ≤ -3.5% → STOP TRADING (skip entire cycle)
   - ≤ -2% → PAUSE ENTRIES (continue cycle but skip new entries)

2. **Performance Tier** — matches worst tier from:
   - 24h rolling WR
   - Daily PnL%
   - Consecutive losses count

| Tier | WR | Consec Loss | ScoreBoost | SizeMult | LevMult | Block? |
|------|-----|-------------|------------|----------|---------|--------|
| Excellent | ≥58% | ≤2 | -10 | ×1.2 | ×1.1 | No |
| Good | ≥50% | ≤3 | -5 | ×1.1 | ×1.0 | No |
| Normal | ≥42% | ≤4 | 0 | ×1.0 | ×1.0 | No |
| Warning | ≥35% | ≤5 | +10 | ×0.7 | ×0.8 | No |
| Poor | ≥25% | ≤7 | +20 | ×0.4 | ×0.6 | No |
| Critical | — | — | +999 | ×0.1 | ×0.3 | **YES** |

> **Trust-based inversion:** When gateScore is HIGH but performance tier is WARNING/POOR/CRITICAL, the poor performance tier overrides high confidence — the system distrusts its own predictions during drawdown periods. ScoreBoost from the performance tier can push requiredScore high enough to block entries that would otherwise pass on gate score alone.

**Worst-tier wins**: if daily PnL triggers "poor" but WR is "good", system uses "poor".

Performance tier adjustments are applied in Tier 1 (scoreBoost), position sizing (sizeMultiplier), and leverage calculation (leverageMultiplier).

## Files

- `backend/src/workers/bootstrapV3.ts` — `runHybridGate()` method + 5-tier cascade entry point
- `backend/src/config/entryThresholdResolver.ts` — Dynamic threshold calculation (score-appropriate offsets)
- `backend/src/config/dynamicPerformanceAdjuster.ts` — Performance tier loader
- `backend/src/config/consecutiveLossTracker.ts` — Symbol cooldown after SL
- `backend/src/config/dailyLossGuard.ts` — Daily PnL guard

## Usage

EntryWorker fetch pending predictions từ DB → run 5-tier cascade → PASS → place Binance order.
