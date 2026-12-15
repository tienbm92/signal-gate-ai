# Post-Coding Verification — Signal Gate AI

> Flow bắt buộc SAU KHI CODE, TRƯỚC KHI COMMIT

---

## Quy tắc

**SAU KHI CODE XONG 1 TASK → PHẢI qua 4 bước verification này TRƯỚC KHI commit.**

Không được bỏ qua bước nào. Không được "fix nhanh rồi commit sau."

---

## Bước 1: Self-Review Code (AI tự review code mình vừa viết)

### 1.1 Code Quality Checklist

- [ ] `npx tsc --noEmit` → 0 errors
- [ ] Không có `any` type — dùng `unknown` nếu cần
- [ ] Mọi function có return type explicit
- [ ] Không có `console.log` — dùng logger
- [ ] Không có magic number — extract constant hoặc config
- [ ] File structure đúng convention: imports → types → constants → functions → classes
- [ ] Import order: external → internal → local (blank line giữa各组)

### 1.2 Pattern Compliance

```
Task này thuộc pattern nào? (check phase task list → cột Pattern)

Pattern: _____________

Check pattern-specific rules (xem docs/architecture/design-patterns.md):
- [ ] Có implement đúng interface của pattern?
- [ ] Có violate pattern rule nào không?
- [ ] Có reinvent pattern đã define không?
```

### 1.3 Error Handling

- [ ] Expected failures (order reject, insufficient balance) → Result pattern
- [ ] Unexpected errors (bug, invariant violation) → throw custom error class
- [ ] Retry strategy đúng category? (Section 2 coding-conventions.md)

### 1.4 Data Safety

- [ ] Mọi DB query có `WHERE user_id = ?`
- [ ] Không log API keys, JWT, PII
- [ ] Multi-table operations trong transaction
- [ ] Audit log ghi config change / state change

---

## Bước 2: Business Logic Review (Compare Code vs Docs Spec)

### 2.1 Identify Docs Paths

```
Task này implement cái gì? → Tìm docs path tương ứng:

| Task Area | Docs Path |
|-----------|-----------|
| L1 MFR evidence/calculator | docs/architecture/scoring-system/layer1-market-regime.md |
| L2 Direction evidence/calculator | docs/architecture/scoring-system/layer2-market-direction.md |
| L3 Signal scoring | docs/architecture/scoring-system/layer3-signal-quality.md |
| L4 Decision Tree | docs/architecture/scoring-system/layer4-direction-decision.md |
| L5 Entry Cascade | docs/architecture/scoring-system/layer5-entry-confirmation.md |
| L6 State Machine | docs/architecture/scoring-system/layer6-position-management.md |
| L7 Learning | docs/architecture/scoring-system/layer7-learning.md |
| Database schema/migration | docs/database/index.md |
| Multi-tenant/auth | docs/architecture/multi-tenant/index.md |
| Exchange adapter | docs/architecture/exchange/index.md |
| Security (encryption, auth) | docs/architecture/security/index.md |
| Workflow (entry/position/recon) | docs/architecture/workflows/*.md |
```

### 2.2 Verify Against Spec

```
Đọc docs path ở trên → compare với code vừa viết:

- [ ] Có đủ evidence/detector theo spec? (không thiếu, không thừa)
- [ ] Formula/math đúng spec? (Noisy-OR, Weighted Sum, confidence calculation)
- [ ] Thresholds/values đúng spec? (min score, PnL zones, trailing multiplier)
- [ ] Output format đúng spec? (interface fields, enum values)
- [ ] Edge cases spec đã handle? (SKIP conditions, early exit, fallback)
```

### 2.3 Common Violations

| Violation | Example | Fix |
|-----------|---------|-----|
| Wrong formula | `P = sum(weights)` thay vì `P = 1 - Π(1 - w_i × P_i)` | Đọc lại docs formula |
| Missing evidence | L1 chỉ có 5/7 evidence | Check evidence table trong docs |
| Wrong threshold | L5 Tier 1 score >= 50 (spec là >= 35) | Sync với docs spec |
| Extra logic thêm | Thêm evidence không có trong docs | Bỏ — AI hallucination |
| Wrong enum value | `Direction.UP` (spec là `BULLISH`) | Sync với docs enum |

---

## Bước 3: Data Flow Review (Trace Input → Output)

### 3.1 Upstream Check (Input từ đâu?)

```
Function/Module này nhận input từ đâu?

Input: ________________________
Source: ☐ Domain output  ☐ DB query  ☐ Exchange API  ☐ Config  ☐ Event

- [ ] Input type đúng interface?
- [ ] Input có đủ fields cần thiết?
- [ ] Input validation (Zod schema / type check)?
- [ ] Handle null/undefined/empty input?
```

### 3.2 Downstream Check (Output đi đâu?)

```
Function/Module này output đi đâu?

Output: ________________________
Consumer: ☐ Domain khác  ☐ DB write  ☐ Exchange order  ☐ Event emit  ☐ API response

- [ ] Output type đúng interface consumer cần?
- [ ] Output có đủ fields consumer mong đợi?
- [ ] Error case consumer đã handle?
```

### 3.3 Pipeline Flow Check

Nếu task nằm trong pipeline (Market → Signal → Decision → Entry → Position → Learning):

```
Current layer: _______________

- [ ] Layer trước đã pass output đúng format?
- [ ] Layer này xử lý đúng input từ layer trước?
- [ ] Layer này output đúng format cho layer sau?
- [ ] Early exit/fail-fast đúng vị trí? (không chạy layer sau nếu layer trước fail/SKIP)
```

### 3.4 State Flow Check

Nếu task liên quan state machine (Position states, Exchange health):

```
- [ ] Mọi state transition có trong allowed list?
- [ ] Có handle illegal transition? (reject, log, alert)
- [ ] Có track state history? (audit log / state log)
- [ ] Có edge case: state không xác định từ DB? (recover, default state)
```

---

## Bước 4: Integration Check (Wiring đúng không?)

### 4.1 Import/Wiring

- [ ] Module được import đúng nơi cần (không circular dependency)
- [ ] Dependency injection đúng pattern (interface injection, không hardcode implementation)
- [ ] Config được inject từ caller (không hardcode trong domain)

### 4.2 Event Integration

Nếu task emit hoặc consume event:

- [ ] Event name đúng `domain:action` convention? (Section 7 coding-conventions.md)
- [ ] Event payload đủ fields?
- [ ] Handler subscribe đúng event?
- [ ] Không có domain gọi handler trực tiếp (phải qua EventEmitter)

### 4.3 API Integration

Nếu task tạo API endpoint:

- [ ] Route có auth middleware?
- [ ] Response format đúng envelope? (Section 4 coding-conventions.md)
- [ ] Error handling trả đúng error code?
- [ ] Rate limit áp dụng?
- [ ] WHERE user_id = ? ở mọi DB query

### 4.4 Database Integration

Nếu task liên quan DB:

- [ ] Dùng repository, không raw Drizzle trong domain
- [ ] Transaction-safe cho multi-table operations
- [ ] Column types đúng spec? (DECIMAL cho prices, TEXT cho timestamps)
- [ ] Denormalized user_id ở append-only tables?

---

## Verification Output

Sau khi qua 4 bước, AI PHẢI output summary:

```markdown
### Verification Summary — Task: <task name>

**Bước 1: Self-Review** ✅/❌
- Pattern: <pattern name> — compliant/violation: <detail>
- Error handling: Result pattern / throw — OK/issue: <detail>
- Data safety: user_id filter / no secrets in log — OK/issue: <detail>

**Bước 2: Business Logic** ✅/❌
- Docs path: <path>
- Spec alignment: OK/violation: <detail>
- Formula/thresholds: correct/incorrect: <detail>

**Bước 3: Data Flow** ✅/❌
- Upstream: <source> → input type OK/issue
- Downstream: output → <consumer> type OK/issue
- Pipeline/State flow: OK/issue: <detail>

**Bước 4: Integration** ✅/❌
- Import/wiring: OK/issue
- Events: OK/issue
- API/DB: OK/issue

**Kết luận:** PASS → commit / FAIL → fix trước
```

---

## Khi nào SKIP verification?

**KHÔNG BAO GIỜ SKIP.** Không có ngoại lệ.

Ngay cả "fix 1 dòng" cũng phải qua Bước 1 (self-review) — vì 1 dòng sai có thể break cả pipeline.

---

## Quick Reference

| Cần verify... | Đọc Section |
|---------------|-------------|
| Code quality | Section 1 (coding-conventions.md) |
| Pattern compliance | docs/architecture/design-patterns.md |
| Business logic | docs path tương ứng (Section 2.1 table) |
| Data flow | Section 3 (file này) |
| Integration | Section 4 (file này) |
| Error handling | Section 2 (coding-conventions.md) |
| Event naming | Section 7 (coding-conventions.md) |
| API format | Section 4 (coding-conventions.md) |
