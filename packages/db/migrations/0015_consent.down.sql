-- Reverses 0015_consent.up.sql. Who opted out, every consent record and
-- which messages were stops and starts are lost; the messages that told a
-- customer of them stay, without their mark.
DROP INDEX messages_consent_tellings;
ALTER TABLE messages NO FORCE ROW LEVEL SECURITY;
UPDATE messages SET tells = NULL WHERE tells IN ('opted-out', 'opted-in', 'opt-in-question');
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
ALTER TABLE messages
  DROP CONSTRAINT messages_telling_is_a_system_reply,
  DROP CONSTRAINT messages_tells_check,
  DROP CONSTRAINT messages_consent_is_the_customers,
  DROP COLUMN consent,
  ADD CONSTRAINT messages_tells_check CHECK (tells IN ('handover', 'emergency')),
  ADD CONSTRAINT messages_telling_is_a_system_reply
    CHECK ((handover_id IS NULL AND tells IS NULL)
        OR (handover_id IS NOT NULL AND tells IS NOT NULL
            AND direction = 'outbound' AND class = 'system-reply'));
DROP TABLE consent_records;
ALTER TABLE contacts DROP COLUMN opted_out_at;
