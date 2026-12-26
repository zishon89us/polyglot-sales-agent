// Test support: a fresh database per test file on the PostgreSQL server at
// PSA_TEST_ADMIN_URL, prepared the same way as a real one (bootstrap, then
// migrations), and a seed with one row in every tenant-owned table.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import pg from "pg";
import { adopt, poolOf } from "../src/connect.ts";
import {
  APP_ROLE,
  CREDENTIAL_KEYS_SETTING,
  CROSS_ROLE,
  type CredentialKeys,
  ensureRoles,
  loadMigrations,
  MIGRATE_ROLE,
  migrateUp,
  prepareDatabase,
  type Role,
  type RolePasswords,
  readCredentialKeys,
  storeCredentials,
  withTenant,
} from "../src/index.ts";

// Settings come from the environment (`vitest.config.ts` loads `.env`), and
// otherwise from `.env.example`, whose values match `docker-compose.yml`.
// The roles belong to the whole server, so the tests must use the same
// passwords as a development database on that server, or they would change
// them under it.
const EXAMPLE = parseEnv(
  readFileSync(fileURLToPath(new URL("../../../.env.example", import.meta.url)), "utf8"),
);

function setting(name: string): string {
  const value = process.env[name] ?? EXAMPLE[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set and .env.example has no value for it`);
  }
  return value;
}

const ADMIN_URL = setting("PSA_TEST_ADMIN_URL");
// The tests reset the passwords of three server-wide roles and create and
// drop databases. That is for a server on this machine only.
if (
  !["127.0.0.1", "localhost", "[::1]"].includes(new URL(ADMIN_URL).hostname) &&
  process.env["PSA_TEST_ALLOW_REMOTE"] !== "1"
) {
  throw new Error(
    "PSA_TEST_ADMIN_URL does not point at this machine. Set PSA_TEST_ALLOW_REMOTE=1 only for a server you can afford to lose.",
  );
}
/** How long a drop waits for connections to close by themselves before it ends them. */
export const DROP_WAITS_MS = 1000;
const PASSWORDS: RolePasswords = {
  [MIGRATE_ROLE]: setting("PSA_DB_MIGRATE_PASSWORD"),
  [APP_ROLE]: setting("PSA_DB_APP_PASSWORD"),
  [CROSS_ROLE]: setting("PSA_DB_CROSS_PASSWORD"),
};

export const MIGRATIONS_DIRECTORY = fileURLToPath(new URL("../migrations", import.meta.url));

export interface TestDatabase {
  /** A connection string for one of the three roles. */
  url(role: Role): string;
  /** An open client for a role; closed by `drop`. */
  client(role: Role): Promise<pg.Client>;
  /** An open client for the server's administrator, in this database; closed by `drop`. */
  administrator(): Promise<pg.Client>;
  drop(): Promise<void>;
}

async function admin(database?: string): Promise<pg.Client> {
  const url = new URL(ADMIN_URL);
  if (database !== undefined) {
    url.pathname = `/${database}`;
  }
  const client = new pg.Client({ connectionString: url.href });
  try {
    await client.connect();
  } catch (error) {
    throw new Error(
      `No PostgreSQL server answered at PSA_TEST_ADMIN_URL (host ${url.host}). ` +
        `Start one with \`make db-up\`. Cause: ${error instanceof Error ? error.message : error}`,
    );
  }
  return client;
}

export async function createTestDatabase(options: {
  migrate: boolean;
  /** Only to show that a database of another encoding is refused. */
  latin1?: boolean;
}): Promise<TestDatabase> {
  const name = `psa_test_${randomBytes(6).toString("hex")}`;
  const server = await admin();
  try {
    await ensureRoles(server, PASSWORDS);
    // The encoding is said: lengths are counted in characters only in UTF-8
    // (migration 0007 refuses another), and a server's default may differ.
    await server.query(
      options.latin1 === true
        ? `CREATE DATABASE ${name} ENCODING 'LATIN1' LOCALE 'C' TEMPLATE template0`
        : `CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`,
    );
  } finally {
    await server.end();
  }
  const url = (role: Role): string => {
    const target = new URL(ADMIN_URL);
    target.pathname = `/${name}`;
    target.username = role;
    target.password = PASSWORDS[role];
    return target.href;
  };
  const open: pg.Client[] = [];
  const client = async (role: Role): Promise<pg.Client> => {
    const connection = new pg.Client({ connectionString: url(role) });
    await connection.connect();
    open.push(connection);
    return connection;
  };
  const drop = async (): Promise<void> => {
    // A connection that will not close must not stop the database being dropped.
    await Promise.allSettled(open.map((connection) => connection.end()));
    const last = await admin();
    try {
      // A pool a test has just ended may still be closing its connections: `pg.Pool.end()` is
      // settled when the pool has let go of its clients, not when they have gone. Ended from
      // here by force, such a connection fails with 57P01, the pool says so to nobody, and a
      // run in which every test passed fails. So the connections are given a moment to go by
      // themselves; only what is still there afterwards is ended by force.
      const deadline = Date.now() + DROP_WAITS_MS;
      try {
        for (;;) {
          // Clients only: a worker of the server's own in this database is not waited for.
          const others = await last.query<{ count: string }>(
            `SELECT count(*) AS count FROM pg_stat_activity
              WHERE datname = $1 AND backend_type = 'client backend' AND pid <> pg_backend_pid()`,
            [name],
          );
          if (others.rows[0]?.count === "0" || Date.now() >= deadline) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
      } catch {
        // Looking is a courtesy to connections on their way out: if it fails, the drop is still made.
      }
      await last.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    } finally {
      await last.end();
    }
  };
  try {
    const database = await admin(name);
    try {
      await prepareDatabase(database);
    } finally {
      await database.end();
    }
    if (options.migrate) {
      await migrateUp(await client(MIGRATE_ROLE), loadMigrations(MIGRATIONS_DIRECTORY));
    }
  } catch (error) {
    await drop();
    throw error;
  }
  return {
    url,
    client,
    async administrator() {
      const connection = await admin(name);
      open.push(connection);
      return connection;
    },
    drop,
  };
}

export interface SeededTenant {
  tenantId: string;
  channelAccountId: string;
  contactId: string;
  conversationId: string;
  /** The conversation's open session. */
  sessionId: string;
  receivingNumberId: string;
}

/**
 * A channel account with no credentials, made as the application role
 * inside the tenant: the only working role that may make one (migration
 * 0025). Returns its identifier. It takes no lock, as no test of it needs.
 */
export async function bareAccount(
  app: pg.Pool,
  tenantId: string,
  channel: string,
  receivingNumberId: string,
): Promise<string> {
  return withTenant(app, tenantId, async (tx) => {
    const made = await tx.query<{ id: string }>(
      `INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [tenantId, channel, receivingNumberId],
    );
    return made.rows[0]?.id as string;
  });
}

/** The key the tests' stored credentials are encrypted under. A placeholder, as its secret says. */
export const TEST_CREDENTIAL_KEYS: CredentialKeys = readCredentialKeys({
  [CREDENTIAL_KEYS_SETTING]: "test:local-only-credential-key-for-tests-000000",
});
/** The one token the in-memory mock channel accepts (that channel's own constant, which this package cannot import; a test of the worker holds the two equal). */
export const MOCK_CHANNEL_TOKEN = "mock-access-token";

/**
 * Verified credentials for the mock channel, stored for a tenant by the
 * function everything else stores with, under `TEST_CREDENTIAL_KEYS`.
 * The tenant's account is made if it has none, else changed.
 */
export async function mockCredentials(
  app: pg.Pool,
  tenantId: string,
  receivingNumberId: string,
  channel = "mock",
): Promise<{ accountId: string; credentialsId: string }> {
  const stored = await storeCredentials(
    adopt(APP_ROLE, app),
    TEST_CREDENTIAL_KEYS,
    tenantId,
    undefined,
    {
      channel,
      receivingNumberId,
      businessAccountId: "100000000000001",
      token: MOCK_CHANNEL_TOKEN,
    },
  );
  if (stored.kind !== "stored") {
    throw new Error(`mockCredentials: ${stored.kind}`);
  }
  return { accountId: stored.accountId, credentialsId: stored.credentialsId };
}

/**
 * One tenant with at least one row in every tenant-owned table, written the
 * way the product will write them: the tenant by the cross-tenant role, its
 * channel account and the rest by the application role inside `withTenant`.
 * **The account is bare:** no credentials, not verified. `mockCredentials`
 * gives it verified ones.
 * The phone number is from a range reserved for fiction.
 */
export async function seedTenant(
  cross: pg.Client,
  app: pg.Pool,
  label: string,
  phone: string,
): Promise<SeededTenant> {
  const tenant = await cross.query<{ id: string }>(
    `INSERT INTO tenants (name, pack, time_zone, default_language)
     VALUES ($1, 'faq-only', 'Asia/Riyadh', 'ar') RETURNING id`,
    [`Tenant ${label}`],
  );
  const tenantId = tenant.rows[0]?.id as string;
  const receivingNumberId = `mock-number-${label}`;
  const channelAccountId = await bareAccount(app, tenantId, "mock", receivingNumberId);
  return withTenant(app, tenantId, async (tx) => {
    const contact = await tx.query<{ id: string }>(
      "INSERT INTO contacts (tenant_id, phone) VALUES ($1, $2) RETURNING id",
      [tenantId, phone],
    );
    const contactId = contact.rows[0]?.id as string;
    const conversation = await tx.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id, channel_account_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [tenantId, contactId, channelAccountId],
    );
    const conversationId = conversation.rows[0]?.id as string;
    const session = await tx.query<{ id: string }>(
      `INSERT INTO sessions (tenant_id, conversation_id, started_at, last_message_at)
       VALUES ($1, $2, clock_timestamp(), clock_timestamp()) RETURNING id`,
      [tenantId, conversationId],
    );
    const sessionId = session.rows[0]?.id as string;
    await tx.query(
      `INSERT INTO messages (tenant_id, conversation_id, session_id, direction, class, kind, channel_message_id, body, status)
       VALUES ($1, $2, $4, 'inbound', NULL, 'text', $3, 'hello', NULL),
              ($1, $2, $4, 'outbound', 'system-reply', 'text', NULL, 'hello', 'pending')`,
      [tenantId, conversationId, `mock-message-${label}`, sessionId],
    );
    await tx.query(
      `INSERT INTO tool_calls (tenant_id, session_id, turn_id, tool, arguments, result, outcome, ended_at)
       VALUES ($1, $2, gen_random_uuid(), 'find_times', '{}', '[]', 'done', now())`,
      [tenantId, sessionId],
    );
    await tx.query(
      `INSERT INTO handovers (tenant_id, contact_id, session_id, state, reasons, attached_at)
       SELECT $1, c.contact_id, s.id, 'waiting', ARRAY['requested'], now()
       FROM sessions s JOIN conversations c ON c.id = s.conversation_id
       WHERE s.tenant_id = $1 LIMIT 1`,
      [tenantId],
    );
    await tx.query(
      `INSERT INTO reply_checks (tenant_id, session_id, turn_id, outcome, o1)
       SELECT $1, id, gen_random_uuid(), 'passed', 'passed' FROM sessions WHERE tenant_id = $1
       LIMIT 1`,
      [tenantId],
    );
    await tx.query(
      `INSERT INTO consent_records (tenant_id, contact_id, source)
       SELECT $1, id, 'opt-in' FROM contacts WHERE tenant_id = $1 LIMIT 1`,
      [tenantId],
    );
    await tx.query(
      `INSERT INTO early_receipts (tenant_id, channel_message_id, status)
       VALUES ($1, 'wamid.EARLY', 'delivered')`,
      [tenantId],
    );
    await tx.query(
      `INSERT INTO ai_traces (tenant_id, session_id, turn_id, turn_started_at, started_at,
                              latency_ms, prompt_names, prompt_versions, outcome)
       VALUES ($1, $2, gen_random_uuid(), now(), now(), 0, '{reply}', '{1}', 'timeout')`,
      [tenantId, sessionId],
    );
    // An owner who has accepted, with a session and a used invitation.
    const user = await tx.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, password_hash, role)
       VALUES ($1, $2, '$scrypt$ln=16,r=8,p=2$c2FsdA$aGFzaA', 'owner') RETURNING id`,
      [tenantId, `owner-${label}@example.com`],
    );
    const userId = user.rows[0]?.id as string;
    await tx.query(
      `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
       VALUES ($1, $2, sha256(convert_to('session-' || $3, 'UTF8')), sha256(convert_to('csrf-' || $3, 'UTF8')))`,
      [tenantId, userId, label],
    );
    // As the product writes one: with no token, which the email's job then fills in.
    await tx.query(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'invitation')",
      [tenantId, userId],
    );
    await tx.query(
      `UPDATE auth_tokens SET token_hash = sha256(convert_to('token-' || $2, 'UTF8')),
                              expires_at = clock_timestamp() + interval '7 days'
       WHERE user_id = $1`,
      [userId, label],
    );
    await tx.query("UPDATE auth_tokens SET used_at = clock_timestamp() WHERE user_id = $1", [
      userId,
    ]);
    // One check of credentials counted this hour (migration 0024): a row for the isolation tests.
    await tx.query(
      "INSERT INTO channel_check_counts (tenant_id, window_started_at, calls) VALUES ($1, now(), 1)",
      [tenantId],
    );
    // One failed sign-in, counted.
    await tx.query(
      "INSERT INTO sign_in_state (user_id, tenant_id, failures) VALUES ($1, $2, ARRAY[now()])",
      [userId, tenantId],
    );
    await tx.query(
      `INSERT INTO audit_log (tenant_id, action, subject_type, subject_id, actor_user_id)
       VALUES ($1, 'seeded', 'contact', $2, $3)`,
      [tenantId, contactId, userId],
    );
    await tx.query(
      `INSERT INTO services (tenant_id, name, name_key, description, price_minor)
       VALUES ($1, $2, lower($2), 'a description', 1500)`,
      [tenantId, `Service ${label}`],
    );
    await tx.query(
      "INSERT INTO policies (tenant_id, title, title_key, body) VALUES ($1, $2, lower($2), 'a body')",
      [tenantId, `Policy ${label}`],
    );
    return { tenantId, channelAccountId, contactId, conversationId, sessionId, receivingNumberId };
  });
}

/** The SQLSTATE code of the error a promise rejects with, or "none" if it resolves. */
export async function sqlState(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt;
    return "none";
  } catch (error) {
    return (error as { code?: string }).code ?? `no code: ${String(error)}`;
  }
}

/** Everything about the public schema that a migration can change, as one string. */
export async function schemaFingerprint(client: pg.Client): Promise<string> {
  const result = await client.query<{ fingerprint: string }>(`
    SELECT jsonb_build_object(
      -- Not the position of a column: one dropped and added again gets a new position.
      'columns', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.table_name, c.column_name) FROM (
          SELECT table_name, column_name, data_type, is_nullable, column_default
          FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name <> 'schema_migrations') c),
      'constraints', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS x
          FROM pg_constraint
          WHERE connamespace = 'public'::regnamespace
            AND conrelid <> 'schema_migrations'::regclass) k),
      'indexes', (SELECT jsonb_agg(indexdef ORDER BY indexdef) FROM pg_indexes
          WHERE schemaname = 'public' AND tablename <> 'schema_migrations'),
      'security', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT relname || ' ' || relrowsecurity || ' ' || relforcerowsecurity AS x FROM pg_class
          WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
            AND relname <> 'schema_migrations') s),
      'policies', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.tablename, p.policyname)
          FROM pg_policies p WHERE schemaname = 'public'),
      'grants', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT table_name || ' ' || grantee || ' ' || privilege_type AS x
          FROM information_schema.role_table_grants
          WHERE table_schema = 'public' AND table_name <> 'schema_migrations') g),
      'column grants', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT attrelid::regclass::text || '.' || attname || ' ' || attacl::text AS x
          FROM pg_attribute WHERE attacl IS NOT NULL AND attrelid IN
            (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)) a),
      'functions', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT pg_get_functiondef(oid) || coalesce(proacl::text, '') AS x FROM pg_proc
          WHERE pronamespace = 'public'::regnamespace) f),
      'triggers', (SELECT jsonb_agg(x ORDER BY x) FROM (
          SELECT pg_get_triggerdef(oid) AS x FROM pg_trigger t
          WHERE NOT tgisinternal
            AND tgrelid IN (SELECT oid FROM pg_class WHERE relnamespace = 'public'::regnamespace)) t)
    )::text AS fingerprint`);
  return result.rows[0]?.fingerprint as string;
}

// For tests only: wrap a pool a test made, and reach the pool behind a handle.
export { adopt, poolOf };
