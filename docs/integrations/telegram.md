# Telegram Integration — News Collection

> Thu thập tin tức trading từ Telegram public channels qua web scraping.
> KHÔNG cần bot membership, KHÔNG cần Bot API token.

---

## Cách hoạt động

```
Telegram Public Channel (vd: @ThuanCapital)
    │
    ▼
Web scrape: https://t.me/s/{channel}
    │  (public preview page, không cần auth)
    ▼
Parse HTML → extract messages
    │  regex: data-post, datetime, message text
    ▼
Analyze: sentiment + impact + symbols
    │  keyword-based (VI + EN)
    ▼
→ NewsItem[] → merge vào news pipeline
```

---

## Config

```yaml
# config/my-settings.yaml
telegram:
  channels: ["@ThuanCapital", "@AnotherChannel"]
  pollIntervalSeconds: 60
  enabled: true
```

| Field | Default | Mô tả |
|-------|---------|--------|
| `channels` | `[]` | Danh sách public channels |
| `pollIntervalSeconds` | 60 | Poll interval (giây) |
| `enabled` | false | Bật/tắt (auto-enable khi có channels) |

---

## Sentiment Analysis (Keyword-based)

### Bullish Keywords

```
mua, long, tăng, pump, breakout, bullish, moon,
buy, uptrend, rally, surge, accumulate
```

### Bearish Keywords

```
bán, short, giảm, dump, sập, bearish, crash,
sell, downtrend, plunge, liquidation, collapse
```

### Impact Detection (Urgency)

```
khẩn cấp, breaking, alert, warning, urgent,
cảnh báo, quan trọng, critical
```

---

## Symbol Extraction

| Pattern | Ví dụ | Output |
|---------|-------|--------|
| `$BTC` | "$BTC đang pump" | `BTCUSDT` |
| `BTCUSDT` | "BTCUSDT breakout" | `BTCUSDT` |
| Coin name | "Bitcoin tăng mạnh" | `BTCUSDT` |

Mapping: Bitcoin→BTC, Ethereum→ETH, BNB, SOL, DOGE, XRP, ADA...

---

## Dedup + Tracking

| Feature | Mô tả |
|---------|--------|
| `lastSeenPostId` | Per-channel — chỉ fetch messages mới |
| Dedup | Normalized title: lowercase + strip non-alpha + first 80 chars |
| Expiry | News cũ tự xóa sau `newsExpiryMs` |

---

## Files

| File | Mô tả |
|------|--------|
| `src/dataLayer/telegramCollector.ts` | Web scraping + parsing + analysis |
| `src/dataLayer/newsBackgroundService.ts` | Background polling (1 phút interval) |

---

## Limitations

- Chỉ hoạt động với **public channels** (có URL `t.me/s/` preview)
- Parsing dựa trên HTML structure — có thể break nếu Telegram thay đổi layout
- Sentiment là keyword-based — không chính xác bằng AI analysis
- Rate limiting tự quản lý (1 request/channel/poll)
