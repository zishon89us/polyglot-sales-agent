-- The tenant's setup at the API (M4 unit U8; design note
-- docs/design/notes/m4-u8-tenant-setup.md).
--
-- One new setting: the languages a message the business sends first may
-- be in. Arabic, English or both, each once, in that order, so that two
-- lists of the same languages are one value.
ALTER TABLE tenants
  ADD COLUMN template_languages text[] NOT NULL DEFAULT ARRAY['en']
    CONSTRAINT tenants_template_languages CHECK (
      template_languages IN (ARRAY['ar'], ARRAY['en'], ARRAY['ar', 'en'])
    ),
  -- What the operator's command and the API both take for a name.
  ADD CONSTRAINT tenants_name_length CHECK (char_length(name) <= 100);

-- A tenant that exists starts as one made now does (S5): with its default
-- language, if messages can be sent first in it. The table's owner reads
-- no row while row-level security is forced on it, so it is not forced
-- for this one statement; the migration is one transaction.
ALTER TABLE tenants NO FORCE ROW LEVEL SECURITY;
UPDATE tenants SET template_languages = ARRAY['ar'] WHERE default_language = 'ar';
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;

-- An owner changes these four through the API, inside the tenant's scope
-- (the other settings were granted by migration 0007). The cross-tenant
-- role makes a tenant with its list, and can read it as it reads the name.
GRANT UPDATE (name, time_zone, default_language, template_languages) ON tenants TO psa_app;
GRANT SELECT (template_languages), INSERT (template_languages) ON tenants TO psa_cross;
