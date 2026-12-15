# Model Benchmark Reference — V3

> Model baseline cho SOC monitoring V3 — referenced từ `SKILL.md`

---

## Current Baseline

| Model | Config Name | Avg Latency | Success | Timeout | Role |
|-------|-------------|-------------|---------|---------|------|
| bailian/glm-5 | lead_analyst | ~71s | 100% | 0% | Deep Thinking |
| minimax-m2.5:free | gate_manager, fast_scout | ~15-30s | ~95% | ~5% | Fast response |
| corethink:free | sentiment, orchestrator | ~20-40s | ~95% | ~5% | General purpose |

**Source:** models.yaml — 100% Kilo FREE tier
**Config:** `signal-gate-ai/config/models.yaml`
**Provider:** `kilo_acp` (ACP stdio, BYOK + free tier)

---

## Benchmark Workflow

Trigger benchmark khi:
- Timeout rate > 20%
- Latency > 2x baseline
- Model mới available

### Commands

```bash
# Check model latency from DB
psql $DATABASE_URL -c "SELECT model, provider, COUNT(*) as calls, ROUND(AVG(latency_ms), 0) as avg_ms, SUM(CASE WHEN success = false THEN 1 ELSE 0 END) as failures FROM llm_usage_logs WHERE created_at > NOW() - INTERVAL '24 hours' GROUP BY model, provider;"

# Check config hiện tại
cat signal-gate-ai/config/models.yaml
```

---

## Benchmark History

| Date | Model | Avg Latency | Success | Timeout | Notes |
|------|-------|-------------|---------|---------|-------|
| 2026-04-15 | bailian/glm-5 | 71s | 100% | 0% | Legacy V1 — migrated từ Qwen |
| 2026-04-15 | bailian/qwen3.6-plus | N/A | 80% | 20% | Thinking phase stuck → replaced |
| 2026-04-21 | nemotron-3-super:free | 38s | 100% | 0% | Legacy V1 benchmark winner |
| **V3** | kilo_acp + free tier | TBD | TBD | TBD | **Pre-launch — cần benchmark lại khi chạy production** |

---

## Alerts

| Signal | Threshold | Action |
|--------|-----------|--------|
| Latency > 2x baseline | Any model | Investigate |
| Timeout rate > 20% | Any model | Switch to fallback |
| New model available | N/A | Run benchmark |
| 0 calls in 24h | Model not being used | Check routing |
