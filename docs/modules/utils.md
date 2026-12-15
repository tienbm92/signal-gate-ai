# Utils Module Documentation

> **Folder**: `backend/src/utils/`
> **Purpose**: Utility functions và helper classes dùng chung cho toàn hệ thống

## Overview

Module Utils chứa các tiện ích dùng chung được sử dụng xuyên suốt hệ thống Signal Gate AI. Các tiện ích này không liên quan đến business logic cụ thể mà phục vụ các chức năng hỗ trợ chung như:
- Xử lý JSON và parsing
- Async helpers
- Time và delay functions
- Type utilities và validation

## Architecture

```
src/utils/
├── helpers.ts                (Common helper functions)
├── outputParser.ts           (Parsing và validation cho agent output)
└── agentSchemas.ts           (Zod schemas cho agent input/output)
```

## Core Components

### 1. Helpers (`helpers.ts`)
- `sleep(ms)`: Delay promise-based
- `withTimeout(promise, ms)`: Thêm timeout cho promise
- `safeJsonParse(json)`: Parse JSON an toàn với error handling
- `randomJitter(base, range)`: Tạo jitter ngẫu nhiên để tránh pattern
- `createSessionId()`: Tạo ID phiên làm việc duy nhất
- `debounce(func, wait)`: Hàm debounce cho các tác vụ
- `throttle(func, limit)`: Hàm throttle để giới hạn tần suất

### 2. Output Parser (`outputParser.ts`)
- `parseAgentOutput(text)`: Parse đầu ra của agent thành JSON
- `validateWithSchema(schema, data)`: Validate dữ liệu với schema
- `cleanAndValidate(output, expectedType)`: Làm sạch và validate đầu ra agent
- `extractJsonFromMarkdown(text)`: Trích xuất JSON từ markdown

### 3. Agent Schemas (`agentSchemas.ts`)
- `TradeDecisionSchema`: Schema cho quyết định giao dịch
- `AgentVoteSchema`: Schema cho bình chọn của agent
- `GateOutputSchema`: Schema cho đầu ra của gate agent
- `MarketBriefSchema`: Schema cho bản tóm tắt thị trường
- `PositionEvalSchema`: Schema cho đánh giá vị thế
- `VotingResultSchema`: Schema cho kết quả bình chọn

## Usage Patterns

Utils được sử dụng rộng rãi trong toàn hệ thống:
- `agents/`: Dùng schemas và output parsers
- `core/`: Dùng helpers cho ReAct loop
- `memory/`: Dùng JSON parsing
- `execution/`: Dùng async helpers
- `evolution/`: Dùng validation helpers

## Best Practices

- Không thêm business logic vào utils
- Giữ các hàm nhỏ gọn và có chức năng đơn nhất
- Cung cấp proper error handling
- Viết test cho các hàm phức tạp