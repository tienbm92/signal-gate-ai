# Implementation Plan — Template (TDD)

> **Template for:** Any implementation plan
> **Created:** 2026-05-24
> **Author:** @lisa

---

## Problem Statement

[1-2 sentences với data: metric, sample size, time period]

---

## Checklist Rules — 2 Loại

### Loại 1: Per-Task Prerequisites — "Đọc docs liên quan"

**MỖI task PHẢI có section này.** Không được code khi chưa đọc.

```markdown
### Task N.X: [Task Name]

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/plans/[research].md` — Section X (topic)
- [ ] `backend/src/[path].ts` — function/class cần sửa
- [ ] `backend/src/config/[file].json` — config section (nếu có)
- [ ] `backend/src/__tests__/[existing].test.ts` — tests hiện tại (nếu extend)
```

Tick `[x]` sau khi đọc xong. Không code khi còn `[ ]`.

### Loại 2: Plan-Level Checklist — Verification (1 checklist cho CẢ plan)

**Đặt ở cuối plan, sau TẤT CẢ phases.** Tick sau khi hoàn tất từng mục.

```markdown
## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN)
- [ ] All tests pass: X/X
- [ ] Edge cases covered: empty, undefined, boundary values
- [ ] Integration tests (if applicable)

**Build:**
- [ ] TypeScript compile: `npx tsc --noEmit` → 0 errors
- [ ] Full build: `npm run compile` → 0 errors

**Code Review:**
- [ ] `@code-reviewer` agent review complete
- [ ] No config regressions (Zod schema validates)
- [ ] Rollback plan documented

**Deploy Verification:**
- [ ] Backend restart clean
- [ ] Health check: `curl localhost:3101/health` → OK
- [ ] Log check: expected patterns present, no unexpected errors
- [ ] SQL verification (if DB changes): queries return expected results
```

---

## TDD Flow — Áp dụng cho MỖI task

```
Task N.X: Đọc docs → RED → GREEN → (next task)
```

Code review KHÔNG nằm trong mỗi task — nó ở **Plan-Level Checklist** cuối plan.

---

## Phase N: [Phase Name]

**Goal:** [1 sentence]
**Expected impact:** [metric change]
**Risk:** LOW / MEDIUM / HIGH

### Task N.1: Write Unit Tests (RED)

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/plans/[research].md` — Section X (data findings to validate)
- [ ] `backend/src/[path]/__tests__/[existing].test.ts` — existing tests to extend (nếu có)
- [ ] `backend/src/[dependency].ts` — dependency interfaces/types

**Test file:** `backend/src/[path]/__tests__/[feature].test.ts` (new hoặc extend)

```typescript
describe('[Feature Name]', () => {
  it('should [expected positive behavior]', () => {
    // Given: [setup]
    // When: [action]
    // Then: [assertion]
  });

  it('should NOT [negative case]', () => {
    // Given: [setup]
    // When: [action]
    // Then: [assertion]
  });

  it('should handle [edge case]', () => {
    // Given: [setup]
    // When: [action]
    // Then: [assertion]
  });
});
```

**Run:** `cd backend && npx jest src/[path]/__tests__/[feature].test.ts`
**Expected:** **ALL FAIL** (RED) — code chưa có.
**Confirm:** 0/N tests pass → đúng, chuyển sang Task N.2.

### Task N.2: Write Implementation Code (GREEN)

**Prerequisites — Đọc docs liên quan:**
- [ ] Task N.1 completion — tests đã viết và confirm fail
- [ ] `backend/src/[path].ts` — file cần sửa, function/class cần implement
- [ ] `backend/src/config/[file].json` — config change (nếu có)
- [ ] `backend/src/[dependency].ts` — dependency files

**Files to implement:**
- `backend/src/[path].ts` — [description]
- `backend/src/config/[file].json` — [description]

**Implementation details:**
```typescript
// Code snippet hoặc config change
```

**Run:** `cd backend && npx jest src/[path]/__tests__/[feature].test.ts`
**Expected:** **ALL PASS** (GREEN) — N/N tests pass.

### Task N.3: Verify Deploy

```sql
-- SQL query to verify after deploy
-- Expected: [result]
```

OR

```bash
# Log check command after deploy
# Expected: [log pattern]
```

---

## Phase N+1: [Next Phase Name]

**Goal:** [1 sentence]

### Task N+1.1: [Task Name]

**Prerequisites — Đọc docs liên quan:**
- [ ] `docs/plans/[file].md` — Section X (topic)
- [ ] `backend/src/[path].ts` — function/class cần sửa

...

---

## Plan-Level Checklist

**Code Quality:**
- [ ] TypeScript strict: naming conventions, error handling, no `any`
- [ ] No duplicate logic — reuse existing utilities
- [ ] Thread safety: no race conditions in async flows

**Tests:**
- [ ] Unit tests written (RED → GREEN)
- [ ] All tests pass: [X]/[X]
- [ ] Edge cases covered: empty, undefined, boundary values
- [ ] Integration tests (if applicable)

**Build:**
- [ ] TypeScript compile: `npx tsc --noEmit` → 0 errors
- [ ] Full build: `npm run compile` → 0 errors

**Code Review:**
- [ ] `@code-reviewer` agent review complete
- [ ] No config regressions (Zod schema validates)
- [ ] Rollback plan documented

**Deploy Verification:**
- [ ] Backend restart clean
- [ ] Health check: `curl localhost:3101/health` → OK
- [ ] Log check: expected patterns present, no unexpected errors
- [ ] SQL verification (if DB changes): queries return expected results

---

## Deployment Order

| Step | Phase | Tasks | Risk | Rollback |
|------|-------|-------|------|----------|
| 1 | Phase N | N.1-N.3 | LOW | Revert config |
| 2 | Phase N+1 | N+1.1-N+1.3 | MEDIUM | Revert code |

---

## Success Criteria

| Metric | Current | Target |
|--------|---------|--------|
| [metric name] | [value] | [target] |
| Unit tests | 0 | **X/X pass** |
| Plan checklist | 0/X | **X/X complete** |

---

## Related Docs

| Doc | Purpose |
|-----|---------|
| `docs/plans/[research].md` | Data analysis, root cause |
| `backend/docs/[architecture].md` | System design |
| `backend/src/config/[file].json` | Config reference |
