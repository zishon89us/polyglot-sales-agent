-- Reverses 0029_display_name.up.sql. The names are gone with the column.
REVOKE UPDATE (display_name) ON users FROM psa_app;
ALTER TABLE users
  DROP CONSTRAINT users_display_name_shape,
  DROP COLUMN display_name;
