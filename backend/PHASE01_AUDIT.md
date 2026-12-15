# Phase 0.1: Audit Mapping — Database Methods → V3 Equivalent

> Generated: 2026-05-02
> Source: `backend/src/memory/database.ts` (2205 lines, ~80 methods)
> Target: V3 Repositories + Domain Functions (per `docs/database/index.md`, `docs/architecture/domains/`)

## Legend

| Action | Meaning |
|--------|---------|
| `→ Repo` | Map directly to existing V3 repository method |
| `→ Repo+` | Need to add new method to repository |
| `→ Domain` | Domain pure function (no DB side effects) |
| `DELETE` | Table NOT in docs, no callers → safe to remove |
| `DELETE+C` | Table NOT in docs, has callers → migrate data to docs table first, then delete |
| `KEEP` | Infrastructure method (init, close, save) |

---

## 1. Infrastructure Methods

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 1 | `init()` | N/A | controller.ts | PgAdapter init via `getDb()` | KEEP → bootstrap |
| 2 | `save()` | N/A | None (no-op) | N/A | DELETE |
| 3 | `saveNow()` | N/A | None (no-op) | N/A | DELETE |
| 4 | `close()` | N/A | controller.ts | `pgAdapter.close()` | KEEP → bootstrap |
| 5 | `getDb()` | N/A | Multiple workers | `getDb()` from connection.ts | KEEP |

## 2. Credit Store (agent_stats)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 6 | `getAgentStats()` | agent_stats | evolution/creditManager.ts | **Not in docs** | DELETE + file |
| 7 | `getAllAgentStats()` | agent_stats | evolution/creditManager.ts | **Not in docs** | DELETE + file |
| 8 | `upsertAgentStats()` | agent_stats | evolution/creditManager.ts | **Not in docs** | DELETE + file |

**Note:** `agent_stats` NOT in docs. Whole credit system replaced by `domains/learning`. Entire `evolution/` folder → DELETE (Phase 0.5).

## 3. Projection Store (projection_snapshots)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 9 | `insertSnapshot()` | projection_snapshots | evolution/projectionTracker.ts | **Not in docs** | DELETE + file |
| 10 | `updateOutcome()` | projection_snapshots | evolution/projectionTracker.ts | **Not in docs** | DELETE + file |
| 11 | `getRecentSnapshots()` | projection_snapshots | evolution/projectionTracker.ts | **Not in docs** | DELETE + file |
| 12 | `getSnapshotBySession()` | projection_snapshots | evolution/projectionTracker.ts | **Not in docs** | DELETE + file |
| 13 | `getSnapshotsBySymbol()` | projection_snapshots | None | **Not in docs** | DELETE |
| 14 | `getUnevaluatedSnapshots()` | projection_snapshots | evolution/projectionTracker.ts | **Not in docs** | DELETE + file |

**Note:** `projection_snapshots` NOT in docs. Replaced by `domains/learning` pattern counting.

## 4. Agent Logs (agent_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 15 | `saveAgentLog()` | agent_logs | positionWorker.ts:1196 | **Not in docs** | DELETE+C |

**Note:** `agent_logs` NOT in docs. Caller: positionWorker logs agent analysis. Replace with structured logging (pino) instead of DB table.

## 5. Trade Records (trade_records) — V2 dual tracking

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 16 | `insertTrade()` | trades | None | TradeRepository.create() | DELETE (unused) |
| 17 | `getTradeBySymbolSide()` | trades | None | TradeRepository.findBySymbolAndSide() | DELETE (unused) |
| 18 | `getTradeById()` | trades | None | TradeRepository.findById() | DELETE (unused) |
| 19 | `closeTrade()` | trades | None | TradeRepository.update() | DELETE (unused) |
| 20 | `updateTradeExit()` | trades | None | TradeRepository.update() | DELETE (unused) |
| 21 | `insertClosedTrade()` | trades | syncTradeHistory.ts | TradeRepository.create() | → Repo (update syncTradeHistory) |
| 22 | `getRecentTrades()` | trades | syncTradeHistory.ts | TradeRepository.findRecentByUser() | → Repo |
| 23 | `getAllTrades()` | trades | None | TradeRepository.findAll() | DELETE (unused) |
| 24 | `getOpenTrades()` | trades | None | TradeRepository.findOpenByUser() | DELETE (unused) |
| 25 | `getAnalyzedTradeIds()` | trades | None | **Not in docs** | DELETE |
| 26 | `getTradeStats()` | trades | None | TradeRepository.getStats() | DELETE (unused) |

**Note:** `trades` table IS in docs. But V2 `insertTrade`/`closeTrade` methods use raw SQL with SQLite syntax. V3 TradeRepository already has equivalents.

## 6. Trade Records V2 (trade_records) — Duplicate tracking

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 27 | `getOpenTradeRecords()` | trade_records | positionWorker:1242,2642,4411 | TradeRepository.findOpenByUser() | DELETE+C |
| 28 | `updateTradeRecordRaw()` | trade_records | positionWorker:1539 | TradeRepository.update() | DELETE+C |
| 29 | `getTradeRecordVersion()` | trade_records | positionWorker:1595,3407,3442 | **optimistic locking** | DELETE+C |
| 30 | `getOpenTradeRecordBySymbolSide()` | trade_records | positionWorker:810,842,900,3275,3569 | TradeRepository.findBySymbolAndSide() | DELETE+C |
| 31 | `insertTradeRecord()` | trade_records | None | TradeRepository.create() | DELETE |
| 32 | `insertTradeRecordIfNotExists()` | trade_records | positionWorker:1705 | TradeRepository.create() with conflict | DELETE+C |
| 33 | `updateTradeRecord()` | trade_records | positionWorker:1347,1429,3347,3380,3415,3450,3663,3782 | TradeRepository.update() | DELETE+C |
| 34 | `forceCloseTradeRecord()` | trade_records | positionWorker:1364,1444 | TradeRepository.update() | DELETE+C |
| 35 | `removeTradeRecord()` | trade_records | None | TradeRepository.update(state='CLOSED') | DELETE |
| 36 | `removeTradeRecordWithVersion()` | trade_records | positionWorker:1603 | TradeRepository.update() + optimistic lock | DELETE+C |

**Note:** `trade_records` is a V2 DUPLICATE of `open_positions` table. Both track the same positions. In V3 docs, only `positions` table exists. All callers in positionWorker need to switch to PositionRepository + TradeRepository.

## 7. Income Records (income_records)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 37 | `insertIncomeRecord()` | income_records | None | BalanceRepository (if in docs) | DELETE (unused) |
| 38 | `getIncomeByDateRange()` | income_records | None | BalanceRepository | DELETE (unused) |
| 39 | `getTotalIncomeByDate()` | income_records | None | BalanceRepository | DELETE (unused) |

**Note:** `income_records` IS in docs as `balance_transactions`. Methods unused.

## 8. Agent Performance (agent_performance)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 40 | `insertAgentPerformance()` | agent_performance | None | **Not in docs** | DELETE |
| 41 | `updateAgentCorrectness()` | agent_performance | None | **Not in docs** | DELETE |
| 42 | `getAgentPerformanceSummary()` | agent_performance | None | **Not in docs** | DELETE |

## 9. Sessions (sessions)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 43 | `insertSession()` | sessions | None | sessionRepository (not scaffolded) | DELETE (unused) |
| 44 | `getSessionStats()` | sessions | None | sessionRepository | DELETE (unused) |

## 10. Agent Memories (agent_memories)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 45 | `insertMemory()` | agent_memories | memory/agentMemory.ts | **Not in docs** | DELETE + file |
| 46 | `searchMemories()` | agent_memories | memory/agentMemory.ts | **Not in docs** | DELETE + file |
| 47 | `touchMemory()` | agent_memories | memory/agentMemory.ts | **Not in docs** | DELETE + file |
| 48 | `pruneMemories()` | agent_memories | memory/agentMemory.ts | **Not in docs** | DELETE + file |

## 11. Pending Orders (pending_orders)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 49 | `insertPendingOrder()` | pending_orders | None | **Not in docs** | DELETE |
| 50 | `getPendingOrders()` | pending_orders | None | **Not in docs** | DELETE |
| 51 | `updatePendingOrderStatus()` | pending_orders | None | **Not in docs** | DELETE |

## 12. Open Positions (open_positions) — V2 legacy

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 52 | `upsertPosition()` | open_positions | entryWorker:2157 | positionRepository.create() | DELETE+C |
| 53 | `getOpenPositions()` | open_positions | entryWorker:466,1733,1952; scannerWorker:1515; positionWorker:1564,2671 | positionRepository.findOpenByUserId() | DELETE+C |
| 54 | `getPositionBySymbol()` | open_positions | None | positionRepository.findBySymbol() | DELETE (unused) |
| 55 | `removePosition()` | open_positions | positionWorker:1610 | positionRepository.update(state='CLOSED') | DELETE+C |
| 56 | `deleteOpenPosition()` | open_positions | positionWorker:1569 | positionRepository.update(state='CLOSED') | DELETE+C |
| 57 | `syncPositionsFromExchange()` | open_positions | None | N/A (exchange sync) | DELETE (unused) |
| 58 | `updatePositionLiveEdge()` | open_positions | positionWorker:2933 | positionRepository.update() + edge field | DELETE+C |
| 59 | `updatePositionWithLock()` | open_positions | None | positionRepository.update() + version | DELETE (unused) |
| 60 | `updateBreakevenSet()` | open_positions | None | positionRepository.update() | DELETE (unused) |
| 61 | `updateTrailingStopTimestamp()` | open_positions | None | positionRepository.update() | DELETE (unused) |
| 62 | `updatePeakPrice()` | open_positions | None | positionRepository.update() | DELETE (unused) |
| 63 | `updatePositionSlTp()` | open_positions | None | positionRepository.update() | DELETE (unused) |

**Note:** `open_positions` NOT in docs. V3 docs have `positions` table. Data needs migration.

## 13. Trade Insights (trade_insights)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 64 | `insertInsight()` | trade_insights | None | **Not in docs** | DELETE |
| 65 | `getRecentInsights()` | trade_insights | None | **Not in docs** | DELETE |
| 66 | `getInsightsBySymbol()` | trade_insights | entryWorker:228; positionWorker:374 | **Not in docs** | DELETE+C |

**Note:** `trade_insights` NOT in docs. Callers use it for entry context. Replace with `learningRepository.getHistoricalPatterns()` or remove if not needed.

## 14. Rules (rules)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 67 | `insertRule()` | rules | memory/rules.ts | **Not in docs** | DELETE+C |
| 68 | `getActiveRules()` | rules | memory/rules.ts | **Not in docs** | DELETE+C |
| 69 | `deactivateExpiredRules()` | rules | None | **Not in docs** | DELETE |
| 70 | `updateRuleConfirmation()` | rules | None | **Not in docs** | DELETE |

**Note:** `rules` NOT in docs. V3 has `learning/distilledRules` in memory. Check if `memory/rules.ts` is still used.

## 15. Capital Snapshots (capital_snapshots)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 71 | `insertCapitalSnapshot()` | capital_snapshots | None | **Not in docs** | DELETE |
| 72 | `getLatestCapitalSnapshot()` | capital_snapshots | None | **Not in docs** | DELETE |

## 16. LLM Logs (llm_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 73 | `insertLLMLog()` | llm_logs | None | **Not in docs** | DELETE |
| 74 | `getLLMUsageToday()` | llm_logs | None | **Not in docs** | DELETE |

## 17. Pending Predictions (pending_predictions) — V2

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 75 | `insertPendingPrediction()` | pending_predictions | scannerWorker | predictionRepository.create() | DELETE+C |
| 76 | `getPendingPredictions()` | pending_predictions | entryWorker:1471,1742,2622,2655; scannerWorker | predictionRepository.getPendingPredictions() | DELETE+C |
| 77 | `getPendingPredictionsFiltered()` | pending_predictions | None | predictionRepository.findByStatus() | DELETE (unused) |
| 78 | `getPendingPredictionById()` | pending_predictions | entryWorker:2368 | predictionRepository.findById() | DELETE+C |
| 79 | `updatePredictionStatus()` | pending_predictions | entryWorker:1580,1587,1597,1758,1775,1786,1976,2223,2376 | predictionRepository.updateStatus() | DELETE+C |
| 80 | `updatePredictionInvalidation()` | pending_predictions | entryWorker:1572 | predictionRepository.update() | DELETE+C |
| 81 | `updatePredictionEdgeRetention()` | pending_predictions | entryWorker:1622 | predictionRepository.update() | DELETE+C |

**Note:** `pending_predictions` NOT in docs. V3 docs have `predictions` table with status field. Same concept, different name.

## 18. Edge Flow Logs (edge_flow_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 82 | `insertEdgeFlowLog()` | edge_flow_logs | entryWorker:2436 | **Not in docs** | DELETE+C |

## 19. Entry Score Logs (entry_score_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 83 | `insertEntryScoreLog()` | entry_score_logs | entryWorker:2411 | **Not in docs** | DELETE |

## 20. Contra Position Logs (contra_position_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 84 | `insertContraPositionLog()` | contra_position_logs | None | **Not in docs** | DELETE |

## 21. S/R Levels (sr_levels)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 85 | `upsertSRLevel()` | sr_levels | None | **Not in docs** | DELETE |
| 86 | `getSRLewels()` | sr_levels | None | **Not in docs** | DELETE |

## 22. Exit Actions (exit_actions)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 87 | `getExitActions()` | exit_actions | None | **Not in docs** | DELETE |
| 88 | `getExitMetrics()` | exit_actions | None | **Not in docs** | DELETE |
| 89 | `getExitWinRates()` | exit_actions | None | **Not in docs** | DELETE |

## 23. AI Request Logs (ai_request_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 90 | `insertAiRequestLog()` | ai_request_logs | scannerWorker:1782,1813,1828 | **Not in docs** → structured log | DELETE+C |

## 24. Symbol Cooldowns (symbol_cooldowns)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 91 | `upsertSymbolCooldown()` | symbol_cooldowns | None | **Not in docs** | DELETE |
| 92 | `getSymbolCooldown()` | symbol_cooldowns | None | **Not in docs** | DELETE |
| 93 | `getAllSymbolCooldowns()` | symbol_cooldowns | None | **Not in docs** | DELETE |
| 94 | `cleanupExpiredCooldowns()` | symbol_cooldowns | None | **Not in docs** | DELETE |

## 25. Prompt Logs (prompt_logs)

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 95 | `insertPromptLog()` | prompt_logs | scannerWorker:1049 | **Not in docs** → structured log | DELETE+C |
| 96 | `updatePromptLogResponse()` | prompt_logs | scannerWorker:1112 | **Not in docs** → structured log | DELETE+C |
| 97 | `cleanupOldPromptLogs()` | prompt_logs | scannerWorker:526 | **Not in docs** → structured log | DELETE+C |

## 26. Misc / Utility

| # | Database Method | Table | Callers | V3 Equivalent | Action |
|---|----------------|-------|---------|---------------|--------|
| 98 | `getMemoryStats()` | multiple | None | N/A | DELETE (unused) |
| 99 | `pruneTables()` | multiple | None | N/A | DELETE (unused) |
| 100 | `getTradesByDate()` | trades | None | TradeRepository | DELETE (unused) |

---

## Summary

| Category | Count | Action |
|----------|-------|--------|
| Keep (infrastructure) | 3 | init, close, getDb |
| Map to existing V3 Repo | 5 | insertClosedTrade→TradeRepo, getRecentTrades→TradeRepo, etc. |
| Need new Repo method | 2 | updatePredictionInvalidation, updatePredictionEdgeRetention |
| Delete + unused | 55 | No callers, table not in docs |
| Delete + has callers (migrate) | 32 | Has callers, table not in docs → replace with V3 equivalent |

### Tables NOT in docs (to remove from code):
1. `agent_stats` — replaced by domains/learning
2. `projection_snapshots` — replaced by domains/learning
3. `agent_logs` — replace with pino structured logging
4. `agent_performance` — no callers
5. `sessions` — no callers
6. `agent_memories` — replaced by domains/learning
7. `pending_orders` — no callers
8. `open_positions` — replaced by `positions` table in docs
9. `trade_records` — V2 duplicate, replaced by `trades` + `positions`
10. `trade_insights` — replace with learningRepository
11. `rules` — replaced by domains/learning distilled rules
12. `capital_snapshots` — no callers
13. `llm_logs` — no callers
14. `pending_predictions` — replaced by `predictions` table
15. `edge_flow_logs` — no callers in production
16. `entry_score_logs` — DELETE
17. `contra_position_logs` — no callers
18. `sr_levels` — no callers
19. `exit_actions` — no callers
20. `ai_request_logs` — replace with structured logging
21. `symbol_cooldowns` — no callers
22. `prompt_logs` — replace with structured logging

### Tables IN docs (keep):
1. `predictions` ← maps from `pending_predictions`
2. `positions` ← maps from `open_positions`
3. `trades` ← V2 methods unused, TradeRepository already has equivalents
4. `balance_transactions` ← income_records equivalent
5. `users`, `exchanges`, `api_keys`
6. `market_conditions`, `market_snapshots`
7. `learning_patterns`, `distilled_rules`, `learning_feedback`
8. `performance_summaries`
9. `balance_snapshots`
10. `config_versions`
11. `health_checks`, `system_events`, `rate_limits`
12. Archive tables (7)

---

## DELETE+C Priority (has callers, needs migration)

These are the critical ones because workers depend on them:

1. **pending_predictions → predictions**: ScannerWorker inserts, EntryWorker reads/updates
2. **open_positions → positions**: EntryWorker upserts, PositionWorker reads/updates
3. **trade_records → trades + positions**: PositionWorker reads/updates extensively
4. **prompt_logs → pino structured logging**: ScannerWorker inserts/updates
5. **ai_request_logs → pino structured logging**: ScannerWorker inserts
6. **agent_logs → pino structured logging**: PositionWorker inserts
7. **trade_insights → learningRepository**: EntryWorker + PositionWorker read
