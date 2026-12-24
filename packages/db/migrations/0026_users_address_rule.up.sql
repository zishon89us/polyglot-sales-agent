-- Which addresses are unique among the business's own people (M4 unit
-- U10; design note docs/design/notes/m4-u10-users-of-a-tenant.md, P1, P2
-- and P13; the maintainer's answer to decisions row 75 (a) and (b),
-- 2026-12-24).
--
-- Until now an address was unique across every tenant among users not
-- removed, so an owner could learn that an address has an account with
-- another business by inviting it and seeing that nobody was added
-- (#224). From here:
--   - one address signs in to one tenant: unique among users who are
--     not removed **and have a password**;
--   - within a tenant an address is one user, among those not removed.
-- So an invitation can always be written, and the second account is
-- refused when the invited person sets a password.

-- P2: the table's own check is narrowed to the rule the code has always
-- applied before storing (`isStaffAddress`, packages/core/src/access.ts).
-- A stored address that does not fit stops this migration. The message
-- names the users by identifier and holds no address.
-- The table's rows are hidden from its own owner too (FORCE ROW LEVEL
-- SECURITY), so the look below would see none. It is lifted for the
-- look and put back in the same transaction.
ALTER TABLE users NO FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  bad text;
BEGIN
  SELECT string_agg(id::text, ', ' ORDER BY id) INTO bad
  FROM users
  WHERE email IS NOT NULL
    AND NOT (email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9_+-])?@([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])+[a-z]{2,}$'
             AND position('..' in email) = 0
             AND position('@' in email) <= 65
             AND email !~ '@.*[^.]{64}');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'migration 0026: the address of each of these users does not fit the rule for a user''s address: %', bad
      USING ERRCODE = '23514';
  END IF;
END;
$$;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE users
  -- Letters in lower case, digits and a few signs before the `@`; a host
  -- name of at least two parts after it.
  ADD CONSTRAINT users_address_shape
    CHECK (email ~ '^[a-z0-9]([a-z0-9._+-]*[a-z0-9_+-])?@([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])+[a-z]{2,}$'),
  ADD CONSTRAINT users_address_no_two_dots CHECK (position('..' in email) = 0),
  -- At most 64 characters before the `@`.
  ADD CONSTRAINT users_address_local_part CHECK (position('@' in email) <= 65),
  -- No part of the host longer than 63.
  ADD CONSTRAINT users_address_host_parts CHECK (email !~ '@.*[^.]{64}'),
  -- Whether the user can sign in. A column of its own because the
  -- cross-tenant role, which finds a user by address before a tenant is
  -- known, may not read `password_hash`.
  ADD COLUMN has_password boolean GENERATED ALWAYS AS (password_hash IS NOT NULL) STORED;
GRANT SELECT (has_password) ON users TO psa_cross;

DROP INDEX users_one_address;
-- One address, one user who can sign in, across every tenant.
CREATE UNIQUE INDEX users_one_address ON users (email)
  WHERE removed_at IS NULL AND has_password;
-- One address, one user, within a tenant, among those not removed.
CREATE UNIQUE INDEX users_one_address_in_a_tenant ON users (tenant_id, email)
  WHERE removed_at IS NULL;

-- P13: a tenant keeps an owner **who can sign in**. An owner who was
-- invited and has not accepted does not count: without this an owner
-- could invite a second who never accepts and then remove themselves,
-- leaving a tenant nobody can sign in to. And an invited owner, who has
-- no password, can be taken back or made an agent whoever else there is:
-- that takes no sign-in away, and must work where nobody can sign in
-- yet, which is how every tenant starts.
--
-- No code empties a password except by a removal, which this trigger
-- sees, so it is not made to fire on `password_hash`.
CREATE OR REPLACE FUNCTION users_keep_an_owner() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL THEN
    RAISE EXCEPTION 'a removed user stays removed'
      USING ERRCODE = '23514', CONSTRAINT = 'users_removed_stays_removed';
  END IF;
  IF OLD.role = 'owner' AND OLD.removed_at IS NULL AND OLD.password_hash IS NOT NULL
     AND (NEW.role <> 'owner' OR NEW.removed_at IS NOT NULL) THEN
    PERFORM users_rules_need_read_committed();
    PERFORM pg_advisory_xact_lock(hashtextextended('users-owner:' || OLD.tenant_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM users
                   WHERE tenant_id = OLD.tenant_id AND role = 'owner'
                     AND removed_at IS NULL AND password_hash IS NOT NULL
                     AND id <> OLD.id) THEN
      RAISE EXCEPTION 'a tenant keeps at least one owner who can sign in'
        USING ERRCODE = '23514', CONSTRAINT = 'users_keep_an_owner';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;
