// A staff user closes a handover nobody answered, with a reason, and
// every ended handover has exactly one outcome (M4 unit U12; design note
// docs/design/notes/m4-u12-handover-ends.md, rules L4 to L8). Every time
// is passed in, so nothing here waits.

import { randomBytes } from "node:crypto";
import { CLOSE_REASONS } from "@polyglot-sales-agent/core";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { applyHandoverTrigger } from "../src/handover.ts";
import {
  APP_ROLE,
  answerHandover,
  beginTurn,
  closeHandover,
  type Database,
  finishTurn,
  handBack,
  joinHandover,
  loadMigrations,
  MIGRATE_ROLE,
  migrateDown,
  migrateUp,
  modelUse,
  releaseHold,
  storeInbound,
  type TurnStart,
  takeOver,
  withTenant,
} from "../src/index.ts";
import { adopt, createTestDatabase, MIGRATIONS_DIRECTORY, type TestDatabase } from "./harness.ts";

let database: TestDatabase;
let pool: pg.Pool;
let app: Database;
let administrator: pg.Client;
let tenant = "";
let other = "";
let first = "";
let second = "";
let gone = "";
let stranger = "";
const NUMBER = "100000000000031";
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
  [first, second, gone, stranger] = users.rows.map((row) => row.id) as [
    string,
    string,
    string,
    string,
  ];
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
        channelMessageId: `wamid.CLOSE${serial}`,
        phone: "+15550131",
        userId: "US.10000000000000000031",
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
const handover = (): Promise<string> =>
  one<string>("SELECT id AS value FROM handovers ORDER BY created_at DESC LIMIT 1");
const release = async (user: string, ms: number, of = tenant) =>
  releaseHold(app, of, { handoverId: await handover(), userId: user, now: at(ms) });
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

const close = async (user: string, ms: number, reason = "answered-elsewhere", of = tenant) =>
  closeHandover(app, of, { handoverId: await handover(), userId: user, reason, now: at(ms) });
const unchanged = async (state: string) => {
  expect(await record()).toMatchObject({ state, reason: null, ended: null });
  expect((await audits()).filter((entry) => entry.action === "handover.closed")).toEqual([]);
};
/** The session's silence has run out at 26 hours: the handover the first user took is detached. */
async function detached(): Promise<void> {
  await taken();
  await signedIn(first, 26 * HOUR);
  await signedIn(second, 26 * HOUR);
  expect(await back(first, 26 * HOUR)).toEqual({ kind: "handover-state" });
  expect((await record())?.state).toBe("detached");
}

describe("closing a handover that waits in a session (L4, L7)", () => {
  test("by its holder: closed unanswered with the reason given, the session no longer handed over, the hold ended, and the audit log has who, which, why and from what", async () => {
    await taken();
    expect(await close(first, 2 * MINUTE, "no-answer-needed")).toEqual({
      kind: "closed",
      from: "waiting",
    });
    expect(await record()).toEqual({
      state: "closed-unanswered",
      attached: false,
      holder: null,
      reason: "no-answer-needed",
      answered: false,
      ended: String(2 * MINUTE),
      holdEnded: null,
    });
    expect((await audits()).at(-1)).toEqual({
      action: "handover.closed",
      subject: "handover",
      actor: first,
      details: { reason: "no-answer-needed", from: "waiting" },
    });
  });

  test("as a hand-back does: what arrived while staff had it is not answered, the turn cap counts from the close, and the next message is the assistant's", async () => {
    await taken();
    await arrives(90_000, "are you there?");
    await close(first, 2 * MINUTE);
    // The message of before the close is the staff's to have read: no turn finds it.
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
    expect(
      await one<string>(
        `SELECT round(extract(epoch FROM turns_counted_from) * 1000 - ${T0})::text AS value FROM sessions`,
      ),
    ).toBe(String(2 * MINUTE));
    await arrives(3 * MINUTE, "and now?");
    // The next turn is the assistant's, and holds the message of after the close and no other.
    const next = await begin(4 * MINUTE);
    expect(next.messages.map((message) => message.body)).toEqual(["and now?"]);
    expect(
      await joinHandover(app, tenant, await conversation(), next, idsOf(next), {
        tapped: false,
        tell,
        now: at(4 * MINUTE),
      }),
    ).toBe("none");
    // Nothing was said to the customer by the close.
    expect(
      await one<number>("SELECT count(*)::int AS value FROM messages WHERE direction = 'outbound'"),
    ).toBe(0);
  });

  test("a reply of the assistant that still waited is not sent after the close, and what it answered is not opened again", async () => {
    await signedIn(first, 0);
    await arrives(0);
    // A handover at a limit keeps the reply that waits; a take of it discards nothing.
    const turn = await begin(MINUTE);
    await finishTurn(app, tenant, await conversation(), turn, idsOf(turn), "a reply", at(MINUTE), {
      turnId: NOBODY,
      language: "ar",
    });
    const id = await conversation();
    const session = await one<string>("SELECT id AS value FROM sessions");
    await withTenant(pool, tenant, (tx) =>
      applyHandoverTrigger(tx, {
        tenantId: tenant,
        conversationId: id,
        sessionId: session,
        reasons: ["limit"],
        at: at(MINUTE + 1_000).toISOString(),
        tell,
        keepReplies: true,
      }),
    );
    await take(first, 2 * MINUTE);
    const reply = () =>
      one<string>("SELECT status AS value FROM messages WHERE class = 'assistant-reply'");
    expect(await reply()).toBe("pending");
    expect(await close(first, 3 * MINUTE, "other")).toEqual({ kind: "closed", from: "waiting" });
    expect(await reply()).toBe("discarded");
  });

  test("L7: the turns of before the close no longer count towards the session's cap, so a handover made at the cap and closed is not made again at the next message", async () => {
    const modelCalled = (ms: number) =>
      administrator.query(
        `INSERT INTO ai_traces (tenant_id, session_id, turn_id, turn_started_at, started_at,
                                latency_ms, prompt_names, prompt_versions, outcome)
         SELECT $1, id, gen_random_uuid(), $2, $2, 0, '{reply}', '{1}', 'timeout' FROM sessions`,
        [tenant, at(ms)],
      );
    const turns = async (ms: number): Promise<number> => {
      const session = await one<string>("SELECT id AS value FROM sessions");
      return (await modelUse(app, tenant, session, { tokens: false, now: at(ms) })).turns;
    };
    await signedIn(first, 0);
    await arrives(0);
    await modelCalled(10_000);
    await modelCalled(20_000);
    await take(first, MINUTE);
    expect(await turns(MINUTE)).toBe(2);
    await close(first, 2 * MINUTE);
    expect(await turns(2 * MINUTE)).toBe(0);
    await modelCalled(3 * MINUTE);
    expect(await turns(4 * MINUTE)).toBe(1);
  });

  test("a turn of the assistant that was running across the take and the close stores no reply: its batch was the staff's to read", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(30_000);
    await take(first, MINUTE);
    await close(first, 2 * MINUTE);
    await finishTurn(
      app,
      tenant,
      await conversation(),
      turn,
      idsOf(turn),
      "a late reply",
      at(3 * MINUTE),
      {
        turnId: NOBODY,
        language: "ar",
      },
    );
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE class = 'assistant-reply'",
      ),
    ).toBe(0);
  });

  test("only by the holder: an owner who does not hold it, and anybody when nobody holds it, are refused and nothing changes", async () => {
    await taken();
    expect(await close(second, 2 * MINUTE)).toEqual({ kind: "not-holder" });
    await release(first, 3 * MINUTE);
    expect(await close(first, 4 * MINUTE)).toEqual({ kind: "not-holder" });
    expect(await close(second, 4 * MINUTE)).toEqual({ kind: "not-holder" });
    await unchanged("waiting");
    expect(
      await one<string | null>("SELECT turns_counted_from::text AS value FROM sessions"),
    ).toBeNull();
  });

  test("one that staff have answered is not closed, by its holder either: it is handed back", async () => {
    await taken();
    expect(await staffAnswer(2 * MINUTE)).toBe(true);
    expect(await close(first, 3 * MINUTE)).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({ state: "in-progress", holder: first, reason: null });
    expect(await back(first, 4 * MINUTE)).toEqual({ kind: "handed-back", answered: true });
  });

  test("after it a new trigger makes a new handover", async () => {
    await taken();
    await close(first, 2 * MINUTE);
    await arrives(3 * MINUTE);
    expect(await take(second, 4 * MINUTE)).toMatchObject({ kind: "taken", made: "created" });
    expect(await one<number>("SELECT count(*)::int AS value FROM handovers")).toBe(2);
  });
});

describe("closing a handover whose session has ended (L4)", () => {
  test.each([
    ["an agent who never held it", () => first],
    ["an owner", () => second],
  ])(
    "by %s: closed unanswered with the reason, ended now, and nothing of a session is touched",
    async (_who, who) => {
      await detached();
      const user = who();
      expect(await close(user, 27 * HOUR, "spam")).toEqual({ kind: "closed", from: "detached" });
      expect(await record()).toEqual({
        state: "closed-unanswered",
        attached: false,
        holder: null,
        reason: "spam",
        answered: false,
        ended: String(27 * HOUR),
        holdEnded: null,
      });
      expect((await audits()).at(-1)).toEqual({
        action: "handover.closed",
        subject: "handover",
        actor: user,
        details: { reason: "spam", from: "detached" },
      });
      expect(
        await one<string | null>("SELECT turns_counted_from::text AS value FROM sessions"),
      ).toBeNull();
    },
  );

  test("a session found over at the close is ended first: a holder who closes a day later closes a detached handover, and their hold is gone with the session", async () => {
    await taken();
    await signedIn(first, 26 * HOUR);
    expect(await close(first, 26 * HOUR, "other")).toEqual({ kind: "closed", from: "detached" });
    expect(await record()).toMatchObject({ state: "closed-unanswered", reason: "other" });
  });

  test("one already 14 days detached that no timer or trigger has closed yet: the staff member's reason is stored, not the expiry's", async () => {
    await detached();
    await signedIn(second, 20 * 24 * HOUR);
    expect(await close(second, 20 * 24 * HOUR, "answered-elsewhere")).toEqual({
      kind: "closed",
      from: "detached",
    });
    expect(await record()).toMatchObject({
      state: "closed-unanswered",
      reason: "answered-elsewhere",
      ended: String(20 * 24 * HOUR),
    });
  });

  test("one that waits for an answer to a follow-up is closed the same way", async () => {
    await detached();
    // Nothing sends a follow-up yet (M5): the state is put there as that unit will.
    await administrator.query("UPDATE handovers SET state = 'followed-up'");
    expect(await close(first, 27 * HOUR, "answered-elsewhere")).toEqual({
      kind: "closed",
      from: "followed-up",
    });
    expect(await record()).toMatchObject({
      state: "closed-unanswered",
      reason: "answered-elsewhere",
    });
  });
});

describe("what a close refuses (L4, L5; section 4)", () => {
  test.each([
    "expired",
    "no-response",
    "contact-deleted",
    "handed-back-unanswered",
    "",
    "Spam",
    "the customer Sara rang us",
    "answered-elsewhere ",
  ])(
    "the reason %j is not one staff may give: refused before anything is read, and nothing changes",
    async (reason) => {
      await taken();
      expect(await close(first, 2 * MINUTE, reason)).toEqual({ kind: "reason" });
      await unchanged("waiting");
      // Before anything is read: for a handover that does not exist, too.
      expect(
        await closeHandover(app, tenant, { handoverId: NOBODY, userId: first, reason }),
      ).toEqual({ kind: "reason" });
    },
  );

  test("a handover that ended answered, by a hand-back or by its session's end, and one that expired: refused as any ended one, not an error, and its outcome stays", async () => {
    await taken();
    await staffAnswer(2 * MINUTE);
    await back(first, 3 * MINUTE);
    expect(await close(first, 4 * MINUTE)).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({ state: "handed-back", reason: null });

    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await taken();
    await staffAnswer(2 * MINUTE);
    await signedIn(first, 26 * HOUR);
    // The session is found over at the close, and its answered handover ended with it.
    expect(await close(first, 26 * HOUR)).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({ state: "answered", reason: null });

    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await detached();
    // Expired, as a trigger that finds it 14 days old records it.
    await administrator.query(
      "UPDATE handovers SET state = 'closed-unanswered', closed_reason = 'expired', ended_at = $1",
      [at(20 * 24 * HOUR)],
    );
    await signedIn(first, 21 * 24 * HOUR);
    expect(await close(first, 21 * 24 * HOUR, "spam")).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({ reason: "expired" });
  });

  test("a handover already ended, unanswered, by a hand-back or a close: refused, and its outcome stays", async () => {
    await taken();
    await back(first, 2 * MINUTE);
    expect(await close(first, 3 * MINUTE)).toEqual({ kind: "handover-state" });
    expect(await close(second, 3 * MINUTE)).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({
      reason: "handed-back-unanswered",
      ended: String(2 * MINUTE),
    });

    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await detached();
    await close(first, 27 * HOUR, "spam");
    expect(await close(second, 28 * HOUR, "other")).toEqual({ kind: "handover-state" });
    expect(await record()).toMatchObject({ reason: "spam", ended: String(27 * HOUR) });
    expect((await audits()).filter((entry) => entry.action === "handover.closed")).toHaveLength(1);
  });

  test("a user who is removed, a user of another tenant, a handover of another tenant, and one that does not exist", async () => {
    await detached();
    const id = await handover();
    expect(await close(gone, 27 * HOUR)).toEqual({ kind: "no-such-user" });
    expect(await close(stranger, 27 * HOUR)).toEqual({ kind: "no-such-user" });
    // The other tenant's own user, asking in their own tenant for this tenant's handover.
    expect(
      await closeHandover(app, other, {
        handoverId: id,
        userId: stranger,
        reason: "spam",
        now: at(27 * HOUR),
      }),
    ).toEqual({ kind: "not-found" });
    expect(
      await closeHandover(app, tenant, {
        handoverId: NOBODY,
        userId: first,
        reason: "spam",
        now: at(27 * HOUR),
      }),
    ).toEqual({ kind: "not-found" });
    await unchanged("detached");
  });
});

describe("two acts at once (section 5, c and d)", () => {
  test("a close, a release by an owner and a hand-back at once: the handover ends once, with one outcome, many times over", async () => {
    for (let run = 0; run < 8; run += 1) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await taken();
      const id = await handover();
      const given = (userId: string) => ({ handoverId: id, userId, now: at(2 * MINUTE) });
      const [closed, released, handed] = await Promise.all([
        closeHandover(app, tenant, { ...given(first), reason: "other" }),
        releaseHold(app, tenant, given(second)),
        handBack(app, tenant, given(first)),
      ]);
      const kinds = [closed.kind, released.kind, handed.kind];
      // Exactly one of the close and the hand-back ended it, unless the release came first.
      const ended = kinds.filter((kind) => kind === "closed" || kind === "handed-back");
      const now = await record();
      if (ended.length === 1) {
        expect(now?.state).toBe("closed-unanswered");
        expect(now?.reason).toBe(closed.kind === "closed" ? "other" : "handed-back-unanswered");
      } else {
        // The owner's release won: nobody holds it, and both acts of the holder were refused.
        expect(kinds).toEqual(["not-holder", "released", "not-holder"]);
        expect(now?.state).toBe("waiting");
      }
      expect(await one<number>("SELECT count(*)::int AS value FROM handovers")).toBe(1);
    }
  });

  test("a close waits for whoever holds the conversation, and then sees what they did: a message stored first is the staff's to have read; one stored after the close is the assistant's", async () => {
    await taken();
    const id = await handover();
    const conversationId = await conversation();
    // Another transaction holds the conversation, as a webhook storing a message does.
    const holder = await pool.connect();
    let done = false;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT set_config('app.tenant_id', $1, true)", [tenant]);
      await holder.query("SELECT 1 FROM conversations WHERE id = $1 FOR NO KEY UPDATE", [
        conversationId,
      ]);
      const closing = closeHandover(app, tenant, {
        handoverId: id,
        userId: first,
        reason: "other",
        now: at(3 * MINUTE),
      }).then((result) => {
        done = true;
        return result;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      // It waits: nothing of the handover has changed.
      expect(done).toBe(false);
      expect((await record())?.state).toBe("waiting");
      await holder.query("COMMIT");
      expect(await closing).toEqual({ kind: "closed", from: "waiting" });
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
    }

    // The two orders, each run to its end.
    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
    );
    await taken();
    await arrives(2 * MINUTE, "before the close");
    await close(first, 3 * MINUTE);
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
    await arrives(4 * MINUTE, "after the close");
    const next = await begin(5 * MINUTE);
    expect(next.messages.map((message) => message.body)).toEqual(["after the close"]);
  });
});

describe("one outcome, by the database (L6; US-C14, 21)", () => {
  const set = (sql: string) => administrator.query(`UPDATE handovers SET ${sql}`);

  test("a reason exactly on a handover that is closed unanswered", async () => {
    await taken();
    // A reason on one that is open, and on one that ended another way.
    await expect(set("closed_reason = 'spam'")).rejects.toThrow(
      /handovers_reason_exactly_when_closed_unanswered/,
    );
    await staffAnswer(2 * MINUTE);
    await back(first, 3 * MINUTE);
    expect((await record())?.state).toBe("handed-back");
    await expect(set("closed_reason = 'other'")).rejects.toThrow(
      /handovers_reason_exactly_when_closed_unanswered/,
    );
    // And none on one that is closed unanswered.
    await administrator.query(
      "TRUNCATE messages, conversations, contacts, jobs, audit_log CASCADE",
    );
    await taken();
    await close(first, 2 * MINUTE);
    await expect(set("closed_reason = NULL")).rejects.toThrow(
      /handovers_reason_exactly_when_closed_unanswered/,
    );
  });

  test("only a known reason: each of the eight is stored, and no other word is, by any path", async () => {
    await taken();
    await close(first, 2 * MINUTE);
    for (const reason of CLOSE_REASONS) {
      await set(`closed_reason = '${reason}'`);
    }
    expect(CLOSE_REASONS).toHaveLength(8);
    for (const reason of ["closed", "resolved", "handed-back", "answered", "Spam", ""]) {
      await expect(set(`closed_reason = '${reason}'`)).rejects.toThrow(
        /handovers_closed_reason_known/,
      );
    }
  });

  test("every handover that has ended has exactly one outcome, whichever way it ended", async () => {
    const outcomes = async () =>
      rows<{ state: string; reason: string | null; ended: boolean; answered: boolean }>(
        `SELECT state, closed_reason AS reason, ended_at IS NOT NULL AS ended,
                answered_at IS NOT NULL AS answered
         FROM handovers ORDER BY created_at`,
      );
    // Handed back unanswered; closed by staff; handed back answered; answered at the session's end; expired.
    await taken();
    await back(first, 2 * MINUTE);
    await arrives(3 * MINUTE);
    await take(first, 4 * MINUTE);
    await close(first, 5 * MINUTE, "spam");
    await arrives(6 * MINUTE);
    await take(first, 7 * MINUTE);
    await staffAnswer(8 * MINUTE);
    await back(first, 9 * MINUTE);
    await arrives(10 * MINUTE);
    await take(first, 11 * MINUTE);
    await staffAnswer(12 * MINUTE);
    // The session's silence runs out: the answered handover is answered.
    await arrives(40 * HOUR);
    await signedIn(first, 40 * HOUR);
    await take(first, 40 * HOUR + MINUTE);
    // And this last one is left until it is 14 days detached, when a trigger finds it.
    await arrives(40 * HOUR + 20 * 24 * HOUR);
    await signedIn(first, 40 * HOUR + 20 * 24 * HOUR);
    await take(first, 40 * HOUR + 20 * 24 * HOUR + MINUTE);
    const all = await outcomes();
    expect(all.slice(0, 5)).toEqual([
      {
        state: "closed-unanswered",
        reason: "handed-back-unanswered",
        ended: true,
        answered: false,
      },
      { state: "closed-unanswered", reason: "spam", ended: true, answered: false },
      { state: "handed-back", reason: null, ended: true, answered: true },
      { state: "answered", reason: null, ended: true, answered: true },
      { state: "closed-unanswered", reason: "expired", ended: true, answered: false },
    ]);
    // The one still open has no outcome yet.
    expect(all[5]).toEqual({ state: "waiting", reason: null, ended: false, answered: false });
  });

  test("a detached handover has the time it became so", async () => {
    await detached();
    await expect(set("detached_at = NULL")).rejects.toThrow(/handovers_detached_has_its_time/);
  });
});

describe("migration 0030 on a database that has handovers (L6)", () => {
  test("rows that existing code wrote pass the step up; a row with an unknown reason, and a detached one with no time, each refuse it; the step down keeps every row", async () => {
    const scratch = await createTestDatabase({ migrate: true });
    try {
      const all = loadMigrations(MIGRATIONS_DIRECTORY);
      const here = all.findIndex((migration) => migration.name === "handover_outcome");
      expect(here).toBeGreaterThan(0);
      const upTo = all.slice(0, here + 1);
      const migrator = await scratch.client(MIGRATE_ROLE);
      for (let step = all.length; step > here; step -= 1) {
        await migrateDown(migrator, all.slice(0, step));
      }
      const admin = await scratch.administrator();
      const made = await admin.query<{ id: string }>(
        `INSERT INTO tenants (name, pack, time_zone, default_language)
         VALUES ('t', 'faq-only', 'Asia/Riyadh', 'ar') RETURNING id`,
      );
      const tenantId = made.rows[0]?.id;
      const contact = async (phone: string) =>
        (
          await admin.query<{ id: string }>(
            "INSERT INTO contacts (tenant_id, phone) VALUES ($1, $2) RETURNING id",
            [tenantId, phone],
          )
        ).rows[0]?.id;
      const handoverOf = async (phone: string, rest: string) =>
        admin.query(
          `INSERT INTO handovers (tenant_id, contact_id, session_id, state, reasons, attached_at,
                                  detached_at, ended_at, closed_reason)
           VALUES ($1, $2, NULL, ${rest})`,
          [tenantId, await contact(phone)],
        );
      // As the code before 0030 wrote them.
      await handoverOf(
        "+15550141",
        "'closed-unanswered', '{requested}', now(), NULL, now(), 'expired'",
      );
      await handoverOf(
        "+15550142",
        "'closed-unanswered', '{staff}', now(), NULL, now(), 'handed-back-unanswered'",
      );
      await handoverOf("+15550143", "'detached', '{requested}', now(), now(), NULL, NULL");
      const count = async () =>
        (await admin.query<{ n: number }>("SELECT count(*)::int AS n FROM handovers")).rows[0]?.n;
      expect(await migrateUp(migrator, upTo)).toContain("handover_outcome");
      expect(await count()).toBe(3);
      expect(await migrateDown(migrator, upTo)).toBe("handover_outcome");
      expect(await count()).toBe(3);

      // What the old check allowed and the new ones do not.
      await handoverOf(
        "+15550144",
        "'closed-unanswered', '{requested}', now(), NULL, now(), 'resolved'",
      );
      await expect(migrateUp(migrator, upTo)).rejects.toThrow(/handovers_closed_reason_known/);
      await admin.query("DELETE FROM handovers WHERE closed_reason = 'resolved'");
      await handoverOf("+15550145", "'detached', '{requested}', now(), NULL, NULL, NULL");
      await expect(migrateUp(migrator, upTo)).rejects.toThrow(/handovers_detached_has_its_time/);
      await admin.query("DELETE FROM handovers WHERE state = 'detached' AND detached_at IS NULL");
      await handoverOf("+15550146", "'detached', '{requested}', now(), now(), NULL, 'spam'");
      await expect(migrateUp(migrator, upTo)).rejects.toThrow(
        /handovers_reason_exactly_when_closed_unanswered/,
      );
      await admin.query("DELETE FROM handovers WHERE closed_reason = 'spam'");
      expect(await migrateUp(migrator, upTo)).toContain("handover_outcome");
      expect(await count()).toBe(3);
    } finally {
      await scratch.drop();
    }
  }, 60_000);
});
