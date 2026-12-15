# Layer 4 — Direction Decision

> **Question:** "Signal + market context → LONG hay SHORT?"
> **Method:** Decision Tree — categorical decision (LONG/SHORT/SKIP)

---

## Problem hiện tại

- `batchLeadAnalyze()` gọi LLM glm-5 qua Kilo ACP
- Latency: 56-106s/call
- **Luôn trả SKIP** (3/3 symbols trong cycles gần nhất)
- → 0 predictions created → EntryWorker không có việc → **hệ thống không vào lệnh**

## Why Decision Tree (không phải noisy-OR)?

- Noisy-OR tốt cho **continuous probability** (0-1) — L1 (risk), L2 (direction bias)
- Decision Tree tốt cho **categorical decision** (LONG/SHORT/SKIP) — cần clear boundaries
- Trade-off: Decision tree ít "mượt" hơn noisy-OR, nhưng **transparent** và **dễ debug**

---

## Evidence — 5 Decision-specific (dùng outputs từ L1-L3, không raw evidence)

| # | Evidence | Type | P(direction) cao nhất | Input |
|---|----------|------|----------------------|-------|
| 1 | **Signal-Direction Alignment** | categorical | Signal type matches bias: 0.75 | signalType (L3 output) + net_direction (L2 output) |
| 2 | **Regime Risk Gate** | categorical | LOW/MODERATE MFR: 0.70 | mfrLabel (L1 output) |
| 3 | **Volume Confirmation** | boolean | volRatio > 1.2x: 0.65 | volumeRatio từ Market Brief |
| 4 | **MTF Consensus** | boolean | 1h + 4h same direction: 0.70 | ADX + trendBias từ Market Brief |
| 5 | **S/R Proximity Confidence** | boolean | Price near EMA50/200: 0.60 | EMA50/200 distance từ Market Brief |

**Design note:** L4 dùng **decision tree** (không weighted sum) — evidence 1+2 là categorical gates, evidence 3-4-5 là boolean confirmations. Confidences trong bảng trên được dùng để tính final confidence ở step 3, không dùng để branch.

### Evidence 1: Signal-Direction Alignment

Signal type từ Gate + net direction từ Market Direction → check alignment:

| Signal Type | Market Bias (netDir) | Result | Reasoning |
|-------------|---------------------|--------|-----------|
| OVERSOLD | > +0.1 (bullish) | **LONG** | Oversold trong uptrend → bounce mạnh |
| OVERSOLD | < -0.3 (strong bear) | **CONFLICT** | Oversold trong downtrend mạnh → trap |
| OVERSOLD | -0.3 → +0.1 | **WEAK** | Không rõ hướng |
| OVERBOUGHT | < -0.1 (bearish) | **SHORT** | Overbought trong downtrend → rejection |
| OVERBOUGHT | > +0.3 (strong bull) | **CONFLICT** | Overbought trong uptrend mạnh → trap |
| OVERBOUGHT | -0.1 → +0.3 | **WEAK** | Không rõ hướng |
| VOLUME_SPIKE | > +0.15 | **LONG** | Volume spike trong uptrend → follow |
| VOLUME_SPIKE | < -0.15 | **SHORT** | Volume spike trong downtrend → follow |
| VOLUME_SPIKE | -0.15 → +0.15 | **WEAK** | Không rõ hướng |
| BREAKOUT | > +0.1 | **LONG** | Breakout bullish → momentum |
| BREAKOUT | < -0.1 | **SHORT** | Breakout bearish → momentum |
| BREAKOUT | -0.1 → +0.1 | **WEAK** | Breakout trong sideways — rủi ro |

### Evidence 2: Regime Risk Gate

| MFR Label | Signal Strength | Result |
|-----------|----------------|--------|
| HIGH | WEAK | **SKIP** — rủi ro cao + signal yếu |
| HIGH | STRONG | **PROCEED** — signal mạnh vượt qua gate |
| MODERATE | any | **PROCEED** — giảm nhẹ confidence |
| LOW | any | **PROCEED** — không hạn chế |

### Evidence 3: Volume Confirmation

```
volRatio = currentVolume / avgVolume(20)
volOk = volRatio > 1.2
```

Volume > 1.2× average = signal có conviction, không phải noise.

### Evidence 4: MTF Consensus

```
mtfAligned = (trendBias is BULLISH/BEARISH) AND (ADX_1h > 20 OR ADX_4h > 20)
```

1h và 4h cùng hướng + ADX đủ mạnh = trend có conviction.

### Evidence 5: S/R Proximity Confidence

```
distEma50 = |price - EMA50| / price
distEma200 = |price - EMA200| / price
srProximity = max(0, 1 - min(distEma50, distEma200) / 0.05)
srOk = srProximity > 0.3  // Within ~1.5% of nearest EMA
```

Giá gần EMA50 hoặc EMA200 = signal gần support/resistance = dễ confirm.

---

## Decision Tree Logic

```
Step 1: Signal-Direction Alignment (E1)
├── CONFLICT → SKIP (signal mâu thuẫn với market bias)
├── SKIP → SKIP (signal type không applicable)
├── WEAK → tiếp tục Step 2
└── LONG/SHORT → tiếp tục Step 2

Step 2: Regime Risk Gate (E2)
├── MFR HIGH + WEAK signal → SKIP
└── Otherwise → tiếp tục Step 3

Step 3: Count Confirmations (E3 + E4 + E5)
├── confirms = [volOk, mtfOk, srOk].filter(Boolean).length
├── isStrong = alignment !== 'WEAK' AND gateScore >= 7
│
├── confirms >= 2 AND isStrong → CONFIRM (full confidence: 0.7-0.9)
├── confirms >= 1 AND MFR not HIGH AND gateScore >= 5 → CONFIRM (reduced: 0.45)
└── Otherwise → SKIP
```

### Confidence Calculation

| Condition | Confidence |
|-----------|-----------|
| 3 confirms + strong signal | 0.90 |
| 2 confirms + strong signal | 0.80 |
| 1 confirm + strong signal | 0.70 |
| 1 confirm + weak signal + MFR not HIGH | 0.45 |

### Entry Zone & Invalidation (rule-based)

```typescript
// Entry zone từ ATR
const atr1h = mtf?.atr['1h'] ?? price * 0.02;
const entryZone = direction === 'LONG'
    ? { high: price, low: price - atr1h * 1.5 }   // Pullback zone dưới giá
    : { high: price + atr1h * 1.5, low: price };   // Bounce zone trên giá

// Invalidation từ ATR×2
const invalidation = direction === 'LONG'
    ? price - atr1h * 2
    : price + atr1h * 2;

// Target price ATR×3
const targetPrice = direction === 'LONG'
    ? price + atr1h * 3
    : price - atr1h * 3;

// Thesis TTL từ timeframe
const thesisTtl = timeframe === '15m' ? '60'
                  : timeframe === '4h' ? '240'
                  : '120';  // 1h default
```

---

## Output

```typescript
{
  symbol: 'BTCUSDT',
  direction: 'LONG',                     // LONG / SHORT / SKIP
  confidence: 0.80,                      // ∈ [0,1]
  entryZone: { high: 65000, low: 64500 },
  invalidationLevel: 64000,
  targetPrice: 65500,
  thesisTtl: '120',
  reasoning: 'Signal OVERSOLD + 2/3 confirmations (vol:Y mtf:Y sr:N)',
  evidence: {
    signalAlignment: 'OVERSOLD + bullish bias → LONG',
    regimeRisk: 'MODERATE — proceed',
    volumeConfirmation: '2.5x average — confirmed',
    mtfConsensus: '1h bearish, 4h bullish → aligned',
    srProximity: 'Price 1.2% from EMA50 — close enough'
  }
}
```

## File cần sửa

- `backend/src/workers/scannerWorker.ts` — Replace `batchLeadAnalyze()` → `determineBatchDirections()`
- Remove: `buildLeadSystemPrompt`, `buildLeadUserPrompt`, `parseLeadBatchResponse`, `fallbackLeadBatch`, LLM-related imports

## Usage

Direction output → `savePredictions()` → DB → EntryWorker fetch để entry.
