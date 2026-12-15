# Database Path — Single Source of Truth

## ⚠️ CRITICAL: Only ONE DB Path Allowed

**Active Database:**
```
backend/data/signal-gate.db
```

**All code MUST use this path via `dbManager.ts`:**
```typescript
import { dbManager } from '../db/dbManager';
const db = await dbManager.initialize();
```

---

## ❌ NEVER Use These Paths

```typescript
// WRONG - Will create/use empty DB
const dbPath = path.join(__dirname, '../../data/signal-gate.db');  // ❌
const dbPath = path.join(projectRoot, 'data/signal-gate.db');     // ❌
```

---

## ✅ Correct Usage

```typescript
// CORRECT - Uses backend/data/signal-gate.db
import { dbManager } from '../db/dbManager';
const db = await dbManager.initialize();
```

---

## Migration Scripts

All migrations MUST target `backend/data/signal-gate.db`:

```typescript
// CORRECT
const DB_PATH = path.join(__dirname, '../data/signal-gate.db');

// WRONG
const DB_PATH = path.join(__dirname, '../../data/signal-gate.db');  // ❌ Goes to root data/
```

---

## Checklist Before Branch Switch

```bash
# 1. Check current DB exists
ls -lh backend/data/signal-gate.db

# 2. Verify tables exist
sqlite3 backend/data/signal-gate.db ".tables"

# 3. Check for wrong paths in code
grep -r "data/signal-gate.db" src/ | grep -v "backend/data"
```

---

## Architecture

```
Signal Gate AI Database Architecture

┌─────────────────────────────────────────────────────────┐
│              backend/data/signal-gate.db                │
│                   (SQLite with WAL)                     │
│                                                         │
│  Tables:                                                │
│  - pending_predictions                                  │
│  - positions                                            │
│  - trades                                               │
│  - prediction_history                                   │
│  - dynamic_thresholds                                   │
│  - ...                                                  │
└─────────────────────────────────────────────────────────┘
                          ▲
                          │
        ┌─────────────────┼─────────────────┐
        │                 │                 │
┌───────┴────────┐ ┌──────┴───────┐ ┌──────┴────────┐
│   dbManager.ts │ │  database.ts │ │  migrations/  │
│   (Primary)    │ │  (Memory)    │ │  (All use     │
│                │ │              │ │   ../data/)   │
└────────────────┘ └──────────────┘ └───────────────┘
```

**All modules → dbManager → backend/data/signal-gate.db**

---

## History (Lessons Learned)

### Incident: Dual DB Bug (2026-04-02)
- **Problem**: Migration scripts pointed to `data/` (empty) instead of `backend/data/`
- **Impact**: Migrations ran on wrong (empty) DB, confusing developers
- **Fix**: Updated all migration paths to `../data/signal-gate.db`
- **Prevention**: This document + centralized DB path in `dbManager.ts`

---

## Verification Commands

```bash
# Check active DB has data
sqlite3 backend/data/signal-gate.db "SELECT COUNT(*) FROM pending_predictions;"

# Check root DB is empty (should be 0 or not exist)
ls -lh data/signal-gate.db 2>/dev/null || echo "Not found (good)"

# Verify no code uses wrong path
grep -r "\"../../data/" src/ && echo "FOUND WRONG PATHS!" || echo "OK"
```
