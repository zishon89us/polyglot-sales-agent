-- A tenant's own channel credentials (M4 unit U9; design note
-- docs/design/notes/m4-u9-channel-credentials.md, sections 4 and 5).
--
-- The account gains what is stored of its credentials. The token itself
-- is stored only encrypted, under a key that is never in this database
-- (`packages/db/src/credentials.ts`); `credentials_id` is made new by
-- every store, so that a result of a check or a send can say which
-- credentials it is about (the note's D10). An account that exists when
-- this runs has no credentials and is not verified.
--
-- **A database in which a tenant has two accounts is refused** by the
-- unique constraint below ("could not create unique index"), and nothing
-- is changed: the tenant's second account must be removed first. No
-- command ever made a second one on purpose; only the code kept it so.
ALTER TABLE channel_accounts
  ADD COLUMN business_account_id text
    CONSTRAINT channel_accounts_business_account CHECK (business_account_id ~ '^[0-9]{5,20}$'),
  -- `v1.<key id>.<nonce>.<ciphertext and tag>`: its form is the module's to read.
  ADD COLUMN credentials_encrypted text
    CONSTRAINT channel_accounts_credentials_size
      CHECK (octet_length(credentials_encrypted) BETWEEN 30 AND 6000),
  ADD COLUMN credentials_id uuid,
  -- The token's last four characters, kept only for a token of 40 or more (K14).
  ADD COLUMN token_hint text
    CONSTRAINT channel_accounts_token_hint CHECK (token_hint ~ '^[!-~]{4}$'),
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN last_check_at timestamptz,
  ADD COLUMN last_check_result text
    CONSTRAINT channel_accounts_last_check_result
      CHECK (last_check_result IN ('ok', 'rejected', 'indeterminate')),
  -- How many checks in a row could not complete (K24).
  ADD COLUMN indeterminate_run integer NOT NULL DEFAULT 0
    CONSTRAINT channel_accounts_indeterminate_run CHECK (indeterminate_run >= 0),
  -- One account for a tenant (the note's D3). Until now only the code kept it so.
  ADD CONSTRAINT channel_accounts_one_for_a_tenant UNIQUE (tenant_id),
  -- Credentials and their identifier come and go together.
  ADD CONSTRAINT channel_accounts_credentials_whole
    CHECK ((credentials_encrypted IS NULL) = (credentials_id IS NULL)),
  -- Nothing is verified, hinted at or checked that is not stored.
  ADD CONSTRAINT channel_accounts_nothing_without_credentials
    CHECK (credentials_encrypted IS NOT NULL
           OR (verified_at IS NULL AND token_hint IS NULL AND last_check_at IS NULL
               AND last_check_result IS NULL AND business_account_id IS NULL
               AND indeterminate_run = 0)),
  -- Verified credentials were last found good, or could not be asked about.
  ADD CONSTRAINT channel_accounts_verified_not_rejected
    CHECK (verified_at IS NULL OR last_check_result IN ('ok', 'indeterminate')),
  ADD CONSTRAINT channel_accounts_check_whole
    CHECK ((last_check_at IS NULL) = (last_check_result IS NULL));

-- The cross-tenant role read the whole table, which would now include the
-- encrypted token. Its right is taken away and given back for the columns
-- that existed, by name: it cannot read anything of the credentials.
-- (`credentials_id` is no secret: it travels in job payloads that role
-- reads. It is left out because nothing that role does needs it.)
--
-- It keeps, for now, the right to insert a bare account (the operator's
-- `channel connect` and the tests' fixtures still do so as that role). The
-- unit's pull request that moves the command to the tenant's own role
-- takes that right away too (the note, section 5).
REVOKE SELECT, INSERT ON channel_accounts FROM psa_cross;
GRANT SELECT (id, tenant_id, created_at, channel, receiving_number_id)
  ON channel_accounts TO psa_cross;
GRANT INSERT (tenant_id, channel, receiving_number_id) ON channel_accounts TO psa_cross;

-- The application role, inside its tenant, makes its account and changes
-- what is stored of its credentials, and nothing else of the row: never
-- its identity, its tenant or its channel. It read the table already.
GRANT INSERT (id, tenant_id, channel, receiving_number_id, business_account_id,
              credentials_encrypted, credentials_id, token_hint, verified_at,
              last_check_at, last_check_result)
  ON channel_accounts TO psa_app;
GRANT UPDATE (receiving_number_id, business_account_id, credentials_encrypted,
              credentials_id, token_hint, verified_at, last_check_at, last_check_result,
              indeterminate_run)
  ON channel_accounts TO psa_app;

-- How many times in the current hour a tenant has entered credentials or
-- asked for a check (K12): one row for a tenant, counted under the
-- tenant's row lock. The hour starts at the first call counted in it.
CREATE TABLE channel_check_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  window_started_at timestamptz NOT NULL,
  -- The 10 is `CHANNEL_CHECKS_PER_HOUR` of the core: the two change together.
  calls integer NOT NULL CHECK (calls BETWEEN 1 AND 10)
);
ALTER TABLE channel_check_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE channel_check_counts FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON channel_check_counts FOR ALL TO psa_app
  USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
GRANT SELECT ON channel_check_counts TO psa_app;
GRANT INSERT (tenant_id, window_started_at, calls) ON channel_check_counts TO psa_app;
GRANT UPDATE (window_started_at, calls) ON channel_check_counts TO psa_app;
