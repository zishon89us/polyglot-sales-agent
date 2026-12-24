// The tables of the business's own people (M4 unit U2; migration 0021;
// data model, "Tenant and access"; ADR 0008 and ADR 0015): what each
// takes, what it refuses, and the three rules the tables keep by
// themselves. No function signs anyone in yet: these are the tables'
// own tests, in SQL, as the application's role inside one tenant.

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { APP_ROLE, CROSS_ROLE, withTenant } from "../src/index.ts";
import {
  createTestDatabase,
  type SeededTenant,
  seedTenant,
  sqlState,
  type TestDatabase,
} from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let administrator: pg.Client;
let a: SeededTenant;
let b: SeededTenant;

const REFUSED = "42501"; // no privilege, or the tenant's policy
const CHECK = "23514";
const UNIQUE = "23505";
const FOREIGN = "23503";
const HASH = "$scrypt$ln=16,r=8,p=2$c2FsdA$aGFzaA";

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  administrator = await database.administrator();
  const cross = await database.client(CROSS_ROLE);
  a = await seedTenant(cross, pool, "a", "+15550100");
  b = await seedTenant(cross, pool, "b", "+15550101");
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

// Each test starts from the seed: one owner in each tenant, with a session and a used invitation.
beforeEach(async () => {
  // The administrator clears what a test left, used rows too, which the table itself keeps.
  await administrator.query("ALTER TABLE auth_tokens DISABLE TRIGGER USER");
  await administrator.query(
    "DELETE FROM audit_log WHERE action <> 'seeded'; DELETE FROM auth_tokens WHERE used_at IS NULL OR kind = 'reset'",
  );
  await administrator.query(
    "DELETE FROM user_sessions WHERE user_id NOT IN (SELECT id FROM users WHERE email LIKE 'owner-%')",
  );
  await administrator.query(
    "DELETE FROM auth_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE email LIKE 'owner-%')",
  );
  await administrator.query("ALTER TABLE auth_tokens ENABLE TRIGGER USER");
  await administrator.query("DELETE FROM users WHERE email NOT LIKE 'owner-%' OR email IS NULL");
  await administrator.query(
    "ALTER TABLE users DISABLE TRIGGER USER; UPDATE users SET role = 'owner', removed_at = NULL, password_hash = $$" +
      HASH +
      "$$; ALTER TABLE users ENABLE TRIGGER USER",
  );
  await administrator.query(
    `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
     SELECT u.tenant_id, u.id, sha256(convert_to('again-' || u.id, 'UTF8')), sha256(convert_to('c-' || u.id, 'UTF8'))
     FROM users u WHERE NOT EXISTS (SELECT 1 FROM user_sessions s WHERE s.user_id = u.id)`,
  );
});

/** One statement as tenant A: the rows it touched, or the SQLSTATE that refused it. */
const asA = (text: string, values: unknown[] = []): Promise<string> =>
  sqlState(withTenant(pool, a.tenantId, (tx) => tx.query(text, values)));
const inA = <Row extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
  withTenant(pool, a.tenantId, async (tx) => (await tx.query<Row>(text, values)).rows);
const ownerOfA = async (): Promise<string> =>
  (await inA<{ id: string }>("SELECT id FROM users WHERE email = 'owner-a@example.com'"))[0]
    ?.id as string;
async function user(email: string, role = "agent", hash: string | null = HASH): Promise<string> {
  const made = await inA<{ id: string }>(
    "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, $2, $3, $4) RETURNING id",
    [a.tenantId, email, hash, role],
  );
  return made[0]?.id as string;
}
const session = (userId: string, name: string) =>
  asA(
    `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
     VALUES ($1, $2, sha256(convert_to($3, 'UTF8')), sha256(convert_to('csrf' || $3, 'UTF8')))`,
    [a.tenantId, userId, name],
  );
const sessionsOf = async (userId: string): Promise<number> =>
  (await inA("SELECT 1 FROM user_sessions WHERE user_id = $1", [userId])).length;
const OK = "none";
const LEVEL = "0A000"; // refused at this isolation level
const REMOVE = "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1";

/** Resolves once a statement in this database waits for a lock: the moment the tests of two transactions are about. */
async function someoneWaits(): Promise<void> {
  for (let tries = 0; tries < 500; tries += 1) {
    const waiting = await administrator.query(
      `SELECT 1 FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (waiting.rowCount === 1) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("no statement came to wait for a lock");
}

/** One statement as tenant A in a transaction of the given level, then undone. */
async function atLevel(level: string, text: string, values: unknown[]): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query(`BEGIN ISOLATION LEVEL ${level}`);
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
    return await sqlState(client.query(text, values));
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

describe("a user", () => {
  test("an address is kept in lower case, has one @ and no space, and a role is one of two", async () => {
    for (const email of [
      "Mixed@example.com",
      "no-at.example.com",
      "two@@example.com",
      "a b@example.com",
      "",
      // Not ASCII: refused in this version, in either spelling of the letter.
      "caf\u00e9@example.com",
      "cafe\u0301@example.com",
      "tab\there@example.com",
      `${"a".repeat(250)}@example.com`,
    ]) {
      expect(
        await asA("INSERT INTO users (tenant_id, email, role) VALUES ($1, $2, 'agent')", [
          a.tenantId,
          email,
        ]),
        email,
      ).toBe(CHECK);
    }
    expect(
      await asA(
        "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'x@example.com', 'admin')",
        [a.tenantId],
      ),
    ).toBe(CHECK);
    // Invited, not yet accepted: no password.
    expect(await user("invited@example.com", "agent", null)).toMatch(/^[0-9a-f-]{36}$/);
  });

  test("one address is one user who can sign in across every tenant, and one user within a tenant (migration 0026); a removed user's address may be invited again", async () => {
    // Another tenant's active user's address, with a password here too: refused. Without one: written.
    expect(
      await asA(
        "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'owner-b@example.com', $2, 'agent')",
        [a.tenantId, HASH],
      ),
    ).toBe(UNIQUE);
    expect(
      await asA(
        "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'owner-b@example.com', 'agent')",
        [a.tenantId],
      ),
    ).toBe(OK);
    // Setting a password on it is where the second account is refused.
    expect(
      await asA(
        "UPDATE users SET password_hash = $2 WHERE tenant_id = $1 AND email = 'owner-b@example.com'",
        [a.tenantId, HASH],
      ),
    ).toBe(UNIQUE);
    // And within the tenant the address is that one user.
    expect(
      await asA(
        "INSERT INTO users (tenant_id, email, role) VALUES ($1, 'owner-b@example.com', 'owner')",
        [a.tenantId],
      ),
    ).toBe(UNIQUE);
    await administrator.query(
      "DELETE FROM users WHERE tenant_id = $1 AND email = 'owner-b@example.com'",
      [a.tenantId],
    );
    const first = await user("comes-back@example.com");
    expect(
      await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [first]),
    ).toBe(OK);
    const second = await user("comes-back@example.com");
    expect(second).not.toBe(first);
  });

  test("a stored password names its algorithm, and a removed user has none", async () => {
    for (const hash of [
      "plain-text",
      "scrypt$no-leading-dollar",
      "$",
      "$scrypt$",
      "$scrypt$too-short",
      `$scrypt$${"x".repeat(260)}`,
    ]) {
      expect(
        await asA(
          "INSERT INTO users (tenant_id, email, password_hash, role) VALUES ($1, 'p@example.com', $2, 'agent')",
          [a.tenantId, hash],
        ),
        hash.slice(0, 20),
      ).toBe(CHECK);
    }
    const id = await user("leaves@example.com");
    // Removed with the password still there: refused. The two go together.
    expect(await asA("UPDATE users SET removed_at = now() WHERE id = $1", [id])).toBe(CHECK);
    expect(
      await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [id]),
    ).toBe(OK);
    // A user who is not removed has an address.
    expect(await asA("UPDATE users SET email = NULL WHERE id = $1", [await ownerOfA()])).toBe(
      CHECK,
    );
    expect(await asA("UPDATE users SET email = NULL WHERE id = $1", [id])).toBe(OK);
  });

  test("the application can neither delete a user nor change who a row is or when it was made", async () => {
    const id = await user("fixed@example.com");
    expect(await asA("DELETE FROM users WHERE id = $1", [id])).toBe(REFUSED);
    expect(await asA("UPDATE users SET created_at = now() WHERE id = $1", [id])).toBe(REFUSED);
    expect(await asA("UPDATE users SET id = gen_random_uuid() WHERE id = $1", [id])).toBe(REFUSED);
  });
});

describe("a tenant keeps an owner (US-D7)", () => {
  test("the last owner can be neither removed nor made an agent; with a second owner, either can", async () => {
    const owner = await ownerOfA();
    expect(await asA("UPDATE users SET role = 'agent' WHERE id = $1", [owner])).toBe(CHECK);
    expect(
      await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [owner]),
    ).toBe(CHECK);
    // An agent, and an owner who was removed, do not count.
    await user("agent@example.com");
    const gone = await user("gone@example.com", "owner");
    await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [gone]);
    expect(await asA("UPDATE users SET role = 'agent' WHERE id = $1", [owner])).toBe(CHECK);
    // Another tenant's owner does not count either.
    await user("second@example.com", "owner");
    expect(await asA("UPDATE users SET role = 'agent' WHERE id = $1", [owner])).toBe(OK);
    expect(
      (await inA("SELECT 1 FROM users WHERE role = 'owner' AND removed_at IS NULL")).length,
    ).toBe(1);
  });

  test("two owners who each make the other an agent at one moment: one is refused", async () => {
    const first = await ownerOfA();
    const second = await user("second@example.com", "owner");
    const one = await pool.connect();
    const two = await pool.connect();
    try {
      for (const client of [one, two]) {
        await client.query("BEGIN");
        await client.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
      }
      await one.query("UPDATE users SET role = 'agent' WHERE id = $1", [second]);
      // The second waits for the first's lock, then counts what the first left.
      const other = sqlState(two.query("UPDATE users SET role = 'agent' WHERE id = $1", [first]));
      await someoneWaits();
      await one.query("COMMIT");
      expect(await other).toBe(CHECK);
    } finally {
      // Whatever happened, neither connection goes back to the pool inside a transaction.
      await one.query("ROLLBACK").catch(() => undefined);
      await two.query("ROLLBACK").catch(() => undefined);
      one.release();
      two.release();
    }
    expect(
      (await inA("SELECT 1 FROM users WHERE role = 'owner' AND removed_at IS NULL")).length,
    ).toBe(1);
  });
});

describe("a dashboard session", () => {
  test("is made only for a user who is not removed and has a password", async () => {
    const invited = await user("invited@example.com", "agent", null);
    expect(await session(invited, "s-invited")).toBe(CHECK);
    const present = await user("present@example.com");
    expect(await session(present, "s-present")).toBe(OK);
    await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [present]);
    expect(await session(present, "s-after")).toBe(CHECK);
  });

  test("removing a user ends their sessions in the same statement, and no one else's", async () => {
    const leaves = await user("leaves@example.com");
    const stays = await user("stays@example.com");
    await session(leaves, "s-1");
    await session(leaves, "s-2");
    await session(stays, "s-3");
    expect(await sessionsOf(leaves)).toBe(2);
    await asA("UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1", [leaves]);
    expect(await sessionsOf(leaves)).toBe(0);
    expect(await sessionsOf(stays)).toBe(1);
  });

  test("a session being made while its user is removed does not outlive the removal", async () => {
    const leaves = await user("leaves@example.com");
    const making = await pool.connect();
    try {
      await making.query("BEGIN");
      await making.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
      await making.query(
        `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
         VALUES ($1, $2, sha256('racing'), sha256('racing-csrf'))`,
        [a.tenantId, leaves],
      );
      // The removal waits for the session's hold on the user, then sees the session and ends it.
      const removal = asA(
        "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1",
        [leaves],
      );
      await someoneWaits();
      await making.query("COMMIT");
      expect(await removal).toBe(OK);
    } finally {
      await making.query("ROLLBACK").catch(() => undefined);
      making.release();
    }
    expect(await sessionsOf(leaves)).toBe(0);
  });

  test("a removal that comes first refuses the session that waited for it", async () => {
    const leaves = await user("leaves@example.com");
    const removing = await pool.connect();
    try {
      await removing.query("BEGIN");
      await removing.query("SELECT set_config('app.tenant_id', $1, true)", [a.tenantId]);
      await removing.query(
        "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1",
        [leaves],
      );
      const late = session(leaves, "s-late");
      await someoneWaits();
      await removing.query("COMMIT");
      expect(await late).toBe(CHECK);
    } finally {
      await removing.query("ROLLBACK").catch(() => undefined);
      removing.release();
    }
    expect(await sessionsOf(leaves)).toBe(0);
  });

  test("holds hashes of 32 bytes, one session for an identifier, and only its last use can change", async () => {
    const id = await user("present@example.com");
    expect(
      await asA(
        `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
         VALUES ($1, $2, convert_to('the-identifier-itself', 'UTF8'), sha256('c'))`,
        [a.tenantId, id],
      ),
    ).toBe(CHECK);
    expect(await session(id, "same")).toBe(OK);
    expect(await session(id, "same")).toBe(UNIQUE);
    expect(
      await asA("UPDATE user_sessions SET last_used_at = now() WHERE user_id = $1", [id]),
    ).toBe(OK);
    expect(
      await asA("UPDATE user_sessions SET session_id_hash = sha256('other') WHERE user_id = $1", [
        id,
      ]),
    ).toBe(REFUSED);
    expect(
      await asA("UPDATE user_sessions SET user_id = $2 WHERE user_id = $1", [id, await ownerOfA()]),
    ).toBe(REFUSED);
    expect(await asA("DELETE FROM user_sessions WHERE user_id = $1", [id])).toBe(OK);
  });
});

describe("an invitation or a reset on its way", () => {
  test("the table has a place for a hash and none for the token", async () => {
    const columns = await administrator.query<{ name: string; type: string }>(
      `SELECT column_name AS name, data_type AS type FROM information_schema.columns
       WHERE table_name = 'auth_tokens' ORDER BY column_name`,
    );
    expect(columns.rows).toEqual([
      { name: "created_at", type: "timestamp with time zone" },
      { name: "expires_at", type: "timestamp with time zone" },
      { name: "id", type: "uuid" },
      { name: "kind", type: "text" },
      { name: "tenant_id", type: "uuid" },
      { name: "token_hash", type: "bytea" },
      { name: "used_at", type: "timestamp with time zone" },
      { name: "user_id", type: "uuid" },
    ]);
  });

  test("is written with no token; the hash comes with its expiry, is 32 bytes, and is no other row's", async () => {
    const id = await user("invited@example.com", "agent", null);
    const made = await inA<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'invitation') RETURNING id",
      [a.tenantId, id],
    );
    const token = made[0]?.id as string;
    expect(
      await asA("UPDATE auth_tokens SET token_hash = sha256('t') WHERE id = $1", [token]),
    ).toBe(CHECK);
    expect(
      await asA("UPDATE auth_tokens SET expires_at = now() + interval '7 days' WHERE id = $1", [
        token,
      ]),
    ).toBe(CHECK);
    expect(await asA("UPDATE auth_tokens SET used_at = now() WHERE id = $1", [token])).toBe(CHECK);
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = convert_to('short', 'UTF8'), expires_at = now() WHERE id = $1",
        [token],
      ),
    ).toBe(CHECK);
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = sha256('t'), expires_at = now() + interval '7 days' WHERE id = $1",
        [token],
      ),
    ).toBe(OK);
    // A second attempt replaces the hash on the same row (ADR 0015).
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = sha256('t2'), expires_at = now() + interval '7 days' WHERE id = $1",
        [token],
      ),
    ).toBe(OK);
    // The application cannot write a row with a hash already in it.
    expect(
      await asA(
        `INSERT INTO auth_tokens (tenant_id, user_id, kind, token_hash, expires_at)
         VALUES ($1, $2, 'reset', sha256('t3'), now() + interval '1 hour')`,
        [a.tenantId, id],
      ),
    ).toBe(REFUSED);
    const second = await inA<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset') RETURNING id",
      [a.tenantId, id],
    );
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = sha256('t2'), expires_at = now() + interval '1 hour' WHERE id = $1",
        [second[0]?.id],
      ),
    ).toBe(UNIQUE);
    // An expiry before the row was made is refused.
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = sha256('t4'), expires_at = created_at - interval '1 second' WHERE id = $1",
        [second[0]?.id],
      ),
    ).toBe(CHECK);
    expect(
      await asA("UPDATE auth_tokens SET used_at = clock_timestamp() WHERE id = $1", [token]),
    ).toBe(OK);
  });

  test("its kind is one of two, and neither its kind nor whose it is can be changed", async () => {
    const id = await user("invited@example.com", "agent", null);
    expect(
      await asA(
        "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'magic-link')",
        [a.tenantId, id],
      ),
    ).toBe(CHECK);
    await asA("INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset')", [
      a.tenantId,
      id,
    ]);
    expect(await asA("UPDATE auth_tokens SET kind = 'invitation' WHERE user_id = $1", [id])).toBe(
      REFUSED,
    );
    expect(
      await asA("UPDATE auth_tokens SET user_id = $2 WHERE user_id = $1", [id, await ownerOfA()]),
    ).toBe(REFUSED);
  });
});

describe("across tenants", () => {
  test("a session, a token and an audit entry cannot name another tenant's user", async () => {
    const ofB = (
      await withTenant(pool, b.tenantId, async (tx) =>
        tx.query<{ id: string }>("SELECT id FROM users"),
      )
    ).rows[0]?.id as string;
    expect(
      await asA(
        `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
         VALUES ($1, $2, sha256('x'), sha256('y'))`,
        [a.tenantId, ofB],
      ),
    ).toBe(FOREIGN);
    expect(
      await asA("INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset')", [
        a.tenantId,
        ofB,
      ]),
    ).toBe(FOREIGN);
    expect(
      await asA(
        "INSERT INTO audit_log (tenant_id, action, subject_type, actor_user_id) VALUES ($1, 'signed-in', 'user', $2)",
        [a.tenantId, ofB],
      ),
    ).toBe(FOREIGN);
    expect(
      await asA(
        "INSERT INTO audit_log (tenant_id, action, subject_type, actor_user_id) VALUES ($1, 'signed-in', 'user', $2)",
        [a.tenantId, await ownerOfA()],
      ),
    ).toBe(OK);
  });

  test("tenant B's owner does not count for tenant A, and A sees none of B's people", async () => {
    expect((await inA("SELECT 1 FROM users WHERE email = 'owner-b@example.com'")).length).toBe(0);
    expect((await inA("SELECT 1 FROM user_sessions")).length).toBe(1);
    expect(await asA("UPDATE users SET role = 'agent' WHERE id = $1", [await ownerOfA()])).toBe(
      CHECK,
    );
  });
});

describe("what the review of the first version asked for", () => {
  test("a removed user stays removed", async () => {
    const id = await user("leaves@example.com");
    expect(await asA(REMOVE, [id])).toBe(OK);
    expect(
      await asA("UPDATE users SET removed_at = NULL, password_hash = $2 WHERE id = $1", [id, HASH]),
    ).toBe(CHECK);
    expect(await session(id, "s-back")).toBe(CHECK);
  });

  test("at another isolation level the rules refuse to decide on a view that may be stale", async () => {
    const owner = await ownerOfA();
    await user("second@example.com", "owner");
    const agent = await user("agent@example.com");
    for (const level of ["REPEATABLE READ", "SERIALIZABLE"]) {
      expect(
        await atLevel(level, "UPDATE users SET role = 'agent' WHERE id = $1", [owner]),
        level,
      ).toBe(LEVEL);
      expect(await atLevel(level, REMOVE, [agent]), level).toBe(LEVEL);
    }
    // READ UNCOMMITTED is READ COMMITTED to this database.
    expect(await atLevel("READ UNCOMMITTED", REMOVE, [agent])).toBe(OK);
    expect(await atLevel("READ COMMITTED", REMOVE, [agent])).toBe(OK);
    // A change that no rule decides is let through at any level.
    expect(
      await atLevel("REPEATABLE READ", "UPDATE users SET role = 'owner' WHERE id = $1", [agent]),
    ).toBe(OK);
  });

  test("a password taken away ends the user's sessions; a changed one is the application's to act on", async () => {
    const id = await user("present@example.com");
    await session(id, "s-1");
    expect(await asA("UPDATE users SET password_hash = NULL WHERE id = $1", [id])).toBe(OK);
    expect(await sessionsOf(id)).toBe(0);
    const other = await user("other@example.com");
    await session(other, "s-2");
    await asA("UPDATE users SET password_hash = $2 WHERE id = $1", [other, `${HASH}x`]);
    expect(await sessionsOf(other)).toBe(1);
  });

  test("a row's identifier and times are the database's: the application can give none of them", async () => {
    const id = await user("present@example.com");
    expect(
      await asA(
        "INSERT INTO users (tenant_id, email, role, created_at) VALUES ($1, 'old@example.com', 'agent', now() - interval '1 year')",
        [a.tenantId],
      ),
    ).toBe(REFUSED);
    expect(
      await asA(
        `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token, created_at)
         VALUES ($1, $2, sha256('s'), sha256('c'), now() + interval '10 years')`,
        [a.tenantId, id],
      ),
    ).toBe(REFUSED);
    expect(
      await asA(
        `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token)
         VALUES ($1, $2, sha256('s'), convert_to('short', 'UTF8'))`,
        [a.tenantId, id],
      ),
    ).toBe(CHECK);
    await session(id, "s-1");
    expect(
      await asA(
        "UPDATE user_sessions SET last_used_at = created_at - interval '1 second' WHERE user_id = $1",
        [id],
      ),
    ).toBe(CHECK);
  });

  test("used once: a used invitation or reset is never changed again", async () => {
    const id = await user("invited@example.com", "agent", null);
    const made = await inA<{ id: string }>(
      "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'invitation') RETURNING id",
      [a.tenantId, id],
    );
    const token = made[0]?.id;
    await asA(
      "UPDATE auth_tokens SET token_hash = sha256('once'), expires_at = now() + interval '7 days' WHERE id = $1",
      [token],
    );
    expect(
      await asA("UPDATE auth_tokens SET used_at = clock_timestamp() WHERE id = $1", [token]),
    ).toBe(OK);
    expect(await asA("UPDATE auth_tokens SET used_at = NULL WHERE id = $1", [token])).toBe(CHECK);
    expect(await asA("DELETE FROM auth_tokens WHERE id = $1", [token])).toBe(CHECK);
    expect(
      await asA(
        "UPDATE auth_tokens SET token_hash = sha256('again'), expires_at = now() + interval '7 days' WHERE id = $1",
        [token],
      ),
    ).toBe(CHECK);
  });

  test("a removal ends the user's unused invitations and resets, keeps the used ones, and none is written afterwards", async () => {
    const id = await user("leaves@example.com");
    for (const name of ["used", "unused", "no-token"]) {
      const made = await inA<{ id: string }>(
        "INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset') RETURNING id",
        [a.tenantId, id],
      );
      if (name !== "no-token") {
        await asA(
          "UPDATE auth_tokens SET token_hash = sha256(convert_to($2, 'UTF8')), expires_at = now() + interval '1 hour' WHERE id = $1",
          [made[0]?.id, name],
        );
      }
      if (name === "used") {
        await asA("UPDATE auth_tokens SET used_at = clock_timestamp() WHERE id = $1", [
          made[0]?.id,
        ]);
      }
    }
    expect(await asA(REMOVE, [id])).toBe(OK);
    expect(
      await inA("SELECT used_at IS NOT NULL AS used FROM auth_tokens WHERE user_id = $1", [id]),
    ).toEqual([{ used: true }]);
    expect(
      await asA("INSERT INTO auth_tokens (tenant_id, user_id, kind) VALUES ($1, $2, 'reset')", [
        a.tenantId,
        id,
      ]),
    ).toBe(CHECK);
  });
});
