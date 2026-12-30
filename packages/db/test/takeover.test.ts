// A staff user takes a conversation over (M4 unit U11; design note
// docs/design/notes/m4-u11-handover-with-staff.md, rules A1 to A4, A9,
// A13 and A15). Each case is named for what the note says of it. Every
// time is passed in, so nothing here waits.

import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { applyHandoverTrigger } from "../src/handover.ts";
import {
  APP_ROLE,
  applyRateLimit,
  beginTurn,
  claimNextSend,
  type Database,
  finishTurn,
  joinHandover,
  raiseEmergency,
  recordSend,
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
const NUMBER = "100000000000029";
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

/**
 * A dashboard session of a user, made and last used at T0 + `ms`: live for
 * an hour after. `usedMs` is when it was last used, if later: it then
 * lives an hour from that, and twelve hours from when it was made at most.
 */
async function signedIn(user: string, ms: number, of = tenant, usedMs = ms): Promise<void> {
  await administrator.query(
    `INSERT INTO user_sessions (tenant_id, user_id, session_id_hash, csrf_token, created_at, last_used_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [of, user, randomBytes(32), randomBytes(32), at(ms), at(usedMs)],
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
        channelMessageId: `wamid.TAKE${serial}`,
        phone: "+15550129",
        userId: "US.10000000000000000029",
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
const handovers = () =>
  rows<{ state: string; reasons: string[]; holder: string | null }>(
    "SELECT state, reasons, held_by_user_id AS holder FROM handovers ORDER BY created_at, id",
  );
/** What the customer has been or will be sent: the text and its status, oldest first. */
const sent = () =>
  rows<{ body: string; status: string; class: string }>(
    "SELECT body, status, class FROM messages WHERE direction = 'outbound' ORDER BY created_at, id",
  );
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
const TURN = "6b2e3d4c-5f60-4b7c-9d8e-0f1a2b3c4d5e";
/** A turn that answers: the assistant's reply waits to be sent. */
async function answers(ms: number): Promise<void> {
  const turn = await begin(ms);
  const end = await finishTurn(
    app,
    tenant,
    await conversation(),
    turn,
    idsOf(turn),
    "a reply",
    at(ms),
    {
      turnId: TURN,
      language: "ar",
    },
  );
  expect(end).toBe("stored");
}
/** A turn for a customer's message in a session that may be handed over. */
async function joins(ms: number, tapped = false) {
  const turn = await begin(ms);
  return joinHandover(app, tenant, await conversation(), turn, idsOf(turn), {
    tapped,
    tell,
    now: at(ms),
  });
}
/** A trigger of the customer's or the model's, applied as a turn's end applies it. */
async function triggers(reason: "requested" | "sensitive-topic", ms: number) {
  const id = await conversation();
  const session = await one<string>("SELECT id AS value FROM sessions WHERE ended_at IS NULL");
  return withTenant(pool, tenant, (tx) =>
    applyHandoverTrigger(tx, {
      tenantId: tenant,
      conversationId: id,
      sessionId: session,
      reasons: [reason],
      at: at(ms).toISOString(),
      tell,
    }),
  );
}

describe("taking over a session the assistant was answering (A2)", () => {
  test("the session is handed over for the one reason staff and held by the asker; the customer is told nothing; a reply that waited is discarded", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await answers(MINUTE);
    expect(await sent()).toEqual([
      { body: "a reply", status: "pending", class: "assistant-reply" },
    ]);

    const taken = await take(first, 2 * MINUTE);
    expect(taken).toMatchObject({ kind: "taken", made: "created", told: null });
    expect(await handovers()).toEqual([{ state: "waiting", reasons: ["staff"], holder: first }]);
    expect(await sent()).toEqual([
      { body: "a reply", status: "discarded", class: "assistant-reply" },
    ]);
  });

  test("a reply the channel already has is left as it is", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await answers(MINUTE);
    await administrator.query("UPDATE messages SET status = 'sent' WHERE direction = 'outbound'");
    await take(first, 2 * MINUTE);
    expect((await sent()).map((row) => row.status)).toEqual(["sent"]);
  });

  test("the audit log has the take: the handover, the user, and nothing of the customer (A11)", async () => {
    await signedIn(first, 0);
    await arrives(0, "my number is +15550129");
    const taken = await take(first, MINUTE);
    const handover = taken.kind === "taken" ? taken.handoverId : "";
    expect(
      await rows("SELECT action, subject_type, subject_id, actor_user_id, details FROM audit_log"),
    ).toEqual([
      {
        action: "handover.taken",
        subject_type: "handover",
        subject_id: handover,
        actor_user_id: first,
        details: { made: "created" },
      },
    ]);
  });

  test("the asker taking again changes nothing and is answered as done", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    expect(await take(first, 2 * MINUTE)).toMatchObject({ kind: "taken", made: "already" });
    expect(await audits()).toHaveLength(1);
    expect(await handovers()).toEqual([{ state: "waiting", reasons: ["staff"], holder: first }]);
  });
});

describe("a reply that was being sent at the take (A2)", () => {
  const RETRY = { kind: "refused", retryable: true, code: "rate-limited" } as const;
  /** The assistant's reply, claimed by the sending step: with the channel now. */
  async function sending(ms: number) {
    await answers(ms);
    const next = await claimNextSend(app, tenant, await conversation(), at(ms + 1_000));
    if (next.kind !== "send") {
      throw new Error(`nothing to send: ${JSON.stringify(next)}`);
    }
    return next.message;
  }

  test("is not touched by the take; when its send comes back to be tried again it is discarded, and nothing is left to send", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const message = await sending(MINUTE);
    await take(first, 2 * MINUTE);
    expect((await sent()).map((row) => row.status)).toEqual(["sending"]);
    await recordSend(app, tenant, message, RETRY, at(2 * MINUTE + 1_000));
    expect((await sent()).map((row) => row.status)).toEqual(["discarded"]);
    expect((await claimNextSend(app, tenant, await conversation(), at(10 * MINUTE))).kind).not.toBe(
      "send",
    );
  });

  test("the channel accepting it after the take: it stays sent", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const message = await sending(MINUTE);
    await take(first, 2 * MINUTE);
    await recordSend(
      app,
      tenant,
      message,
      { kind: "accepted", channelMessageId: "wamid.SENTAFTER" },
      at(2 * MINUTE + 1_000),
    );
    expect((await sent()).map((row) => row.status)).toEqual(["sent"]);
  });

  test("with no take a send that comes back is tried again, as before; and so in a session handed over with no staff in it", async () => {
    await arrives(0);
    const message = await sending(MINUTE);
    await recordSend(app, tenant, message, RETRY, at(2 * MINUTE));
    expect((await sent()).map((row) => row.status)).toEqual(["pending"]);

    await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
    await arrives(0);
    const kept = await sending(MINUTE);
    const id = await conversation();
    const session = await one<string>("SELECT id AS value FROM sessions");
    await withTenant(pool, tenant, (tx) =>
      applyHandoverTrigger(tx, {
        tenantId: tenant,
        conversationId: id,
        sessionId: session,
        reasons: ["limit"],
        at: at(MINUTE + 2_000).toISOString(),
        tell,
        keepReplies: true,
      }),
    );
    await recordSend(app, tenant, kept, RETRY, at(2 * MINUTE));
    expect(
      (await sent()).filter((row) => row.class === "assistant-reply").map((row) => row.status),
    ).toEqual(["pending"]);
  });

  test("a reply kept at a limit, in a session staff then take: it is sent whether it waited or was being sent at the take (A4: such a take discards nothing)", async () => {
    for (const was of ["pending", "sending"] as const) {
      await administrator.query(
        "TRUNCATE messages, conversations, contacts, jobs, user_sessions, audit_log CASCADE",
      );
      await signedIn(first, 0);
      await arrives(0);
      await answers(MINUTE);
      const id = await conversation();
      const session = await one<string>("SELECT id AS value FROM sessions");
      const claimed =
        was === "sending" ? await claimNextSend(app, tenant, id, at(MINUTE + 1_000)) : undefined;
      await withTenant(pool, tenant, (tx) =>
        applyHandoverTrigger(tx, {
          tenantId: tenant,
          conversationId: id,
          sessionId: session,
          reasons: ["limit"],
          at: at(MINUTE + 2_000).toISOString(),
          tell,
          keepReplies: true,
        }),
      );
      expect(await take(first, 2 * MINUTE)).toMatchObject({ kind: "taken", made: "held" });
      if (claimed?.kind === "send") {
        await recordSend(app, tenant, claimed.message, RETRY, at(2 * MINUTE + 1_000));
      }
      expect(
        (await sent()).filter((row) => row.class === "assistant-reply").map((row) => row.status),
        was,
      ).toEqual(["pending"]);
    }
  });

  test("an outcome nobody knows is left as at any handover: not discarded", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const message = await sending(MINUTE);
    await take(first, 2 * MINUTE);
    await recordSend(app, tenant, message, { kind: "unknown" }, at(2 * MINUTE + 1_000));
    expect((await sent()).map((row) => row.status)).toEqual(["pending"]);
  });
});

describe("what the customer is told (A9)", () => {
  test("a customer writing during a hold for the reason staff alone is sent nothing, and the assistant does not answer", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(2 * MINUTE);
    expect(await joins(3 * MINUTE)).toBe("handed-over");
    expect(await sent()).toEqual([]);
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
  });

  test("a tap on the person button during such a hold is told once, and the next message is not told again; the hold stays (A8)", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(2 * MINUTE);
    expect(await joins(3 * MINUTE, true)).toBe("handed-over");
    expect(await sent()).toEqual([{ body: TOLD, status: "pending", class: "system-reply" }]);
    await arrives(4 * MINUTE);
    expect(await joins(5 * MINUTE)).toBe("handed-over");
    expect(await sent()).toHaveLength(1);
    expect(await handovers()).toEqual([
      { state: "waiting", reasons: ["staff", "requested"], holder: first },
    ]);
  });

  test("a trigger the model reads, absorbed by such a handover, is told once, then", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    expect((await triggers("sensitive-topic", 2 * MINUTE)).told).toBe("handover");
    expect((await triggers("requested", 3 * MINUTE)).told).toBeNull();
    expect(await sent()).toHaveLength(1);
  });

  test("once a person has replied, a reason added is not told that a person will reply", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await administrator.query("UPDATE handovers SET state = 'in-progress', answered_at = $1", [
      at(2 * MINUTE),
    ]);
    expect((await triggers("sensitive-topic", 3 * MINUTE)).told).toBeNull();
    await arrives(4 * MINUTE);
    expect(await joins(5 * MINUTE, true)).toBe("handed-over");
    expect(await sent()).toEqual([]);
  });

  test("the customer's trigger first, then the take: told once at the trigger, nothing at the take, nothing discarded (A4)", async () => {
    await signedIn(first, 0);
    await arrives(0);
    expect((await triggers("requested", MINUTE)).told).toBe("handover");
    const taken = await take(first, 2 * MINUTE);
    expect(taken).toMatchObject({ kind: "taken", made: "held", told: null });
    expect(await sent()).toEqual([{ body: TOLD, status: "pending", class: "system-reply" }]);
    expect(await handovers()).toEqual([
      { state: "waiting", reasons: ["requested", "staff"], holder: first },
    ]);
  });
});

describe("a second user (section 4)", () => {
  test("is refused while the holder is signed in, and nothing changes", async () => {
    await signedIn(first, 0);
    await signedIn(second, 0);
    await arrives(0);
    await take(first, MINUTE);
    expect(await take(second, 2 * MINUTE)).toEqual({ kind: "not-holder" });
    expect((await handovers())[0]?.holder).toBe(first);
    expect(await audits()).toHaveLength(1);
  });

  test("takes it once the holder's sessions have run out: the old hold is ended and both are in the audit log (D4)", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    // An hour without use ends the first user's only session.
    await signedIn(second, 61 * MINUTE);
    await arrives(60 * MINUTE);
    expect(await take(second, 62 * MINUTE)).toMatchObject({ kind: "taken", made: "held" });
    expect((await handovers())[0]?.holder).toBe(second);
    expect((await audits()).map((row) => [row.action, row.actor, row.details])).toEqual([
      ["handover.taken", first, { made: "created" }],
      ["handover.hold-ended", second, { why: "replaced", held_by: first }],
      ["handover.taken", second, { made: "held", replaced: first }],
    ]);
  });

  test("a session used a minute ago but made twelve hours ago has run out: the hold is not in force; a moment before that it is", async () => {
    // Made at 0, used throughout: it ends at twelve hours, to the millisecond.
    await signedIn(first, 0, tenant, 12 * HOUR - MINUTE);
    await signedIn(second, 11 * HOUR);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(11 * HOUR + 30 * MINUTE);
    expect(await take(second, 12 * HOUR - 1)).toEqual({ kind: "not-holder" });
    expect(await take(second, 12 * HOUR)).toMatchObject({ kind: "taken", made: "held" });
  });

  test("a session not used for an hour has run out at the hour, and not a moment before", async () => {
    await signedIn(first, 0);
    await signedIn(second, 30 * MINUTE);
    await arrives(0);
    await take(first, MINUTE);
    expect(await take(second, HOUR - 1)).toEqual({ kind: "not-holder" });
    expect(await take(second, HOUR)).toMatchObject({ kind: "taken", made: "held" });
  });

  test("a handover staff answered and nobody holds is taken, and stays answered", async () => {
    await signedIn(first, 0);
    await signedIn(second, 0);
    await arrives(0);
    await take(first, MINUTE);
    await administrator.query(
      "UPDATE handovers SET state = 'in-progress', answered_at = $1, held_by_user_id = NULL, held_at = NULL",
      [at(2 * MINUTE)],
    );
    expect(await take(second, 3 * MINUTE)).toMatchObject({
      kind: "taken",
      made: "held",
      told: null,
    });
    expect(await handovers()).toEqual([
      { state: "in-progress", reasons: ["staff"], holder: second },
    ]);
  });

  test("two users taking at once: one handover, one holder, the other refused (H1)", async () => {
    await signedIn(first, 0);
    await signedIn(second, 0);
    await arrives(0);
    for (let run = 0; run < 5; run += 1) {
      await administrator.query("TRUNCATE handovers, audit_log CASCADE");
      const results = await Promise.all([take(first, MINUTE), take(second, MINUTE)]);
      expect(results.map((result) => result.kind).sort()).toEqual(["not-holder", "taken"]);
      expect(await handovers()).toHaveLength(1);
    }
  });
});

describe("a handover attached to no session (A3)", () => {
  test("with an active session it is attached, the reason staff added and the asker holds it; its other reason tells the customer a person will reply", async () => {
    await signedIn(first, 25 * HOUR);
    await arrives(0);
    await triggers("requested", MINUTE);
    // The session ends 24 hours after the customer's last message; the next opens another.
    await arrives(25 * HOUR);
    expect((await handovers())[0]?.state).toBe("detached");
    await answers(25 * HOUR + MINUTE);

    const taken = await take(first, 25 * HOUR + 2 * MINUTE);
    expect(taken).toMatchObject({ kind: "taken", made: "attached", told: "handover" });
    expect(await handovers()).toEqual([
      { state: "waiting", reasons: ["requested", "staff"], holder: first },
    ]);
    expect((await sent()).map((row) => [row.class, row.status])).toEqual([
      ["system-reply", "pending"],
      ["assistant-reply", "discarded"],
      ["system-reply", "pending"],
    ]);
  });

  test("with no active session the take is refused and nothing changes; so is one with no handover at all", async () => {
    await signedIn(first, 26 * HOUR);
    await arrives(0);
    expect(await take(first, 26 * HOUR)).toEqual({ kind: "no-active-session" });
    expect(await handovers()).toEqual([]);

    await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
    await arrives(0);
    await triggers("requested", MINUTE);
    expect(await take(first, 26 * HOUR)).toEqual({ kind: "no-active-session" });
    expect(await handovers()).toEqual([
      { state: "detached", reasons: ["requested"], holder: null },
    ]);
    expect(await audits()).toEqual([]);
  });

  test("one that had the reason staff alone: a take attaches it and tells nothing; a customer's trigger attaches it and tells once", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(25 * HOUR);
    expect(await handovers()).toEqual([{ state: "detached", reasons: ["staff"], holder: null }]);
    await signedIn(first, 25 * HOUR);
    expect(await take(first, 25 * HOUR + MINUTE)).toMatchObject({
      kind: "taken",
      made: "attached",
      told: null,
    });
    expect(await sent()).toEqual([]);

    await arrives(50 * HOUR + MINUTE);
    expect((await handovers())[0]?.state).toBe("detached");
    expect((await triggers("requested", 50 * HOUR + 2 * MINUTE)).told).toBe("handover");
    await arrives(50 * HOUR + 3 * MINUTE);
    expect(await joins(50 * HOUR + 4 * MINUTE)).toBe("handed-over");
    expect(await sent()).toEqual([{ body: TOLD, status: "pending", class: "system-reply" }]);
  });

  test("one over 14 days old is closed and a new one made, for the reason staff alone", async () => {
    await arrives(0);
    await triggers("requested", MINUTE);
    const later = 16 * 24 * HOUR;
    await signedIn(first, later);
    await arrives(later);
    const taken = await take(first, later + MINUTE);
    expect(taken).toMatchObject({ kind: "taken", made: "created", told: null });
    expect(await handovers()).toEqual([
      { state: "closed-unanswered", reasons: ["requested"], holder: null },
      { state: "waiting", reasons: ["staff"], holder: first },
    ]);
  });
});

describe("who may not (A1, A10)", () => {
  test("a removed user, and a user of another tenant, take nothing", async () => {
    await arrives(0);
    expect(await take(gone, MINUTE)).toEqual({ kind: "no-such-user" });
    expect(await take(stranger, MINUTE)).toEqual({ kind: "no-such-user" });
    expect(await handovers()).toEqual([]);
  });

  test("another tenant's conversation is not found, and one that does not exist", async () => {
    await arrives(0);
    await signedIn(stranger, 0, other);
    expect(await take(stranger, MINUTE, other)).toEqual({ kind: "not-found" });
    expect(
      await takeOver(app, tenant, { conversationId: TURN, userId: first, tell, now: at(MINUTE) }),
    ).toEqual({ kind: "not-found" });
    expect(await handovers()).toEqual([]);
  });
});

describe("a turn in flight (A1, A15)", () => {
  test("a takeover while the model is asked: the turn's reply is not stored, and its messages are dealt with", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(MINUTE);
    expect(await take(first, MINUTE + 1_000)).toMatchObject({ kind: "taken", made: "created" });
    const end = await finishTurn(
      app,
      tenant,
      await conversation(),
      turn,
      idsOf(turn),
      "a reply",
      at(MINUTE + 2_000),
      {
        turnId: TURN,
        language: "ar",
      },
    );
    expect(end).toBe("handed-over");
    expect(await sent()).toEqual([]);
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
  });

  test("a takeover between the step that looks for a handover and the rate limit: no notice of a pause is sent, and the batch is dealt with", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(MINUTE);
    await take(first, MINUTE + 1_000);
    const limited = await applyRateLimit(app, tenant, await conversation(), turn, idsOf(turn), {
      notice: () => "Too many messages.",
      batch: idsOf(turn),
      starts: true,
      now: at(MINUTE + 2_000),
    });
    expect(limited).toBe("handed-over");
    expect(await sent()).toEqual([]);
    expect(
      await one<number>(
        "SELECT count(*)::int AS value FROM messages WHERE direction = 'inbound' AND handled_at IS NULL",
      ),
    ).toBe(0);
    expect(await one<string | null>("SELECT lease_token AS value FROM conversations")).toBeNull();
  });

  test("a take at once with a customer's message, and at once with a turn's end, many times: no deadlock, one handover, the asker holds it", async () => {
    await signedIn(first, 0);
    for (let run = 0; run < 6; run += 1) {
      await administrator.query("TRUNCATE messages, conversations, contacts, jobs CASCADE");
      await arrives(0);
      const turn = await begin(MINUTE);
      const id = await conversation();
      const [, taken, end] = await Promise.all([
        arrives(MINUTE + 500),
        take(first, MINUTE + 1_000),
        finishTurn(app, tenant, id, turn, idsOf(turn), "a reply", at(MINUTE + 1_000), {
          turnId: TURN,
          language: "ar",
        }),
      ]);
      expect(taken).toMatchObject({ kind: "taken" });
      expect(["stored", "handed-over", "newer-message"]).toContain(end);
      expect(await handovers()).toEqual([{ state: "waiting", reasons: ["staff"], holder: first }]);
      // Whatever the order, no reply of the assistant is left to be sent.
      expect((await sent()).filter((row) => row.status === "pending")).toEqual([]);
    }
  });

  test("a takeover between the model's answer and its tool: the tool is not run and the conversation is given up", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(MINUTE);
    await take(first, MINUTE + 1_000);
    let ran = false;
    const result = await runTool(
      app,
      tenant,
      {
        conversationId: await conversation(),
        token: turn.token,
        sessionId: turn.sessionId,
        turnId: TURN,
        tool: "find_times",
        arguments: {},
      },
      async () => {
        ran = true;
        return { outcome: "done", result: {} };
      },
    );
    expect(result).toEqual({ kind: "lost-lease" });
    expect(ran).toBe(false);
    expect(await one<number>("SELECT count(*)::int AS value FROM tool_calls")).toBe(0);
    expect(await one<string | null>("SELECT lease_token AS value FROM conversations")).toBeNull();
  });

  test("the same when staff have answered the session", async () => {
    await signedIn(first, 0);
    await arrives(0);
    const turn = await begin(MINUTE);
    await take(first, MINUTE + 1_000);
    await administrator.query("UPDATE handovers SET state = 'in-progress', answered_at = $1", [
      at(MINUTE + 2_000),
    ]);
    let ran = false;
    const result = await runTool(
      app,
      tenant,
      {
        conversationId: await conversation(),
        token: turn.token,
        sessionId: turn.sessionId,
        turnId: TURN,
        tool: "find_times",
        arguments: {},
      },
      async () => {
        ran = true;
        return { outcome: "done", result: {} };
      },
    );
    expect(result).toEqual({ kind: "lost-lease" });
    expect(ran).toBe(false);
  });

  test("with no takeover the tool runs as before", async () => {
    await arrives(0);
    const turn = await begin(MINUTE);
    const result = await runTool(
      app,
      tenant,
      {
        conversationId: await conversation(),
        token: turn.token,
        sessionId: turn.sessionId,
        turnId: TURN,
        tool: "find_times",
        arguments: {},
      },
      async () => ({ outcome: "done", result: { ok: true } }),
    );
    expect(result).toEqual({ kind: "ran", outcome: "done", result: { ok: true } });
  });
});

describe("the 24 hours of silence (A13, 2)", () => {
  // In each case the customer writes within every 24 hours, so the session itself does not end.
  test("a held handover is not detached after them, while its holder is signed in", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(20 * HOUR);
    await signedIn(first, 25 * HOUR);
    await arrives(25 * HOUR);
    expect(await joins(25 * HOUR + MINUTE)).toBe("handed-over");
    expect(await handovers()).toEqual([{ state: "waiting", reasons: ["staff"], holder: first }]);
  });

  test("a hold whose holder's sessions ran out is ended at the customer's next message, and the 24 hours start then", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(20 * HOUR);
    await arrives(25 * HOUR);
    expect(await joins(25 * HOUR + MINUTE)).toBe("handed-over");
    expect(await handovers()).toEqual([{ state: "waiting", reasons: ["staff"], holder: null }]);
    expect((await audits()).at(-1)).toMatchObject({
      action: "handover.hold-ended",
      actor: null,
      details: { why: "sessions-ran-out", held_by: first },
    });
    // 23 hours after the hold ended: still the staff's.
    await arrives(44 * HOUR);
    await arrives(48 * HOUR);
    expect(await joins(48 * HOUR + MINUTE)).toBe("handed-over");
    // 24 hours and more after it: detached, and the assistant answers.
    await arrives(50 * HOUR);
    expect(await joins(50 * HOUR + MINUTE)).toBe("none");
    expect((await handovers())[0]?.state).toBe("detached");
  });

  test("an emergency after 24 hours of a hold is added to the handover and the hold stays (A8)", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await arrives(20 * HOUR);
    await signedIn(first, 25 * HOUR);
    await arrives(25 * HOUR, "help");
    const turn = await begin(25 * HOUR + MINUTE);
    const raised = await raiseEmergency(app, tenant, await conversation(), turn, idsOf(turn), {
      tapped: false,
      tell,
      now: at(25 * HOUR + MINUTE),
    });
    expect(raised).toMatchObject({ made: "added", told: "emergency" });
    expect(await handovers()).toEqual([
      { state: "waiting", reasons: ["staff", "emergency"], holder: first },
    ]);
  });

  test("a handover staff answered is not detached by them and costs no answer", async () => {
    await signedIn(first, 0);
    await arrives(0);
    await take(first, MINUTE);
    await administrator.query(
      "UPDATE handovers SET state = 'in-progress', answered_at = $1, held_by_user_id = NULL, held_at = NULL",
      [at(2 * MINUTE)],
    );
    await arrives(20 * HOUR);
    await joins(20 * HOUR + MINUTE);
    await arrives(30 * HOUR);
    expect(await joins(30 * HOUR + MINUTE)).toBe("handed-over");
    expect((await handovers())[0]?.state).toBe("in-progress");
  });
});
