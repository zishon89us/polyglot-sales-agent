-- Reverses 0023_tenant_setup.up.sql. Which template languages each tenant
-- had enabled is lost.
REVOKE SELECT (template_languages), INSERT (template_languages) ON tenants FROM psa_cross;
REVOKE UPDATE (name, time_zone, default_language, template_languages) ON tenants FROM psa_app;
ALTER TABLE tenants
  DROP CONSTRAINT tenants_name_length,
  DROP COLUMN template_languages;
