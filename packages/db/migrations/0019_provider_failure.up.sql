-- When the model's provider fails (US-C15, 2 to 4; state machines,
-- section 8; docs/design/notes/m3-u15a-provider-failure.md).

-- The mark: a turn of this session failed at the provider, and what the
-- customer wrote still waits for an answer. Since when.
-- When a turn of the session last failed so: a message that is no newer
-- starts no turn of its own, and waits for the retry.
-- When the provider-failure fallback was last stored for the session:
-- it is stored at most once in fifteen minutes.
ALTER TABLE sessions
  ADD COLUMN awaiting_retry_since timestamptz,
  ADD COLUMN provider_failed_at timestamptz,
  ADD COLUMN provider_fallback_sent_at timestamptz;

-- The mark is cleared in one place: when a customer's message of the
-- session is marked as dealt with, by whatever dealt with it, and no
-- other still waits. A way of ending a batch that is added later cannot
-- leave a stale mark. A row trigger runs after its whole statement, so a
-- batch marked by one statement is seen marked.
-- It runs as whoever marked the message, so the tenant's row-level rule
-- applies to it as to the statement that fired it.
CREATE FUNCTION clear_awaiting_retry() RETURNS trigger
  LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  UPDATE sessions SET awaiting_retry_since = NULL
  WHERE id = NEW.session_id AND awaiting_retry_since IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM messages m
                    WHERE m.session_id = NEW.session_id AND m.direction = 'inbound'
                      AND m.handled_at IS NULL);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION clear_awaiting_retry() FROM PUBLIC;

CREATE TRIGGER messages_clear_awaiting_retry
  AFTER UPDATE OF handled_at ON messages
  FOR EACH ROW
  WHEN (OLD.handled_at IS NULL AND NEW.handled_at IS NOT NULL
        AND NEW.direction = 'inbound' AND NEW.session_id IS NOT NULL)
  EXECUTE FUNCTION clear_awaiting_retry();
