-- Reverses 0017_rate_pause.up.sql. Who is paused, and which messages
-- were received in a pause, is lost; they stay dealt with.
DROP INDEX messages_inbound_by_time;
ALTER TABLE messages
  DROP CONSTRAINT messages_rate_paused_is_the_customers,
  DROP COLUMN rate_paused;
ALTER TABLE conversations DROP COLUMN rate_paused_until;
