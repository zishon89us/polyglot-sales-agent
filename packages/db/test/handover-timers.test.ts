// The two timers that make a handover end when nobody acts, and the
// pass that gives a handover a timer it lacks (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, rules L1 to L3, L9 and L10;
// invariant H2). Every time is passed in, so nothing here waits.

import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { applyHandoverTrigger, detachHandover } from "../src/handover.ts";
import { HANDOVER_TIMERS_INCOMPLETE } from "../src/handover-ends.ts";
import { expireHandover, queueExpiry, queueSessionEnd } from "../src/handover-timers.ts";
import {
  APP_ROLE,
  answerHandover,
  beginTurn,
  CROSS_ROLE,
  closeHandover,
  type Database,
  END_HANDED_OVER_SESSION_JOB,
  EXPIRE_HANDOVER_JOB,
  endHandedOverSession,
  expireDetachedHandover,
  handBack,
  joinHandover,
  queueMissingHandoverTimers,
  storeInbound,
  type TurnStart,
  takeOver,
  withTenant,
} from "../src/index.ts";
import { adopt, createTestDatabase, type TestDatabase } from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let cross: Database;
let crossPool: pg.Pool;
let administrator: pg.Client;
let tenant = "";
let other = "";
let first = "";
let second = "";
let gone = "";
const NUMBER = "100000000000032";
const T0 = Math.ceil(Date.now() / 1_000) * 1_000 + 60 * 60_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (ms: number): Date => new Date(T0 + ms);
const TOLD = "A person will reply.";
const tell = () => TOLD;

beforeAll(async () => {
  database = await createTestDatabase({ migrate: true });
  pool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 6 });
  app = adopt(APP_ROLE, pool);
  crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 4 });
  cross = adopt(CROSS_ROLE, crossPool);
  administrator = await database.administrator();
  const tenants = await administrator.query<{ id: string }>(
    `INSERT INTO tenants (name, pack, time_zone, default_language)
     VALUES ('Tenant t', 'faq-only', 'Asia/Riyadh', 'ar'), ('Tenant u', 'faq-only', 'Asia/Riyadh', 'ar')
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
     VALUES ($1, 'first@example.com', 'agent'), ($1, 'second@example.com', 'owner'),
            ($1, 'gone@example.com', 'agent'), ($2, 'stranger@example.com', 'agent')
     RETURNING id`,
    [tenant, other],
  );
  [first, second, gone] = users.rows.map((row) => row.id) as [string, string, string];
  // A session needs a user with a password. A made-up hash of the stored shape: nothing checks it here.
  await administrator.query("UPDATE users SET password_hash = $1", [
    "$local-only$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  ]);
  await administrator.query(
    "UPDATE users SET removed_at = now(), password_hash = NULL WHERE id = $1",
    [gone],
  );
}, 30_000);

afterAll(async () => {
  await crossPool.end();
  await pool.end();
  await database.drop();
});

beforeEach(async () => {
  await administrator.query(
    "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
  );
});

/** A dashboard session of a user, made and last used at T0 + `ms`: live for an hour after. */
async function signedIn(user: string, ms: number, of = tenant): Promise<void> {
  await administrator.query(
    `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, $5)`,
    [of, user, randomBytes(32), randomBytes(32), at(ms)],
  );
}

let serial = 0;
/** A customer's message stored at T0 + `ms`. */
async function arrives(ms: number, body = "hello"): Promise<void> {
  serial += 1;
  await storeInbound(
    app,
    tenant,
    NUMBER,
    [
      {
        channelMessageId: `wamid.TIMER${serial}`,
        phone: "+15550132",
        userId: "US.10000000000000000032",
        kind: "text",
        body,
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
const conversation = (): Promise<string> => one<string>("SELECT id AS value FROM conversations");
const audits = () =>
  rows<{ action: string; subject: string; actor: string | null; details: unknown }>(
    `SELECT action, subject_type AS subject, actor_user_id AS actor, details
     FROM audit_log ORDER BY created_at, action, id`,
  );

const take = async (user: string, ms: number, of = tenant) =>
  takeOver(app, of, { conversationId: await conversation(), userId: user, tell, now: at(ms) });

type Turn = Extract<TurnStart, { kind: "turn" }>;
async function begin(ms: number): Promise<Turn> {
  const turn = await beginTurn(app, tenant, await conversation(), at(ms));
  if (turn.kind !== "turn") {
    throw new Error(`no turn: ${JSON.stringify(turn)}`);
  }
  return turn;
}
const NOBODY = "6b2e3d4c-5f60-4b7c-9d8e-0f1a2b3c4d5e";
const idsOf = (turn: Turn): string[] => turn.messages.map((message) => message.id);
/** A turn for a customer's message in a session that may be handed over. */
async function joins(ms: number, tapped = false) {
  const turn = await begin(ms);
  return joinHandover(app, tenant, await conversation(), turn, idsOf(turn), {
    tapped,
    tell,
    now: at(ms),
  });
}

const handover = (): Promise<string> =>
  one<string>("SELECT id AS value FROM handovers ORDER BY created_at DESC LIMIT 1");
const back = async (user: string, ms: number, of = tenant) =>
  handBack(app, of, { handoverId: await handover(), userId: user, now: at(ms) });
/** The handover as the table has it, with times as milliseconds from T0. */
const record = async () =>
  (
    await rows<{
      state: string;
      attached: boolean;
      holder: string | null;
      reason: string | null;
      answered: boolean;
      ended: string | null;
      holdEnded: string | null;
    }>(
      `SELECT state, session_id IS NOT NULL AS attached, held_by_user_id AS holder,
              closed_reason AS reason, answered_at IS NOT NULL AS answered,
              round(extract(epoch FROM ended_at) * 1000 - ${T0})::text AS ended,
              round(extract(epoch FROM hold_ended_at) * 1000 - ${T0})::text AS "holdEnded"
       FROM handovers ORDER BY created_at DESC LIMIT 1`,
    )
  )[0];
/** A staff member's message accepted by the channel, as the unit that sends one will record it. */
async function staffAnswer(ms: number): Promise<boolean> {
  const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
  return withTenant(pool, tenant, (tx) => answerHandover(tx, session, at(ms).toISOString()));
}
/** A session the first user took over at one minute, both users signed in. */
async function taken(): Promise<void> {
  await signedIn(first, 0);
  await signedIn(second, 0);
  await arrives(0);
  expect(await take(first, MINUTE)).toMatchObject({ kind: "taken" });
}

const DAY = 24 * HOUR;
const END = END_HANDED_OVER_SESSION_JOB;
const EXPIRE = EXPIRE_HANDOVER_JOB;
/** The timers that wait, oldest first, with their times as milliseconds from T0. */
const timers = () =>
  rows<{ type: string; subject: string; state: string; due: string; payload: unknown }>(
    `SELECT type, subject_id AS subject, state, payload,
            round(extract(epoch FROM run_at) * 1000 - ${T0})::text AS due
     FROM jobs WHERE type IN ('${END}', '${EXPIRE}') ORDER BY run_at, type`,
  );
const ends = async (ms: number, of = tenant) =>
  endHandedOverSession(app, of, await handover(), at(ms));
const expires = async (ms: number, of = tenant) =>
  expireDetachedHandover(app, of, await handover(), at(ms));
/** The trigger `requested` for the contact's open session, as a turn applies it under the conversation's lock. */
async function triggers(ms: number, of?: string) {
  const id = of ?? (await conversation());
  return withTenant(pool, tenant, async (tx) => {
    await tx.query("SELECT 1 FROM conversations WHERE id = $1 FOR NO KEY UPDATE", [id]);
    const session = (
      await tx.query<{ id: string }>(
        "SELECT id FROM sessions WHERE conversation_id = $1 AND ended_at IS NULL",
        [id],
      )
    ).rows[0]?.id as string;
    return applyHandoverTrigger(tx, {
      tenantId: tenant,
      conversationId: id,
      sessionId: session,
      reasons: ["requested"],
      at: at(ms).toISOString(),
      tell,
    });
  });
}
/** A customer asks for a person at T0, and the session is handed over a minute later, held by nobody. */
async function asked(): Promise<void> {
  await arrives(0);
  await triggers(MINUTE);
  expect(await record()).toMatchObject({ state: "waiting", attached: true, holder: null });
}
/** As a job's time: the moment itself, or the next millisecond when the stored time has a fraction of one. */
const near = (due: string | undefined, ms: number) => {
  expect(Number(due)).toBeGreaterThanOrEqual(ms);
  expect(Number(due)).toBeLessThanOrEqual(ms + 1);
};

describe("a handed-over session ends on time (L2)", () => {
  test("an attachment queues one job, its subject the handover, its payload the handover and nothing else, due when the session's last message is 24 hours old", async () => {
    await asked();
    const id = await handover();
    const queued = await timers();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      type: END,
      subject: id,
      state: "queued",
      payload: { handoverId: id },
    });
    near(queued[0]?.due, DAY);
  });

  test("a takeover of a session that was not handed over queues it too; a reason added to a handover already attached queues nothing more", async () => {
    await taken();
    expect((await timers()).map((job) => job.type)).toEqual([END]);
    await arrives(2 * MINUTE);
    expect((await triggers(3 * MINUTE)).made).toBe("added");
    expect(await timers()).toHaveLength(1);
  });

  test("left alone, the job ends the session at its time: the handover is detached at the session's own end, not at the run, and has 14 days from then", async () => {
    await asked();
    // Run an hour late: what is recorded is when the session ended.
    expect(await ends(DAY + HOUR)).toBe("ended");
    expect(await record()).toMatchObject({ state: "detached", attached: false });
    expect(
      await one<string>(
        `SELECT round(extract(epoch FROM detached_at) * 1000 - ${T0})::text AS value FROM handovers`,
      ),
    ).toBe(String(DAY));
    expect(
      await one<string>(
        `SELECT round(extract(epoch FROM ended_at) * 1000 - ${T0})::text AS value FROM sessions`,
      ),
    ).toBe(String(DAY));
    const queued = (await timers()).filter((job) => job.type === EXPIRE);
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 15 * DAY);
    // The assistant answers the customer's next message, in a new session (US-C6, 8; US-C14, 16).
    await arrives(DAY + 2 * HOUR);
    expect(await joins(DAY + 2 * HOUR + MINUTE)).toBe("none");
    expect((await record())?.state).toBe("detached");
  });

  test("a customer who goes on writing: the job finds the session open and queues a new one for its new 24 hours, one at a time", async () => {
    await asked();
    await arrives(20 * HOUR);
    expect(await ends(DAY)).toBe("again");
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
    let queued = (await timers()).filter((job) => job.type === END);
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 44 * HOUR);
    // And again, a day on; still one.
    await arrives(40 * HOUR);
    expect(await ends(44 * HOUR)).toBe("again");
    queued = (await timers()).filter((job) => job.type === END);
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 64 * HOUR);
    expect(await ends(64 * HOUR)).toBe("ended");
  });

  test("a job that runs a millisecond early ends nothing and queues itself again: the handover is not stranded", async () => {
    await asked();
    await administrator.query("DELETE FROM jobs");
    expect(await ends(DAY - 1)).toBe("again");
    expect(await record()).toMatchObject({ state: "waiting" });
    expect((await timers()).map((job) => job.type)).toEqual([END]);
  });

  test("a handover staff answered ends as answered, with no expiry to wait for (US-C6, 7)", async () => {
    await taken();
    expect(await staffAnswer(2 * MINUTE)).toBe(true);
    expect(await ends(DAY + 2 * MINUTE + 1)).toBe("ended");
    expect(await record()).toMatchObject({ state: "answered", attached: false, holder: null });
    expect((await timers()).filter((job) => job.type === EXPIRE)).toEqual([]);
  });

  test("a held handover nobody answered: the session's end ends the hold with the attachment", async () => {
    await taken();
    expect(await ends(DAY + 1)).toBe("ended");
    expect(await record()).toMatchObject({ state: "detached", holder: null });
  });

  test("L10: for a handover handed back, closed, or detached by M3's rule meanwhile, and for one of another tenant or that does not exist, the job does nothing", async () => {
    await taken();
    await back(first, 2 * MINUTE);
    expect(await ends(DAY + 1)).toBe("nothing");
    expect(await record()).toMatchObject({ state: "closed-unanswered" });

    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await taken();
    await closeHandover(app, tenant, {
      handoverId: await handover(),
      userId: first,
      reason: "spam",
      now: at(2 * MINUTE),
    });
    expect(await ends(DAY + 1)).toBe("nothing");

    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await asked();
    expect(await ends(HOUR, other)).toBe("nothing");
    expect(await endHandedOverSession(app, tenant, NOBODY, at(DAY + 1))).toBe("nothing");
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
  });
});

describe("what the two queueing functions guard (L2, L3)", () => {
  test("L2: a takeover of a detached handover attaches it again, and queues the job for its new session's end", async () => {
    await asked();
    expect(await ends(DAY)).toBe("ended");
    await signedIn(first, 2 * DAY);
    await arrives(2 * DAY);
    expect(await take(first, 2 * DAY + MINUTE)).toMatchObject({ kind: "taken" });
    expect(await record()).toMatchObject({ attached: true, holder: first });
    const queued = (await timers()).filter((job) => job.type === END && job.state === "queued");
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 3 * DAY);
  });

  test("L2: a session's end is never queued before the moment it is for, though a job's time has milliseconds and the stored time more", async () => {
    await asked();
    await administrator.query(
      "UPDATE sessions SET last_message_at = last_message_at + interval '123 microseconds'",
    );
    await administrator.query("DELETE FROM jobs");
    expect(await ends(HOUR)).toBe("again");
    expect(
      await one<boolean>(
        `SELECT j.run_at >= s.last_message_at + interval '24 hours' AS value
         FROM jobs j JOIN handovers h ON h.id = j.subject_id JOIN sessions s ON s.id = h.session_id
         WHERE j.type = '${END}'`,
      ),
    ).toBe(true);
  });

  test("no job for what has no time: an expiry for a handover that is not detached, a session's end for one whose session is over, and an expiry closes nothing and writes no entry for a handover that is not detached", async () => {
    await asked();
    const id = await handover();
    await administrator.query("DELETE FROM jobs");
    const inTenant = <Value>(work: (tx: Parameters<typeof queueExpiry>[0]) => Promise<Value>) =>
      withTenant(pool, tenant, work);
    expect(await inTenant((tx) => queueExpiry(tx, tenant, id))).toBe(false);
    expect(await inTenant((tx) => expireHandover(tx, tenant, id, at(DAY).toISOString()))).toBe(
      false,
    );
    expect(await audits()).toEqual([]);
    expect((await record())?.state).toBe("waiting");
    // One that was detached and has ended keeps the time it was detached at, and gets no job.
    expect(await ends(DAY)).toBe("ended");
    expect(await expires(16 * DAY)).toBe("expired");
    await administrator.query("DELETE FROM jobs");
    expect(await inTenant((tx) => queueExpiry(tx, tenant, id))).toBe(false);
    expect(await timers()).toEqual([]);
    // A session marked as over by hand: no state the code makes, and no job for it.
    await arrives(17 * DAY);
    await triggers(17 * DAY + MINUTE);
    await administrator.query("DELETE FROM jobs");
    await administrator.query(
      "UPDATE sessions SET ended_at = last_message_at WHERE ended_at IS NULL",
    );
    expect(await inTenant(async (tx) => queueSessionEnd(tx, tenant, await handover()))).toBe(false);
    expect(await timers()).toEqual([]);
  });

  test("section 5, b: a timer's job waits for whoever holds the conversation, and then reads what they left: a message stored meanwhile keeps the session open", async () => {
    await asked();
    const id = await handover();
    const holder = await pool.connect();
    let done = false;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      await holder.query("SELECT 1 FROM conversations WHERE id = $1 FOR NO KEY UPDATE", [
        await conversation(),
      ]);
      const ending = endHandedOverSession(app, tenant, id, at(DAY)).then((result) => {
        done = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);
      // What a webhook does under that lock: the customer wrote again.
      await holder.query("UPDATE sessions SET last_message_at = $1", [at(DAY - MINUTE)]);
      await holder.query("COMMIT");
      expect(await ending).toBe("again");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
  });
});

describe("a detached handover expires on time (L3)", () => {
  async function detached(): Promise<void> {
    await asked();
    expect(await ends(DAY)).toBe("ended");
  }

  test("at 14 days from the session's end: closed unanswered as expired, ended when that was done, with one audit entry that has no actor (US-C14, 20)", async () => {
    await detached();
    expect(await expires(15 * DAY + HOUR)).toBe("expired");
    expect(await record()).toEqual({
      state: "closed-unanswered",
      attached: false,
      holder: null,
      reason: "expired",
      answered: false,
      ended: String(15 * DAY + HOUR),
      holdEnded: null,
    });
    expect((await audits()).at(-1)).toEqual({
      action: "handover.expired",
      subject: "handover",
      actor: null,
      details: {},
    });
    // Run again, as a job may be: nothing, and no second entry.
    expect(await expires(15 * DAY + 2 * HOUR)).toBe("nothing");
    expect((await audits()).filter((entry) => entry.action === "handover.expired")).toHaveLength(1);
  });

  test("a job that runs before the 14 days closes nothing and queues itself again for the right time", async () => {
    await detached();
    await administrator.query("DELETE FROM jobs");
    expect(await expires(15 * DAY - 1)).toBe("again");
    expect((await record())?.state).toBe("detached");
    const queued = await timers();
    expect(queued.map((job) => job.type)).toEqual([EXPIRE]);
    near(queued[0]?.due, 15 * DAY);
  });

  test("a job's time is never before the moment it is for, though a job's time has milliseconds and the stored time more", async () => {
    await detached();
    await administrator.query(
      "UPDATE handovers SET detached_at = detached_at + interval '123 microseconds'",
    );
    await administrator.query("DELETE FROM jobs");
    expect(await expires(2 * DAY)).toBe("again");
    expect(
      await one<boolean>(
        `SELECT j.run_at >= h.detached_at + interval '14 days' AS value
         FROM jobs j JOIN handovers h ON h.id = j.subject_id WHERE j.type = '${EXPIRE}'`,
      ),
    ).toBe(true);
  });

  test("attached again before its time: the old job does nothing, and the handover's next detachment has a job and 14 days of its own", async () => {
    await detached();
    await arrives(3 * DAY);
    expect((await triggers(3 * DAY + MINUTE)).made).toBe("attached");
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
    // L2: attached again, it has a job for its new session's end.
    const again = (await timers()).filter((job) => job.type === END && job.state === "queued");
    expect(again).toHaveLength(1);
    expect(again[0]?.subject).toBe(await handover());
    near(again[0]?.due, 4 * DAY);
    // The first detachment's job, at its time.
    expect(await expires(15 * DAY)).toBe("nothing");
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
    expect(await ends(4 * DAY + 1)).toBe("ended");
    const queued = (await timers()).filter((job) => job.type === EXPIRE);
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 18 * DAY);
    expect(await expires(15 * DAY)).toBe("again");
    expect(await expires(18 * DAY)).toBe("expired");
  });

  test("a trigger that finds one 14 days old before its job has run closes it the same way, with the same entry, and makes a new one", async () => {
    await detached();
    await arrives(20 * DAY);
    expect((await triggers(20 * DAY + MINUTE)).made).toBe("created");
    const all = await rows<{ state: string; reason: string | null }>(
      "SELECT state, closed_reason AS reason FROM handovers ORDER BY created_at",
    );
    expect(all).toEqual([
      { state: "closed-unanswered", reason: "expired" },
      { state: "waiting", reason: null },
    ]);
    expect((await audits()).filter((entry) => entry.action === "handover.expired")).toEqual([
      { action: "handover.expired", subject: "handover", actor: null, details: {} },
    ]);
  });

  test("closed by staff meanwhile, of another tenant, or not there: the job does nothing", async () => {
    await detached();
    await signedIn(first, 2 * DAY);
    const id = await handover();
    expect(await expireDetachedHandover(app, other, id, at(16 * DAY))).toBe("nothing");
    expect(await expireDetachedHandover(app, tenant, NOBODY, at(16 * DAY))).toBe("nothing");
    await closeHandover(app, tenant, {
      handoverId: id,
      userId: first,
      reason: "other",
      now: at(2 * DAY),
    });
    expect(await expires(16 * DAY)).toBe("nothing");
    expect(await record()).toMatchObject({ reason: "other", ended: String(2 * DAY) });
  });

  test("L1: while M3's rule lives, what it detaches has a job too, counted from the time that rule gives", async () => {
    await asked();
    const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
    await withTenant(pool, tenant, (tx) =>
      detachHandover(tx, session, at(DAY + MINUTE).toISOString()),
    );
    expect((await record())?.state).toBe("detached");
    const queued = (await timers()).filter((job) => job.type === EXPIRE);
    expect(queued).toHaveLength(1);
    near(queued[0]?.due, 15 * DAY + MINUTE);
    // The session's own job, at its time: the handover is not attached, and nothing is done to it.
    expect(await ends(DAY + 1)).toBe("nothing");
  });
});

describe("H2: a handover nobody acts on ends, once the customer stops writing (section 5, a)", () => {
  test("made, left alone, and only the two jobs run at their times: waiting, then detached at 24 hours, then closed as expired at 14 days, and at neither time before", async () => {
    await asked();
    const run = async (ms: number) => {
      // Each job that is due at this time, as the worker would run it.
      for (const job of await timers()) {
        if (Number(job.due) <= ms) {
          await administrator.query("DELETE FROM jobs WHERE subject_id = $1 AND type = $2", [
            job.subject,
            job.type,
          ]);
          await (job.type === END
            ? endHandedOverSession(app, tenant, job.subject, at(ms))
            : expireDetachedHandover(app, tenant, job.subject, at(ms)));
        }
      }
    };
    await run(DAY - MINUTE);
    expect((await record())?.state).toBe("waiting");
    await run(DAY + 1);
    expect((await record())?.state).toBe("detached");
    await run(15 * DAY - MINUTE);
    expect((await record())?.state).toBe("detached");
    await run(15 * DAY + 1);
    expect(await record()).toMatchObject({ state: "closed-unanswered", reason: "expired" });
    expect(await timers()).toEqual([]);
  });
});

describe("a handover with no timer gets one (L9)", () => {
  /** A second contact, whose handover is left detached. */
  async function another(ms: number): Promise<void> {
    serial += 1;
    await storeInbound(
      app,
      tenant,
      NUMBER,
      [
        {
          channelMessageId: `wamid.TIMER${serial}`,
          phone: "+15550133",
          userId: "US.10000000000000000033",
          kind: "text",
          body: "hello",
          sentAt: at(ms),
        },
      ],
      [],
      at(ms),
    );
  }

  test("an attached handover and a detached one, both without a job: one each, of the right kind and time; a second pass queues nothing; one that has ended gets none", async () => {
    // The first contact's handover is detached; the second's is attached; a third is closed.
    await asked();
    expect(await ends(DAY)).toBe("ended");
    await another(DAY);
    const second = await one<string>(
      "SELECT id AS value FROM conversations ORDER BY created_at DESC LIMIT 1",
    );
    expect((await triggers(DAY + MINUTE, second)).made).toBe("created");
    await administrator.query("DELETE FROM jobs");

    expect(await queueMissingHandoverTimers(cross, app)).toBe(2);
    const queued = await timers();
    expect(queued.map((job) => job.type).sort()).toEqual([END, EXPIRE].sort());
    near(queued.find((job) => job.type === END)?.due, 2 * DAY);
    near(queued.find((job) => job.type === EXPIRE)?.due, 15 * DAY);
    expect(await queueMissingHandoverTimers(cross, app)).toBe(0);
    expect(await timers()).toHaveLength(2);

    // Ended: nothing to time.
    const old = await one<string>("SELECT id AS value FROM handovers WHERE state = 'detached'");
    expect(await expireDetachedHandover(app, tenant, old, at(16 * DAY))).toBe("expired");
    await administrator.query(`DELETE FROM jobs WHERE type = '${EXPIRE}'`);
    expect(await queueMissingHandoverTimers(cross, app)).toBe(0);
  });

  test("a job that is running counts as there; one that ended dead does not, and the pass gives the handover a new one", async () => {
    await asked();
    await administrator.query(
      "UPDATE jobs SET state = 'running', locked_until = now() + interval '5 minutes'",
    );
    expect(await queueMissingHandoverTimers(cross, app)).toBe(0);
    await administrator.query("UPDATE jobs SET state = 'dead', locked_until = NULL");
    expect(await queueMissingHandoverTimers(cross, app)).toBe(1);
    expect((await timers()).filter((job) => job.state === "queued")).toHaveLength(1);
  });

  /** A waiting handover of the other tenant, made by hand: no user of it is needed. */
  async function theirs(): Promise<void> {
    const account = (
      await rows<{ id: string }>(
        `INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id)
         VALUES ($1, 'mock', '100000000000099')
         ON CONFLICT DO NOTHING RETURNING id`,
        [other],
      )
    )[0]?.id;
    const theirAccount =
      account ??
      (
        await rows<{ id: string }>("SELECT id FROM channel_accounts WHERE tenant_id = $1", [other])
      )[0]?.id;
    await administrator.query(
      `WITH c AS (INSERT INTO contacts (tenant_id, phone) VALUES ($1, '+15550135') RETURNING id),
            v AS (INSERT INTO conversations (tenant_id, contact_id, channel_account_id)
                  SELECT $1, id, $2 FROM c RETURNING id, contact_id),
            s AS (INSERT INTO sessions (tenant_id, conversation_id, started_at, last_message_at)
                  SELECT $1, id, $3, $3 FROM v RETURNING id)
       INSERT INTO handovers (tenant_id, contact_id, session_id, state, reasons, attached_at)
       SELECT $1, v.contact_id, s.id, 'waiting', '{requested}', $3 FROM v, s`,
      [other, theirAccount, at(0)],
    );
  }

  test("every tenant's handovers, each job in its own handover's tenant", async () => {
    await asked();
    await theirs();
    await administrator.query("DELETE FROM jobs");
    expect(await queueMissingHandoverTimers(cross, app)).toBe(2);
    expect(
      await rows(
        `SELECT j.tenant_id = h.tenant_id AS own, j.payload ->> 'handoverId' = h.id::text AS named
         FROM handovers h JOIN jobs j ON j.subject_id = h.id AND j.type = '${END}'`,
      ),
    ).toEqual([
      { own: true, named: true },
      { own: true, named: true },
    ]);
    expect(
      (await rows<{ tenant: string }>("SELECT tenant_id AS tenant FROM jobs"))
        .map((job) => job.tenant)
        .sort(),
    ).toEqual([tenant, other].sort());
  });

  test("a handover somebody is acting on is passed over and holds up nobody: the others get their jobs, and it gets its own at the next pass", async () => {
    await asked();
    await another(0);
    const second = await one<string>(
      "SELECT id AS value FROM conversations ORDER BY created_at DESC LIMIT 1",
    );
    expect((await triggers(MINUTE, second)).made).toBe("created");
    await administrator.query("DELETE FROM jobs");
    // The one the pass would come to first.
    const held = await one<string>("SELECT id AS value FROM handovers ORDER BY id LIMIT 1");
    const holder = await pool.connect();
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      await holder.query("SELECT 1 FROM handovers WHERE id = $1 FOR UPDATE", [held]);
      expect(await queueMissingHandoverTimers(cross, app)).toBe(1);
      expect((await timers()).map((job) => job.subject)).not.toContain(held);
      await holder.query("COMMIT");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }
    expect(await queueMissingHandoverTimers(cross, app)).toBe(1);
    expect((await timers()).map((job) => job.subject)).toContain(held);
  });

  test("a tenant whose part fails does not stop the others: they get their jobs, and the pass then says it was incomplete", async () => {
    await asked();
    await theirs();
    await administrator.query("DELETE FROM jobs");
    // The other tenant's listing fails: a policy of this test refuses its rows with an error.
    await administrator.query(
      `CREATE FUNCTION fail_for_test(uuid) RETURNS boolean LANGUAGE plpgsql AS
       $$ BEGIN IF $1 = '${other}'::uuid THEN RAISE EXCEPTION 'made to fail'; END IF; RETURN true; END $$`,
    );
    await administrator.query(
      `CREATE POLICY fail_for_test ON handovers AS RESTRICTIVE FOR SELECT
       USING (fail_for_test(current_setting('app.tenant_id')::uuid))`,
    );
    try {
      // Whichever of the two tenants comes first.
      await expect(queueMissingHandoverTimers(cross, app)).rejects.toMatchObject({
        code: HANDOVER_TIMERS_INCOMPLETE,
        failed: 1,
        queued: 1,
      });
      expect(await timers()).toHaveLength(1);
    } finally {
      await administrator.query("DROP POLICY fail_for_test ON handovers");
      await administrator.query("DROP FUNCTION fail_for_test(uuid)");
    }
  });

  test("two passes at once do not both queue", async () => {
    for (let run = 0; run < 5; run += 1) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await asked();
      await administrator.query("DELETE FROM jobs");
      const counts = await Promise.all([
        queueMissingHandoverTimers(cross, app),
        queueMissingHandoverTimers(cross, app),
      ]);
      expect(counts[0] + counts[1]).toBe(1);
      expect(await timers()).toHaveLength(1);
    }
  });
});
