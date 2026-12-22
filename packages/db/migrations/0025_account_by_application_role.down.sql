-- Reverses 0025_account_by_application_role.up.sql: the cross-tenant
-- role may again insert a bare account, as migration 0024 left it.
GRANT INSERT (tenant_id, channel, receiving_number_id) ON channel_accounts TO psa_cross;
