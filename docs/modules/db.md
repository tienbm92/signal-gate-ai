# Database Module Documentation

> **Folder**: `backend/src/db/`
> **Purpose**: SQLite database layer cho toàn bộ hệ thống

## Overview

Database là tầng truy xuất dữ liệu sử dụng SQLite thông qua sql.js WASM:
- Kết nối và quản lý SQLite database
- Schema initialization
- Repository pattern cho các entity
- CRUD operations

## Architecture

```
src/db/
├── database.ts               (Singleton connection manager)
├── schema.sql               (Database schema definition)
└── initDb.ts                (Initialization và migration)
```

## Core Components

### 1. Database Connection (`database.ts`)

| Method | Description |
|--------|-------------|
| `AppDatabase.getInstance()` | Singleton pattern |
| `getDb()` | Trả về connection instance |
| `init()` | Khởi tạo database và bảng |
| `execute()` | Thực thi SQL |
| `prepare()` | Prepared statement |

### 2. Schema (`schema.sql`)

Bảng chính:

| Table | Purpose |
|-------|---------|
| `trades` | Lịch sử lệnh giao dịch |
| `agent_performance` | Hiệu suất AI agents |
| `sessions` | Phiên giao dịch |
| `post_mortem` | Phân tích sau lệnh thua |
| `distilled_rules` | Rules đã distill từ learning |
| `agent_symbol_stats` | Thống kê agent theo symbol |
| `market_cache` | Cache dữ liệu thị trường |
| `pending_predictions` | Predictions chờ entry (có version field cho optimistic locking) |
| `open_positions` | Positions đang mở (có version field) |
| `symbol_cooldowns` | Symbol cooldown tracking |
| `trade_insights` | Learning insights từ closed trades |
| `agent_stats` | Credit score, WR20, shadow ban status |
| `distilled_rules` | Distilled rules từ LearningEngine |

### 3. Repositories

| Repository | Entity |
|------------|--------|
| `TradeRepository` | Trades |
| `AgentRepository` | Agent performance |
| `MemoryRepository` | Memory và lessons |
| `MarketRepository` | Market cache |
| `AgentStatRepository` | Agent statistics |

## Key Features

| Feature | Description |
|---------|-------------|
| SQLite WASM | sql.js — không cần database server |
| Prepared Statements | Ngăn SQL injection |
| Transaction Support | Cho operations phức tạp |
| Optimistic Locking | Version field trên pending_predictions + open_positions |

## DB Path

```
backend/data/signal-gate.db
```

> **Lưu ý:** Path là `backend/data/signal-gate.db` (trong project root), KHÔNG phải `data/signal-gate.db` ở root folder.

## Integration Points

- `memory/` — Lưu trữ dữ liệu lâu dài
- `evolution/` — Insights và agent performance
- `execution/` — Thông tin lệnh
- `position/` — Predictions và positions
