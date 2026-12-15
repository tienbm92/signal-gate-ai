# AI Implementation Workflow — Signal Gate AI

> Flow bắt buộc AI phải đi qua khi implement bất kỳ task nào — không skip bước nào

---

## Quy tắc

**AI KHÔNG được code ngay khi nhận task.** Phải đi qua workflow này theo thứ tự.

```
NHẬN TASK → PRE-CODE → CODE → SELF-VERIFY → REVIEW → COMMIT
              ↓            ↓         ↓          ↓         ↓
         Đọc docs      Viết code   Check     Cross-    Push git
         Plan impl     + Tests     quality   check
```

---

## Phase 1: PRE-CODE (Đọc → Plan)

### Step 1.1: Identify Task

```markdown
Task: Phase ___, Task #___: ________________________
Pattern tag: ________________________
Files cần tạo/sửa: ________________________
```

### Step 1.2: Read Required Docs

**BẮT BUỘC đọc theo thứ tự:**

1. **Pattern** — `docs/architecture/design-patterns.md` → section pattern của task
2. **Architecture** — docs path từ "Input từ docs" column trong task list
3. **Conventions** — `docs/standards/coding-conventions.md` → sections liên quan
4. **Workflow** — nếu task thuộc workflow: `docs/architecture/workflows/*.md`

### Step 1.3: Implementation Plan

```markdown
Plan:
1. Files: ________________________
2. Interfaces cần implement: ________________________
3. Input từ: ________________________
4. Output cho: ________________________
5. Edge cases: ________________________
6. Tests: ________________________
```

**⚠️ Không được code nếu chưa có plan.**

---

## Phase 2: CODE (Implement)

### Step 2.1: Write Code

- Pattern từ Step 1.1 → implement đúng interface
- Conventions từ coding-conventions.md → naming, structure, error handling
- Spec từ docs → formula, thresholds, edge cases

### Step 2.2: Write Tests

- File: `backend/src/.../__tests__/fileName.test.ts`
- Structure: Given/When/Then (coding-conventions.md Section 3)
- Cover: happy path + edge cases + error paths

### Step 2.3: Type Check

```bash
npx tsc --noEmit
# → 0 errors bắt buộc
```

---

## Phase 3: SELF-VERIFY (BẮT BUỘC — KHÔNG SKIP)

**AI tự review code mình vừa viết.** Output verification summary.

### Step 3.1: Code Quality Check

Checklist từ `post-coding-verification.md` Section 1:

- [ ] TypeScript strict (no `any`, explicit return types)
- [ ] File structure đúng convention
- [ ] Import order: external → internal → local
- [ ] No `console.log` — dùng logger
- [ ] No magic numbers
- [ ] Error handling: Result pattern (expected) vs throw (unexpected)

### Step 3.2: Pattern Compliance

```
Task pattern: _____________
Read: docs/architecture/design-patterns.md → pattern section

Check:
- [ ] Implement đúng pattern interface?
- [ ] Không violate pattern rule?
- [ ] Không reinvent pattern?
```

### Step 3.3: Business Logic Alignment

```
Read: docs paths từ task "Input từ docs"

Check code vs spec:
- [ ] Formula/math đúng? (Noisy-OR, Weighted Sum, etc.)
- [ ] Thresholds đúng? (min score, PnL zones, etc.)
- [ ] Evidence count đủ? (không thiếu, không thừa)
- [ ] Output format đúng interface?
- [ ] Edge cases spec đã handle?
```

**Nếu code khác spec → flag ngay, KHÔNG commit.**

### Step 3.4: Data Flow Review

```
Upstream (input từ đâu):
- [ ] Input type đúng interface?
- [ ] Input đủ fields?
- [ ] Handle null/undefined?

Downstream (output đi đâu):
- [ ] Output type consumer cần?
- [ ] Output đủ fields?
- [ ] Error case consumer handle được?

Pipeline flow:
- [ ] Layer trước output → layer này input match?
- [ ] Early exit/fail-fast đúng vị trí?
```

### Step 3.5: Integration Check

- [ ] Import đúng nơi, không circular dependency
- [ ] Event name đúng `domain:action` convention
- [ ] API response đúng envelope format
- [ ] DB query có `WHERE user_id = ?`
- [ ] Multi-table operations trong transaction
- [ ] Denormalized user_id ở append-only tables

### Step 3.6: Verification Summary Output

**AI PHẢI output cái này — không được bỏ qua:**

```markdown
### Verification Summary — Task: <task name>

| Step | Status | Notes |
|------|--------|-------|
| 3.1 Code Quality | ✅ / ❌ | |
| 3.2 Pattern | ✅ / ❌ | Pattern: ___ |
| 3.3 Business Logic | ✅ / ❌ | Docs: ___ |
| 3.4 Data Flow | ✅ / ❌ | |
| 3.5 Integration | ✅ / ❌ | |

Issues (nếu có): ________________________
Resolution: ________________________

**Kết luận:** PASS → Phase 4 / FAIL → fix trước
```

**Nếu bất kỳ step nào ❌ → fix → re-verify. Không proceed khi còn fail.**

---

## Phase 4: REVIEW (Cross-Check)

### Step 4.1: Git Diff Review

```bash
git diff
# Check: changes đúng scope, no secrets, no debug code
```

### Step 4.2: Test Run

```bash
npm test -- --testPathPattern=<task>
# → Tất cả tests pass
```

### Step 4.3: Business Logic Cross-Check

```markdown
Đối chiếu code với docs spec 1 lần cuối:

Docs nói: ________________________
Code làm: ________________________
Match: ✅ / ❌

Nếu ❌ → fix → quay lại Phase 3
```

---

## Phase 5: COMMIT

### Step 5.1: Commit Message Format

```
<type>: <description> — phase <#> task <#>

Verification:
- Pattern: ___ — compliant
- Business logic: ___ — aligned
- Data flow: ___ → ___ — correct

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

### Step 5.2: Commit

```bash
cd signal-gate-ai
git add <files>
git commit -m "<message>"
```

---

## Full Flow Diagram

```
┌─────────────────────────────────────────────────┐
│ PHASE 1: PRE-CODE                               │
│ 1.1 Identify task (phase, #, pattern, files)    │
│ 1.2 Read docs (pattern + architecture + conv)   │
│ 1.3 Plan implementation                         │
├─────────────────────────────────────────────────┤
│ PHASE 2: CODE                                   │
│ 2.1 Write code (pattern + conventions + spec)   │
│ 2.2 Write tests (given/when/then)               │
│ 2.3 npx tsc --noEmit → 0 errors                 │
├─────────────────────────────────────────────────┤
│ PHASE 3: SELF-VERIFY ← BẮT BUỘC, KHÔNG SKIP    │
│ 3.1 Code quality checklist                      │
│ 3.2 Pattern compliance check                    │
│ 3.3 Business logic alignment (code vs docs)     │
│ 3.4 Data flow review (upstream + downstream)    │
│ 3.5 Integration check (events, API, DB)         │
│ 3.6 Output verification summary                 │
├─────────────────────────────────────────────────┤
│ PHASE 4: REVIEW                                 │
│ 4.1 git diff review                             │
│ 4.2 npm test                                    │
│ 4.3 Business logic cross-check                  │
├─────────────────────────────────────────────────┤
│ PHASE 5: COMMIT                                 │
│ 5.1 Commit message (với verification summary)   │
│ 5.2 git commit                                  │
└─────────────────────────────────────────────────┘
```

---

## Enforcement Rules

1. **Phase 3 không được skip** — AI phải output verification summary
2. **Verification summary phải có đủ 5 steps** — thiếu = fail
3. **Nếu ❌ ở bất kỳ step nào → fix → re-verify** — không bypass
4. **Commit message phải có verification summary** — không commit nếu không có
5. **Code khác spec docs → KHÔNG commit** — flag issue, đợi user decision

---

## Quick Reference

| Cần gì | Đọc file nào |
|--------|-------------|
| Pattern rules | `docs/architecture/design-patterns.md` |
| Coding style, error handling, testing | `docs/standards/coding-conventions.md` |
| Self-verify checklist | `docs/standards/post-coding-verification.md` |
| Workflow này (file đang đọc) | `docs/standards/ai-implementation-workflow.md` |
