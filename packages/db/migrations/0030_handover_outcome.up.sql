-- One outcome for every handover that has ended (M4 unit U12; design
-- note docs/design/notes/m4-u12-handover-ends.md, L5 and L6; US-C14, 21).
--
-- Until now a closing reason could be any lower-case word, on a handover
-- in any state. Now: a reason exactly on a handover that is
-- `closed-unanswered`, and only one of the eight known ones. With the
-- checks that exist (an end time exactly in the three ended states; an
-- answer's time exactly in the three states staff answered in), every
-- ended handover is one of: `handed-back`; `answered`;
-- `closed-unanswered` with one reason.
--
-- A `detached` handover has the time it became so: the 14 days to its
-- expiry count from it.
--
-- As every migration here, this is refused if a row breaks a new check.
ALTER TABLE handovers
  DROP CONSTRAINT handovers_closed_reason_check,
  ADD CONSTRAINT handovers_closed_reason_known CHECK (closed_reason IN (
    'answered-elsewhere', 'no-answer-needed', 'spam', 'other',
    'expired', 'no-response', 'contact-deleted', 'handed-back-unanswered')),
  ADD CONSTRAINT handovers_reason_exactly_when_closed_unanswered
    CHECK ((closed_reason IS NOT NULL) = (state = 'closed-unanswered')),
  ADD CONSTRAINT handovers_detached_has_its_time
    CHECK (state <> 'detached' OR detached_at IS NOT NULL);
