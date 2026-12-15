# AI-First Philosophy — Signal Gate AI

> **Hệ thống cung cấp tools — AI quyết định ở Lead phase.**
> Entry/Gate/Position là rule-based (từ 2026-04-16).

---

## 1. Design Principle

| Nguyên tắc | Mô tả |
| :--- | :--- |
| **AI ở Lead Phase** | Batch Lead (1 LLM call/cycle) quyết định direction + entryZone + invalidation |
| **Rule-Based Everywhere Else** | Gate, Entry, Position — tất cả rule-based, deterministic |
| **Config-Driven** | Thresholds, limits, safety đều trong YAML |
| **Tools, Not Rules** | System cung cấp data + execution tools, AI tổng hợp |

---

## 2. Architecture Flow

```
┌──────────────────┐
│ 1. Data Layer    │  Fetch OHLCV, funding, F&G, MTF data
│    (Tools)       │  → Không filter, không decide
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ 2. Batch Gate    │  Rule-based scoring (0 LLM)
│    (Rule-Based)  │  → Score 0-10 + signalType
└────────┬─────────┘
         │  qualified (score >= threshold)
         ▼
┌──────────────────┐
│ 3. Batch Lead    │  1 LLM call (glm-5, 56-106s)
│    (AI Decision) │  → direction + entryZone + invalidation + thesisTTL
└────────┬─────────┘
         │  predictions (status=pending)
         ▼
┌──────────────────┐
│ 4. EntryWorker   │  5-Tier Hybrid Gate (rule-based)
│    (Rule-Based)  │  → Market trend → Technical → Risk → Entry
└────────┬─────────┘
         │  PASS → Place order
         ▼
┌──────────────────┐
│ 5. Safety        │  Pre-flight checks (max positions, daily loss)
│    (Guardrails)  │  → Chỉ block nếu vi phạm rules
└────────┬─────────┘
         │
         ▼
┌──────────────────┐
│ 6. Execution     │  Place order via Binance API
│    (Tools)       │  → Không decide timing
└──────────────────┘
```

---

## 3. Where AI Is Used

| Component | AI? | Role |
|-----------|-----|------|
| **Batch Gate** | ❌ No | Rule-based scoring — 0 LLM |
| **Batch Lead** | ✅ Yes | 1 LLM call/cycle (glm-5) — direction + thesis |
| **EntryWorker Gate** | ❌ No | 5-Tier Hybrid Gate — rule-based |
| **PositionWorker** | ❌ No | PnL monitoring — rule-based |
| **SL Guardian** | ❌ No | Breakeven, trailing, emergency — rule-based |
| **LearningEngine** | ✅ Yes | Post-mortem closed trades (LLM) |
| **Lead.evaluatePositions()** | ✅ Yes | Startup reconciliation only |

---

## 4. Config Hierarchy

### Priority Order

1. **`config/secrets.yaml`** — API keys, webhooks (gitignored)
2. **`config/models.yaml`** — Model routing, agent profiles
3. **`config/agents.yaml`** — Agent definitions, prompts
4. **`config/protectiveConfig.ts`** — SL Guardian config

### Key Config Files

| Setting | File | Key Path |
| :--- | :--- | :--- |
| Lead Model | `config/models.yaml` | `providers.kilo_acp.lead_analyst.model` |
| Agent Profiles | `config/models.yaml` | `profiles.*` |
| Agent Definitions | `config/agents.yaml` | `agents.*` |
| SL Guardian | `config/protectiveConfig.ts` | Safety thresholds |
| Discord Webhooks | `config/secrets.yaml` | `discord.webhooks.*` |
| Exchange API | `config/secrets.yaml` | `exchange.*` |

---

## 5. Probability-First — Tư Duy Xác Suất

> **Không có "chắc chắn" — chỉ có xác suất thắng.**
> Toàn bộ pipeline là một chuỗi điều chỉnh probability, không phải pass/fail.

### Edge Flow

```
Lead AI → baseEdge (0.50-0.90)
  ↓
EntryWorker → entryEdge = baseEdge × context factors
  ↓
Executor → executionEdge = entryEdge × realtime factors
  ↓
PositionWorker → liveEdge = executionEdge × position health
```

### When to Cancel (Edge = 0)

| Condition | Layer | Reason |
|-----------|-------|--------|
| Invalidation level broken | EntryWorker | Thesis disproven |
| BTC 4h trend fully reversed | EntryWorker | Long-term edge gone |
| TTL expired | EntryWorker | Prediction stale |
| liveEdge < 0.20 | PositionWorker | Edge too low to hold |
| executionEdge < 0.20 | Executor | Edge collapse before execute |

**DO NOT cancel** for:
- 15m RSI pullback (short-term noise)
- 1h RSI neutral (not reversal)
- Entry score low but EV still positive
- Market sideways (edge reduced but not zero)

---

## 6. Compliance Checklist

- [x] Không hardcoded `if (condition) → trade` trong TypeScript (ngoài rule-based gates)
- [x] Tất cả trading decisions qua AI Lead hoặc rule-based gates
- [x] Safety limits trong config
- [x] Agent models trong `config/models.yaml`
- [x] Secrets trong `config/secrets.yaml` (gitignored)
- [x] Entry/Gate rule-based — deterministic, reproducible

---

## 7. Related Documentation

| Doc | Purpose |
| :--- | :--- |
| [docs/index.md](index.md) | Project entry point |
| [docs/architecture/v2/index.md](architecture/v2/index.md) | Architecture overview |
| [docs/architecture/v2/entry-logic.md](architecture/v2/entry-logic.md) | 5-Tier Hybrid Gate |
| [config/models.yaml](../../config/models.yaml) | Model routing config |
| [config/agents.yaml](../../config/agents.yaml) | Agent definitions |

---

**Last Updated:** 2026-04-29
**Audit Status:** Compliant — rule-based Gate/Entry, AI Lead
