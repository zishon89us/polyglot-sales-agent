// The scripted stand-in (M3 unit U18): what a script's file may hold, and
// what the stand-in answers from it.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { readOutput } from "./output.ts";
import {
  readStandInScript,
  STAND_IN_SCRIPT,
  type StandInRule,
  standInAnswer,
  standInScript,
} from "./standin.ts";
import type { LlmRequest } from "./types.ts";

const business = {
  business: {
    name: "A Salon",
    services: [
      { id: "11111111-1111-4111-8111-111111111111", name: "Haircut", price: "120 SAR" },
      { id: "22222222-2222-4222-8222-222222222222", name: "Manicure", price: "90 SAR" },
    ],
    policies: [{ id: "33333333-3333-4333-8333-333333333333", title: "Payment", body: "Cash." }],
  },
};
const request = (...customer: string[]): LlmRequest =>
  ({
    system: "s",
    messages: [
      { role: "data", text: "not JSON at all" },
      // As a turn gives it: between the two lines of a mark.
      {
        role: "data",
        text: `[[data:${"0123456789abcdef".repeat(2)}]]\n${JSON.stringify(business)}\n[[end:${"0123456789abcdef".repeat(2)}]]`,
      },
      { role: "customer", text: "an earlier message about a haircut" },
      { role: "assistant", text: "an earlier reply" },
      ...customer.map((text) => ({ role: "customer" as const, text })),
    ],
  }) as unknown as LlmRequest;

const RULES: StandInRule[] = [
  {
    when: "how much is a haircut",
    reply: "A haircut is 120 SAR.",
    claims: [{ kind: "price", item: "service:Haircut", value: "120 SAR" }],
    flags: [],
    language: "en",
  },
  {
    when: "payment",
    reply: "Cash.",
    claims: [
      { kind: "policy", item: "policy:Payment", value: "Cash" },
      { kind: "price", item: "service:Nothing By This Name", value: "1 SAR" },
      { kind: "hours", item: "1", value: "10:00" },
    ],
    flags: ["asks-for-person"],
    language: "en",
  },
];

describe("what the scripted stand-in answers", () => {
  test("the first rule whose text the customer's latest messages hold, whatever its case, with each named item looked up in the request's own data", () => {
    expect(standInAnswer(RULES, request("HOW MUCH is a Haircut?"))).toEqual({
      reply: "A haircut is 120 SAR.",
      claims: [{ kind: "price", item: "11111111-1111-4111-8111-111111111111", value: "120 SAR" }],
      flags: [],
      toolCalls: [],
      language: "en",
    });
    // Two messages of one batch are read together; a name the data does not hold, and an item that names nothing, stay as written.
    expect(standInAnswer(RULES, request("hello", "what about payment"))).toEqual({
      reply: "Cash.",
      claims: [
        { kind: "policy", item: "33333333-3333-4333-8333-333333333333", value: "Cash" },
        { kind: "price", item: "service:Nothing By This Name", value: "1 SAR" },
        { kind: "hours", item: "1", value: "10:00" },
      ],
      flags: ["asks-for-person"],
      toolCalls: [],
      language: "en",
    });
  });

  test("a question a rule knows that was asked before the assistant's last reply is not the latest: it is not answered again", () => {
    const later = {
      system: "s",
      messages: [
        { role: "data", text: JSON.stringify(business) },
        { role: "customer", text: "how much is a haircut" },
        { role: "assistant", text: "A haircut is 120 SAR." },
        { role: "customer", text: "thanks" },
      ],
    } as unknown as LlmRequest;
    expect(standInAnswer(RULES, later)).toMatchObject({ reply: "Echo: thanks", claims: [] });
  });

  test("the business's data is read unmarked too", () => {
    const plain = {
      system: "s",
      messages: [
        { role: "data", text: JSON.stringify(business) },
        { role: "customer", text: "how much is a haircut" },
      ],
    } as unknown as LlmRequest;
    expect(standInAnswer(RULES, plain)).toMatchObject({
      claims: [{ item: "11111111-1111-4111-8111-111111111111" }],
    });
  });

  test("a message no rule fits is echoed, and an earlier message of the session fits no rule now", () => {
    // "haircut" was said before the assistant's last reply: it is not the latest.
    expect(standInAnswer(RULES, request("and a facial?"))).toEqual({
      reply: "Echo: and a facial?",
      claims: [],
      flags: [],
      toolCalls: [],
      language: "und",
    });
  });

  test("the adapter answers in the structure the client reads, under its own name, counting nothing", async () => {
    const answer = await standInScript(RULES).generate(
      request("how much is a haircut"),
      new AbortController().signal,
    );
    expect(answer).toMatchObject({
      kind: "answer",
      truncated: false,
      usage: { inputTokens: 0, outputTokens: 0 },
      model: STAND_IN_SCRIPT,
    });
    expect(
      answer.kind === "answer" && readOutput(answer.value, { claimKinds: ["price"], tools: [] }).ok,
    ).toBe(true);
    expect(await standInScript(RULES).health(new AbortController().signal)).toEqual({ ok: true });
  });
});

describe("a script's file", () => {
  const problem = (value: unknown) => {
    const read = readStandInScript(typeof value === "string" ? value : JSON.stringify(value));
    return read.ok ? "read" : read.problem;
  };
  const rule = { when: "x", reply: "y" };

  test("a rule may leave out its claims, flags and language", () => {
    expect(readStandInScript(JSON.stringify([rule]))).toEqual({
      ok: true,
      rules: [{ when: "x", reply: "y", claims: [], flags: [], language: "und" }],
    });
  });

  test("anything else is refused, by the rule's place and never with the file's words", () => {
    expect(problem("{")).toBe("is not JSON");
    expect(problem({})).toBe("is not a list of 1 to 50 rules");
    expect(problem([])).toBe("is not a list of 1 to 50 rules");
    expect(problem(Array.from({ length: 51 }, () => rule))).toBe("is not a list of 1 to 50 rules");
    expect(problem([rule, "SECRET"])).toBe("rule 2: is not an object");
    expect(problem([{ ...rule, SECRET: 1 }])).toBe("rule 1: has a field that is not known");
    expect(problem([{ reply: "y" }])).toBe("rule 1: when is not a text of 1 to 200 characters");
    expect(problem([{ ...rule, when: "  " }])).toBe(
      "rule 1: when is not a text of 1 to 200 characters",
    );
    expect(problem([{ ...rule, when: "x".repeat(201) }])).toBe(
      "rule 1: when is not a text of 1 to 200 characters",
    );
    expect(problem([{ when: "x" }])).toBe("rule 1: reply is not a text");
    expect(problem([{ ...rule, claims: [{ kind: "price", item: "a" }] }])).toBe(
      "rule 1: claims is not a list of kind, item and value, each a text",
    );
    expect(problem([{ ...rule, claims: [{ kind: "price", item: "a", value: 1 }] }])).toBe(
      "rule 1: claims is not a list of kind, item and value, each a text",
    );
    expect(problem([{ ...rule, flags: "emergency" }])).toBe("rule 1: flags is not a list of texts");
    expect(problem([{ ...rule, language: 1 }])).toBe("rule 1: language is not a text");
  });

  test("the script the demo stack and the end-to-end test use is one that reads", () => {
    const file = fileURLToPath(new URL("../../../tools/demo-model-script.json", import.meta.url));
    const read = readStandInScript(readFileSync(file, "utf8"));
    expect(read.ok && read.rules.map((one) => one.when)).toEqual([
      "how much is a haircut",
      "how much is a manicure",
      "are you a robot",
    ]);
  });
});
