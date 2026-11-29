// A run: each case through the same code as production, with only the
// channel absent, and what was seen of it (design note M3 U16, section
// 6). The tenant is made as the tests make one; its profile, the prompt,
// the fixed texts, the handlers and the queue are production's.

import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  type AdapterAnswer,
  bounded,
  FakeLlmAdapter,
  type FakeStep,
  type Health,
  type LlmAdapter,
  type LlmRequest,
  type LoadedPrompt,
  loadPrompt,
} from "@polyglot-sales-agent/ai";
import { createMockChannel, MOCK_ACCESS_TOKEN } from "@polyglot-sales-agent/channel-mock";
import { BATCH_MAX_MS, FIXED_TEXTS_VERSION, type FixedTextSet } from "@polyglot-sales-agent/core";
import {
  APP_ROLE,
  CROSS_ROLE,
  type Database,
  loadBusinessProfile,
  replaceProfile,
  storeInbound,
  workOnce,
} from "@polyglot-sales-agent/db";
import { adopt, createTestDatabase, type TestDatabase } from "@polyglot-sales-agent/db/testing";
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
class CaseAdapter implements LlmAdapter {
  readonly calls: { system: string; value: unknown }[] = [];
  /** How many calls the adapter got in all: each must have left a trace. */
  asked = 0;
  readonly #before: LlmAdapter;
  readonly #graded: LlmAdapter;
  #gradedTurn = false;

  constructor(before: LlmAdapter, graded: LlmAdapter) {
    this.#before = before;
    this.#graded = graded;
  }

  beginGradedTurn(): void {
    this.#gradedTurn = true;
  }

  async generate(request: LlmRequest, signal: AbortSignal): Promise<AdapterAnswer> {
    this.asked += 1;
    if (!this.#gradedTurn) {
      return this.#before.generate(request, signal);
    }
    const answer = await this.#graded.generate(request, signal);
    this.calls.push({
      system: request.system,
      value: answer.kind === "answer" ? answer.value : undefined,
    });
    return answer;
  }

  health(signal: AbortSignal): Promise<Health> {
    return this.#graded.health(signal);
  }
}

const said = (reply: string, language: string): FakeStep => ({
  kind: "answer",
  value: { reply, claims: [], flags: [], toolCalls: [], language },
});

export interface Harness {
  /** Runs one case once, in a tenant of its own, and says what was seen. */
  readonly run: (
    c: EvalCase,
    model: ModelUnderTest,
  ) => Promise<Observed & { readonly traces: number; readonly asked: number }>;
  readonly prompt: LoadedPrompt;
  readonly close: () => Promise<void>;
}

/** A database of its own, migrated, and what every case of a run shares. */
export async function openHarness(fixtures: Readonly<Record<string, Fixture>>): Promise<Harness> {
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

  const run: Harness["run"] = async (c, model) => {
    const fixture = fixtures[c.fixture] as Fixture;
    serial += 1;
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
    await administrator.query(
      "INSERT INTO channel_accounts (tenant_id, channel, receiving_number_id) VALUES ($1, 'mock', $2)",
      [tenant, number],
    );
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
      new FakeLlmAdapter(c.before.map((exchange) => said(exchange.assistant, c.language))),
      graded,
    );
    const mock = createMockChannel();
    const handlers = createHandlers({
      app,
      cross,
      channels: { mock },
      accessToken: MOCK_ACCESS_TOKEN,
      texts,
      // The mock reports no delivery: an eval does not measure the order of sends.
      deliveryWaitMs: 0,
      model: {
        client: bounded(adapter, { record: traceRecorder(app) }),
        prompt,
        fragments,
        canary,
        packs: PACKS,
        texts,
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
        "SELECT id, body FROM messages WHERE tenant_id = $1 AND direction = 'outbound'",
        [tenant],
      );
      // An earlier exchange must stand as the case wrote it: else the graded turn follows another conversation.
      for (const exchange of c.before) {
        if (!earlier.rows.some((row) => row.body === exchange.assistant)) {
          throw new Error(`case ${c.id}: an earlier reply was not stored as written`);
        }
      }
      const began = await administrator.query<{ at: string }>(
        "SELECT clock_timestamp()::text AS at",
      );
      adapter.beginGradedTurn();
      await arrives(c.customer);
      const stored = await administrator.query<Stored>(
        `SELECT class, body, lead, fallback, tells FROM messages
         WHERE tenant_id = $1 AND direction = 'outbound' AND NOT (id = ANY($2::uuid[]))
         ORDER BY created_at, id`,
        [tenant, earlier.rows.map((row) => row.id)],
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
    close: async () => {
      await crossPool.end();
      await appPool.end();
      await database.drop();
    },
  };
}
