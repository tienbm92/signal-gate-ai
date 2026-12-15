# Rules — Auto Commit Policy

## 🔄 Always Commit After Changes

**Rule:** Sau MỖI lần sửa code, PHẢI commit ngay. Không được để code thay đổi mà không commit.

### Workflow
1. Sửa xong code → `git add -A`
2. `git commit -m "type: mô tả ngắn"`
3. `git push` (nếu có upstream)

### Commit message format
```
type: mô tả ngắn

- chi tiết thay đổi 1
- chi tiết thay đổi 2
```

Types:
- `fix:` — Sửa bug
- `feat:` — Thêm tính năng
- `refactor:` — Tái cấu trúc code
- `chore:` — Dọn dẹp, config, docs
- `perf:` — Tối ưu hiệu năng

### Why?
- Quên commit = mất code khi crash/restart
- Commit thường xuyên = dễ revert nếu có vấn đề
- Git history rõ ràng = dễ debug sau này

### When to commit
- Sau mỗi file sửa xong
- Trước khi restart service
- Trước khi test
- Cuối mỗi session làm việc
