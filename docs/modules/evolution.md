# AI Evolution — Learning System

> Learn from trades → distill lessons → inject into agent skills

## Overview

Evolution system cho phép AI "học hỏi" từ kết quả trade:

- **LearningEngine** — LLM post-mortem closed trades → distill lessons
- **InsightCollector** — Thu thập + persist insights vào DB
- **SkillEvolver** — Đề xuất + auto-apply update cho skill `.md` files
- **Learning Context Injection** — `formatForPrompt()` inject vào skill content qua `getSkillWithLearning()`

> Safe evolution: chỉ append markdown files, không tự viết code.

## Architecture

```
Trade Closes → LearningEngine.analyzeClosedTrade() → LLM post-mortem
                    ↓
              distillLessons() → DistilledRule → DB
                    ↓
              formatForPrompt() → skill context string
                    ↓
              getSkillWithLearning('gate', ...) → baseSkill + learningContext
                    ↓
              Agent sees: win rate, patterns, recent lessons
```

## Components

### LearningEngine

```typescript
// Analyze a closed trade (LLM post-mortem)
const lesson = await engine.analyzeClosedTrade(trade);

// Distill lessons into rules
const rules = await engine.distillLessons(lessons);

// Format for AI prompts
const context = engine.formatForPrompt();
```

| Method | Status | Purpose |
|--------|--------|---------|
| `analyzeClosedTrade()` | ✅ KEEP | LLM post-mortem |
| `distillLessons()` | ✅ KEEP | DistillRule → DB |
| `formatForPrompt()` | ✅ KEEP | Gate Agent skill loading |
| `formatForLeadAI()` | ❌ REMOVED | Không còn dùng (Lead AI removed from entry) |

### InsightCollector

Bridge giữa LearningEngine và DB:

```typescript
const collector = new InsightCollector(engine, dbStore);
const report = await collector.collectFromTrade(trade);
```

### SkillEvolver

Generate + auto-apply skill updates:

```typescript
const evolver = new SkillEvolver({ minConfidence: 0.7 });
const proposals = evolver.generateProposals(context);
const updatedFiles = evolver.applyToFiles(skillsDir);
```

#### Guardrails

| Guardrail | Value |
|-----------|-------|
| Mode | APPEND only — không xóa/sửa nội dung gốc |
| Min confidence | ≥ 0.7 |
| Max chars | 500 per update |
| Header | `## Auto-learned` + timestamp |

## DB Schema

### `trade_insights`

```sql
CREATE TABLE trade_insights (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    symbol TEXT NOT NULL,
    strategy TEXT,
    setup_type TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('WIN', 'LOSS', 'BREAKEVEN')),
    pnl_pct REAL NOT NULL,
    lesson TEXT NOT NULL,
    confidence REAL NOT NULL DEFAULT 0.5,
    trade_id TEXT REFERENCES trades(id),
    created_at TEXT NOT NULL
);
```

### `distilled_rules`

```sql
CREATE TABLE distilled_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule TEXT NOT NULL,
    source_trade TEXT,
    confidence REAL,
    created_at TEXT NOT NULL
);
```

## Files

| File | Role |
|------|------|
| `src/evolution/learningEngine.ts` | Post-mortem, distillation, formatForPrompt |
| `src/evolution/insightCollector.ts` | Bridge LearningEngine → DB |
| `src/evolution/skillEvolver.ts` | Skill update proposals + auto-apply |
| `src/memory/skillLoader.ts` | Load skills + inject learning context |
