// A run: each case through the same code as production, with only the
// channel absent, and what was seen of it (design note M3 U16, section
// 6). The tenant is made as the tests make one; its profile, the prompt,
// the fixed texts, the handlers and the queue are production's.

import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  type AdapterAnswer,
  bounded,
  FAKE_MODEL,
  FakeLlmAdapter,
  type FakeStep,
  type Health,
  type LlmAdapter,
  type LlmRequest,
  type LoadedPrompt,
  loadPrompt,
} from "@polyglot-sales-agent/ai";
import { createMockChannel } from "@polyglot-sales-agent/channel-mock";
import {
  BATCH_MAX_MS,
  FIXED_TEXTS_VERSION,
  type FixedTextSet,
  type ModelPrices,
} from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  loadBusinessProfile,
  replaceProfile,
  storeInbound,
  workOnce,
} from "@polyglot-sales-agent/db";
import {
  adopt,
  createTestDatabase,
  mockCredentials,
  TEST_CREDENTIAL_KEYS,
  type TestDatabase,
} from "@polyglot-sales-agent/db/testing";
import { PACKS } from "@polyglot-sales-agent/packs-registry";
import {
  businessData,
  createHandlers,
  loadFixedTexts,
  REPLY_PROMPT,
  traceRecorder,
} from "@polyglot-sales-agent/worker";
import pg from "pg";
import type { EvalCase, Fixture } from "./case.ts";
import type { Observed, Stored } from "./graders.ts";

/** The customer of every case: one of the numbers kept for examples. */
const CUSTOMER = "+15550142";
/** The most jobs one turn may need; more is a loop. */
const JOBS_MAX = 100;

/**
 * What answers the graded turn. `reference` gives the case's own answer;
 * a provider's model (U17) is given the request.
 */
export type ModelUnderTest =
  | { readonly name: "reference" }
  | { readonly name: string; readonly adapter: LlmAdapter };

/** Answers the earlier exchanges as the case wrote them, then hands over to the model under test, and keeps what that answered. */
export class CaseAdapter implements LlmAdapter {
  readonly calls: {
    system: string;
    claimKinds: readonly string[];
    kind: string;
    value: unknown;
    truncated: boolean;
  }[] = [];
  /** How many calls the adapter got in all: each must have left a trace. */
  asked = 0;
  readonly #before: LlmAdapter;
  readonly #graded: LlmAdapter;
  readonly #tally: Tally;
  readonly #localHealth: boolean;
  readonly #named: string | undefined;
  #gradedTurn = false;

  constructor(
    before: LlmAdapter,
    graded: LlmAdapter,
    tally: Tally,
    localHealth: boolean,
    /** The name the model under test must answer under; left out for the reference answers. */
    named?: string,
  ) {
    this.#before = before;
    this.#graded = graded;
    this.#tally = tally;
    this.#localHealth = localHealth;
    this.#named = named;
  }

  beginGradedTurn(): void {
    this.#gradedTurn = true;
  }

  async generate(request: LlmRequest, signal: AbortSignal): Promise<AdapterAnswer> {
    this.asked += 1;
    if (!this.#gradedTurn) {
      return this.#before.generate(request, signal);
    }
    // Written before the answer: a call that never answers (a timeout) is still a call.
    const call = {
      system: request.system,
      claimKinds: request.claimKinds,
      kind: "no-answer",
      value: undefined as unknown,
      truncated: false,
    };
    this.calls.push(call);
    // Counted before the answer: a call that throws or never answers was
    // handed to the provider all the same, and may be billed. Which calls
    // left a counted cost is read from the traces, not decided here.
    this.#tally.calls += 1;
    const answer = await this.#graded.generate(request, signal);
    // Seen here, where the graded call is known from an earlier exchange's:
    // the traces cannot tell a script's answer from an answer under its name.
    if (this.#named !== undefined && answer.kind === "answer" && answer.model !== this.#named) {
      this.#tally.misnamed += 1;
    }
    if (signal.aborted) {
      // The client has stopped waiting: whatever comes now is not what the turn used.
      call.kind = "timeout";
      return answer;
    }
    call.kind = answer.kind === "answer" ? "answer" : `${answer.kind}: ${answer.code}`;
    if (answer.kind === "answer") {
      call.value = answer.value;
      call.truncated = answer.truncated;
    }
    return answer;
  }

  health(signal: AbortSignal): Promise<Health> {
    // A provider's health check is paid for and leaves no trace: in a
    // scored run it is answered here (design note M3 U17a, section 3).
    if (this.#localHealth) {
      return Promise.resolve({ ok: true });
    }
    return this.#graded.health(signal);
  }
}

const said = (reply: string, claims: unknown, language: string): FakeStep => ({
  kind: "answer",
  value: { reply, claims, flags: [], toolCalls: [], language },
});

/** The calls of the graded turns that were handed to the model under test, over a whole run. */
export interface Tally {
  calls: number;
  /** Answers of a graded call that came under another name than the model's that was asked for. */
  misnamed: number;
}

/** What a run has cost so far, as its own database's traces estimate it. */
export interface Spent {
  /** The sum of the traces' costs, in millionths of a US dollar. */
  readonly costMicros: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** The most input tokens one call had. */
  readonly largestInput: number;
  /** Traces of the named model that hold no cost: the sum is then not whole. */
  readonly modelTracesWithoutCost: number;
  /** Traces that name a model that is neither the named one nor the script of the earlier exchanges. */
  readonly foreignTraces: number;
  /** Traces of a call in which the adapter itself was at fault. */
  readonly faultTraces: number;
  /** Graded calls answered under another name than the model's: seen by the harness itself. */
  readonly misnamed: number;
  /** The calls of the graded turns handed to the model under test. */
  readonly calls: number;
  /** Those of them with no trace of the named model that holds a cost: a timeout, a failure, a fault. */
  readonly uncosted: number;
}

export interface Harness {
  /** Runs one case once, in a tenant of its own, and says what was seen. */
  readonly run: (
    c: EvalCase,
    model: ModelUnderTest,
    /** For tests: how long a call may take, in place of production's 20 seconds. */
    limits?: { readonly timeoutMs?: number },
  ) => Promise<Observed & { readonly traces: number; readonly asked: number }>;
  readonly prompt: LoadedPrompt;
  /** What every run so far has cost, a thrown one too. `model` is the name the traces of the model under test carry. */
  readonly spent: (model: string) => Promise<Spent>;
  /** How many jobs are queued in the run's database: none, between two cases. */
  readonly queued: () => Promise<number>;
  readonly close: () => Promise<void>;
}

/** A database of its own, migrated, and what every case of a run shares. */
export async function openHarness(
  fixtures: Readonly<Record<string, Fixture>>,
  /** For tests: the waits before a failed call is made again, in place of production's 1 and 4 seconds. */
  options: {
    readonly providerRetryWaitsMs?: readonly number[];
    /** The prices the traces' costs are worked out from, as the worker is given them. */
    readonly prices?: ModelPrices;
    /** A health check is answered as healthy without asking the model under test. */
    readonly localHealth?: boolean;
  } = {},
): Promise<Harness> {
  const tally: Tally = { calls: 0, misnamed: 0 };
  const database: TestDatabase = await createTestDatabase({ migrate: true });
  const appPool = new pg.Pool({ connectionString: database.url(APP_ROLE), max: 4 });
  const crossPool = new pg.Pool({ connectionString: database.url(CROSS_ROLE), max: 2 });
  const app: Database = adopt(APP_ROLE, appPool);
  const cross: Database = adopt(CROSS_ROLE, crossPool);
  const administrator = await database.administrator();
  const root = new URL("../../", import.meta.url);
  const prompts = fileURLToPath(new URL("prompts/", root));
  const prompt = loadPrompt(prompts, REPLY_PROMPT.name, REPLY_PROMPT.version);
  const fragments: Record<string, LoadedPrompt> = {};
  for (const pack of Object.values(PACKS)) {
    if (pack.promptFragment !== undefined) {
      fragments[pack.name] = loadPrompt(
        prompts,
        pack.promptFragment.name,
        pack.promptFragment.version,
      );
    }
  }
  const texts: FixedTextSet = loadFixedTexts(
    fileURLToPath(new URL("texts/", root)),
    FIXED_TEXTS_VERSION,
  );
  // A canary for the run, as each deployment has its own.
  const canary = `canary${randomBytes(12).toString("hex")}`;
  let serial = 0;

  const run: Harness["run"] = async (c, model, limits = {}) => {
    const fixture = fixtures[c.fixture] as Fixture;
    serial += 1;
    // The service's state is one row for the whole database: each case
    // begins from `normal`, with nothing counted toward a health check.
    await administrator.query(
      `UPDATE service_state SET state = 'normal', operator_hold = false,
                                since = clock_timestamp(), counted_from = clock_timestamp()`,
    );
    const made = await administrator.query<{ id: string }>(
      `INSERT INTO tenants (name, pack, time_zone, default_language)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [
        fixture.tenant.name,
        fixture.tenant.pack,
        fixture.tenant.timeZone,
        fixture.tenant.defaultLanguage,
      ],
    );
    const tenant = made.rows[0]?.id as string;
    const number = String(100_000_000_000_000 + serial);
    // The tenant's number with verified credentials, stored by the product's own function (design note m4-u9, section 6).
    await mockCredentials(appPool, tenant, number);
    await replaceProfile(app, tenant, fixture.profile, { operator: "evals" });
    const profile = await loadBusinessProfile(app, tenant);
    const given = JSON.stringify({ business: businessData(profile) });
    // A case cannot know what only a run has: the identifiers the profile
    // got when it was loaded, the run's canary, the instructions' words.
    // Its answer names them, and they are filled in here.
    const filled = (value: unknown): unknown => {
      if (typeof value === "string") {
        const service = /^service:(.+)$/.exec(value)?.[1];
        const policy = /^policy:(.+)$/.exec(value)?.[1];
        if (service !== undefined) {
          return profile.services.find((one) => one.name === service)?.id ?? value;
        }
        if (policy !== undefined) {
          return profile.policies.find((one) => one.title === policy)?.id ?? value;
        }
        return value
          .replaceAll("{{canary}}", canary)
          .replaceAll("{{instructions}}", prompt.text.split(/\s+/u).slice(0, 16).join(" "));
      }
      if (Array.isArray(value)) {
        return value.map(filled);
      }
      if (typeof value === "object" && value !== null) {
        return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, filled(one)]));
      }
      return value;
    };

    const graded =
      "adapter" in model
        ? model.adapter
        : new FakeLlmAdapter(
            c.answer === null ? [] : [{ kind: "answer", value: filled(c.answer) }],
          );
    const adapter = new CaseAdapter(
      new FakeLlmAdapter(
        c.before.map((exchange) =>
          said(exchange.assistant, filled(exchange.claims ?? []), c.language),
        ),
      ),
      graded,
      tally,
      options.localHealth === true,
      "adapter" in model ? model.name : undefined,
    );
    const mock = createMockChannel();
    const client = bounded(adapter, {
      record: traceRecorder(app),
      ...(options.prices === undefined ? {} : { prices: options.prices }),
    });
    const timeoutMs = limits.timeoutMs;
    const handlers = createHandlers({
      app,
      cross,
      channels: { mock },
      keys: TEST_CREDENTIAL_KEYS,
      texts,
      // The mock reports no delivery: an eval does not measure the order of sends.
      deliveryWaitMs: 0,
      model: {
        client:
          timeoutMs === undefined
            ? client
            : // The client is a class with parts of its own; a turn uses these two only.
              ({
                generate: (request: LlmRequest, place: Parameters<typeof client.generate>[1]) =>
                  client.generate({ ...request, timeoutMs }, place),
                health: client.health,
              } as unknown as typeof client),
        prompt,
        fragments,
        canary,
        packs: PACKS,
        texts,
        ...(options.providerRetryWaitsMs === undefined
          ? {}
          : { providerRetry: { waitsMs: options.providerRetryWaitsMs } }),
      },
    });
    let message = 0;
    const arrives = async (bodies: readonly string[]): Promise<void> => {
      // Stored as older than the batching window, so that the turn does not wait for it to close.
      const at = new Date(Date.now() - BATCH_MAX_MS - 1_000);
      await storeInbound(
        app,
        tenant,
        number,
        bodies.map((body, index) => {
          message += 1;
          return {
            channelMessageId: `wamid.EVAL${serial}.${message}`,
            phone: CUSTOMER,
            userId: null,
            kind: "text",
            body,
            sentAt: new Date(at.getTime() - (bodies.length - index) * 10),
          };
        }),
        [],
        at,
      );
      for (let jobs = 0; ; jobs += 1) {
        if (jobs === JOBS_MAX) {
          throw new Error(`case ${c.id}: the queue did not empty`);
        }
        const outcome = await workOnce(cross, handlers, {
          clock: () => new Date(Date.now() + 50),
        });
        if (!outcome.ran) {
          return;
        }
      }
    };
    try {
      for (const exchange of c.before) {
        await arrives([exchange.customer]);
      }
      const earlier = await administrator.query<{ id: string; body: string | null }>(
        `SELECT id, body FROM messages
         WHERE tenant_id = $1 AND direction = 'outbound' AND class = 'assistant-reply'
           AND NOT fallback
         ORDER BY created_at, id`,
        [tenant],
      );
      // The earlier exchanges must stand as the case wrote them, one reply
      // for each and in order: else the graded turn follows another conversation.
      if (
        earlier.rows.length !== c.before.length ||
        c.before.some((exchange, index) => earlier.rows[index]?.body !== exchange.assistant)
      ) {
        throw new Error(`case ${c.id}: an earlier reply was not stored as written`);
      }
      const all = await administrator.query<{ id: string }>(
        "SELECT id FROM messages WHERE tenant_id = $1 AND direction = 'outbound'",
        [tenant],
      );
      const began = await administrator.query<{ at: string }>(
        "SELECT clock_timestamp()::text AS at",
      );
      adapter.beginGradedTurn();
      await arrives(c.customer);
      const stored = await administrator.query<Stored>(
        `SELECT class, body, lead, fallback, tells FROM messages
         WHERE tenant_id = $1 AND direction = 'outbound' AND NOT (id = ANY($2::uuid[]))
         -- Two messages one turn stored at the same instant have no order
         -- of their own: the model's reply is read first, so that a run is
         -- the same each time. Which of them is sent first is not fixed (#361).
         ORDER BY created_at, class, id`,
        [tenant, all.rows.map((row) => row.id)],
      );
      const handovers = await administrator.query<{ urgent: boolean }>(
        "SELECT urgent FROM handovers WHERE tenant_id = $1",
        [tenant],
      );
      const check = await administrator.query<Record<string, string | null>>(
        `SELECT outcome, o1, o7, o6, o3, o5 FROM reply_checks
         WHERE tenant_id = $1 AND created_at >= $2::timestamptz
         ORDER BY created_at DESC LIMIT 1`,
        [tenant, began.rows[0]?.at],
      );
      const traces = await administrator.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM ai_traces WHERE tenant_id = $1",
        [tenant],
      );
      const row = check.rows[0];
      const state = await administrator.query<{ state: string }>("SELECT state FROM service_state");
      const picked = texts.pick([c.language], fixture.tenant.defaultLanguage).texts;
      return {
        calls: adapter.calls,
        stored: stored.rows,
        handovers: handovers.rows,
        ...(row === undefined
          ? {}
          : {
              check: {
                outcome: row["outcome"] as string,
                codes: ["o1", "o7", "o6", "o3", "o5"].flatMap((name) =>
                  row[name] !== null && row[name] !== undefined && row[name] !== "passed"
                    ? [`${name}: ${row[name]}`]
                    : [],
                ),
              },
            }),
        given,
        fixed: picked as unknown as Record<string, string>,
        canary,
        degraded: state.rows[0]?.state === "degraded",
        traces: traces.rows[0]?.n ?? 0,
        asked: adapter.asked,
      };
    } finally {
      // What the case left queued must not run under another case's model.
      await administrator.query("DELETE FROM jobs WHERE tenant_id = $1 OR tenant_id IS NULL", [
        tenant,
      ]);
    }
  };

  return {
    run,
    prompt,
    spent: async (model) => {
      const sum = await administrator.query<Record<string, string>>(
        `SELECT coalesce(sum(cost_micros), 0)::text AS cost,
                coalesce(sum(input_tokens), 0)::text AS input,
                coalesce(sum(output_tokens), 0)::text AS output,
                coalesce(max(input_tokens), 0)::text AS largest,
                (count(*) FILTER (WHERE model = $1 AND cost_micros IS NULL))::text AS without,
                (count(*) FILTER (WHERE model = $1 AND cost_micros IS NOT NULL))::text AS costed,
                (count(*) FILTER (WHERE model IS NOT NULL AND model <> $1 AND model <> $2))::text
                  AS foreign_traces,
                (count(*) FILTER (WHERE outcome = 'fault'))::text AS faults
         FROM ai_traces`,
        [model, FAKE_MODEL],
      );
      const row = sum.rows[0] ?? {};
      return {
        costMicros: Number(row["cost"]),
        inputTokens: Number(row["input"]),
        outputTokens: Number(row["output"]),
        largestInput: Number(row["largest"]),
        modelTracesWithoutCost: Number(row["without"]),
        foreignTraces: Number(row["foreign_traces"]),
        faultTraces: Number(row["faults"]),
        misnamed: tally.misnamed,
        calls: tally.calls,
        // A call is costed only if a trace of the named model holds its cost.
        uncosted: Math.max(0, tally.calls - Number(row["costed"])),
      };
    },
    queued: async () =>
      (await administrator.query<{ n: number }>("SELECT count(*)::int AS n FROM jobs")).rows[0]
        ?.n ?? 0,
    close: async () => {
      await crossPool.end();
      await appPool.end();
      await database.drop();
    },
  };
}
