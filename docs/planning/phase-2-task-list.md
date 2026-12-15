# Phase 2: Config Extraction (YAML → JSON + Zod)

## Mục tiêu
Chuyển config từ YAML files → JSON files với Zod validation. Tạo config schema cho từng domain.

## Tài liệu BẮT BUỘC đọc trước
- `docs/index.md` — Docs index, AI Routing Guide, System Vision, Component Mapping, Build & Run

## Phụ thuộc
- Phase 1 hoàn thành (domain folder structure + types)

## Docs tham chiếu
- `docs/architecture/domains/*.md` — Config structure từng domain
- `docs/getting-started/configuration.md` — Config hierarchy
- `docs/standards/tech-stack.md` — Zod validation

## Tasks

| # | Task | Pattern | File | Chi tiết | Input từ docs |
|---|------|---------|------|----------|---------------|
| 1 | Install Zod | — | — | `npm install zod` (đã có trong deps, verify version) | `docs/standards/tech-stack.md` |
| 2 | MFR config schema | Strategy | `backend/src/config/schemas/market.ts` | Zod schema cho L1 MFR: evidence weights, thresholds | `docs/architecture/domains/market.md` (L1 config JSON) |
| 3 | Direction config schema | Strategy | `backend/src/config/schemas/market.ts` | Zod schema cho L2 Direction: evidence weights, thresholds | `docs/architecture/domains/market.md` (L2 config JSON) |
| 4 | Signal config schema | Strategy | `backend/src/config/schemas/signal.ts` | Zod schema cho L3: minScore, evidence weights, signal types | `docs/architecture/domains/signal.md` |
| 5 | Decision config schema | Strategy | `backend/src/config/schemas/decision.ts` | Zod schema cho L4: alignment rules, confirmation thresholds | `docs/architecture/domains/decision.md` |
| 6 | Entry config schema | Strategy | `backend/src/config/schemas/entry.ts` | Zod schema cho L5: tier thresholds, risk limits | `docs/architecture/domains/entry.md` |
| 7 | Position config schema | Strategy | `backend/src/config/schemas/position.ts` | Zod schema cho L6: states, trailing, drawdown settings | `docs/architecture/domains/position.md` |
| 8 | Learning config schema | Strategy | `backend/src/config/schemas/learning.ts` | Zod schema cho L7: distillation rules (avoid/prioritize/early_exit) | `docs/architecture/domains/learning.md` |
| 9 | Strategy presets | Strategy | `backend/src/config/presets.ts` | Conservative, Balanced, Aggressive presets | `docs/getting-started/configuration.md` (strategy presets table) |
| 10 | Config loader | — | `backend/src/config/domainLoader.ts` | Load JSON config + validate qua Zod, fallback to preset | `docs/architecture/domains/index.md` (design principles) |
| 11 | Migration script | — | `backend/src/config/migrate.ts` | Script đọc YAML cũ → generate JSON mới | Current `config/*.yaml` files |
| 12 | **Quality Check: Compile** | — | — | `npx tsc --noEmit` → 0 errors | — |
| 13 | **Quality Check: Unit Tests** | — | `backend/src/config/schemas/__tests__/` | Test Zod schemas: valid config passes, invalid config rejects, boundary values, preset values đúng | Tất cả config JSON từ docs |
