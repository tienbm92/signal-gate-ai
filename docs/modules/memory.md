# Memory Module Documentation

> **Folder**: `backend/src/memory/`
> **Purpose**: Hybrid memory system quản lý kiến thức và dữ liệu tạm thời của AI agents

## Overview

Module Memory là hệ thống quản lý hybrid kết hợp giữa:
- **Short-term memory** (SQLite): Quản lý phiên làm việc và dữ liệu tạm thời
- **Long-term memory** (File-based): Lưu trữ kiến thức và skill dưới dạng file Markdown
- **Agent memory**: Hệ thống trích xuất và lưu trữ thông tin từ các cuộc trò chuyện

## Architecture

```
src/memory/
├── database.ts               (Short-term memory với SQLite)
├── longTerm.ts               (Long-term memory với file system)
├── shortTerm.ts              (Session memory và working memory)
├── agentMemory.ts            (Trích xuất kiến thức từ agent conversations)
├── rules.ts                  (Quản lý trading rules và constraints)
├── skillLoader.ts            (Load và cache skill từ file .md)
└── distilledRulesStore.ts    (Lưu trữ và quản lý các quy tắc đã nén)
```

## Core Components

### 1. Database Memory (`database.ts`)
- `ShortTermMemory`: Quản lý dữ liệu phiên làm việc
- `SessionStorage`: Lưu trữ thông tin phiên giao dịch
- `TemporaryCache`: Cache tạm thời cho các phép tính

### 2. Long-term Memory (`longTerm.ts`)
- `FileMemoryManager`: Quản lý bộ nhớ file-based
- `KnowledgeBase`: Lưu trữ kiến thức dưới dạng file Markdown
- `SkillStorage`: Lưu trữ các kỹ năng của agent

### 3. Agent Memory (`agentMemory.ts`)
- `extractFacts()`: Trích xuất thông tin từ cuộc trò chuyện
- `storeContext()`: Lưu trữ ngữ cảnh cuộc trò chuyện
- `retrieveContext()`: Truy xuất ngữ cảnh khi cần

### 4. Skill Loader (`skillLoader.ts`)
- `loadSkills()`: Load skill từ file .md
- `cacheSkills()`: Cache skill để tăng hiệu suất
- `refreshSkills()`: Làm mới cache khi cần
- `getSkills()`: Trả về skill theo yêu cầu

### 5. Rules Management (`rules.ts`)
- `TradingRules`: Quản lý luật giao dịch
- `Constraints`: Các ràng buộc và giới hạn
- `Validation`: Kiểm tra tuân thủ luật

### 6. Distilled Rules Store (`distilledRulesStore.ts`)
- `DistilledRulesStore`: Quản lý các quy tắc đã được nén từ quá trình học
- `loadRules()`: Load các quy tắc đã học
- `updateRules()`: Cập nhật quy tắc mới

## Integration

Memory được tích hợp với:
- `agents/`: Cung cấp skill và knowledge cho agents
- `evolution/`: Nhận các quy tắc đã học để lưu trữ
- `db/`: Dùng database layer cho short-term memory
- `tools/`: Cung cấp memory tools cho agents

## Performance Considerations

- File system caching
- SQLite optimization cho short-term
- Memory management để tránh leak

## Configuration

- `skills/`: Thư mục chứa skill files
- `memory/`: Thư mục chứa long-term knowledge
- Cache sizes và timeout