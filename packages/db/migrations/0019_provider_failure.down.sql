-- Reverses 0019_provider_failure.up.sql. The marks and the times of the
-- fallbacks are lost.
DROP TRIGGER messages_clear_awaiting_retry ON messages;
DROP FUNCTION clear_awaiting_retry();
ALTER TABLE sessions
  DROP COLUMN awaiting_retry_since,
  DROP COLUMN provider_failed_at,
  DROP COLUMN provider_fallback_sent_at;
