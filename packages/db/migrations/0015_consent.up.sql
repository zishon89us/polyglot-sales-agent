-- Opting out of what the business starts, and back in (machine 6; US-C7;
-- design note docs/design/notes/m3-u10b-opt-out.md).

-- When the contact opted out; null when they have not, or opted in again.
ALTER TABLE contacts ADD COLUMN opted_out_at timestamptz;

-- Each consent a contact gave, with its time. Rows are never updated: no
-- role but the owner may change one. In M3 the only source is the
-- customer's own start after a stop.
CREATE TABLE consent_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  contact_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('chat', 'staff', 'opt-in')),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  -- What the consent was given about, named by a pack; the core does not read them.
  subject_type text CHECK (subject_type ~ '^[a-z][a-z-]{0,39}$'),
  subject_id uuid,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES contacts (tenant_id, id),
  CONSTRAINT consent_records_subject_whole
    CHECK ((subject_type IS NULL) = (subject_id IS NULL))
);
CREATE INDEX consent_records_contact ON consent_records (tenant_id, contact_id, recorded_at);
ALTER TABLE consent_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE consent_records FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON consent_records FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
GRANT SELECT, INSERT ON consent_records TO psa_app;

-- A customer's message that code took as a stop or a start, or as a tap
-- that did nothing: it is not given to the model, then or later.
ALTER TABLE messages
  ADD COLUMN consent text CHECK (consent IN ('stop', 'start', 'ignored')),
  ADD CONSTRAINT messages_consent_is_the_customers
    CHECK (consent IS NULL OR (direction = 'inbound' AND handled_at IS NOT NULL));

-- A message of ours may also tell the customer that they are opted out,
-- opted in, or ask whether they want messages again. Those belong to no
-- handover.
ALTER TABLE messages
  DROP CONSTRAINT messages_tells_check,
  DROP CONSTRAINT messages_telling_is_a_system_reply,
  ADD CONSTRAINT messages_tells_check
    CHECK (tells IN ('handover', 'emergency', 'opted-out', 'opted-in', 'opt-in-question')),
  ADD CONSTRAINT messages_telling_is_a_system_reply
    CHECK (tells IS NULL AND handover_id IS NULL
        OR (tells IS NOT NULL AND direction = 'outbound' AND class = 'system-reply'
            AND (handover_id IS NOT NULL) = (tells IN ('handover', 'emergency'))));
CREATE INDEX messages_consent_tellings ON messages (conversation_id, created_at)
  WHERE tells IN ('opted-out', 'opted-in', 'opt-in-question');
