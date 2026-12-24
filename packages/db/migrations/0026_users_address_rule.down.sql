-- Reverses 0026_users_address_rule.up.sql.
--
-- The old index holds one address to one user across every tenant among
-- users not removed. Once two tenants hold one address so, it cannot be
-- made again, and this stops, naming the users by identifier and holding
-- no address: one of each pair must be removed first.
-- The table's rows are hidden from its own owner too (FORCE ROW LEVEL
-- SECURITY), so the look below would see none. It is lifted for the
-- look and put back in the same transaction.
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  twice text;
BEGIN
  SELECT string_agg(u.id::text, ', ' ORDER BY u.id) INTO twice
  FROM users u
  WHERE u.removed_at IS NULL
    AND EXISTS (SELECT 1 FROM users o
                WHERE o.email = u.email AND o.removed_at IS NULL AND o.id <> u.id);
  IF twice IS NOT NULL THEN
    RAISE EXCEPTION 'migration 0026 cannot be reversed: these users share an address with another user who is not removed: %', twice
      USING ERRCODE = '23505';
  END IF;
END;
$$;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

DROP INDEX users_one_address_in_a_tenant;
DROP INDEX users_one_address;
CREATE UNIQUE INDEX users_one_address ON users (email) WHERE removed_at IS NULL;

-- Taken back by name first: a dropped column keeps the rights it had.
REVOKE SELECT (has_password) ON users FROM psa_cross;
ALTER TABLE users
  DROP COLUMN has_password,
  DROP CONSTRAINT users_address_shape,
  DROP CONSTRAINT users_address_no_two_dots,
  DROP CONSTRAINT users_address_local_part,
  DROP CONSTRAINT users_address_host_parts;

CREATE OR REPLACE FUNCTION users_keep_an_owner() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a removed user stays removed'
      USING ERRCODE = '23514', CONSTRAINT = 'users_removed_stays_removed';
  END IF;
  IF OLD.role = 'owner' AND OLD.removed_at IS NULL
     AND (NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL) THEN
    PERFORM users_rules_need_read_committed();
    PERFORM pg_advisory_xact_lock(hashtextextended('users-owner:' || OLD.tenant_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM users
                   WHERE tenant_id = OLD.tenant_id AND role = 'owner'
                     AND removed_at IS NULL AND id <> OLD.id) THEN
      RAISE EXCEPTION 'a tenant keeps at least one owner'
        USING ERRCODE = '23514', CONSTRAINT = 'users_keep_an_owner';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
