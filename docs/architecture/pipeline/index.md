# Pipeline Architecture

> **Pattern:** Interface-based pipeline pattern for decomposing fat controllers.
> Each stage = 1 concern = 1 class + 1 interface + 1 test file.
> **Updated:** 2026-08-15

---

## Overview

The Pipeline pattern decomposes complex worker logic into composable, testable stages. Each stage implements `PipelineStage` interface and can be assembled into different pipelines by orchestrators.

**Key Principles:**
1. **Single Responsibility** — Each stage handles exactly one concern
2. **Dependency Injection** — Stages receive dependencies via constructor
3. **Short-Circuit** — Pipeline stops on first stage failure
4. **Context Passing** — Stages read/write to shared `PipelineContext`
5. **Testability** — Each stage has isolated unit tests

---

## Core Types

```typescript
// Stage result — pass/fail + reason + optional data
interface StageResult {
  pass: boolean;
  reason: string;
  data?: Record<string, unknown>;
}

// Stage interface — implement this for each concern
interface PipelineStage<T> {
  readonly name: string;
  execute(ctx: PipelineContext<T>): Promise<StageResult>;
}

// Pipeline result — overall pass/fail + failure location
interface PipelineResult {
  passed: boolean;
  failedAt?: string;
  reason?: string;
}
```

---

## Pipeline Execution

```typescript
const pipeline = new Pipeline([
  new MarketDataStage(deps),
  new RiskFilterStage(deps),
  new ThesisStage(deps),
]);

const result = await pipeline.run(ctx);
// result.passed === true if all stages passed
// result.failedAt === name of first failing stage
```

**Execution Flow:**
1. Run stages in order
2. If stage returns `pass: false` → short-circuit, return failure
3. If stage returns `data` → merge into context for downstream stages
4. If all stages pass → return `passed: true`

---

## Orchestrators

Orchestrators assemble stages into pipelines. They contain **zero business logic** — only composition.

| Orchestrator | Stages | Purpose |
|--------------|--------|---------|
| `ScannerOrchestrator` | Scan → Gate → Lead | Market scan + signal evaluation |
| `EntryOrchestrator` | MarketData → Learning → EntryZone → CodeFilter → RiskFilter → Thesis | Entry decision pipeline |
| `PositionOrchestrator` | SlGuard → Exit | Position management (Outcome + Cooldown handled inline) |
| `SlGuardianOrchestrator` | Guard → Recovery → Cleanup | SL guardian logic |

---

## Pipeline Stages

### Scanner Pipeline

| Stage | File | Purpose |
|-------|------|---------|
| `ScanStage` | `workers/stages/scanner/ScanStage.ts` | Scan all symbols for signals |
| `GateStage` | `workers/stages/scanner/GateStage.ts` | Batch gate evaluation |
| `LeadStage` | `workers/stages/scanner/LeadStage.ts` | Batch lead analyst evaluation |

### Entry Pipeline

| Stage | File | Purpose |
|-------|------|---------|
| `MarketDataStage` | `workers/stages/MarketDataStage.ts` | Fetch market trend context (BTC trend, F&G) |
| `LearningStage` | `workers/stages/LearningStage.ts` | Fetch learning context (winrate, lessons, patterns) |
| `EntryZoneStage` | `workers/stages/EntryZoneStage.ts` | Recalculate S/R entry zone from candles |
| `CodeFilterStage` | `workers/stages/CodeFilterStage.ts` | Tier 1 code filter (entry gate scoring) |
| `RiskFilterStage` | `workers/stages/RiskFilterStage.ts` | Tier 2 risk filter (volume, ATR, position size, PnL) |
| `ThesisStage` | `workers/stages/ThesisStage.ts` | Edge evaluation at entry (BTC RSI, edge retention, TTL) |

### Position Pipeline

| Stage | File | Purpose |
|-------|------|---------|
| `SlGuardStage` | `workers/stages/position/SlGuardStage.ts` | SL guardian logic (move to BE, tighten SL) |
| `ExitStage` | `workers/stages/position/ExitStage.ts` | Exit evaluation (profit protection, thesis failure) |
| `CooldownStage` | `workers/stages/position/CooldownStage.ts` | Exit cooldown checks (prevent loops) |
| `OutcomeStage` | `workers/stages/position/OutcomeStage.ts` | Outcome tracking (win/loss recording) |
| `RecoveryStage` | `workers/stages/position/RecoveryStage.ts` | Recovery logic (re-entry after SL) |

### Guardian Pipeline

| Stage | File | Purpose |
|-------|------|---------|
| `GuardStage` | `workers/stages/guardian/GuardStage.ts` | Verify SL/TP, recover naked positions, trail stop-loss, emergency close |
| `RecoveryStage` | `workers/stages/guardian/RecoveryStage.ts` | SL management (calculate, place, move, trailing stop) |
| `CleanupStage` | `workers/stages/guardian/CleanupStage.ts` | Cancel duplicate orders + force-close emergency positions |

---

## Stage Implementation Example

```typescript
import type { PipelineStage, PipelineContext, StageResult } from '../../pipeline/types';

export interface MarketDataCtx extends PipelineContext {
  marketData?: MarketTrendContext;
}

export class MarketDataStage implements PipelineStage {
  readonly name = 'MarketData';

  private fetchMarketTrendContext: () => Promise<MarketTrendContext>;

  constructor(fetchMarketTrendContext: () => Promise<MarketTrendContext>) {
    this.fetchMarketTrendContext = fetchMarketTrendContext;
  }

  async execute(ctx: MarketDataCtx): Promise<StageResult> {
    try {
      const marketData = await this.fetchMarketTrendContext();
      return {
        pass: true,
        reason: `Market context: ${marketData.btcTrend}, F&G=${marketData.fearGreed}`,
        data: { marketData },
      };
    } catch (err) {
      return { pass: false, reason: `MarketData fetch failed: ${err}` };
    }
  }
}
```

---

## Testing Pattern

Each stage has isolated unit tests:

```typescript
describe('MarketDataStage', () => {
  it('should pass when market data fetched', async () => {
    const mockFetch = vi.fn().mockResolvedValue({ btcTrend: 'BULLISH', fearGreed: 75 });
    const stage = new MarketDataStage(mockFetch);
    const ctx = {};

    const result = await stage.execute(ctx);

    expect(result.pass).toBe(true);
    expect(ctx.marketData).toEqual({ btcTrend: 'BULLISH', fearGreed: 75 });
  });

  it('should fail when fetch throws', async () => {
    const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
    const stage = new MarketDataStage(mockFetch);

    const result = await stage.execute({});

    expect(result.pass).toBe(false);
    expect(result.reason).toContain('MarketData fetch failed');
  });
});
```

---

## Migration from Fat Controllers

**Before (fat controller):**
```typescript
class EntryWorker {
  async processPrediction(prediction) {
    // 500 lines of mixed concerns
    const marketData = await this.fetchMarketData();
    const learningContext = await this.fetchLearningContext();
    const tier1Result = this.evaluateTier1(prediction);
    const riskCheck = this.checkRisk(prediction);
    const thesisValid = this.validateThesis(prediction);
    // ... more logic
  }
}
```

**After (pipeline):**
```typescript
class EntryOrchestrator {
  constructor(deps) {
    this.pipeline = new Pipeline([
      new MarketDataStage(deps.fetchMarketTrendContext),
      new LearningStage(deps.fetchLearningContext),
      new CodeFilterStage(),
      new RiskFilterStage(),
      new ThesisStage(deps.fetchCandles),
    ]);
  }

  async processPrediction(prediction, currentPrice, entryScore) {
    const ctx = { prediction, currentPrice, entryScore };
    const result = await this.pipeline.run(ctx);
    return { shouldEnter: result.passed, reason: result.reason };
  }
}
```

**Benefits:**
- Each stage is independently testable
- Stages can be reused across pipelines
- Easy to add/remove/reorder stages
- Clear separation of concerns
- Orchestrator contains zero business logic

---

## Related Docs

- [`design-patterns.md`](../design-patterns.md) — Overall design patterns
- [`domains/index.md`](../domains/index.md) — DDD domain architecture
- [`modules/index.md`](../../modules/index.md) — Worker modules
