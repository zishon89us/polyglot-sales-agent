// The staff's columns of a handover, and what a session's end does to
// them (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md, rules A13 and A14).
// Nothing takes a hold yet: the rows here are put in the states staff
// will bring them to, by hand, and the code that ends a session, detaches
// and attaches is run against them. Every time is passed in.

import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { applyHandoverTrigger, detachHandover } from "../src/handover.ts";
import { APP_ROLE, type Database, storeInbound, withTenant } from "../src/index.ts";
import { adopt, createTestDatabase, type TestDatabase } from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let tenant = "";
let other = "";
let user = "";
let stranger = "";
const NUMBER = "100000000000028";
const T0 = Math.ceil(Date.now() / 1_000) * 1_000 + 60 * 60_000;
const HOUR = 60 * 60_000;
const at = (ms: number): Date => new Date(T0 + ms);
const tell = () => "A person will reply.";

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
  app = adopt(APP_ROLE, pool);
  administrator = await database.administrator();
  const tenants = await administrator.query<{ id: string }>(
    `INSERT INTO tenants (name, pack, time_zone, default_language)
     VALUES ('Tenant h', 'faq-only', 'Asia/Riyadh', 'ar'), ('Tenant o', 'faq-only', 'Asia/Riyadh', 'ar')
     RETURNING id`,
  );
  tenant = tenants.rows[0]?.id as string;
  other = tenants.rows[1]?.id as string;
  await administrator.query(
    "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', $2)",
    [tenant, NUMBER],
  );
  const users = await administrator.query<{ id: string }>(
    `INSERT INTO users (tenant_id, email, role)
     VALUES ($1, 'holder@example.com', 'agent'), ($2, 'stranger@example.com', 'agent')
     RETURNING id`,
    [tenant, other],
  );
  user = users.rows[0]?.id as string;
  stranger = users.rows[1]?.id as string;
}, 30_000);

afterAll(async () => {
  await pool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
});

let serial = 0;
/** A customer's message stored at T0 + `ms`. */
async function arrives(ms: number): Promise<void> {
  serial += 1;
  await storeInbound(
    app,
    tenant,
    NUMBER,
    [
      {
        channelMessageId: `wamid.HOLD${serial}`,
        phone: "+15550128",
        userId: "US.10000000000000000028",
        kind: "text",
        body: "hello",
        sentAt: at(ms),
      },
    ],
    [],
    at(ms),
  );
}

async function rows<Row extends pg.QueryResultRow>(sql: string, values: unknown[] = []) {
  return (await administrator.query<Row>(sql, values)).rows;
}
const one = async <Value>(sql: string): Promise<Value> =>
  (await rows<{ value: Value }>(sql))[0]?.value as Value;

interface Handover {
  state: string;
  attached: boolean;
  holder: string | null;
  held: boolean;
  holdEnded: boolean;
  answered: boolean;
  ended: string | null;
  detached: string | null;
}
/** The handovers, oldest first, with times as milliseconds from T0. */
const handovers = (): Promise<Handover[]> =>
  rows<Handover>(
    `SELECT state, session_id IS NOT NULL AS attached, held_by_user_id AS holder,
            held_at IS NOT NULL AS held, hold_ended_at IS NOT NULL AS "holdEnded",
            answered_at IS NOT NULL AS answered,
            round(extract(epoch FROM ended_at) * 1000 - ${T0})::text AS ended,
            round(extract(epoch FROM detached_at) * 1000 - ${T0})::text AS detached
     FROM handovers ORDER BY created_at, id`,
  );

/**
 * A session with a handover attached to it since T0, as a trigger makes
 * one, then put by hand where staff will bring it: held, answered or both.
 */
async function handedOver(to: { held: boolean; answered: boolean }): Promise<string> {
  await arrives(0);
  const conversation = await one<string>("SELECT id AS value FROM conversations");
  const session = await one<string>("SELECT id AS value FROM sessions");
  await withTenant(pool, tenant, (tx) =>
    applyHandoverTrigger(tx, {
      tenantId: tenant,
      conversationId: conversation,
      sessionId: session,
      reasons: ["requested"],
      at: at(0).toISOString(),
      tell,
    }),
  );
  if (to.held) {
    // As the tenant's own role, which is what will take a hold. An earlier
    // hold ended a second before, so the time of that is there to be cleared.
    await withTenant(pool, tenant, (tx) =>
      tx.query("UPDATE handovers SET held_by_user_id = $1, held_at = $2, hold_ended_at = $3", [
        user,
        at(1_000),
        at(500),
      ]),
    );
  }
  if (to.answered) {
    await administrator.query("UPDATE handovers SET state = 'in-progress', answered_at = $1", [
      at(2_000),
    ]);
  }
  return session;
}

describe("what the table itself refuses (A14)", () => {
  const refused = async (change: string, values: unknown[], constraint: string) => {
    await expect(
      administrator.query(`UPDATE handovers SET ${change}`, values),
    ).rejects.toMatchObject({ constraint });
  };

  test("a hold on a handover that is attached to no session", async () => {
    await handedOver({ held: false, answered: false });
    await administrator.query(
      "UPDATE handovers SET state = 'detached', session_id = NULL, detached_at = now()",
    );
    await refused(
      "held_by_user_id = $1, held_at = now()",
      [user],
      "handovers_held_only_while_attached",
    );
  });

  test("a hold with no time, and a time with no hold", async () => {
    await handedOver({ held: false, answered: false });
    await refused("held_by_user_id = $1", [user], "handovers_hold_has_its_time");
    await refused("held_at = now()", [], "handovers_hold_has_its_time");
  });

  test("a hold by a user of another tenant", async () => {
    await handedOver({ held: false, answered: false });
    await refused("held_by_user_id = $1, held_at = now()", [stranger], "handovers_holder");
  });

  test("an answer on a handover that waits, and a handover in progress with none", async () => {
    await handedOver({ held: false, answered: false });
    await refused("answered_at = now()", [], "handovers_answered_exactly");
    await refused("state = 'in-progress'", [], "handovers_answered_exactly");
  });

  test("the time a hold ended, on a handover that is attached to no session", async () => {
    await handedOver({ held: false, answered: false });
    await administrator.query(
      "UPDATE handovers SET state = 'detached', session_id = NULL, detached_at = now()",
    );
    await refused("hold_ended_at = now()", [], "handovers_hold_end_only_while_attached");
  });

  test("a detached handover that keeps an answer", async () => {
    await handedOver({ held: false, answered: true });
    await refused(
      "state = 'detached', session_id = NULL, detached_at = now()",
      [],
      "handovers_answered_exactly",
    );
  });
});

describe("a session's end (A13, 1)", () => {
  test("a waiting handover that is held is detached and the hold is gone; the customer's next message is stored", async () => {
    await handedOver({ held: true, answered: false });
    await arrives(25 * HOUR);
    expect(await handovers()).toEqual([
      {
        state: "detached",
        attached: false,
        holder: null,
        held: false,
        holdEnded: false,
        answered: false,
        ended: null,
        detached: String(24 * HOUR),
      },
    ]);
    expect(await one<number>("SELECT count(*)::int AS value FROM sessions")).toBe(2);
    expect(
      await one<number>("SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound'"),
    ).toBe(2);
  });

  test("a handover staff answered is over, as answered, at the session's own end; held or not", async () => {
    for (const held of [true, false]) {
      await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
      await handedOver({ held, answered: true });
      await arrives(25 * HOUR);
      expect(await handovers(), `held: ${held}`).toEqual([
        {
          state: "answered",
          attached: false,
          holder: null,
          held: false,
          holdEnded: false,
          answered: true,
          ended: String(24 * HOUR),
          detached: null,
        },
      ]);
      expect(await one<number>("SELECT count(*)::int AS value FROM sessions")).toBe(2);
    }
  });

  test("after it the next trigger makes a new handover, unheld and unanswered, and the old one stays", async () => {
    const first = await handedOver({ held: true, answered: true });
    await arrives(25 * HOUR);
    const conversation = await one<string>("SELECT id AS value FROM conversations");
    const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
    expect(session).not.toBe(first);
    const result = await withTenant(pool, tenant, (tx) =>
      applyHandoverTrigger(tx, {
        tenantId: tenant,
        conversationId: conversation,
        sessionId: session,
        reasons: ["requested"],
        at: at(25 * HOUR).toISOString(),
        tell,
      }),
    );
    expect(result.made).toBe("created");
    expect((await handovers()).map((row) => [row.state, row.holder, row.answered])).toEqual([
      ["answered", null, true],
      ["waiting", null, false],
    ]);
  });

  test("a detached handover that was held is attached again unheld", async () => {
    await handedOver({ held: true, answered: false });
    await arrives(25 * HOUR);
    const conversation = await one<string>("SELECT id AS value FROM conversations");
    const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
    const result = await withTenant(pool, tenant, (tx) =>
      applyHandoverTrigger(tx, {
        tenantId: tenant,
        conversationId: conversation,
        sessionId: session,
        reasons: ["requested"],
        at: at(25 * HOUR).toISOString(),
        tell,
      }),
    );
    expect(result.made).toBe("attached");
    expect((await handovers()).map((row) => [row.state, row.attached, row.holder])).toEqual([
      ["waiting", true, null],
    ]);
  });
});

describe("the 24 hours of silence (A13)", () => {
  test("detaching a waiting handover ends its hold in the same statement", async () => {
    const session = await handedOver({ held: true, answered: false });
    await withTenant(pool, tenant, (tx) =>
      detachHandover(tx, session, at(24 * HOUR).toISOString()),
    );
    expect(
      (await handovers()).map((row) => [
        row.state,
        row.holder,
        row.held,
        row.holdEnded,
        row.detached,
      ]),
    ).toEqual([["detached", null, false, false, String(24 * HOUR)]]);
  });

  test("a handover staff answered is not detached by it", async () => {
    const session = await handedOver({ held: true, answered: true });
    await withTenant(pool, tenant, (tx) =>
      detachHandover(tx, session, at(24 * HOUR).toISOString()),
    );
    expect((await handovers()).map((row) => [row.state, row.holder, row.answered])).toEqual([
      ["in-progress", user, true],
    ]);
  });
});

describe("attaching again (A14)", () => {
  test("a waiting, held handover left on a session that ended is not carried, hold and all, into the next: no check of the table would stop it", async () => {
    const old = await handedOver({ held: true, answered: false });
    // What cannot happen through the code: a session ended without its handover.
    await administrator.query("UPDATE sessions SET ended_at = $1", [at(HOUR)]);
    await arrives(2 * HOUR);
    const conversation = await one<string>("SELECT id AS value FROM conversations");
    const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
    expect(session).not.toBe(old);
    await expect(
      withTenant(pool, tenant, (tx) =>
        applyHandoverTrigger(tx, {
          tenantId: tenant,
          conversationId: conversation,
          sessionId: session,
          reasons: ["requested"],
          at: at(2 * HOUR).toISOString(),
          tell,
        }),
      ),
    ).rejects.toThrow("attached to another session");
    expect(await rows("SELECT session_id, held_by_user_id, reasons FROM handovers")).toEqual([
      { session_id: old, held_by_user_id: user, reasons: ["requested"] },
    ]);
  });

  test("a handover attached to one session is not moved to another: the trigger fails and nothing changes", async () => {
    await handedOver({ held: true, answered: true });
    const conversation = await one<string>("SELECT id AS value FROM conversations");
    await expect(
      withTenant(pool, tenant, (tx) =>
        applyHandoverTrigger(tx, {
          tenantId: tenant,
          conversationId: conversation,
          sessionId: "6b2e3d4c-5f60-4b7c-9d8e-0f1a2b3c4d5e",
          reasons: ["requested"],
          at: at(HOUR).toISOString(),
          tell,
        }),
      ),
    ).rejects.toThrow("attached to another session");
    expect((await handovers()).map((row) => [row.state, row.attached, row.holder])).toEqual([
      ["in-progress", true, user],
    ]);
  });
});
