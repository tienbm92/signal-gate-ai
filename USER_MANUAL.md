# Hướng dẫn sử dụng Signal Gate AI 🚀

Chào mừng anh đến với tài liệu hướng dẫn vận hành hệ thống **Signal Gate AI**. Đây là tài liệu tổng hợp giúp anh làm chủ toàn bộ hệ thống từ cấu hình, vận hành đến quản lý tri thức cho các Agent.

---

## 1. Cấu trúc và Luồng dữ liệu (Overview)

Hệ thống hoạt động theo mô hình **Zero-Logic Backend**. Code backend chỉ đóng vai trò "cơ bắp" (lấy dữ liệu, đặt lệnh), còn "bộ não" nằm hoàn toàn ở các Prompt và Skill file mà anh có thể hiệu chỉnh.

1. **Scanner**: Tự động quét thị trường theo khung thời gian anh chọn.
2. **Gate Agent**: Chấm điểm tín hiệu ban đầu (Score).
3. **Team Analysis**: Nếu điểm cao, đội ngũ chuyên gia (Trend, Momentum, Volume...) sẽ cùng phân tích.
4. **Orchestrator**: Tổng hợp ý kiến và đưa ra quyết định cuối cùng (LONG/SHORT/SKIP).
5. **Execution**: Đặt lệnh lên sàn dựa trên bộ quy tắc an toàn (Safety).

---

## 2. Cấu hình quan trọng (Configuration)

Tất cả cấu hình nằm trong thư mục `backend/config/` và `config/`.

### 2.1. File `my-settings.yaml` (Bảng điều khiển chính)

Đây là nơi anh tương tác nhiều nhất. Các mục quan trọng:

* **exchange**: Điền API Key và Secret của Binance. Luôn để `testnet: true` khi mới bắt đầu.
* **safety**: "Túi khí" bảo vệ tài khoản.
  * `max_position_pct`: % vốn tối đa cho 1 lệnh.
  * `max_leverage`: Đòn bẩy tối đa cho phép.
  * `stop_loss_required`: Luôn bắt buộc phải có SL.
* **Random Intervals (Mới)**:
  * `heartbeat_range_minutes`: Khoảng nghỉ ngẫu nhiên giữa các lần quét (VD: 5-15 phút).
  * `throttle_range_ms`: Độ trễ ngẫu nhiên giữa các bước nghĩ của AI (VD: 1.5s - 3.5s).
* **trade_mode**: Chọn `low`, `middle`, hoặc `high` để quyết định độ phân giải nến (4h, 1h, hay 15m).
* **AI Reputation (Leaderboard)**: Hệ thống tự động đẩy bảng uy tín Agent lên Discord (#discussion) sau mỗi trade.

### 2.2. Đồng bộ hóa (Data Sync)

Nếu anh chạy hệ thống trên nhiều máy, hãy dùng lệnh `/sync`. Backend sẽ fetch lại 7 ngày lịch sử trade gần nhất từ sàn và cập nhật vào DB SQLite để đảm bảo dữ liệu không bị lệch.

### 2.2. File `analyst_agent.yaml` và các Agent file

* Nằm tại `backend/config/agents/`.
* Dùng để định nghĩa **Nhân dạng** (Identity) và **System Prompt** cơ sở cho từng Agent.

---

## 3. Quản lý tri thức (Skills & Memories)

Đây là nơi "dạy bảo" AI mà không cần sửa code.

* **Thư mục `/skills`**: Chứa các file `.md` về chuyên môn. Nếu anh muốn Agent giỏi hơn về một mảng nào đó, hãy viết thêm vào file tương ứng (VD: `trend.md`).
  * `_global.md`: Các quy tắc chung cho mọi Agent (VD: Luôn trả lời bằng tiếng Việt).
* **Thư mục `/memories`**:
  * `trading-rules.md`: Những quy tắc "thiết luật" anh tự đặt ra.
  * `trading-lessons.md`: Hệ thống tự học và ghi lại kinh nghiệm sau mỗi lệnh.
* **Thư mục `/memory`**:
  * `soul.md`: Linh hồn của hệ thống, chứa các Hard-Rule tối thượng để chặn các lệnh nguy hiểm.

---

### 4.1. Cách khởi động (Mô hình 2 nửa)

Hệ thống hiện đã tách thành **Backend** (Xử lý logic) và **Extension** (Cổng kết nối LLM).

#### Cách 1: Khởi động 1-click (Khuyên dùng trên Mac) 🚀

Tại thư mục gốc, anh chỉ cần chạy đúng 1 lệnh:

```bash
npm run dev
```

Hệ thống sẽ tự động:

1. Build toàn bộ dự án.
2. Mở một cửa sổ Terminal mới để chạy Backend (anh có xem log tại đó).
3. Mở cửa sổ "Extension Development Host" của VS Code.

#### Cách 2: Khởi động thủ công

Nếu cách 1 gặp lỗi, anh có thể chạy từng phần:

1. **Build:** `npm install && npm run compile`
2. **Khởi động Extension:** Nhấn `F5` trong VS Code.
3. **Khởi động Backend:** Mở terminal mới và gõ `npm run backend:start`.

### 4.2. Các lệnh Chat thường dùng

Gõ các lệnh sau trong khung chat với `@signal-gate`:

* `/status`: Kiểm tra trạng thái hệ thống, số dư, và ngân sách AI.
* `/scan [symbol]`: Quét thị trường ngay lập tức cho 1 đồng coin hoặc toàn bộ list.
* `/monitor`: Kiểm tra các vị thế đang mở và tình trạng bảo vệ SL.
* `/sync`: Đồng bộ hóa dữ liệu trade history từ sàn về máy cục bộ.
* `/history`: Xem lịch sử 10 lệnh gần nhất.
* `/rules`: Đọc nhanh các quy tắc trading hiện tại.

---

## 5. Lưu ý an toàn (Risk Management)

* **Testnet First**: Luôn chạy ít nhất 1 tuần trên Testnet để làm quen với "tính cách" của AI.
* **Orphan Adoption**: Nếu anh có lệnh mở tay trên sàn hoặc từ máy khác, khi khởi động Signal Gate sẽ tự động "nhận nuôi" (adopt) vị thế đó vào DB để theo dõi và bảo vệ SL.
* **Hard-Rule Guard**: Nếu AI cố tình đặt lệnh quá lớn, hệ thống bảo hiểm trong `TradingTools.ts` sẽ chặn lại dựa trên `soul.md`.
* **SL Guardian**: Hệ thống có một "Vệ binh" chạy ngầm mỗi 60s để kiểm tra xem có lệnh nào bị "rơi" Stop Loss không và sẽ nỗ lực đặt lại ngay lập tức.

---
> [!TIP]
> Anh có thể theo dõi Logs ở tab **Output** (chọn channel **Signal Gate AI**) để thấy AI đang "nghĩ" gì và đang "nghỉ" bao lâu giữa các lần trade.
