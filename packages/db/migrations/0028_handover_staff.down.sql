-- Reverses 0028_handover_staff.up.sql. A handover that staff answered
-- cannot be told from one they did not once the column is gone; its
-- state stays as it is. The code of before this migration does not end a
-- handover that is `in-progress` when its session ends, since none
-- existed then: such rows are to be closed by hand before that code runs.
ALTER TABLE sessions DROP COLUMN turns_counted_from;
DROP INDEX handovers_held_by;
ALTER TABLE handovers
  DROP CONSTRAINT handovers_answered_exactly,
  DROP CONSTRAINT handovers_hold_end_only_while_attached,
  DROP CONSTRAINT handovers_held_only_while_attached,
  DROP CONSTRAINT handovers_hold_has_its_time,
  DROP CONSTRAINT handovers_holder,
  DROP COLUMN answered_at,
  DROP COLUMN hold_ended_at,
  DROP COLUMN held_at,
  DROP COLUMN held_by_user_id;
