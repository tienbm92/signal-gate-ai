# Verification Tasks

Persistent tasks — AI đọc + execute mỗi SOC cycle. Tự động đánh dấu `[x]` khi expected met.

---

## 📋 Hướng dẫn AI

**Mỗi cycle:**
1. Đọc file này → tìm `[ ]` tasks → execute từng task → report pass/fail
2. Expected met? → Đổi `[ ]` → `[x]`, ghi `✅ Verified: YYYY-MM-DD cycle #___`
3. `[x]` tasks → Skip (giữ cho audit trail)
4. User yêu cầu thêm task → append xuống cuối, format:
   ```
   ### [ ] <Tên task>
   Run: <commands/queries cần chạy mỗi cycle>
   Expected: <condition để đánh giá pass/fail>
   ```
5. User yêu cầu xóa task → xóa cả block task đó

---

## Active Tasks

<!-- AI: Thêm tasks mới xuống dưới đây -->

## Completed Tasks

<!-- AI: Chuyển [x] tasks xuống đây, giữ cho audit trail -->
