# Discord Integration — Hướng dẫn cài đặt

> Nhận thông báo real-time từ Signal Gate AI qua Discord webhooks.

## Tổng quan

Signal Gate AI gửi thông báo lên Discord qua webhook URLs. Mỗi loại message có channel riêng.

## Channels

| Channel | Mục đích | Nội dung |
|---------|----------|----------|
| **#signals** | Trading signals | Gate scores, trade decisions (entry/exit) |
| **#discussion** | AI conversation logs | Batch Lead reasoning, session markers |
| **#monitor** | Position alerts | PnL warnings, SL updates, emergency closes |
| **#errors** | System errors | Worker failures, API timeouts, DB issues |

> Nếu không set webhook cho `discussion`/`monitor` → messages fallback về `#signals`.

---

## Bước 1: Tạo Discord Server

1. Mở Discord → "+" (Add a Server) → **Create My Own** → đặt tên
2. Server sẽ có channel `#general` mặc định

## Bước 2: Tạo Channels

Tạo 4 text channels:

- `#signals` — Trading signals
- `#discussion` — AI conversation logs
- `#monitor` — Position alerts (tùy chọn)
- `#errors` — System errors (tùy chọn)

## Bước 3: Tạo Webhook

Cho mỗi channel:

1. Edit Channel (⚙️) → **Integrations** → **Webhooks** → **New Webhook**
2. Đặt tên (ví dụ: `Signal Gate Bot`)
3. **Copy Webhook URL**

Webhook URL: `https://discord.com/api/webhooks/<WEBHOOK_ID>/<WEBHOOK_TOKEN>...`

## Bước 4: Cấu hình

Mở `config/secrets.yaml` và paste webhook URLs:

```yaml
discord:
  enabled: true
  webhooks:
    signals: "https://discord.com/api/webhooks/YOUR_SIGNALS_WEBHOOK"
    discussion: "https://discord.com/api/webhooks/YOUR_DISCUSSION_WEBHOOK"
    monitor: "https://discord.com/api/webhooks/YOUR_MONITOR_WEBHOOK"
    errors: "https://discord.com/api/webhooks/YOUR_ERRORS_WEBHOOK"
```

> `secrets.yaml` đã được gitignore. KHÔNG commit webhook URLs.

## Bước 5: Kiểm tra

1. Start hệ thống: `cd backend && npm start`
2. Chờ ScannerWorker cycle hoàn tất (~7-8 phút)
3. Kiểm tra Discord:
   - `#signals`: Gate scores + trade decisions
   - `#discussion`: AI conversation logs (Lead analysis)
   - `#errors`: (nếu có lỗi)

---

## Flow Messages

Khi ScannerWorker hoàn tất cycle:

### 1. Batch Lead → `#discussion`

```
Cycle #X — 3 predictions:
  BTCUSDT: LONG (HIGH) — target 98,000
  ETHUSDT: SKIP
  SOLUSDT: SHORT (MEDIUM) — target 175
```

### 2. EntryWorker → `#signals`

```
ENTRY LONG BTCUSDT @ 96,500
SL: 94,200 | TP: 101,000
Leverage: 3x | Size: 0.15 BTC
Gate Score: 7/10 | Edge: 0.57
```

### 3. PositionWorker → `#monitor`

```
BREAKEVEN BTCUSDT — PnL +1.2%
SL moved to entry: 96,500
```

### 4. System Errors → `#errors`

```
ScannerWorker cycle #X failed:
API timeout after 180s
```

---

## Tắt Discord

```yaml
discord:
  enabled: false
```

Hoặc xóa toàn bộ block `discord:` — system sẽ skip notifications (không lỗi).

---

## Troubleshooting

| Vấn đề | Giải pháp |
|--------|-----------|
| Không nhận notification | Kiểm tra `enabled: true` + webhook URL đúng |
| 401 Unauthorized | Webhook URL expire → tạo mới |
| Rate limited | Discord giới hạn 30 requests/minute/webhook — bình thường không bị |
| Message bị cắt | Discord field value max 1024 chars — system tự truncate |

---

**File:** `backend/src/observation/discordWebhook.ts`
