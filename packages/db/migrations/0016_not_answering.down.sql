-- Reverses 0016_not_answering.up.sql. Which messages reached a tenant
-- that was not answering is lost; they stay dealt with.
ALTER TABLE messages
  DROP CONSTRAINT messages_not_answered_is_the_customers,
  DROP COLUMN received_while_not_answering;
