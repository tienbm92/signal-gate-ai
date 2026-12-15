# Case Study: Copilot ACP Premium Quota Leak & Model Locking Fix

**Date**: 2026-03-08  
**Component**: `backend/src/core/providers/CopilotACPProvider.ts`  
**Severity**: 🔴 Critical — Tiêu hao quota premium không kiểm soát được  

---

## 1. Mô Tả Lỗi

### Triệu chứng

Team AI Agent trong hệ thống **Signal Gate AI** đang tiêu hao quota premium của Copilot CLI (300 req/month) một cách không kiểm soát, mặc dù `config/models.yaml` đã cấu hình rõ ràng các agent high-frequency (`gate`, `scout`, `momentum`) dùng model **0x FREE** (`gpt-5-mini`, `gpt-4.1`).

### Nguyên nhân gốc rễ (Root Cause)

`CopilotACPProvider` triển khai theo mô hình **Singleton Process** — chỉ spawn **một** process Copilot CLI duy nhất cho toàn bộ session, và mọi request đều share process đó. Vấn đề nằm trong phương thức `session/prompt`:

```typescript
// ❌ Code cũ — KHÔNG pass modelId vào session/prompt
this._send({
    jsonrpc: '2.0', id: msgId,
    method: 'session/prompt',
    params: {
        sessionId,
        prompt: [{ type: 'text', text: fullPrompt }]
        // modelId bị comment out vì gây -32603 Internal error
    }
});
```

**Hệ quả:** Copilot ACP CLI không nhận được thông tin model cần dùng → tự fallback về **model mặc định của phiên IDE** (thường là `claude-sonnet-4.6` hoặc `gpt-4o` — cả hai đều là **premium, tốn quota**).

Mặc dù logs ghi `model=gpt-5-mini` nhưng đó chỉ là giá trị lấy từ config local, **không phải model thực tế Copilot CLI đang dùng**.

---

## 2. Phân Tích Kỹ Thuật

### Tại sao không pass modelId vào `session/prompt`?

Thử pass `modelId` vào `session/prompt` params gây ra lỗi JSON-RPC `-32603 Internal Error` từ Copilot ACP binary. Đây là limitation của ACP protocol version hiện tại — model selection qua `session/prompt` không được support.

### Cách đúng để set model trong ACP mode

Copilot CLI hỗ trợ flag `--model` **lúc khởi chạy process**:

```bash
# Set model cứng ngay khi spawn
copilot --acp --allow-all-tools --model gpt-5-mini
```

Flag này được binary respect và lock model cho toàn bộ session của process đó.

---

## 3. Giải Pháp Triển Khai

### Kiến trúc mới: Multi-Process Per Model (Map Cache)

Thay vì 1 Singleton Process, refactor thành **Factory quản lý nhiều process**, mỗi model có 1 process riêng:

```
Request(model="gpt-5-mini")
    ↓
CopilotACPProvider._processes.get("gpt-5-mini")
    ├─ Nếu chưa có → spawn process mới: copilot --acp --model gpt-5-mini
    └─ Nếu đã có  → REUSE process cũ (không spawn thêm)
    ↓
Process gpt-5-mini (locked, không thể dùng model khác)
```

### Tại sao đúng?

| Yêu cầu | Giải pháp |
|---|---|
| Model A chỉ dùng model A | `--model` flag lock cứng khi spawn |
| Request 2 cùng model A → không spawn mới | `Map<modelId, process>` cache process |
| Phát hiện khi flag bị CLI ignore | `ACPModelMismatchError` hard error |

### Files thay đổi

| File | Thay đổi |
|---|---|
| `backend/src/core/providers/CopilotACPProvider.ts` | Refactor Singleton → Map cache + `--model` flag + `ACPModelMismatchError` |
| `backend/src/core/providers/index.ts` | Export `ACPModelMismatchError` |
| `backend/package.json` | Thêm `dev` + `test:model` scripts |
| `backend/src/test-acp-model.ts` | Test verify model lock + process reuse |

---

## 4. Verification & Test Results

### Test 1: Model Lock + Process Reuse

```
Model yêu cầu: gpt-5-mini

Request 1: 🚀 Spawn process mới → elapsed=9,778ms
  processes count : 1
  response.model  : gpt-5-mini ✅

Request 2: (reuse, KHÔNG spawn mới) → elapsed=1,422ms ← nhanh 7x
  processes count : 1  ← vẫn 1 process
  response.model  : gpt-5-mini ✅
```

**4/4 assertions PASS.**

### Test 2: Debug 3 Combo ACP Flags

```
✅ A: --acp --allow-all-tools + autopilot  → "QUOTA_TEST_OK" (11.5s)
✅ B: --acp only + autopilot               → "QUOTA_TEST_OK" (12.4s)
✅ C: --acp --allow-all-tools + agent mode → "QUOTA_TEST_OK" (12.1s)
```

Tất cả 3 combo đều work. Lỗi `402 No Quota` ở bước test trung gian là do **Copilot rate limit tạm thời** khi gửi request quá liên tiếp — không phải lỗi cấu hình.

---

## 5. Lessons Learned

### ✅ Do (nên làm)

1. **Lock model tại spawn time** — Pass `--model` flag khi khởi chạy CLI process, không phải trong từng request.
2. **Hard error khi model lệch** — Không bao giờ silently fallback sang model khác. `ACPModelMismatchError` phải propagate nguyên vẹn lên trên.
3. **Test process reuse bằng `Map.size`** — Dùng subclass để expose private field `_processes.size` trong unit test, không cần refactor production code.
4. **Debug nhiều combo** — Khi nghi ngờ lỗi config, test toàn bộ combo (flag × session type) trước khi kết luận.

### ❌ Don't (không nên làm)

1. **Không pass modelId vào `session/prompt`** — Gây `-32603 Internal Error`, không được ACP protocol support.
2. **Không Singleton process cho multi-model system** — Không thể lock model nếu dùng chung 1 process.
3. **Không tin vào localValue mà không verify** — Log `model=gpt-5-mini` nhưng thực tế CLI có thể dùng model khác nếu không lock đúng cách.

### 📐 Design Principle rút ra

> **CLI-based LLM providers phải lock model tại process level, không phải request level.**  
> ACP protocol không có cơ chế chọn model per-request — model binding phải là **process-level contract**.

---

## 6. Chạy Test Lại

```bash
cd signal-gate-ai/backend

# Test model lock + process reuse (2 requests)
npm run test:model

# Debug 402 quota issues (test 3 combo ACP flags)
npx ts-node -T src/debug-acp-quota.ts
```
