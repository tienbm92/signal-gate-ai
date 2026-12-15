# SQL Queries Reference — V3 (PostgreSQL)

> All SQL queries cho SOC monitoring V3 — referenced từ `SKILL.md`
> **⚠️ Mọi query PHẢI có `$user_id` — không scan cross-user data**

---

## Setup

```bash
# Environment variable
export PGSQL="psql $DATABASE_URL"

# Test connection
psql $DATABASE_URL -c "SELECT 1"

# Test user lookup
psql $DATABASE_URL -c "SELECT id, telegram_user_id, role, status FROM users WHERE telegram_user_id = '999999';"
```

---

## Health & Status

| Purpose | Query |
|---------|-------|
| DB connection + user lookup | `SELECT id, status, role FROM users WHERE id = '$user_id';` |
| Latest cycle summary | `SELECT cycle_number, symbols_evaluated, predictions_created, entries_executed, positions_managed, cycle_duration_seconds, error, started_at, completed_at FROM cycle_summaries WHERE user_id = '$user_id' ORDER BY started_at DESC LIMIT 1;` |
| Log freshness | `tail -5 backend/logs/backend.log` |

---

## Phase 2: Integrity — Predictions

| Purpose | Query |
|---------|-------|
| Duplicate predictions | `SELECT symbol, direction, COUNT(*) as cnt FROM predictions WHERE user_id = '$user_id' AND status = 'PENDING' GROUP BY symbol, direction HAVING cnt > 1;` |
| Stuck predictions (>15m) | `SELECT COUNT(*) FROM predictions WHERE user_id = '$user_id' AND status = 'PENDING' AND created_at < NOW() - INTERVAL '15 minutes';` |
| SKIP rate (1h window) | `SELECT COUNT(*) as total, SUM(CASE WHEN direction = 'SKIP' THEN 1 ELSE 0 END) as skipped, ROUND(100.0 * SUM(CASE WHEN direction = 'SKIP' THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) as skip_pct FROM predictions WHERE user_id = '$user_id' AND created_at >= NOW() - INTERVAL '1 hour';` |
| Predictions by status | `SELECT status, COUNT(*) FROM predictions WHERE user_id = '$user_id' GROUP BY status;` |
| Recent predictions | `SELECT symbol, direction, confidence, status, skip_reason, created_at FROM predictions WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 10;` |

---

## Phase 2b: Positions

| Purpose | Query |
|---------|-------|
| Open positions overview | `SELECT symbol, side, state, entry_price, size, leverage, stop_loss, unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak, time_in_position_min, created_at FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') ORDER BY created_at DESC;` |
| Position state distribution | `SELECT state, COUNT(*) FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') GROUP BY state;` |
| SL floor breach (SL below entry) | `SELECT symbol, side, entry_price, stop_loss FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') AND ((side = 'LONG' AND stop_loss < entry_price) OR (side = 'SHORT' AND stop_loss > entry_price));` |
| Drawdown >= 0.3% | `SELECT symbol, side, unrealized_pnl_pct, peak_pnl_pct, drawdown_from_peak FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') AND drawdown_from_peak >= 0.3;` |
| Positions without SL set | `SELECT symbol, side, state FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') AND stop_loss IS NULL;` |

---

## Phase 2b: Position State Transitions

| Purpose | Query |
|---------|-------|
| Recent state transitions | `SELECT position_id, from_state, to_state, trigger_reason, pnl_at_transition, unrealized_pnl_usdt, stop_loss_at_transition, created_at FROM position_state_log WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 20;` |
| State transitions today | `SELECT to_state, COUNT(*) FROM position_state_log WHERE user_id = '$user_id' AND created_at >= CURRENT_DATE GROUP BY to_state;` |
| SUSPICIOUS: rapid state changes | `SELECT position_id, symbol, COUNT(*) as transitions FROM position_state_log psl JOIN positions p ON psl.position_id = p.id WHERE psl.user_id = '$user_id' AND psl.created_at >= NOW() - INTERVAL '5 minutes' GROUP BY position_id, symbol HAVING COUNT(*) > 5;` |

---

## Phase 2c: Scoring Health

| Purpose | Query |
|---------|-------|
| L1 regime (from market_data_cache) | `SELECT data->>'type' as regime_type, data->>'confidence' as confidence FROM market_data_cache WHERE data_type = 'regime' ORDER BY fetched_at DESC LIMIT 1;` |
| L2 direction (from predictions) | `SELECT direction, confidence, entry_zone_high, entry_zone_low FROM predictions WHERE user_id = '$user_id' AND status != 'SKIP' ORDER BY created_at DESC LIMIT 5;` |
| SKIP reasons breakdown | `SELECT skip_reason, COUNT(*) FROM predictions WHERE user_id = '$user_id' AND direction = 'SKIP' AND created_at >= NOW() - INTERVAL '6 hours' GROUP BY skip_reason ORDER BY COUNT(*) DESC;` |
| Fear & Greed | `SELECT data->>'value' as fg_value, data->>'label' as fg_label FROM market_data_cache WHERE data_type = 'fear_greed' ORDER BY fetched_at DESC LIMIT 1;` |

---

## Phase 2d: Learning

| Purpose | Query |
|---------|-------|
| Total insights | `SELECT COUNT(*) as total_insights FROM trade_insights WHERE user_id = '$user_id';` |
| Recent insights | `SELECT symbol, side, outcome, pnl_pct, lesson, created_at FROM trade_insights WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 10;` |
| Outcome distribution | `SELECT outcome, COUNT(*) as cnt, ROUND(AVG(pnl_pct), 2) as avg_pnl FROM trade_insights WHERE user_id = '$user_id' GROUP BY outcome;` |
| Distilled rules active | `SELECT COUNT(*) as active_rules FROM distilled_rules WHERE user_id = '$user_id' AND is_active = true;` |
| Distilled rules overview | `SELECT rule_tag, action, confidence, source_trade_count, win_rate_after, is_active FROM distilled_rules WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 20;` |
| Pattern stats (active) | `SELECT pattern_id, symbol, direction, occurrences, win_rate, avg_pnl, is_active FROM pattern_stats WHERE user_id = '$user_id' AND is_active = true ORDER BY occurrences DESC LIMIT 10;` |
| Symbol profiles (top traded) | `SELECT symbol, total_trades, long_win_rate, short_win_rate, total_pnl_usdt FROM symbol_profiles WHERE user_id = '$user_id' ORDER BY total_trades DESC LIMIT 10;` |

---

## Phase 3: PnL & Balance

| Purpose | Query |
|---------|-------|
| Realized PnL today | `SELECT SUM(net_pnl_usdt) as pnl_today, COUNT(*) as trades FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Win rate today | `SELECT COUNT(*) as total, SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) as wins, ROUND(100.0 * SUM(CASE WHEN net_pnl_usdt > 0 THEN 1 ELSE 0 END) / COUNT(*), 2) as win_rate, SUM(net_pnl_usdt) as total_pnl FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Exit reasons today | `SELECT exit_reason, COUNT(*), ROUND(AVG(net_pnl_usdt), 2) as avg_pnl FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false GROUP BY exit_reason;` |
| New exit reasons (TIME_EXPIRED, RECOVERY_CLOSE) | `SELECT exit_reason, COUNT(*), ROUND(AVG(duration_minutes), 0) as avg_dur FROM trades WHERE user_id = '$user_id' AND exit_reason IN ('TIME_EXPIRED', 'RECOVERY_CLOSE') GROUP BY exit_reason;` |
| Income today by type | `SELECT income_type, COUNT(*) as cnt, ROUND(SUM(income), 2) as total FROM income_records WHERE user_id = '$user_id' AND timestamp >= CURRENT_DATE GROUP BY income_type;` |
| Funding vs PnL ratio | `SELECT SUM(CASE WHEN income_type = 'realized_pnl' THEN income ELSE 0 END) as pnl, SUM(CASE WHEN income_type = 'funding_fee' THEN income ELSE 0 END) as funding, SUM(CASE WHEN income_type = 'commission' THEN income ELSE 0 END) as commission FROM income_records WHERE user_id = '$user_id' AND timestamp >= CURRENT_DATE;` |
| Balance snapshot (latest) | `SELECT total_balance_usdt, available_usdt, unrealized_pnl_usdt, peak_balance_usdt, drawdown_from_peak_pct, created_at FROM balance_snapshots WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 1;` |
| Exchange balance | `SELECT exchange, asset, free, locked, total FROM exchange_balances WHERE user_id = '$user_id';` |

---

## Phase 4: Performance — LLM + Cycles

| Purpose | Query |
|---------|-------|
| LLM latency (1h) | `SELECT model, provider, COUNT(*) as calls, ROUND(AVG(latency_ms), 0) as avg_ms, MAX(latency_ms) as max_ms, SUM(CASE WHEN success = false THEN 1 ELSE 0 END) as failures FROM llm_usage_logs WHERE user_id = '$user_id' AND created_at >= NOW() - INTERVAL '1 hour' GROUP BY model, provider;` |
| LLM timeout rate (1h) | `SELECT COUNT(*) as total, SUM(CASE WHEN success = false THEN 1 ELSE 0 END) as failures, ROUND(100.0 * SUM(CASE WHEN success = false THEN 1 ELSE 0 END) / COUNT(*), 1) as fail_pct FROM llm_usage_logs WHERE user_id = '$user_id' AND created_at >= NOW() - INTERVAL '1 hour';` |
| LLM cost (1h) | `SELECT SUM(cost_usd) as total_cost FROM llm_usage_logs WHERE user_id = '$user_id' AND created_at >= NOW() - INTERVAL '1 hour';` |
| Cycle duration trend (6h) | `SELECT DATE_TRUNC('hour', started_at) as hour, COUNT(*) as cycles, ROUND(AVG(cycle_duration_seconds), 0) as avg_duration, SUM(predictions_created) as total_predictions, SUM(entries_executed) as total_entries FROM cycle_summaries WHERE user_id = '$user_id' AND started_at >= NOW() - INTERVAL '6 hours' GROUP BY hour ORDER BY hour;` |
| Cycle error rate | `SELECT COUNT(*) as total, SUM(CASE WHEN error IS NOT NULL THEN 1 ELSE 0 END) as errors FROM cycle_summaries WHERE user_id = '$user_id' AND started_at >= NOW() - INTERVAL '6 hours';` |

---

## Phase 5: Exchange Health

| Purpose | Query |
|---------|-------|
| Exchange health overview | `SELECT exchange, status, consecutive_failures, last_successful_call, error_message FROM exchange_health;` |
| Proxy status | `SELECT id, url, status, health_check_at, assigned_users, max_users FROM proxies WHERE status != 'active';` |
| Exchange connection per user | `SELECT exchange, enabled, leverage, current_cycle FROM user_exchanges WHERE user_id = '$user_id';` |
| Reconciliation: DB vs exchange positions | Compare `positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED')` vs exchange API open positions |

---

## Phase 6: Cooldowns + Entry Quality

| Purpose | Query |
|---------|-------|
| Active cooldowns | `SELECT symbol, cancel_streak, cooldown_until, last_cancelled FROM symbol_cooldowns WHERE user_id = '$user_id' AND cooldown_until IS NOT NULL AND cooldown_until > NOW() ORDER BY cancel_streak DESC;` |
| High cancel streak | `SELECT symbol, cancel_streak, last_cancelled FROM symbol_cooldowns WHERE user_id = '$user_id' AND cancel_streak >= 3 ORDER BY cancel_streak DESC;` |
| Cooldown summary | `SELECT COUNT(*) as total, SUM(CASE WHEN cancel_streak >= 3 THEN 1 ELSE 0 END) as high_streak, SUM(CASE WHEN cooldown_until > NOW() THEN 1 ELSE 0 END) as on_cooldown FROM symbol_cooldowns WHERE user_id = '$user_id';` |
| Entry frequency (circuit breaker) | `SELECT COUNT(*) FROM positions WHERE user_id = '$user_id' AND created_at >= NOW() - INTERVAL '1 hour';` |
| Entry quality (from trades) | `SELECT symbol, side, gate_score_at_entry, slippage_usdt, fill_latency_ms, exit_reason, net_pnl_usdt FROM trades WHERE user_id = '$user_id' AND closed_at >= NOW() - INTERVAL '24 hours' AND is_partial = false ORDER BY closed_at DESC;` |

---

## Fix Verification Queries

### SL Floor Breach Detection

| Purpose | Query |
|---------|-------|
| SL below entry (should be 0) | `SELECT symbol, side, entry_price, stop_loss FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') AND ((side='LONG' AND stop_loss < entry_price) OR (side='SHORT' AND stop_loss > entry_price));` |
| Trailing mode in logs | `grep "early-profit\|big-profit\|confirmed" backend/logs/backend.log \| grep -i "trail" \| tail -10` |
| Floor activation | `grep "floored from" backend/logs/backend.log \| tail -10` |

### Position Sync

| Purpose | Query |
|---------|-------|
| Open positions count | `SELECT COUNT(*) FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED');` |
| Position-exchange reconcile | Compare count above vs exchange API open positions |

### Duplicate Transaction Detection

| Purpose | Query |
|---------|-------|
| Duplicate positions (same symbol + side) | `SELECT symbol, side, COUNT(*) FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED', 'RECOVERED') GROUP BY symbol, side HAVING COUNT(*) > 1;` |
| Duplicate trades (same position + close time) | `SELECT position_id, closed_at, COUNT(*) FROM trades WHERE user_id = '$user_id' AND is_partial = false GROUP BY position_id, closed_at HAVING COUNT(*) > 1;` |

---

## Trade Details Audit

| Purpose | Query |
|---------|-------|
| Recent trade details actions | `SELECT td.action_type, td.action_detail, td.executed_at FROM trade_details td WHERE td.user_id = '$user_id' ORDER BY td.executed_at DESC LIMIT 20;` |
| Trail actions today | `SELECT COUNT(*) FROM trade_details WHERE user_id = '$user_id' AND action_type = 'TRAIL_SL' AND executed_at >= CURRENT_DATE;` |
| Scale-out actions today | `SELECT COUNT(*), ROUND(AVG((action_detail->>'pnl_usdt')::decimal), 2) as avg_pnl FROM trade_details WHERE user_id = '$user_id' AND action_type = 'SCALE_OUT' AND executed_at >= CURRENT_DATE;` |
| Emergency closes today | `SELECT action_detail FROM trade_details WHERE user_id = '$user_id' AND action_type = 'EMERGENCY_CLOSE' AND executed_at >= CURRENT_DATE;` |

---

## Asset Protection Queries (V3)

### Entry Detection

| Purpose | Query |
|---------|-------|
| Pending predictions | `SELECT COUNT(*) FROM predictions WHERE user_id = '$user_id' AND status = 'PENDING';` |
| Pending details | `SELECT symbol, direction, confidence, created_at, expires_at FROM predictions WHERE user_id = '$user_id' AND status = 'PENDING' ORDER BY created_at DESC;` |
| Stuck pending (>15m) | `SELECT symbol, direction, created_at FROM predictions WHERE user_id = '$user_id' AND status = 'PENDING' AND created_at < NOW() - INTERVAL '15 minutes';` |

### Position Safety

| Purpose | Query |
|---------|-------|
| Position duration | `SELECT symbol, side, state, EXTRACT(EPOCH FROM (NOW() - created_at))/60 as age_min FROM positions WHERE user_id = '$user_id' AND state NOT IN ('CLOSED','CANCELLED') ORDER BY created_at;` |
| State transitions (recent) | `SELECT position_id, from_state, to_state, trigger_reason, created_at FROM position_state_log WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 10;` |
| Stuck state (>5m no change) | `SELECT p.symbol, p.state, psl.to_state as last_transition, EXTRACT(EPOCH FROM (NOW() - psl.created_at))/60 as stuck_min FROM positions p JOIN (SELECT DISTINCT ON (position_id) position_id, to_state, created_at FROM position_state_log WHERE user_id = '$user_id' ORDER BY position_id, created_at DESC) psl ON p.id = psl.position_id WHERE p.state NOT IN ('CLOSED','CANCELLED') AND EXTRACT(EPOCH FROM (NOW() - psl.created_at))/60 > 5;` |

### Leverage & Exposure

| Purpose | Query |
|---------|-------|
| Total leverage exposure | `SELECT SUM(size::numeric * entry_price::numeric * leverage::numeric) as total_exposure FROM positions WHERE user_id = '$user_id' AND state = 'MONITORING';` |
| Per-position leverage | `SELECT symbol, side, size, entry_price, leverage, (size::numeric * entry_price::numeric * leverage::numeric) as exposure FROM positions WHERE user_id = '$user_id' AND state = 'MONITORING' ORDER BY leverage DESC;` |
| Available margin % | `(SELECT total_balance_usdt FROM balance_snapshots WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 1) as total, (SELECT available_usdt FROM balance_snapshots WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 1) as available;` |

### Trade Quality

| Purpose | Query |
|---------|-------|
| Avg PnL today | `SELECT ROUND(AVG(net_pnl_usdt), 2) as avg_pnl FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Win/loss streak (last 5) | `SELECT symbol, side, exit_reason, net_pnl_usdt, (net_pnl_usdt > 0) as is_win, closed_at FROM trades WHERE user_id = '$user_id' AND is_partial = false ORDER BY closed_at DESC LIMIT 5;` |
| Exit success rate | `SELECT COUNT(*) as total, SUM(CASE WHEN exit_reason IN ('TP_HIT','SCALE_OUT') THEN 1 ELSE 0 END) as success, ROUND(100.0 * SUM(CASE WHEN exit_reason IN ('TP_HIT','SCALE_OUT') THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) as success_pct FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Exit failure rate | `SELECT COUNT(*) as total, SUM(CASE WHEN exit_reason IN ('EMERGENCY','MISSING_ON_EXCHANGE','THESIS_INVALID') THEN 1 ELSE 0 END) as failures, ROUND(100.0 * SUM(CASE WHEN exit_reason IN ('EMERGENCY','MISSING_ON_EXCHANGE','THESIS_INVALID') THEN 1 ELSE 0 END) / NULLIF(COUNT(*), 0), 1) as failure_pct FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Avg duration | `SELECT ROUND(AVG(duration_minutes), 0) as avg_min FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND is_partial = false;` |
| Slippage check | `SELECT ROUND(AVG(ABS(slippage_usdt::decimal)), 2) as avg_slippage FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE AND slippage_usdt IS NOT NULL;` |
| Funding drag | `SELECT ROUND(SUM(total_funding_usdt::decimal), 2) as total_funding FROM trades WHERE user_id = '$user_id' AND closed_at >= CURRENT_DATE;` |

---

## Audit Logs

| Purpose | Query |
|---------|-------|
| Recent critical actions | `SELECT action, entity_type, entity_id, source, created_at FROM audit_logs WHERE user_id = '$user_id' ORDER BY created_at DESC LIMIT 20;` |
| Config changes | `SELECT action, old_value, new_value, source, created_at FROM audit_logs WHERE user_id = '$user_id' AND action = 'config_change' ORDER BY created_at DESC LIMIT 10;` |
| Learning rules created | `SELECT entity_id, new_value FROM audit_logs WHERE user_id = '$user_id' AND action = 'learning_rule_created' ORDER BY created_at DESC LIMIT 5;` |
