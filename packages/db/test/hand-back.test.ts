// A staff user releases a hold and hands a conversation back to the
// assistant (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md, rules A5 to A7, A13
// and D6). Every time is passed in, so nothing here waits.

import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { applyHandoverTrigger } from "../src/handover.ts";
import {
  APP_ROLE,
  answerHandover,
  applyRateLimit,
  beginTurn,
  claimNextSend,
  type Database,
  finishTurn,
  handBack,
  joinHandover,
  modelUse,
  raiseEmergency,
  recordSend,
  releaseHold,
  runTool,
  storeInbound,
  type TurnStart,
  takeOver,
  withTenant,
} from "../src/index.ts";
import { adopt, createTestDatabase, type TestDatabase } from "./harness.ts";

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
const NUMBER = "100000000000030";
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
        channelMessageId: `wamid.BACK${serial}`,
        phone: "+15550130",
        userId: "US.10000000000000000030",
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
const idsOf = (turn: Turn): string[] => turn.messages.map((message) => message.id);
const NOBODY = "6b2e3d4c-5f60-4b7c-9d8e-0f1a2b3c4d5e";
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

describe("releasing a hold (A6)", () => {
  test("by its holder: the handover stays attached and unheld, the assistant stays silent, and the audit log has it", async () => {
    await taken();
    expect(await release(first, 2 * MINUTE)).toEqual({ kind: "released" });
    expect(await record()).toMatchObject({
      state: "waiting",
      attached: true,
      holder: null,
      holdEnded: String(2 * MINUTE),
    });
    await arrives(3 * MINUTE);
    expect(await joins(4 * MINUTE)).toBe("handed-over");
    expect((await audits()).at(-1)).toEqual({
      action: "handover.hold-ended",
      subject: "handover",
      actor: first,
      details: { why: "released", held_by: first },
    });
  });

  test("an owner releases another user's hold; an agent does not", async () => {
    await taken();
    await administrator.query("TRUNCATE handovers, audit_log CASCADE");
    // The owner holds it: the agent is refused.
    expect(await take(second, 2 * MINUTE)).toMatchObject({ kind: "taken" });
    expect(await release(first, 3 * MINUTE)).toEqual({ kind: "not-holder" });
    expect((await record())?.holder).toBe(second);
    expect(await audits()).toHaveLength(1);
    // The agent holds it: the owner releases it.
    await administrator.query("TRUNCATE handovers, audit_log CASCADE");
    await take(first, 4 * MINUTE);
    expect(await release(second, 5 * MINUTE)).toEqual({ kind: "released" });
    expect((await record())?.holder).toBeNull();
    expect((await audits()).at(-1)).toMatchObject({
      actor: second,
      details: { why: "released", held_by: first },
    });
  });

  test("an owner releases a hold whose holder's sessions have run out", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await signedIn(second, 2 * HOUR);
    await arrives(2 * HOUR);
    // An agent is refused another's hold, in force or not.
    const third = (
      await administrator.query<{ id: string }>(
        `INSERT INTO users (tenant_id, email, password_hash, role)
         VALUES ($1, 'third@example.com', '$local-only$aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'agent')
         RETURNING id`,
        [tenant],
      )
    ).rows[0]?.id as string;
    await signedIn(third, 2 * HOUR);
    expect(await release(third, 2 * HOUR + MINUTE)).toEqual({ kind: "not-holder" });
    expect(await release(second, 2 * HOUR + MINUTE)).toEqual({ kind: "released" });
    expect((await record())?.holder).toBeNull();
  });

  test("nobody holds it: refused, for an owner too", async () => {
    await taken();
    await release(first, 2 * MINUTE);
    expect(await release(first, 3 * MINUTE)).toEqual({ kind: "not-holder" });
    expect(await release(second, 3 * MINUTE)).toEqual({ kind: "not-holder" });
    expect((await record())?.holdEnded).toBe(String(2 * MINUTE));
  });

  test("the 24 hours of silence count from the release (A13)", async () => {
    await taken();
    await arrives(10 * HOUR);
    await signedIn(first, 20 * HOUR);
    expect(await release(first, 20 * HOUR)).toEqual({ kind: "released" });
    await arrives(30 * HOUR);
    await arrives(43 * HOUR);
    // 23 hours after the release, and 43 after the attachment: still the staff's.
    expect(await joins(43 * HOUR + MINUTE)).toBe("handed-over");
    await arrives(45 * HOUR);
    expect(await joins(45 * HOUR + MINUTE)).toBe("none");
    expect((await record())?.state).toBe("detached");
  });
});

describe("handing back (A5)", () => {
  test("with no staff message: closed as handed back unanswered, and the assistant answers the next message", async () => {
    await taken();
    expect(await back(first, 2 * MINUTE)).toEqual({ kind: "handed-back", answered: false });
    expect(await record()).toEqual({
      state: "closed-unanswered",
      attached: false,
      holder: null,
      reason: "handed-back-unanswered",
      answered: false,
      ended: String(2 * MINUTE),
      holdEnded: null,
    });
    await arrives(3 * MINUTE);
    expect(await joins(4 * MINUTE)).toBe("none");
    expect((await audits()).at(-1)).toEqual({
      action: "handover.handed-back",
      subject: "handover",
      actor: first,
      details: { answered: false },
    });
  });

  test("after a staff message the channel accepted: handed back, with its answer kept", async () => {
    await taken();
    expect(await staffAnswer(2 * MINUTE)).toBe(true);
    expect(await record()).toMatchObject({ state: "in-progress", answered: true, holder: first });
    expect(await back(first, 3 * MINUTE)).toEqual({ kind: "handed-back", answered: true });
    expect(await record()).toEqual({
      state: "handed-back",
      attached: false,
      holder: null,
      reason: null,
      answered: true,
      ended: String(3 * MINUTE),
      holdEnded: null,
    });
  });

  test("what arrived while staff held it is not answered: a turn that was queued finds nothing, and the next message is the assistant's", async () => {
    await taken();
    await arrives(2 * MINUTE);
    await arrives(3 * MINUTE);
    await back(first, 4 * MINUTE);
    const queued = await beginTurn(app, tenant, await conversation(), at(5 * MINUTE));
    expect(queued.kind === "turn" ? queued.messages : []).toEqual([]);
    await arrives(6 * MINUTE, "and now?");
    const next = await begin(7 * MINUTE);
    expect(next.messages.map((message) => message.body)).toEqual(["and now?"]);
  });

  test("a turn in flight across a take and a hand-back stores nothing: its reply would answer a message from before staff had the conversation (H3)", async () => {
    for (const during of [false, true]) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await signedIn(first, 0);
      await arrives(0, "first");
      const turn = await begin(30_000);
      await take(first, MINUTE);
      if (during) {
        await arrives(90_000, "second, to the staff");
      }
      await back(first, 2 * MINUTE);
      const end = await finishTurn(
        app,
        tenant,
        await conversation(),
        turn,
        turn.messages.map((message) => message.id),
        "an answer to first",
        at(2 * MINUTE + 1_000),
        { turnId: NOBODY, language: "ar" },
      );
      expect(end, `a message during the hold: ${during}`).toBe("handed-over");
      expect(await one<string | null>("SELECT lease_token AS value FROM conversations")).toBeNull();
      expect(
        await one<number>(
          "SELECT count(*)::int AS value FROM messages WHERE direction = 'outbound'",
        ),
      ).toBe(0);
    }
  });

  test("a turn that began during the hold and reaches its first look after the hand-back answers nothing: its batch was the staff's (A5)", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, 1_000);
    await arrives(2_000, "to the staff");
    const turn = await begin(MINUTE);
    await back(first, MINUTE + 1_000);
    const ids = turn.messages.map((message) => message.id);
    expect(
      await joinHandover(app, tenant, await conversation(), turn, ids, {
        tapped: false,
        tell,
        now: at(MINUTE + 2_000),
      }),
    ).toBe("handed-over");
    expect(await one<string | null>("SELECT lease_token AS value FROM conversations")).toBeNull();
    // The next message is the assistant's: its turn began after the hand-back.
    await arrives(2 * MINUTE, "and now?");
    expect(await joins(3 * MINUTE)).toBe("none");
  });

  test("a tool, and the notice of a rate-limit pause, of a turn in flight across a take and a hand-back: neither happens", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(30_000);
    await take(first, MINUTE);
    await back(first, 2 * MINUTE);
    let ran = false;
    const tool = await runTool(
      app,
      tenant,
      {
        conversationId: await conversation(),
        token: turn.token,
        sessionId: turn.sessionId,
        turnId: NOBODY,
        tool: "find_times",
        arguments: {},
      },
      async () => {
        ran = true;
        return { outcome: "done", result: {} };
      },
    );
    expect([tool, ran]).toEqual([{ kind: "lost-lease" }, false]);

    await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
    await arrives(3 * MINUTE);
    const again = await begin(3 * MINUTE + 30_000);
    await take(first, 4 * MINUTE);
    await back(first, 5 * MINUTE);
    const batch = again.messages.map((message) => message.id);
    expect(
      await applyRateLimit(app, tenant, await conversation(), again, batch, {
        notice: () => "Too many messages.",
        batch,
        starts: true,
        now: at(5 * MINUTE + 1_000),
      }),
    ).toBe("handed-over");
    expect(
      await one<number>("SELECT count(*)::int AS value FROM messages WHERE direction = 'outbound'"),
    ).toBe(0);
  });

  test("an emergency in a turn in flight at a take is not lost: it is added to the staff's handover and the customer is told", async () => {
    await signedIn(first, 0);
    await arrives(0, "help");
    const turn = await begin(30_000);
    await take(first, MINUTE);
    const raised = await raiseEmergency(
      app,
      tenant,
      await conversation(),
      turn,
      turn.messages.map((message) => message.id),
      { tapped: false, tell, now: at(MINUTE + 1_000) },
    );
    expect(raised).toMatchObject({ made: "added", told: "emergency" });
    expect(
      await rows("SELECT state, reasons, urgent, held_by_user_id AS holder FROM handovers"),
    ).toEqual([{ state: "waiting", reasons: ["staff", "emergency"], urgent: true, holder: first }]);
  });

  test("an emergency the model reads in a turn in flight across a take and a hand-back is applied; another reason it reads is not", async () => {
    for (const reason of ["emergency", "requested"] as const) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await signedIn(first, 0);
      await arrives(0, "first");
      const turn = await begin(30_000);
      await take(first, MINUTE);
      await back(first, 2 * MINUTE);
      const end = await finishTurn(
        app,
        tenant,
        await conversation(),
        turn,
        turn.messages.map((message) => message.id),
        undefined,
        at(2 * MINUTE + 1_000),
        { turnId: NOBODY, language: "ar", handover: { reasons: [reason], tell } },
      );
      const open = await rows(
        "SELECT reasons, urgent FROM handovers WHERE state = 'waiting' ORDER BY created_at",
      );
      if (reason === "emergency") {
        expect(end).toBe("stored");
        expect(open).toEqual([{ reasons: ["emergency"], urgent: true }]);
        expect(
          await one<number>(
            "SELECT count(*)::int AS value FROM messages WHERE tells = 'emergency'",
          ),
        ).toBe(1);
      } else {
        expect(end).toBe("handed-over");
        expect(open).toEqual([]);
      }
    }
  });

  test("a message that arrived just before the take and was not answered is not answered after the hand-back either, until the customer writes again", async () => {
    await signedIn(first, 0);
    await arrives(0, "what is the price?");
    await take(first, 500);
    await back(first, 1_500);
    const queued = await beginTurn(app, tenant, await conversation(), at(MINUTE));
    expect(queued.kind).not.toBe("turn");
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
  });

  test("a reply of the assistant that still waited is not sent after the hand-back, and what it answered is not opened again", async () => {
    await signedIn(first, 0);
    await arrives(0);
    // A handover at a limit keeps the reply that waits; a take of it discards nothing.
    const turn = await begin(MINUTE);
    await finishTurn(
      app,
      tenant,
      await conversation(),
      turn,
      turn.messages.map((message) => message.id),
      "a reply",
      at(MINUTE),
      { turnId: NOBODY, language: "ar" },
    );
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
    expect(
      await one<string>("SELECT status AS value FROM messages WHERE class = 'assistant-reply'"),
    ).toBe("pending");
    await back(first, 3 * MINUTE);
    expect(
      await one<string>("SELECT status AS value FROM messages WHERE class = 'assistant-reply'"),
    ).toBe("discarded");
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
  });

  test("a reply that was being sent through a take and a hand-back, coming back to be tried again, is discarded", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(MINUTE);
    await finishTurn(
      app,
      tenant,
      await conversation(),
      turn,
      turn.messages.map((message) => message.id),
      "a reply",
      at(MINUTE),
      { turnId: NOBODY, language: "ar" },
    );
    const next = await claimNextSend(app, tenant, await conversation(), at(MINUTE + 1_000));
    if (next.kind !== "send") {
      throw new Error("nothing to send");
    }
    await take(first, 2 * MINUTE);
    await back(first, 3 * MINUTE);
    await recordSend(
      app,
      tenant,
      next.message,
      { kind: "refused", retryable: true, code: "rate-limited" },
      at(3 * MINUTE + 1_000),
    );
    expect(
      await one<string>("SELECT status AS value FROM messages WHERE class = 'assistant-reply'"),
    ).toBe("discarded");
  });

  test("a reply of after the hand-back whose send comes back is tried again", async () => {
    await taken();
    await back(first, 2 * MINUTE);
    await arrives(3 * MINUTE);
    const turn = await begin(4 * MINUTE);
    await finishTurn(
      app,
      tenant,
      await conversation(),
      turn,
      turn.messages.map((message) => message.id),
      "a reply",
      at(4 * MINUTE),
      { turnId: NOBODY, language: "ar" },
    );
    const next = await claimNextSend(app, tenant, await conversation(), at(4 * MINUTE + 1_000));
    if (next.kind !== "send") {
      throw new Error("nothing to send");
    }
    await recordSend(
      app,
      tenant,
      next.message,
      { kind: "refused", retryable: true, code: "rate-limited" },
      at(4 * MINUTE + 2_000),
    );
    expect(
      await one<string>("SELECT status AS value FROM messages WHERE class = 'assistant-reply'"),
    ).toBe("pending");
  });

  test("only by the holder: an owner who does not hold it, and anybody when nobody holds it, are refused and nothing changes", async () => {
    await taken();
    expect(await back(second, 2 * MINUTE)).toEqual({ kind: "not-holder" });
    await release(first, 3 * MINUTE);
    expect(await back(first, 4 * MINUTE)).toEqual({ kind: "not-holder" });
    expect(await record()).toMatchObject({ state: "waiting", attached: true });
    expect(
      await one<string | null>("SELECT turns_counted_from::text AS value FROM sessions"),
    ).toBeNull();
  });

  test("a handover attached to no session is not handed back: after its session ended, and once it is closed", async () => {
    await taken();
    await signedIn(first, 26 * HOUR);
    expect(await back(first, 26 * HOUR)).toEqual({ kind: "handover-state" });
    expect((await record())?.state).toBe("detached");
    expect(await release(first, 26 * HOUR)).toEqual({ kind: "handover-state" });

    await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
    await signedIn(second, 26 * HOUR);
    await arrives(26 * HOUR);
    await take(first, 26 * HOUR + MINUTE);
    await back(first, 26 * HOUR + 2 * MINUTE);
    expect(await back(first, 26 * HOUR + 3 * MINUTE)).toEqual({ kind: "handover-state" });
    expect(await release(second, 26 * HOUR + 3 * MINUTE)).toEqual({ kind: "handover-state" });
  });

  test("after it a new trigger makes a new handover", async () => {
    await taken();
    await back(first, 2 * MINUTE);
    await arrives(3 * MINUTE);
    expect(await take(second, 4 * MINUTE)).toMatchObject({ kind: "taken", made: "created" });
    expect(await one<number>("SELECT count(*)::int AS value FROM handovers")).toBe(2);
  });

  test("a release by an owner at once with the holder's hand-back: one of them wins and the other is refused", async () => {
    for (let run = 0; run < 5; run += 1) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await taken();
      const [released, handed] = await Promise.all([
        release(second, 2 * MINUTE),
        back(first, 2 * MINUTE),
      ]);
      expect([
        ["released", "not-holder"],
        ["handover-state", "handed-back"],
      ]).toContainEqual([released.kind, handed.kind]);
    }
  });
});

describe("the order of locks (section 7)", () => {
  test("a take, a release, a hand-back, a customer's message and a turn that ends in a handover, all at once on one conversation, many times: none fails, and there is never more than one open handover", async () => {
    for (let run = 0; run < 12; run += 1) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await signedIn(first, 0);
      await signedIn(second, 0);
      await arrives(0);
      const id = await conversation();
      // Every other run starts from a session the first user already holds.
      if (run % 2 === 1) {
        await take(first, 1_000);
      }
      const turn = await begin(MINUTE);
      const held = await one<string | null>("SELECT id AS value FROM handovers LIMIT 1");
      const takes = [take(first, MINUTE + 1_000), take(second, MINUTE + 1_000)];
      const acts: Promise<unknown>[] = [
        ...takes,
        arrives(MINUTE + 500),
        finishTurn(
          app,
          tenant,
          id,
          turn,
          turn.messages.map((message) => message.id),
          undefined,
          at(MINUTE + 1_000),
          { turnId: NOBODY, language: "ar", handover: { reasons: ["requested"], tell } },
        ),
      ];
      if (held !== null) {
        acts.push(
          releaseHold(app, tenant, { handoverId: held, userId: second, now: at(MINUTE + 1_000) }),
          handBack(app, tenant, { handoverId: held, userId: first, now: at(MINUTE + 1_000) }),
        );
      }
      // A deadlock would be an error here: the database ends one of the two.
      const results = await Promise.allSettled(acts);
      expect(
        results
          .filter((result) => result.status === "rejected")
          .map((result) => String(result.reason)),
        `run ${run}`,
      ).toEqual([]);
      // The acts did something: one of the two takes got the conversation.
      expect((await Promise.all(takes)).map((result) => result.kind)).toContain("taken");
      expect(
        await one<number>(
          `SELECT count(*)::int AS value FROM handovers
           WHERE state IN ('waiting', 'in-progress', 'detached', 'followed-up')`,
        ),
      ).toBeLessThanOrEqual(1);
    }
  });
});

describe("the turn cap after a hand-back (D6)", () => {
  /** A turn of the session in which the model was called, at T0 + `ms`. */
  async function modelCalled(ms: number): Promise<void> {
    await administrator.query(
      `INSERT INTO ai_traces (tenant_id, session_id, turn_id, turn_started_at, started_at,
                              latency_ms, prompt_names, prompt_versions, outcome)
       SELECT $1, id, gen_random_uuid(), $2, $2, 0, '{reply}', '{1}', 'timeout' FROM sessions`,
      [tenant, at(ms)],
    );
  }
  const turns = async (ms: number): Promise<number> => {
    const session = await one<string>("SELECT id AS value FROM sessions");
    return (await modelUse(app, tenant, session, { tokens: false, now: at(ms) })).turns;
  };

  test("the turns before it no longer count, and the turns after it do", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await modelCalled(10_000);
    await modelCalled(20_000);
    expect(await turns(30_000)).toBe(2);
    await take(first, MINUTE);
    expect(await turns(MINUTE)).toBe(2);
    await back(first, 2 * MINUTE);
    expect(await turns(2 * MINUTE)).toBe(0);
    await modelCalled(3 * MINUTE);
    expect(await turns(4 * MINUTE)).toBe(1);
  });

  test("a call that began at the very moment of the hand-back is of before it", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await modelCalled(2 * MINUTE);
    await back(first, 2 * MINUTE);
    expect(await turns(3 * MINUTE)).toBe(0);
  });
});

describe("a staff member's message accepted (A7)", () => {
  test("answers a handover that waits, once; and does nothing to a session that is not handed over", async () => {
    await signedIn(first, 0);
    await arrives(0);
    expect(await staffAnswer(MINUTE)).toBe(false);
    await take(first, MINUTE);
    expect(await staffAnswer(2 * MINUTE)).toBe(true);
    expect(await staffAnswer(3 * MINUTE)).toBe(false);
    expect(
      await one<string>(
        `SELECT round(extract(epoch FROM answered_at) * 1000 - ${T0})::text AS value FROM handovers`,
      ),
    ).toBe(String(2 * MINUTE));
  });
});

describe("who may not (A1, A10)", () => {
  test("a removed user, a user of another tenant, another tenant's handover, and one that does not exist", async () => {
    await taken();
    expect(await release(gone, 2 * MINUTE)).toEqual({ kind: "no-such-user" });
    expect(await back(stranger, 2 * MINUTE)).toEqual({ kind: "no-such-user" });
    await signedIn(stranger, 0, other);
    expect(await release(stranger, 2 * MINUTE, other)).toEqual({ kind: "not-found" });
    expect(await back(stranger, 2 * MINUTE, other)).toEqual({ kind: "not-found" });
    expect(
      await handBack(app, tenant, { handoverId: NOBODY, userId: first, now: at(2 * MINUTE) }),
    ).toEqual({ kind: "not-found" });
    expect(await record()).toMatchObject({ state: "waiting", holder: first });
  });
});
