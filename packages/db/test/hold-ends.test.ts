// A hold ends with its holder (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md, rules A12 and D4): at
// their removal, when their last dashboard session is deleted, and when
// they sign in with none left. The handover stays attached and unheld.
// These cases run on the database's own clock, since a sign-in makes its
// session at the database's time; a session that has run out is a row
// put in with an old time.

import { createHash, randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  APP_ROLE,
  type Database,
  endSession,
  finishSignIn,
  handBack,
  issueLink,
  removeUser,
  requestReset,
  storeInbound,
  takeOver,
  useLink,
} from "../src/index.ts";
import { adopt, createTestDatabase, type TestDatabase } from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let tenant = "";
let owner = "";
let holder = "";
const NUMBER = "100000000000031";
// A made-up hash of the stored shape: nothing here checks a password.
const HASH = "$scrypt$ln=16,r=8,p=2$b3RoZXItc2FsdA$b3RoZXItaGFzaC1sb2NhbC1vbmx5";
const tell = () => "A person will reply.";
const hashOf = (text: string) => createHash("sha256").update(text).digest();

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  tenant = (
    await administrator.query<{ id: string }>(
      `INSERT INTO tenants (name, pack, time_zone, default_language)
       VALUES ('Tenant e', 'faq-only', 'Asia/Riyadh', 'ar') RETURNING id`,
    )
  ).rows[0]?.id as string;
  await administrator.query(
    "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', $2)",
    [tenant, NUMBER],
  );
  owner = (
    await administrator.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, password_hash, role)
       VALUES ($1, 'owner@example.com', $2, 'owner') RETURNING id`,
      [tenant, HASH],
    )
  ).rows[0]?.id as string;
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

let serial = 0;
beforeEach(async () => {
  await administrator.query(
    "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
  );
  // A holder of this case's own: a case may remove them.
  serial += 1;
  holder = (
    await administrator.query<{ id: string }>(
      `INSERT INTO users (tenant_id, email, password_hash, role)
       VALUES ($1, $2, $3, 'agent') RETURNING id`,
      [tenant, `holder-${serial}@example.com`, HASH],
    )
  ).rows[0]?.id as string;
});

/** A customer's message, from one of several customers; gives their conversation. */
async function arrives(customer = 1): Promise<string> {
  serial += 1;
  await storeInbound(
    app,
    tenant,
    NUMBER,
    [
      {
        channelMessageId: `wamid.ENDS${serial}`,
        phone: `+1555013${customer}`,
        userId: `US.1000000000000000003${customer}`,
        kind: "text",
        body: "hello",
        sentAt: new Date(),
      },
    ],
    [],
  );
  const found = await administrator.query<{ id: string }>(
    `SELECT c.id FROM conversations c JOIN contacts k ON k.id = c.contact_id
     WHERE k.phone = $1`,
    [`+1555013${customer}`],
  );
  return found.rows[0]?.id as string;
}
const take = (conversationId: string, userId = holder) =>
  takeOver(app, tenant, { conversationId, userId, tell });
/** The holder takes one customer's conversation over. */
async function held(customer = 1): Promise<string> {
  const conversation = await arrives(customer);
  expect(await take(conversation)).toMatchObject({ kind: "taken" });
  return conversation;
}
const handovers = async () =>
  (
    await administrator.query<{
      state: string;
      attached: boolean;
      holder: string | null;
      ended: boolean;
    }>(
      `SELECT state, session_id IS NOT NULL AS attached, held_by_user_id AS holder,
              hold_ended_at IS NOT NULL AS ended
       FROM handovers ORDER BY created_at, id`,
    )
  ).rows;
const UNHELD = { state: "waiting", attached: true, holder: null, ended: true };
/** The audit entries of holds that ended: why, by whom, whose. */
const ends = async () =>
  (
    await administrator.query<{ actor: string | null; details: { why: string; held_by: string } }>(
      `SELECT actor_user_id AS actor, details FROM audit_log
       WHERE action = 'handover.hold-ended' ORDER BY created_at, id`,
    )
  ).rows.map((row) => [row.details.why, row.actor, row.details.held_by]);
/** The holder signs in: gives the session's identifier. */
async function signsIn(): Promise<string> {
  serial += 1;
  const made = await finishSignIn(
    app,
    tenant,
    holder,
    { checked: HASH, matched: true },
    { idHash: hashOf(`session ${serial}`), csrfToken: hashOf(`csrf ${serial}`) },
  );
  if (made.kind !== "signed-in") {
    throw new Error(`not signed in: ${made.kind}`);
  }
  return made.sessionId;
}
/** A session of the holder's that ran out an hour ago. */
const ranOut = () =>
  administrator.query(
    `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, now() - interval '3 hours', now() - interval '2 hours')`,
    [tenant, holder, randomBytes(32), randomBytes(32)],
  );

describe("the holder is removed (A12; US-D7, 4)", () => {
  test("what they held is unheld and still attached, the audit log says why and by whom, and another user takes it at once", async () => {
    await signsIn();
    const one = await held(1);
    await held(2);
    expect(await removeUser(app, tenant, owner, holder)).toMatchObject({ kind: "removed" });
    expect(await handovers()).toEqual([UNHELD, UNHELD]);
    expect(await ends()).toEqual([
      ["holder-removed", owner, holder],
      ["holder-removed", owner, holder],
    ]);
    expect(await take(one, owner)).toMatchObject({ kind: "taken", made: "held" });
    expect(await take(one)).toEqual({ kind: "no-such-user" });
  });

  test("a take that has its user's row before the removal asks for it: the take is first, then the removal ends its hold", async () => {
    const conversation = await arrives(1);
    // The conversation's row is held by a third party, so the take waits
    // there, with its own user's row already taken for share.
    const blocker = await database.administrator();
    const started: Promise<unknown>[] = [];
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM conversations WHERE id = $1 FOR UPDATE", [conversation]);
      const waiting = async (count: number) => {
        for (let tries = 0; tries < 1_000; tries += 1) {
          const now = await administrator.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          if ((now.rows[0]?.n ?? 0) >= count) {
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        throw new Error(`not ${count} waiting`);
      };
      started.push(take(conversation));
      await waiting(1);
      started.push(removeUser(app, tenant, owner, holder));
      await waiting(2);
      await blocker.query("COMMIT");
      expect(await started[0]).toMatchObject({ kind: "taken", made: "created" });
      expect(await started[1]).toMatchObject({ kind: "removed" });
    } finally {
      await blocker.query("ROLLBACK").catch(() => undefined);
      await blocker.end();
      // Whatever happened above, neither call is left running into the next case.
      await Promise.allSettled(started);
    }
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["holder-removed", owner, holder]]);
  });

  test("a removal at once with the holder's own take, many times: no deadlock, and never a hold by a removed user", async () => {
    for (let run = 0; run < 6; run += 1) {
      await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
      holder = (
        await administrator.query<{ id: string }>(
          `INSERT INTO users (tenant_id, email, password_hash, role)
           VALUES ($1, $2, $3, 'agent') RETURNING id`,
          [tenant, `racer-${serial}-${run}@example.com`, HASH],
        )
      ).rows[0]?.id as string;
      const conversation = await arrives(1);
      const [removed, taken] = await Promise.all([
        removeUser(app, tenant, owner, holder),
        take(conversation),
      ]);
      expect(removed).toMatchObject({ kind: "removed" });
      expect(["taken", "no-such-user"]).toContain(taken.kind);
      expect((await handovers()).filter((row) => row.holder !== null)).toEqual([]);
    }
  });

  test("a removal at once with the holder's own hand-back, many times: no deadlock; the handover is handed back or unheld", async () => {
    for (let run = 0; run < 6; run += 1) {
      await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
      holder = (
        await administrator.query<{ id: string }>(
          `INSERT INTO users (tenant_id, email, password_hash, role)
           VALUES ($1, $2, $3, 'agent') RETURNING id`,
          [tenant, `backer-${serial}-${run}@example.com`, HASH],
        )
      ).rows[0]?.id as string;
      await held(1);
      const handoverId = (await administrator.query<{ id: string }>("SELECT id FROM handovers"))
        .rows[0]?.id as string;
      const [removed, handed] = await Promise.all([
        removeUser(app, tenant, owner, holder),
        handBack(app, tenant, { handoverId, userId: holder }),
      ]);
      expect(removed).toMatchObject({ kind: "removed" });
      expect(["handed-back", "no-such-user", "not-holder"]).toContain(handed.kind);
      const [row] = await handovers();
      expect(row?.holder).toBeNull();
      expect(["waiting", "closed-unanswered"]).toContain(row?.state);
    }
  });
});

describe("the holder's sessions (D4)", () => {
  test("signing out of their only session ends their holds", async () => {
    const session = await signsIn();
    await held();
    expect(await endSession(app, tenant, session, { signOut: true })).toBe(true);
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["signed-out", holder, holder]]);
  });

  test("signed in twice, signing out of one keeps their holds; signing out of the other ends them", async () => {
    const one = await signsIn();
    const two = await signsIn();
    await held();
    await endSession(app, tenant, one, { signOut: true });
    expect((await handovers())[0]?.holder).toBe(holder);
    expect(await ends()).toEqual([]);
    await endSession(app, tenant, two, { signOut: true });
    expect(await handovers()).toEqual([UNHELD]);
  });

  test("the other session having run out does not keep them: signing out of the live one ends their holds", async () => {
    const live = await signsIn();
    await held();
    // Put in after the sign-in, which deletes the sessions that had run out.
    await ranOut();
    expect(
      (await administrator.query("SELECT 1 FROM user_sessions WHERE user_id = $1", [holder]))
        .rowCount,
    ).toBe(2);
    await endSession(app, tenant, live, { signOut: true });
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["signed-out", holder, holder]]);
  });

  test("their only session deleted because somebody else signed in on its browser: the holds end, with no actor", async () => {
    const only = await signsIn();
    await held();
    expect(await endSession(app, tenant, only, { signOut: false })).toBe(true);
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["session-replaced", null, holder]]);
  });

  test("signing out of their two sessions at once, many times: the holds always end", async () => {
    for (let run = 0; run < 12; run += 1) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions CASCADE",
      );
      const one = await signsIn();
      const two = await signsIn();
      await held();
      await Promise.all([
        endSession(app, tenant, one, { signOut: true }),
        endSession(app, tenant, two, { signOut: true }),
      ]);
      expect(await handovers(), `run ${run}`).toEqual([UNHELD]);
    }
  });

  test("a session a new sign-in replaces, deleted after the new one is made, keeps their holds", async () => {
    const old = await signsIn();
    await held();
    await signsIn();
    expect(await endSession(app, tenant, old, { signOut: false })).toBe(true);
    expect((await handovers())[0]?.holder).toBe(holder);
    expect(await ends()).toEqual([]);
  });

  test("signing in with no session left ends a hold that had lapsed: it does not come back in force", async () => {
    await ranOut();
    await held();
    expect((await handovers())[0]?.holder).toBe(holder);
    await signsIn();
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["signed-in", holder, holder]]);
  });

  test("signing in again while still signed in keeps their holds", async () => {
    await signsIn();
    await held();
    await signsIn();
    expect((await handovers())[0]?.holder).toBe(holder);
    expect(await ends()).toEqual([]);
  });

  test("a password reset deletes every session of theirs and ends their holds", async () => {
    await signsIn();
    await held();
    expect(await requestReset(app, tenant, holder)).toBe(true);
    const tokenId = (
      await administrator.query<{ id: string }>(
        "SELECT id FROM auth_tokens WHERE kind = 'reset' AND user_id = $1",
        [holder],
      )
    ).rows[0]?.id as string;
    const token = hashOf("the reset token");
    expect((await issueLink(app, tenant, tokenId, "reset", token)).kind).toBe("issued");
    expect(await useLink(app, tenant, tokenId, { kind: "reset" }, token, HASH)).toBe(true);
    expect(await handovers()).toEqual([UNHELD]);
    expect(await ends()).toEqual([["password-reset", null, holder]]);
  });

  test("another user's sign-out and sign-in touch nobody else's holds", async () => {
    await signsIn();
    await held();
    const made = await finishSignIn(
      app,
      tenant,
      owner,
      { checked: HASH, matched: true },
      { idHash: hashOf("owner session"), csrfToken: hashOf("owner csrf") },
    );
    await endSession(app, tenant, made.kind === "signed-in" ? made.sessionId : "", {
      signOut: true,
    });
    expect((await handovers())[0]?.holder).toBe(holder);
  });
});
