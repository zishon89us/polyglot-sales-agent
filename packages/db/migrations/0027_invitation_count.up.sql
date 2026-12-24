-- The count behind the limits on an owner's invitations (M4 unit U10;
-- design note docs/design/notes/m4-u10-users-of-a-tenant.md, P9): how
-- many invitations a tenant's owners wrote in the last hour, and how
-- many of those to one user. The rows counted are the tenant's own audit
-- entries `user.invited` that have an actor; an invitation by whoever
-- runs the service has none and is not counted.
CREATE INDEX audit_log_invitations ON audit_log (tenant_id, created_at)
  WHERE action = 'user.invited' AND actor_user_id IS NOT NULL;
