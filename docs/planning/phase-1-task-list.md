# Phase 1: DDD Folder Structure + TypeScript Shell

## Mục tiêu
Scaffold `backend/src/domains/` theo 6 DDD domains. Định nghĩa TypeScript interfaces chung. Không implement logic.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
Không có — phase đầu tiên.

## Docs tham chiếu
- `docs/architecture/domains/index.md` — Domain map, interfaces
- `docs/architecture/domains/*.md` — Từng domain spec
- `docs/database/index.md` — Types liên quan DB tables

## Tasks

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Tạo 6 domain folders | — | `backend/src/domains/{market,signal,decision,entry,position,learning}/` | Mỗi folder: `index.ts`, `types.ts`, `config.ts` | `docs/architecture/domains/index.md` |
| 2 | Shared types | — | `backend/src/domains/types.ts` | `Candle`, `Ticker`, `OrderBook`, `Balance`, `Position`, `OrderParams` — extract từ `adapters/types.ts` | `docs/architecture/exchange/index.md` |
| 3 | Market domain types | — | `backend/src/domains/market/types.ts` | `MFRResult`, `DirectionResult`, `MarketState` | `docs/architecture/domains/market.md` |
| 4 | Signal domain types | — | `backend/src/domains/signal/types.ts` | `GateResult`, `QualifiedSymbol`, `SignalType` enum | `docs/architecture/domains/signal.md` |
| 5 | Decision domain types | — | `backend/src/domains/decision/types.ts` | `Prediction`, `Direction` enum, `EntryZone` | `docs/architecture/domains/decision.md` |
| 6 | Entry domain types | — | `backend/src/domains/entry/types.ts` | `EntryResult`, `EntryTier` enum | `docs/architecture/domains/entry.md` |
| 7 | Position domain types | State Machine | `backend/src/domains/position/types.ts` | `PositionAction`, `PositionState` enum, `PositionActionType` enum | `docs/architecture/domains/position.md`, `docs/database/index.md` (positions table) |
| 8 | Learning domain types | — | `backend/src/domains/learning/types.ts` | `PatternStats`, `DistilledRule`, `LearningOutput` | `docs/architecture/domains/learning.md` |
| 9 | Domain index exports | — | `backend/src/domains/index.ts` | Re-export tất cả types từ sub-domains | `docs/architecture/domains/index.md` |
| 10 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors, no type conflicts | — |
| 11 | **Quality Check: Unit Tests** | — | `backend/src/domains/__tests__/types.test.ts` | Test types compile đúng, enum values đúng, interfaces có đủ fields | Tất cả docs trên |
