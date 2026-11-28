-- One sender's rate limit and pause (order of checks, step 9; US-C17;
-- design note docs/design/notes/m3-u12a-rate-pause.md).

-- Until when the assistant does not answer this conversation's customer.
-- Kept on the conversation, of which a contact has one: the turn holds
-- this row already, and the contact's row is the webhook's to lock first.
ALTER TABLE conversations ADD COLUMN rate_paused_until timestamptz;

-- A customer's message that was received in a pause, or in the batch that
-- started one: dealt with, never answered and never given to the model.
ALTER TABLE messages
  ADD COLUMN rate_paused boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT messages_rate_paused_is_the_customers
    CHECK (NOT rate_paused OR (direction = 'inbound' AND handled_at IS NOT NULL));

-- The count of a customer's messages in the last minutes.
CREATE INDEX messages_inbound_by_time ON messages (conversation_id, created_at)
  WHERE direction = 'inbound';
