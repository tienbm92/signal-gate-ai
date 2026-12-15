
# Hướng dẫn tạo và thêm API Key vào Dự án

Tài liệu này hướng dẫn bạn cách lấy API Key cho các nguồn tin tức và cách cấu hình chúng vào file `config/secrets.yaml` một cách an toàn.

## 1. CryptoPanic API (Tin tức thị trường tổng hợp)

CryptoPanic giúp Bot cập nhật các tin tức "Hot" và "Rising" kèm theo đánh giá Sentiment (tích cực/tiêu cực) từ cộng đồng.

### Cách lấy API Key

1. Truy cập: [https://cryptopanic.com/developers/api/](https://cryptopanic.com/developers/api/)
2. Đăng ký hoặc Đăng nhập tài khoản.
3. Tìm mục **"API Auth Token"**. Nó có dạng một chuỗi ký tự dài (ví dụ: `af78...`).
4. Copy chuỗi này.

### Cách thêm vào dự án

Mở file `config/secrets.yaml` và thêm (hoặc cập nhật) dòng sau:

```yaml
crypto_panic_key: "CHUỖI_API_KEY_CỦA_BẠN"
```

---

## 2. Telegram Bot Token (Tùy chọn)

Hiện tại Bot đang dùng phương pháp **Web Scraping** (không cần Key) để đọc tin từ các kênh Public. Tuy nhiên, nếu bạn muốn dùng Bot để gửi thông báo về máy cá nhân hoặc dùng cho các tính năng nâng cao sau này, bạn nên tạo một Bot riêng.

### Cách tạo Bot Token

1. Mở ứng dụng Telegram, tìm kiếm user **@BotFather**.
2. Chat `/newbot` với @BotFather.
3. Đặt **Tên** cho Bot (ví dụ: `MySignalGateBot`).
4. Đặt **Username** cho Bot (phải kết thúc bằng chữ `bot`, ví dụ: `my_signal_gate_ai_bot`).
5. Sau khi xong, @BotFather sẽ gửi cho bạn một **HTTP API token** (ví dụ: `123456789:ABCDefGhI...`).
6. Copy token này.

### Cách thêm vào dự án

Mở file `config/secrets.yaml` và thêm vào mục `telegram`:

```yaml
telegram:
  bot_token: "TOKEN_CỦA_BẠN"
```

---

## 3. Binance API Key (Để thực hiện lệnh)

### Cách lấy API Key

1. Đăng nhập Binance -> Account -> API Management.
2. Chọn **"Create API"** (System Generated).
3. Cấp quyền: **"Enable Reading"** và **"Enable Futures"** (nếu đánh Futures).
4. **Lưu ý**: Nên bật **IP Access Restriction** (chì cho phép IP máy tính của bạn truy cập) để bảo mật.

### Cách thêm vào dự án

Mở file `config/secrets.yaml` và thêm vào mục `exchange`:

```yaml
exchange:
  api_key: "YOUR_API_KEY"
  api_secret: "YOUR_API_SECRET"
```

---

## 4. Kiểm tra cấu hình

Sau khi thêm Key vào `secrets.yaml`, hãy khởi động lại Bot. Bot sẽ tự động ưu tiên lấy Key từ `secrets.yaml` để ghi đè lên các giá trị sẳn có trong `my-settings.yaml`.

> **Lưu ý quan trọng**: Tuyệt đối **KHÔNG** đưa file `secrets.yaml` lên GitHub. File này đã được thêm vào `.gitignore` để bảo vệ tài sản của bạn.
