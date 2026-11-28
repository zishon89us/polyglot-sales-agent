-- A customer's message that reached a tenant that was not answering
-- (order of checks, step 8; US-C1, 6 and 7; design note
-- docs/design/notes/m3-u10c-not-answering.md, section 2). It is dealt
-- with, and the assistant does not come back to it.
ALTER TABLE messages
  ADD COLUMN received_while_not_answering boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT messages_not_answered_is_the_customers
    CHECK (NOT received_while_not_answering
        OR (direction = 'inbound' AND handled_at IS NOT NULL));
