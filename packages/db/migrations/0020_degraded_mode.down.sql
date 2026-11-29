-- Reverses 0020_degraded_mode.up.sql. The state, and who was told, are lost.
DROP INDEX jobs_one_provider_health;
REVOKE SELECT (degraded_told_at, recovery_owed), UPDATE (degraded_told_at, recovery_owed)
  ON tenants FROM psa_cross;
ALTER TABLE tenants
  DROP COLUMN degraded_told_at,
  DROP COLUMN recovery_owed;
DROP INDEX sessions_awaiting_retry;
REVOKE SELECT (tenant_id, conversation_id, awaiting_retry_since, provider_failed_at, ended_at)
  ON sessions FROM psa_cross;
DROP FUNCTION service_degraded();
DROP TABLE service_state;
