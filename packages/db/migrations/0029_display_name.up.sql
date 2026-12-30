-- A staff user's display name (design note
-- docs/design/notes/m4-u11b-display-name.md, section 6; decisions rows 68
-- and 79). What a person says they are called: set by that user, shown
-- to colleagues of the same tenant, never to a customer. Null until set.
--
-- The check refuses less than the API does: it is written with explicit
-- code points, as this table's other checks are, and everything the API's
-- function accepts passes it. The API's function is the complete rule.
ALTER TABLE users
  ADD COLUMN display_name text,
  ADD CONSTRAINT users_display_name_shape CHECK (
    display_name IS NULL
    OR (
      char_length(display_name) BETWEEN 1 AND 60
      AND position('@' IN display_name) = 0
      AND display_name NOT LIKE ' %'
      AND display_name NOT LIKE '% '
      AND position('  ' IN display_name) = 0
      -- Control characters, the line and paragraph separators, and the
      -- characters that embed, override or isolate a direction.
      AND display_name !~ U&'[\0001-\001F\007F-\009F\2028\2029\202A-\202E\2066-\2069]'
    )
  );

-- The tenant's role changes users by column. The role that reads across
-- tenants is granted nothing of the name.
GRANT UPDATE (display_name) ON users TO psa_app;
