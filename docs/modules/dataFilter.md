# Data Filter Module Documentation

> **Folder**: `backend/src/dataFilter/`
> **Purpose**: Bộ lọc và tiền xử lý dữ liệu thị trường trước khi đưa vào agents

## Overview

Module Data Filter chịu trách nhiệm lọc, phân loại và tiền xử lý dữ liệu thị trường từ dataLayer trước khi đưa vào hệ thống AI agents. Module này thực hiện các nhiệm vụ:
- Quét và phát hiện các cặp coin có điều kiện trade tiềm năng
- Lọc theo nhiều tiêu chí (volume, volatility, trend, RSI, v.v.)
- Tạo Market Brief — tóm tắt dữ liệu thị trường dưới dạng text dễ đọc cho AI

## Architecture

```
src/dataFilter/
├── scanner.ts                (Quét thị trường và phát hiện điều kiện trade)
├── symbolFilter.ts           (Lọc symbol theo các tiêu chí kỹ thuật)
├── indicators.ts             (Tính toán các chỉ báo kỹ thuật)
├── marketBrief.ts            (Tạo bản tóm tắt thị trường cho AI)
└── monitor.ts                (Theo dõi các cặp đang có trong danh sách lọc)
```

## Core Components

### 1. Scanner (`scanner.ts`)
- `scanMarket()`: Quét toàn bộ thị trường để tìm các cặp coin tiềm năng
- `getFilteredSymbols()`: Trả về danh sách các symbol đáp ứng điều kiện
- `fetchMarketData()`: Lấy dữ liệu thị trường và xử lý thành dạng dễ tiêu thụ

### 2. Symbol Filter (`symbolFilter.ts`)
- `filterByVolume()`: Lọc theo khối lượng giao dịch
- `filterByVolatility()`: Lọc theo mức độ biến động
- `filterByTrend()`: Lọc theo xu hướng (uptrend/downtrend)
- `filterByRSI()`: Lọc theo chỉ báo RSI
- `filterByMACD()`: Lọc theo chỉ báo MACD

### 3. Indicators (`indicators.ts`)
- `calculateRSI()`: Tính toán chỉ báo RSI
- `calculateMACD()`: Tính toán chỉ báo MACD
- `calculateBollingerBands()`: Tính toán dải Bollinger
- `calculateATR()`: Tính toán Average True Range
- `calculateEMA()`: Tính toán Exponential Moving Average

### 4. Market Brief (`marketBrief.ts`)
- `createBrief()`: Tạo bản tóm tắt thị trường dưới dạng text
- `formatForAI()`: Định dạng dữ liệu cho dễ đọc bởi AI
- `generateSeverityScore()`: Tính điểm nghiêm trọng của các tín hiệu

### 5. Monitor (`monitor.ts`)
- `watchSymbols()`: Theo dõi các cặp coin trong danh sách đã lọc
- `checkConditions()`: Kiểm tra điều kiện entry/exit
- `notifyTriggers()`: Cảnh báo khi có điều kiện đạt ngưỡng

## Integration

Data Filter được tích hợp với:
- `dataLayer/` để nhận dữ liệu thô
- `agents/` để cung cấp dữ liệu đã lọc
- `memory/` để lưu trạng thái lọc

## Performance Considerations

- Tối ưu hóa tốc độ xử lý để không làm chậm luồng dữ liệu chính
- Sử dụng cache để tránh tính toán trùng lặp
- Parallel processing cho các phép toán nặng

## Configuration

- `config/scanner.yaml`: Cấu hình các tham số lọc
- `config/filter-presets.yaml`: Các preset bộ lọc sẵn