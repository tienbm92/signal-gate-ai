# ACP/MCP Tool Calling — Bài Học Quan Trọng

## Vấn Đề Gặp Phải

Khi đăng ký tools với ACP session (Kilo/Gemini CLI), ban đầu code cố gắng parse `t.parameters` string:

```typescript
// ❌ SAI — Không cần thiết
inputSchema: t.parameters ? JSON.parse(t.parameters) : { type: 'object', properties: {} }
```

Lỗi: `SyntaxError: Expected property name or '}' in JSON` vì `t.parameters` là TypeScript-style string:
```
"{ category_folder: string, filename: string, content: string }"
```

## Giải Pháp

```typescript
// ✅ ĐÚNG — AI tự infer từ description
sessionParams.tools = tools.map(t => ({
    name: t.name,
    description: t.description,
    inputSchema: { type: 'object', properties: {} }  // Minimal schema
}));
```

## Triết Lý ACP/MCP

1. **Tool Registration** (session/new):
   - Chỉ cần `name` + `description` là ĐỦ để AI hiểu tool làm gì
   - `inputSchema` chỉ mang tính tham khảo, không bắt buộc chi tiết
   - AI sẽ tự infer cách gọi tool dựa vào description

2. **Tool Calling** (AI → Backend):
   - AI trả về native `tool_call` object qua ACP protocol
   - Format: `{ id, name, arguments }`
   - AI tự biết truyền arguments nào — không cần schema ép buộc

3. **So Sánh với MCP Servers khác**:
   - Kilo CLI: AI tự infer từ description ✅
   - Gemini CLI: AI tự infer từ description ✅
   - Copilot ACP: AI tự infer từ description ✅

## Ghi Nhớ

> **AI-First = AI thông minh, backend chỉ provide tools**
> - Đừng ép AI phải theo schema chi tiết
> - Description rõ ràng > inputSchema phức tạp
> - Native tool_call qua ACP = AI gọi function trực tiếp, không parse text

## Reference

- KiloAcpProvider: `/backend/src/core/providers/kiloAcpProvider.ts`
- GeminiAcpProvider: `/backend/src/core/providers/geminiAcpProvider.ts`
- ACP Protocol: JSON-RPC 2.0 over stdio
