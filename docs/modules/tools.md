# Tools Module Documentation

> **Folder**: `backend/src/tools/`
> **Purpose**: Agent tools cung cấp cho các AI agents

## Overview

Module Tools chứa các công cụ (tools) được cung cấp cho AI agents thông qua hệ thống function calling. Các công cụ này cho phép agents tương tác với hệ thống, đọc file, gọi API, và thực hiện các hành động phức tạp.

## Architecture

```
src/tools/
├── fileTools.ts              (File system operations)
├── marketTools.ts            (Market data và analysis tools)
├── tradingTools.ts           (Trading operations và risk management)
├── memoryTools.ts            (Memory và knowledge base operations)
├── interAgentTools.ts        (Agent-to-agent communication tools)
└── toolsRegistry.ts          (Tool registry và factory)
```

## Core Tools Categories

### 1. File Tools (`fileTools.ts`)
- `list_dir(relative_path)`: Liệt kê danh sách các file và thư mục con trong một đường dẫn
- `read_file(relative_path)`: Đọc nội dung văn bản của một tệp cụ thể

### 2. Market Tools (`marketTools.ts`)
- `fetch_market_data(symbol, timeframe, limit)`: Lấy dữ liệu giá và nến (OHLCV) của một mã giao dịch với cache tự động

### 3. Trading Tools (`tradingTools.ts`)
- `create_market_order(symbol, side, amount)`: Đặt lệnh thị trường (BUY/SELL) với Hard-Rule Guard
- `set_stop_loss(symbol, stopPrice, side)`: Đặt lệnh dừng lỗ (Stop-Loss) cho một vị thế đang mở

### 4. Memory Tools (`memoryTools.ts`)
- `read_memory_index()`: Đọc bản đồ thư mục Memory (global_index.md)
- `save_lesson_learned(category_folder, filename, content)`: Lưu kinh nghiệm trade dạng Markdown
- `save_trade_post_mortem(...)`: Lưu phân tích có cấu trúc sau lệnh thua vào DB
- `get_lessons_for_symbol(symbol, limit)`: Lấy danh sách bài học cho một cặp coin
- `get_lessons_by_tag(tag, limit)`: Tìm bài học theo root_cause_tag
- `get_golden_rules(symbol)`: Lấy các Golden Rule đang active cho một symbol
- `upsert_golden_rule(...)`: Tạo hoặc cập nhật một Golden Rule
- `get_agent_leaderboard(symbol)`: Xem bảng xếp hạng độ chính xác của từng Agent tại một cặp coin
- `get_symbol_profile(symbol)`: Lấy hồ sơ đặc tính của một coin
- `get_all_symbol_summaries()`: Lấy bảng tổng quan tất cả cặp coin

## Tool Registration

Tất cả tools được đăng ký trong `tools/index.ts` và được inject vào từng agent qua `agent.tools` property.

## Security & Permissions

- Mỗi tool có mức độ permission riêng (read/write/execute)
- Các tools nhạy cảm (trading) yêu cầu additional authentication
- Logging toàn bộ tool calls để audit và debug

## Best Practices

1. **Type Safety**: Tất cả tools có Zod validation cho parameters
2. **Error Handling**: Exception được bắt và wrap thành user-friendly messages
3. **Rate Limiting**: Các tools tốn tài nguyên có rate limiting
4. **Caching**: Các tools expensive có caching cơ chế