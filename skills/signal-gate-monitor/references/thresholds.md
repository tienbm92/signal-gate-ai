# Monitoring Thresholds Reference — V3 (PostgreSQL)

> Thresholds cho SOC monitoring V3 — referenced từ `SKILL.md`

## V3-Specific Thresholds

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| allowAutoMainnet | true (mainnet) | false (blocked) | Misconfigured → no trades |
| ReconcileWorker discrepancies | 0 | 1-2 | > 2 → urgent |
| Emergency closes | 0 | 1 (review needed) | > 1/day → strategy issue |
| SL recovery failures | 0 | 1-2/cycle | > 3 → SL system broken |
| Scale-out events | 0-1/cycle | 2-3 | > 3 → thesis tracking issue |
| SL/TP recreation after scale-out | MTF Chandelier | Retry needed | Failed or hardcoded → manual check |
| Recovery Mode triggers | 0 | 1-2/cycle (monitor) | > 3 → position at risk |
| Recovery Mode → emergency close | 0 | 1 (review) | > 1/day → thesis issue |
| Circuit Breaker activations | 0 | 1/day | > 3/day → too many entries |
| Time-based exits (TIME_EXPIRED) | 0 | 1-2/day | > 3 → entry timing issue |
| Synthetic thesis validations | N/A | Recovered positions only | Non-recovered missing thesis → bug |

---

## Memory

| Metric | Normal | Warning | Critical → Action |
|--------|--------|---------|-------------------|
| RSS | < 1000 MB | 1000-1200 MB | > 1200MB → investigate (code auto-warn at 1200MB, restart at 1500MB) |
| Growth/cycle | < 50 MB | 50-100 MB | > 100 MB → investigate |

---

## Positions & Predictions

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| Open Positions | 0-3 | 4-5 | > 5 |
| Pending Predictions | 0-5 | 6-10 | > 10 (stuck) |
| Duplicate Predictions | 0 | — | > 0 → investigate |
| Stuck Predictions (>15m) | 0 | 1-3 | > 3 → investigate |
| Worker Restarts | ≤ 3/10min | — | > 3 → stop.sh |

---

## Position States

| State | Expected | Warning | Critical |
|-------|----------|---------|----------|
| NEW | < 5min | 5-15min | > 15min (stuck entry) |
| MONITORING | Normal | — | — |
| PROFIT_ZONE | PnL 2-5% | — | — |
| TRAIL_ACTIVE | SL trailing up | SL not moving | SL moving down (🚨 Bug) |
| LOCK_BE | SL ≥ entry | — | SL < entry (🚨 Bug) |
| RECOVERING | Must complete | Stuck >10m | Failed → manual check |
| RECOVERED | From reconcile | Verify SL | No SL → 🚨 |
| EXITING | Must close | Stuck >5m | Not closing (🚨 Bug) |
| EMERGENCY_CLOSE | PnL < -3% | — | Not closing |

---

## Scoring System

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| L1 MFR: totalRisk | 0-0.5 | 0.5-0.8 | > 0.8 (HIGH regime) |
| L2 Direction: confidence | > 0.4 | 0.2-0.4 | < 0.2 (NEUTRAL) |
| L3 Gate: minScore | ≥ 5 | — | < 5 (reject) |
| L4 SKIP rate | < 50% | 50-80% | > 80% (market极端) |
| L5 Entry pass rate | 10-40% of predictions | — | 0% (cascade too strict) |

---

## AI / LLM Latency

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| GATE avg latency | < 30s | 30-60s | > 60s → Simplify prompt |
| LEAD avg latency | < 60s | 60-120s | > 120s → Switch model |
| Latency spike | < 2x avg | 2-3x avg | > 3x avg → Investigate |
| Timeout rate | < 5% | 5-20% | > 20% → Switch model |

---

## PnL & Balance

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| Daily PnL | > -3% | -3% to -5% | < -5% → Recovery |
| Balance Drop | 0% | -3% to -5% | < -5% → investigate |
| Win rate | > 40% | 30-40% | < 30% sau 10 trades |
| Funding drain | < 10% of PnL | 10-30% | > 30% of PnL |

---

## Asset Protection (V3)

| Metric | Healthy | Warning | Critical |
|--------|---------|---------|----------|
| Total leverage exposure | < 3x balance | 3-5x balance | > 5x balance → FREEZE |
| Available margin % | > 40% | 20-40% | < 20% → block entries |
| Position duration | < 30min | 30-60min | > 60min → check thesis |
| State stuck time | < 5min | 5-15min | > 15min → FREEZE |
| Avg PnL per trade | Positive | Slightly negative | Negative pattern → FREEZE |
| Exit success rate | > 50% | 30-50% | < 30% → strategy review |
| Exit failure rate | < 5% | 5-20% | > 20% → FREEZE → RCA |
| Avg slippage | < $0.20 | $0.20-$0.50 | > $0.50 → liquidity issue |
| Cumulative funding | Positive or small neg | Negative < 10% PnL | Negative > 10% PnL |
| 3-loss streak | — | 3 consecutive | → monitor 2 cycles |

---

## Learning Insights

| Metric | Healthy | Warning | Critical |
|--------|---------|---------|----------|
| Total insights | Tăng mỗi cycle | 0 insights sau 5 cycles | 0 insights sau 10+ closed trades |
| Distilled rules | 1-20 active | 0 rules | > 20 → Deactivate không chạy |
| Active patterns | Tăng | Stable | 0 patterns → không học |

---

## Exchange Health

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| Exchange status | healthy | degraded | down |
| Consecutive failures | 0 | 1-3 | ≥ 10 → circuit breaker |
| Reconciliation gap | 0 | 1 | > 1 → urgent |
| Rate limit remaining | > 50% | 10-50% | < 10% |

---

## Symbol Cooldowns

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| Active cooldowns | 0-2 | 3-5 | > 5 |
| Max cancel streak | < 3 | 3-5 | > 5 → remove symbol |

---

## Cycle Performance

| Metric | Normal | Warning | Critical |
|--------|--------|---------|----------|
| Cycle duration | 2-15 min | 15-20 min | > 20 min (timeout?) |
| Cycle error rate | 0% | < 10% | > 10% |
| Symbols scanned | 20+ | 10-20 | < 10 (symbol pool issue) |
| Predictions created | 1-5/cycle | 0 | 0 sau 5 cycles |

---

## Config Tuning Alerts

| Signal | Alert | Action |
|--------|-------|--------|
| 0 symbols từ SymbolFilter | NO CANDIDATES | Check ATR threshold |
| 0 signals trong 5 cycles | NO SIGNALS | Gate threshold quá cao? |
| >80% predictions SKIP | HIGH SKIP RATE | Market极端 hoặc threshold quá chặt |
| Cycle < 2 phút liên tục | TOO FAST | Scanner interval quá ngắn |
| Cycle > 20 phút | TOO SLOW | AI timeout? Symbol pool quá lớn? |
| Win rate < 30% sau 10 trades | LOW WIN RATE | Thresholds quá lỏng |
| Win rate > 60% sau 20 trades | GOOD | Có thể tăng position size |
