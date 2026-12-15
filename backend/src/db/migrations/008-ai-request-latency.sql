-- Migration 008: Add latency_ms to ai_request_logs
-- Purpose: Track AI response time for prompt size optimization
-- Created: 2026-04-20

ALTER TABLE ai_request_logs ADD COLUMN latency_ms INTEGER;
