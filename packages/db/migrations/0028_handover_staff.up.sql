-- The staff's side of a handover (M4 unit U11; design note
-- docs/design/notes/m4-u11-handover-with-staff.md, rules A13 and A14, D6).
-- A handover can be held by one staff user while it is attached to a
-- session, and is answered once the channel accepts a staff member's
-- message. Nothing sets these columns yet but a session's end, which
-- clears a hold: the acts that take, release and hand back follow.
ALTER TABLE handovers
  -- Who holds it. A hold names one user of the tenant.
  ADD COLUMN held_by_user_id uuid,
  ADD COLUMN held_at timestamptz,
  -- When a hold on it last ended while it stayed attached: M3's 24 hours
  -- of silence count from the later of this and the attachment (A13).
  ADD COLUMN hold_ended_at timestamptz,
  -- When the channel first accepted a staff member's message.
  ADD COLUMN answered_at timestamptz,
  ADD CONSTRAINT handovers_holder FOREIGN KEY (tenant_id, held_by_user_id)
    REFERENCES users (tenant_id, id),
  ADD CONSTRAINT handovers_hold_has_its_time
    CHECK ((held_by_user_id IS NULL) = (held_at IS NULL)),
  -- A hold belongs to a handover attached to a session, and to no other.
  ADD CONSTRAINT handovers_held_only_while_attached
    CHECK (held_by_user_id IS NULL OR state IN ('waiting', 'in-progress')),
  -- The time is of the present attachment: gone when the attachment is.
  ADD CONSTRAINT handovers_hold_end_only_while_attached
    CHECK (hold_ended_at IS NULL OR state IN ('waiting', 'in-progress')),
  -- Answered exactly in the states that come after a staff member's
  -- message. Nothing before this migration enters one of those states, so
  -- no row the application made fails it; a row put into one by hand does,
  -- and the migration stops there for a person to look.
  ADD CONSTRAINT handovers_answered_exactly
    CHECK ((answered_at IS NOT NULL) = (state IN ('in-progress', 'handed-back', 'answered')));
-- A removal clears every hold of the user it removes.
CREATE INDEX handovers_held_by ON handovers (tenant_id, held_by_user_id)
  WHERE held_by_user_id IS NOT NULL;

-- The turn cap counts the turns of a session whose model call began after
-- this; null counts them all. A hand-back sets it (D6).
ALTER TABLE sessions ADD COLUMN turns_counted_from timestamptz;
