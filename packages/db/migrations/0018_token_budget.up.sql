-- The day's sum of a tenant's tokens, for the daily token budget (US-C6,
-- 4; NFR-C2; design note docs/design/notes/m3-u12b-turn-cap.md, section
-- 3). No counter is stored: the record every call leaves is the count,
-- for the budget and for the turn cap.
CREATE INDEX ai_traces_tenant_by_time ON ai_traces (tenant_id, started_at);
