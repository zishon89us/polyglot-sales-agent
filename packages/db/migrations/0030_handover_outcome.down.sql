-- Reverses 0030_handover_outcome.up.sql. Every row the new checks allowed
-- is allowed by the old one: each known reason is a lower-case word.
ALTER TABLE handovers
  DROP CONSTRAINT handovers_detached_has_its_time,
  DROP CONSTRAINT handovers_reason_exactly_when_closed_unanswered,
  DROP CONSTRAINT handovers_closed_reason_known,
  ADD CONSTRAINT handovers_closed_reason_check CHECK (closed_reason ~ '^[a-z][a-z-]{0,39}$');
