-- Phase 1 MFR Data Collection: Store Market Forward Risk data in trade_records
-- for future AI-assisted tuning and learning
ALTER TABLE trade_records ADD COLUMN mfr_score REAL DEFAULT NULL;
ALTER TABLE trade_records ADD COLUMN mfr_label TEXT DEFAULT NULL;
ALTER TABLE trade_records ADD COLUMN mfr_evidence_json TEXT DEFAULT NULL;
ALTER TABLE trade_records ADD COLUMN mfr_adjustment INTEGER DEFAULT 0;
