-- Reverses 0022_sign_in.up.sql. What was counted against users and
-- sources is lost: every lock ends and every limit starts again.
DROP TABLE source_limits;
CREATE OR REPLACE FUNCTION users_removal_ends_sessions() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = pg_catalog, public
AS $$
BEGIN
  IF (OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL)
     OR (OLD.password_hash IS NOT NULL AND NEW.password_hash IS NULL) THEN
    PERFORM users_rules_need_read_committed();
    DELETE FROM user_sessions WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id;
  END IF;
  IF OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL THEN
    DELETE FROM auth_tokens
     WHERE tenant_id = NEW.tenant_id AND user_id = NEW.id AND used_at IS NULL;
  END IF;
  RETURN NULL;
END;
$$;
DROP INDEX user_sessions_tenant;
DROP TABLE sign_in_state;
REVOKE SELECT (id, tenant_id, token_hash) ON auth_tokens FROM psa_cross;
DROP POLICY cross_lookup ON auth_tokens;
REVOKE SELECT (id, tenant_id, session_id_hash) ON user_sessions FROM psa_cross;
DROP POLICY cross_lookup ON user_sessions;
REVOKE SELECT (id, tenant_id, email, removed_at) ON users FROM psa_cross;
DROP POLICY cross_lookup ON users;
