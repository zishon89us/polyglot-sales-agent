-- Reverses 0021_users.up.sql. Every user, session, invitation and reset
-- is lost, and the audit log no longer says who did what: its entries
-- stay, without their actor.
ALTER TABLE audit_log
  DROP CONSTRAINT audit_log_actor,
  DROP COLUMN actor_user_id;
DROP TABLE auth_tokens;
DROP TABLE user_sessions;
DROP FUNCTION user_sessions_for_a_present_user();
DROP TABLE users;
DROP FUNCTION users_removal_ends_sessions();
DROP FUNCTION users_keep_an_owner();
