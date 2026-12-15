# Integrations — Signal Gate AI

> Reference docs cho external service connections: Discord webhook notifications, Telegram news collection.

---

## Navigation

| Cần làm gì? | Đọc doc |
|-------------|---------|
| Cài đặt Discord server, tạo webhooks, hiểu flow messages giữa agents trên Discord, fix lỗi notification | [discord.md](discord.md) |
| Cấu hình Telegram channels để thu thập tin tức trading, hiểu web scraping flow, sentiment analysis | [telegram.md](telegram.md) |
| Exchange Adapter layer: Binance/ccxt interface, symbol normalization, refactoring plan | [../adapters/index.md](../adapters/index.md) |

---

## Overview

| Integration | Direction | Mô tả |
|-------------|-----------|--------|
| **Discord** | Output → | Gửi signal, agent opinions, trade decisions, alerts, errors |
| **Telegram** | ← Input | Thu thập tin tức trading từ public channels |
| **CryptoPanic** | ← Input | Crypto news API (free tier) |
| **Binance** | ← → | Crypto exchange data + order execution (via ccxt → `BinanceAdapter`) |
| **alternative.me** | ← Input | Fear & Greed Index API (free, no key) |

---

## Config Location

Tất cả integration config trong `config/secrets.yaml` (API keys, gitignored) và `config/models.yaml` (model routing):

```yaml
# config/secrets.yaml (gitignored)
discord:
  webhooks:
    signals: "https://discord.com/api/webhooks/..."
    discussion: "https://discord.com/api/webhooks/..."
    errors: "https://discord.com/api/webhooks/..."

telegram:
  channels: ["@ThuanCapital", "@CryptoNewsChannel"]

exchange:
  apiKey: "your-key"
  apiSecret: "your-secret"
```
