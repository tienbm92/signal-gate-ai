# Plan: Score Config Unification

> Created: 2026-05-16  
> Author: Lisa (via OpenClaw)  
> Branch: `feature/v2-revamp`  
> Status: **Pending user confirmation**

---

## Context

Score-related config phân tán ở ~35 files (code + config + presets + tests).  
Vấn đề: update 1 parameter phải sửa nhiều nơi, evidence hardcode dạng object keys → không thể thêm/bớt evidence mà không sửa 5+ files.

## Design Decision

**Evidence dạng array** — `{ type, weight, enabled }[]` thay vì object keys.

```json
"evidence": [
  { "type": "rsi",          "weight": 0.20, "enabled": true },
  { "type": "macd",         "weight": 0.20, "enabled": true },
  { "type": "volume",       "weight": 0.15, "enabled": true },
  { "type": "sr_proximity", "weight": 0.15, "enabled": true },
  { "type": "pattern",      "weight": 0.15, "enabled": true },
  { "type": "tf_alignment", "weight": 0.15, "enabled": true }
]
```

**ScoringEngine refactor** — dynamic loop qua config array:

```typescript
const evidenceRegistry = {
  rsi: rsiEvidence, macd: macdEvidence, volume: volumeEvidence,
  sr_proximity: srProximityEvidence, pattern: patternEvidence,
  tf_alignment: timeframeAlignmentEvidence,
};

const scores = cfg.evidence
  .filter(e => e.enabled)
  .map(e => ({ score: evidenceRegistry[e.type](data, e.weight).score, weight: e.weight }));
```

**Evidence thresholds (RSI < 30 → score 10) GIỮ TRONG CODE** — business logic, không phải config parameter.

**Unified config file** — `config/score-config.json`: signal + entry + decision + dynamicAdjustments trong 1 file.

---

## Global Rules — Áp dụng cho TẤT CẢ tasks

⚠️ **AI KHÔNG được code ngay.** Phải đi qua workflow:

```
ĐỌC DOCS → PLAN → CODE → SELF-VERIFY → REVIEW → COMMIT
```

Mỗi task bên dưới có section **"📚 Đọc trước"** — PHẢI đọc hết trước khi code.

**Workflow chi tiết:** [`docs/standards/ai-implementation-workflow.md`](../standards/ai-implementation-workflow.md)  
**Coding conventions:** [`docs/standards/coding-conventions.md`](../standards/coding-conventions.md)  
**Self-verify checklist:** [`docs/standards/post-coding-verification.md`](../standards/post-coding-verification.md)

---

## Phase 1: Tạo unified config + loader + schema

### Task 1.1: Tạo `config/score-config.json`

**📚 Đọc trước:**
1. `config/signal.json` — current signal config structure
2. `config/entry.json` — current entry config structure
3. `config/decision.json` — current decision config structure
4. `backend/src/config/presets.ts` — 3 presets, values cần sync
5. Plan file này — design section (evidence array format)

**✅ Làm:**
- Tạo file JSON với evidence array format
- Sync values từ presets.ts (balanced preset làm baseline)
- Include: signal (minScore, evidence[], mfrAdjustment, signalTypes), entry (tier0-3 + risk), decision (alignment, confirmation, confidence, zones, ttl), dynamicAdjustments (emergencyThreshold, positionAgeGuard, symbolCooldown, timeBased)

---

### Task 1.2: Tạo Zod schema — `backend/src/config/schemas/scoreConfig.ts`

**📚 Đọc trước:**
1. `backend/src/config/schemas/entry.ts` — pattern Zod schema hiện tại
2. `backend/src/config/schemas/__tests__/schemas.test.ts` — cách test schema
3. `backend/src/config/presets.ts` — values để set boundary validation
4. Plan file này — design section (EvidenceDef[] interface)

**✅ Làm:**
- Zod schema cho EvidenceDef[] (type: string, weight: number 0-1, enabled: boolean)
- Zod schema cho SignalConfig, EntryConfig, DecisionConfig, DynamicAdjustments
- Validation: weights phải sum ~1.0, evidence types phải unique
- Export type inference từ Zod

---

### Task 1.3: Tạo scoreConfigLoader — `backend/src/config/scoreConfigLoader.ts`

**📚 Đọc trước:**
1. `backend/src/config/loader.ts` — cách config loader hiện tại hoạt động
2. `backend/src/config/schemas/scoreConfig.ts` — schema vừa tạo (task 1.2)
3. `docs/standards/coding-conventions.md` — error handling convention
4. `docs/architecture/design-patterns.md` — pattern applicable (Config pattern)

**✅ Làm:**
- Đọc `config/score-config.json`
- Validate qua Zod schema
- Cache result (không đọc lại mỗi lần)
- Export `getScoreConfig()` — trả về typed config
- Có hàm `reloadScoreConfig()` — force reload (cho hot-reload)

---

### Task 1.4: Tích hợp scoreConfigLoader vào main loader

**📚 Đọc trước:**
1. `backend/src/config/loader.ts` — hàm `loadAllConfigs()`, cấu trúc `AppConfig`
2. `backend/src/types/config.ts` — interface `AppConfig`
3. Task 1.3 — `getScoreConfig()` API vừa tạo
4. `backend/src/bootstrapV3.ts` — nơi config được dùng để khởi tạo system

**✅ Làm:**
- Import scoreConfigLoader vào `loader.ts`
- Merge score config vào `AppConfig` (thêm field `scoreConfig`)
- Update `AppConfig` interface trong `types/config.ts`

---

### Task 1.5: Compile + verify Phase 1

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — Phase 2.3 (type check), Phase 3 (self-verify)

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- Output verification summary (5 steps: code quality, pattern, business logic, data flow, integration)
- Commit nếu pass

---

## Phase 2: Refactor SignalConfig + scoringEngine

### Task 2.1: Update SignalConfig interface → evidence array

**📚 Đọc trước:**
1. `backend/src/domains/signal/config.ts` — SignalConfig interface hiện tại (evidence object keys)
2. `backend/src/config/schemas/scoreConfig.ts` — EvidenceDef[] schema vừa tạo
3. `backend/src/config/score-config.json` — evidence array format
4. `docs/architecture/domains/signal.md` — Signal domain spec

**✅ Làm:**
- Update `SignalConfig.evidence` từ `Record<string, SignalEvidenceWeight>` → `EvidenceDef[]`
- Update `defaultSignalConfig` — evidence là array
- Giữ backward compat: nếu caller truyền object keys → convert sang array

---

### Task 2.2: Refactor scoringEngine → evidenceRegistry + dynamic loop

**📚 Đọc trước:**
1. `backend/src/domains/signal/scoringEngine.ts` — 6 hardcoded evidence calls hiện tại
2. `backend/src/domains/signal/evidence/index.ts` — evidence functions (KHÔNG sửa logic)
3. `backend/src/domains/signal/scorer.ts` — weighted sum formula (KHÔNG sửa)
4. `backend/src/domains/signal/mfrAdjustment.ts` — MFR adjustment (KHÔNG sửa)
5. `docs/architecture/scoring-system/layer3-signal-quality.md` — scoring system spec
6. Task 2.1 — SignalConfig interface mới

**✅ Làm:**
- Tạo `evidenceRegistry` — map type string → evidence function
- Replace 6 hardcoded evidence calls với dynamic loop qua `cfg.evidence.filter(e => e.enabled).map(...)`
- Pass unified config từ scoreConfigLoader

---

### Task 2.3: Update presets.ts → evidence array format

**📚 Đọc trước:**
1. `backend/src/config/presets.ts` — 3 presets, evidence object keys hiện tại
2. `config/score-config.json` — base values
3. Task 2.1 — EvidenceDef[] interface
4. `backend/src/config/schemas/scoreConfig.ts` — Zod schema để validate presets

**✅ Làm:**
- Convert evidence trong 3 presets từ object keys → array format
- Base values đọc từ score-config.json
- Presets chỉ chứa overrides (minScore, weights adjustments, signalTypes, mfrAdjustment)
- Validate presets qua Zod schema

---

### Task 2.4: Compile + verify Phase 2

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — Phase 3 (self-verify)
2. `docs/standards/post-coding-verification.md` — checklist

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- Verification summary (5 steps)
- Commit nếu pass

---

## Phase 3: Refactor dynamic adjustments

### Task 3.1: slGuardianV3 → đọc emergencyThreshold từ config

**📚 Đọc trước:**
1. `backend/src/execution/slGuardianV3.ts` — emergency threshold hardcode hiện tại
2. `config/score-config.json` — dynamicAdjustments.emergencyThreshold
3. `backend/src/config/scoreConfigLoader.ts` — `getScoreConfig()` API
4. `docs/architecture/domains/position.md` — Position domain spec
5. `docs/architecture/workflows/position-flow.md` — position workflow

**✅ Làm:**
- Replace hardcoded `-12%, -8%, -6%, -4%` → đọc từ `config.dynamicAdjustments.emergencyThreshold.byGateScore`
- Replace hardcoded gate score ranges → đọc từ config
- Replace hardcoded leverage fallback → đọc từ config
- Replace hardcoded `5 minutes` → đọc từ `config.dynamicAdjustments.positionAgeGuard.minMinutes`
- Fallback: nếu config không có → dùng default hardcode (backward compat)

---

### Task 3.2: entryWorker → đọc symbolCooldown + timeBased từ config

**📚 Đọc trước:**
1. `backend/src/workers/entryWorker.ts` — symbolCooldown + timeBased hardcode hiện tại
2. `backend/src/dataFilter/symbolCooldown.ts` — SymbolCooldownRegistry
3. `config/score-config.json` — dynamicAdjustments.symbolCooldown + timeBased
4. `backend/src/config/scoreConfigLoader.ts` — `getScoreConfig()` API
5. `docs/architecture/domains/entry.md` — Entry domain spec

**✅ Làm:**
- Replace hardcoded `+15` score boost → đọc từ `config.dynamicAdjustments.symbolCooldown.lossStreakBoost.scoreBoost`
- Replace hardcoded `0.30` win rate threshold → đọc từ config
- Replace hardcoded `3` min trades → đọc từ config
- Replace hardcoded `+10` time boost → đọc từ config
- Replace hardcoded `21:00-23:00` window → đọc từ config
- Fallback: nếu config không có → dùng default hardcode

---

### Task 3.3: positionWorkerV3 → update reference nếu cần

**📚 Đọc trước:**
1. `backend/src/workers/positionWorkerV3.ts` — check reference đến symbolCooldown
2. Task 3.2 — symbolCooldown refactor
3. `backend/src/config/scoreConfigLoader.ts` — `getScoreConfig()` API

**✅ Làm:**
- Nếu positionWorkerV3 có direct reference đến symbolCooldown → update dùng unified config
- Nếu không → skip task này, đánh dấu ✅

---

### Task 3.4: Compile + verify Phase 3

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — Phase 3 (self-verify)

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- Verification summary
- Commit nếu pass

---

## Phase 4: Cleanup + tests

### Task 4.1: Xóa config cũ

**📚 Đọc trước:**
1. `config/signal.json` — review nội dung trước khi xóa
2. `config/entry.json` — review nội dung trước khi xóa
3. `config/decision.json` — review nội dung trước khi xóa
4. `config/score-config.json` — confirm đã cover hết values từ 3 file cũ

**✅ Làm:**
- Xóa 3 file JSON cũ
- Confirm không có code nào reference trực tiếp đến 3 file này

---

### Task 4.2: Update tests — schema + types

**📚 Đọc trước:**
1. `backend/src/config/schemas/__tests__/schemas.test.ts` — test hiện tại
2. `backend/src/domains/__tests__/types.test.ts` — test hiện tại
3. `backend/src/config/schemas/scoreConfig.ts` — Zod schema mới
4. `config/score-config.json` — evidence array format
5. `docs/standards/coding-conventions.md` — Section 3 (testing rules: Given/When/Then)

**✅ Làm:**
- Update schema test — validate evidence array format
- Update types test — evidence là array, không phải object
- Add test: invalid evidence (weight sum != 1, duplicate types)
- `npm test` — pass tất cả

---

### Task 4.3: Update tests — scoringEngine + scorer

**📚 Đọc trước:**
1. `backend/src/domains/signal/__tests__/scoringEngine.test.ts` — test hiện tại
2. `backend/src/domains/signal/__tests__/scorer.test.ts` — test hiện tại
3. `backend/src/domains/signal/scoringEngine.ts` — code mới (dynamic loop)
4. `backend/src/domains/signal/scorer.ts` — weighted sum (KHÔNG sửa)
5. Task 4.2 — evidence array format

**✅ Làm:**
- Update scoringEngine test — pass config với evidence array
- Test: filter enabled/disabled evidence
- Test: evidenceRegistry lookup
- Scorer test không cần sửa (formula không đổi)
- `npm test` — pass tất cả

---

### Task 4.4: Compile + verify Phase 4

**📚 Đọc trước:**
1. `docs/standards/ai-implementation-workflow.md` — Phase 4 (review)

**✅ Làm:**
- `npx tsc --noEmit` → 0 errors
- `npm test` → tất cả pass
- `git diff` review
- Verification summary
- Commit nếu pass

---

## Phase 5: Deploy

### Task 5.1: Deploy + verify

**📚 Đọc trước:**
1. `docs/operations/index.md` — deployment procedure
2. `backend/logs/backend.log` — check logs sau restart
3. `docs/standards/ai-implementation-workflow.md` — Phase 5 (commit)

**✅ Làm:**
- `git commit` với verification summary
- Restart backend
- Monitor logs 5-10 phút — verify scoring pipeline hoạt động bình thường
- Check: evidence scores được tính đúng, config load thành công

---

## Checklist

- [ ] **Phase 1** — Config + loader + schema
  - [x] Task 1.1: Tạo `config/score-config.json`
  - [x] Task 1.2: Tạo Zod schema
  - [x] Task 1.3: Tạo scoreConfigLoader
  - [x] Task 1.4: Tích hợp vào main loader
  - [x] Task 1.5: Compile + verify

- [ ] **Phase 2** — SignalConfig + scoringEngine refactor
  - [ ] Task 2.1: Update SignalConfig interface
  - [ ] Task 2.2: Refactor scoringEngine
  - [ ] Task 2.3: Update presets.ts
  - [ ] Task 2.4: Compile + verify

- [ ] **Phase 3** — Dynamic adjustments refactor
  - [ ] Task 3.1: slGuardianV3
  - [ ] Task 3.2: entryWorker
  - [ ] Task 3.3: positionWorkerV3 (nếu cần)
  - [ ] Task 3.4: Compile + verify

- [ ] **Phase 4** — Cleanup + tests
  - [ ] Task 4.1: Xóa config cũ
  - [ ] Task 4.2: Update schema + types tests
  - [ ] Task 4.3: Update scoringEngine tests
  - [ ] Task 4.4: Compile + verify

- [ ] **Phase 5** — Deploy
  - [ ] Task 5.1: Deploy + verify

---

## Files Reference

### Files cần TẠO MỚI (3)
- `config/score-config.json`
- `backend/src/config/scoreConfigLoader.ts`
- `backend/src/config/schemas/scoreConfig.ts`

### Files cần SỬA (7)
- `backend/src/domains/signal/config.ts`
- `backend/src/domains/signal/scoringEngine.ts`
- `backend/src/config/presets.ts`
- `backend/src/config/loader.ts`
- `backend/src/execution/slGuardianV3.ts`
- `backend/src/workers/entryWorker.ts`
- `backend/src/workers/positionWorkerV3.ts`

### Files cần XÓA (3)
- `config/signal.json`
- `config/entry.json`
- `config/decision.json`

### Files cần UPDATE (4 tests)
- `config/schemas/__tests__/schemas.test.ts`
- `domains/__tests__/types.test.ts`
- `domains/signal/__tests__/scoringEngine.test.ts`
- `domains/signal/__tests__/scorer.test.ts`

### Files KHÔNG SỬA
- `evidence/index.ts` — scoring logic không đổi
- `scorer.ts` — weighted sum formula không đổi
- `mfrAdjustment.ts` — không đổi
- `entry/config.ts` — giữ interface TypeScript
- `decision/config.ts` — giữ interface TypeScript
- `tier1Technical.ts` — nhận config từ caller

---

## Risks

1. **Evidence array migration** — Presets cũ dùng object keys, cần convert sang array. Test kỹ.
2. **Presets backward compat** — Trade mode (conservative/balanced/aggressive) phải vẫn hoạt động.
3. **Running system** — Backend đang chạy (PID 60884), cần restart sau deploy.
4. **Evidence registry** — Register sai type string → runtime error. Zod validation phải catch sớm.

---

## Estimated Time: ~8.5h

| Phase | Time |
|-------|------|
| 1 | ~2h |
| 2 | ~2h |
| 3 | ~2h |
| 4 | ~1.5h |
| 5 | ~1h |
