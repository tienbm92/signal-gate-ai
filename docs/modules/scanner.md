# Scanner Module — Batch Processing

> ScannerWorker: Rule-based Batch Gate + Batch Lead (1 LLM)
> Frequency: ~7-8 phút/cycle thực tế, interval 15 phút. Max symbols: 30

---

## Overview

| Component | Value |
|-----------|-------|
| **Worker** | `ScannerWorker` |
| **Frequency** | 15 phút interval (~7-8 phút thực tế/cycle) |
| **Batch Size** | 6 symbols/batch |
| **Max Symbols** | 30 (configurable) |
| **Responsibility** | Scan market → Batch Gate (rule-based) → Batch Lead (1 LLM: glm-5) → predictions |
| **Provider** | 100% Kilo ACP (bailian/glm-5) |
| **Memory Cleanup** | Force GC + Kilo ACP restart sau mỗi cycle |

---

## runCycle() Flow

```
runCycle()
  ├─ 1. Scan Market → ~30 candidates (Scanner + SymbolFilter)
  ├─ 2. Market Direction (noisy-OR: P(bull), P(bear), net_direction)
  ├─ 3. MFR — Market Forward Risk (7 evidence, noisy-OR)
  │     → calculateMarketRisk() → thresholdAdjustment → adjust minScore
  ├─ 4. BATCH GATE PHASE — rule-based scoring (0 LLM)
  │     → indicators → score 0-10 + signalType (OVERSOLD/OVERBOUGHT/VOLUME_SPIKE)
  │     → Filter: score >= minScore + mfrAdjustment
  │     → qualified symbols
  ├─ 5. BATCH LEAD PHASE — 1 LLM call duy nhất (glm-5, 56-106s)
  │     → batchLeadAnalyze(batch) → direction + entryZone + invalidation + thesisTTL
  │     → Filter SKIP results
  │     → savePredictions() → DB (status=pending, includes mfrScore/mfrLabel/mfrEvidenceJson)
  ├─ 6. Memory Cleanup:
  │     ├─ Force GC (global.gc())
  │     └─ Restart Kilo ACP (unconditional — sau mỗi cycle)
  └─ 7. Cycle Complete
```

### Key Design

| Aspect | Value |
|--------|-------|
| **Gate** | Rule-based scoring — 0 LLM calls |
| **Lead** | 1 LLM call per cycle (glm-5 via Kilo ACP) |
| **MFR** | 7 evidence (regime, ATR, ADX, accel, F&G, funding, BTC corr) |
| **MarketDirection** | 5 evidence (BTC trend, 4h change, RSI, orderbook, funding) |
| **Memory** | Unconditional Kilo restart sau mỗi cycle |

---

## MFR Integration — Dynamic Threshold

MFR tính ở Gate phase, lưu `lastMfrResult`, pass qua `savePredictions()`.

| MFR Label | P(total_risk) | Adjustment | Effect |
|-----------|--------------|------------|--------|
| LOW | < 0.25 | BaseThreshold - 1 (min 3) | Nhận signals yếu hơn |
| MODERATE | 0.25-0.45 | BaseThreshold | Giữ nguyên |
| ELEVATED | 0.45-0.65 | BaseThreshold + 1 | Cần signal mạnh hơn |
| HIGH | > 0.65 | BaseThreshold + 2 (max 9) | Chỉ nhận signals rất mạnh |

---

## Memory Management

### Kilo ACP Restart (Unconditional)

**Khi**: Sau mỗi ScannerWorker cycle
**Lý do**: Tránh memory leak từ WASM heap, fresh state, prevent OOM crash

```
Cycle Complete
  ↓
global.gc()  // Force GC
  ↓
provider.restart()  // Kill + spawn
  ↓
Wait 3s for ready
  ↓
Next Cycle
```

### Memory Monitoring

```bash
# Check memory usage
ps aux | grep node | grep ts-node

# Expected:
# - Baseline: ~300-400MB
# - During cycle: ~500-700MB
# - After restart: ~300MB (back to baseline)
```

---

## Configuration

```yaml
# config/models.yaml
providers:
  kilo_acp:
    # Lead analyst dùng glm-5
    lead_analyst:
      model: "bailian/glm-5"
      provider: "kilo_acp"
```

---

## Related Files

| File | Description |
|------|-------------|
| `backend/src/workers/scannerWorker.ts` | ScannerWorker implementation |
| `backend/src/market/marketRegimeDetector.ts` | MFR — 7 evidence, noisy-OR |
| `backend/src/market/marketDirection.ts` | Direction bias — 5 evidence, noisy-OR |
| `backend/src/core/providers/kiloAcpProvider.ts` | Kilo ACP with restart() |
| `docs/architecture/v2/mfr-threshold.md` | MFR evidence details |
| `docs/architecture/v2/index.md` | Full architecture overview |
