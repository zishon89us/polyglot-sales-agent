-- Reverses 0024_channel_credentials.up.sql. **Every stored token is
-- destroyed,** with whether it was verified: each tenant's credentials
-- must be entered again after going forward once more. It fails if a
-- tenant's account was made by the application role with an identifier of
-- its own and something else has come to depend on that: nothing does.
DROP TABLE channel_check_counts;

REVOKE INSERT (id, tenant_id, channel, receiving_number_id, business_account_id,
               credentials_encrypted, credentials_id, token_hint, verified_at,
               last_check_at, last_check_result)
  ON channel_accounts FROM psa_app;
REVOKE UPDATE (receiving_number_id, business_account_id, credentials_encrypted,
               credentials_id, token_hint, verified_at, last_check_at, last_check_result,
               indeterminate_run)
  ON channel_accounts FROM psa_app;
REVOKE SELECT (id, tenant_id, created_at, channel, receiving_number_id)
  ON channel_accounts FROM psa_cross;
REVOKE INSERT (tenant_id, channel, receiving_number_id) ON channel_accounts FROM psa_cross;

ALTER TABLE channel_accounts
  DROP CONSTRAINT channel_accounts_check_whole,
  DROP CONSTRAINT channel_accounts_nothing_without_credentials,
  DROP CONSTRAINT channel_accounts_credentials_whole,
  DROP CONSTRAINT channel_accounts_one_for_a_tenant,
  DROP COLUMN indeterminate_run,
  DROP COLUMN last_check_result,
  DROP COLUMN last_check_at,
  DROP COLUMN verified_at,
  DROP COLUMN token_hint,
  DROP COLUMN credentials_id,
  DROP COLUMN credentials_encrypted,
  DROP COLUMN business_account_id;

GRANT SELECT, INSERT ON channel_accounts TO psa_cross;
