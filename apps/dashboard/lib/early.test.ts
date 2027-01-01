// What a signed-in page asks as soon as its document is read (design
// note m4-u18d): the script's exact text, what it does when a browser
// runs it, and which answer the app may take, and when.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  dropEarly,
  EARLY,
  EARLY_MAX_AGE_MS,
  EARLY_PROPERTY,
  type EarlyPage,
  earlyScript,
  newDocumentForTests,
  nonceOf,
  settledEarly,
  takeEarly,
} from "./early.ts";
import { memory } from "./memory.ts";

const window = globalThis as unknown as Record<string, unknown>;
beforeEach(() => newDocumentForTests());
afterEach(() => {
  newDocumentForTests();
  vi.useRealTimers();
});

const PAGES = Object.keys(EARLY) as EarlyPage[];
const SESSION = "/api/v1/session";
const TENANT = "/api/v1/tenant";
const CHANNEL = "/api/v1/tenant/channel";
const USERS = "/api/v1/users";

/** What the script leaves on the window, as a test arranges it. */
function hold(
  answers: Record<string, unknown>,
  at: number = performance.now(),
): { readonly stopped: string[] } {
  const stopped: string[] = [];
  window[EARLY_PROPERTY] = {
    at,
    asked: { ...answers },
    stops: Object.fromEntries(Object.keys(answers).map((path) => [path, () => stopped.push(path)])),
  };
  return { stopped };
}
const answer = (status = 200) => Promise.resolve(new Response("{}", { status }));
const kind = async (path: string, now?: number) => (await takeEarly(path, now)).kind;

describe("the script (Q1, Q3, Q4, Q7, Q8)", () => {
  const code = (addresses: string) =>
    `(function(w,p){var e={at:w.performance.now(),asked:{},stops:{}};function ask(a){var c=new w.AbortController();e.stops[a]=function(){c.abort();};e.asked[a]=w.fetch(a,{headers:{accept:"application/json"},cache:"no-store",signal:c.signal}).catch(function(){return null;});}for(var i=0;i!==p.length;i+=1){ask(p[i]);}w.__psaEarly=e;w.setTimeout(function(){if(w.__psaEarly===e){w.Object.keys(e.stops).forEach(function(a){e.stops[a]();});delete w.__psaEarly;}},10000);})(window,${addresses});`;

  test("its text is a constant for each page: fixed code and the page's addresses, and nothing else", () => {
    expect(earlyScript("home")).toBe(code('["/api/v1/session"]'));
    expect(earlyScript("setup")).toBe(
      code('["/api/v1/session","/api/v1/tenant","/api/v1/tenant/channel"]'),
    );
    expect(earlyScript("users")).toBe(code('["/api/v1/session","/api/v1/users"]'));
    expect(PAGES).toEqual(["home", "setup", "users"]);
    expect(EARLY_MAX_AGE_MS).toBe(10_000);
  });

  test.each(PAGES)(
    "%s: nothing in it could end a script element, open markup or start a comment, whatever writes it into a document",
    (page) => {
      expect(earlyScript(page)).not.toMatch(/[<>&']|\/\/|\/\*/);
    },
  );

  test("every address asked early is one the app asks by GET, written out in the calls' file, and every page asks who is signed in first", () => {
    const calls = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
    for (const page of PAGES) {
      expect(EARLY[page][0]).toBe(SESSION);
      for (const address of EARLY[page]) {
        expect(calls).toContain(`call("GET", "${address}")`);
      }
    }
  });

  /** A page as the script sees one, with a clock and timers a test moves. */
  function browser(fails: readonly string[] = []) {
    const asked: { address: string; init: { signal: AbortSignal } & Record<string, unknown> }[] =
      [];
    const timers: { run: () => void; after: number }[] = [];
    const answers = new Map<string, Response>();
    const page: Record<string, unknown> = {
      performance: { now: () => 1234.5 },
      AbortController,
      Object,
      fetch: (address: string, init: { signal: AbortSignal }) => {
        asked.push({ address, init });
        if (fails.includes(address)) {
          return Promise.reject(new Error("cut"));
        }
        const response = new Response("{}");
        answers.set(address, response);
        return Promise.resolve(response);
      },
      setTimeout: (run: () => void, after: number) => timers.push({ run, after }),
    };
    return { page, asked, timers, answers };
  }
  type Left = {
    at: number;
    asked: Record<string, Promise<unknown>>;
    stops: Record<string, () => void>;
  };

  test("run as a browser runs it: one GET for each address, as the app would ask and each with a signal of its own; one property holding the time, the answers on their way and the means to end each", async () => {
    const { page, asked, timers, answers } = browser([CHANNEL]);
    runInNewContext(earlyScript("setup"), { window: page });
    expect(asked.map((one) => one.address)).toEqual([...EARLY.setup]);
    for (const { init } of asked) {
      const { signal, ...rest } = init;
      expect(rest).toEqual({ headers: { accept: "application/json" }, cache: "no-store" });
      expect(signal.aborted).toBe(false);
    }
    expect(new Set(asked.map((one) => one.init.signal)).size).toBe(3);
    expect(Object.keys(page).sort()).toEqual(
      ["AbortController", "Object", "__psaEarly", "fetch", "performance", "setTimeout"].sort(),
    );
    const left = page["__psaEarly"] as Left;
    expect(left.at).toBe(1234.5);
    expect(Object.keys(left.asked)).toEqual([...EARLY.setup]);
    expect(Object.keys(left.stops)).toEqual([...EARLY.setup]);
    expect(await left.asked[SESSION]).toBe(answers.get(SESSION));
    expect(await left.asked[TENANT]).toBe(answers.get(TENANT));
    // Q8: a request that failed is caught, and marked.
    expect(await left.asked[CHANNEL]).toBeNull();
    // The means to end one ends that one and no other.
    left.stops[TENANT]?.();
    expect(asked.map((one) => one.init.signal.aborted)).toEqual([false, true, false]);
    expect(timers.map((timer) => timer.after)).toEqual([10_000]);
  });

  test("Q7: after ten seconds the script ends every request it still holds the means for, and removes the property; not if the property is no longer its own", () => {
    const first = browser();
    runInNewContext(earlyScript("users"), { window: first.page });
    // The app took the session: its means are gone from the property, as `takeEarly` leaves it.
    delete (first.page["__psaEarly"] as Left).stops[SESSION];
    first.timers[0]?.run();
    expect("__psaEarly" in first.page).toBe(false);
    expect(first.asked.map((one) => one.init.signal.aborted)).toEqual([false, true]);

    const second = browser();
    runInNewContext(earlyScript("home"), { window: second.page });
    const other = { at: 0, asked: {}, stops: {} };
    second.page["__psaEarly"] = other;
    second.timers[0]?.run();
    expect(second.page["__psaEarly"]).toBe(other);
    expect(second.asked[0]?.init.signal.aborted).toBe(false);
  });
});

describe("the nonce (Q2)", () => {
  test("is read from the policy as the dashboard's server writes it, and from nothing else", () => {
    const nonce = "abcDEF0123456789+/abcd==";
    expect(nonceOf(`default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`)).toBe(
      nonce,
    );
    expect(nonceOf(null)).toBeUndefined();
    expect(nonceOf("")).toBeUndefined();
    expect(nonceOf("script-src 'self'")).toBeUndefined();
    // Never a character that could leave the attribute it is written into.
    expect(nonceOf(`script-src 'nonce-a"b'`)).toBeUndefined();
    expect(nonceOf("script-src 'nonce-a b'")).toBeUndefined();
    expect(nonceOf("script-src 'nonce-'")).toBeUndefined();
  });
});

describe("which answer may be taken, and when (Q6, Q10)", () => {
  test("(1) once per address per document: the first question takes it; the address is then asked for good, even if the script asks again", async () => {
    const response = new Response("{}");
    hold({ [SESSION]: Promise.resolve(response) });
    expect(await takeEarly(SESSION)).toEqual({ kind: "answer", response });
    expect(await kind(SESSION)).toBe("none");
    // Q9: a script that ran again holds a new answer; the address was asked, so it is not taken, and is ended.
    const { stopped } = hold({ [SESSION]: answer() });
    expect(await kind(SESSION)).toBe("none");
    expect(stopped).toEqual([SESSION]);
    expect(window[EARLY_PROPERTY]).toBeUndefined();
  });

  test("(1) an address is marked as asked when nothing was held for it, too", async () => {
    expect(await kind(TENANT)).toBe("none");
    hold({ [SESSION]: answer(), [TENANT]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    settledEarly(SESSION, 200);
    expect(await kind(TENANT)).toBe("none");
  });

  test("(1) the entry is gone in the same step it is looked up: two questions at once cannot take one answer", async () => {
    hold({ [SESSION]: answer(), [TENANT]: answer() });
    const first = takeEarly(SESSION);
    // Before anything is waited for: the entry is no longer on the window, and the other is.
    expect(
      Object.keys((window[EARLY_PROPERTY] as { asked: Record<string, unknown> }).asked),
    ).toEqual([TENANT]);
    const both = [first, takeEarly(SESSION)];
    expect((await Promise.all(both)).map((one) => one.kind)).toEqual(["answer", "none"]);
  });

  test("(2) the session first: nothing else is taken until the script's own session answer was taken and was a 200", async () => {
    const before = hold({ [SESSION]: answer(), [TENANT]: answer(), [CHANNEL]: answer() });
    // Asked before the session: not taken, ended, and asked for good.
    expect(await kind(TENANT)).toBe("none");
    expect(before.stopped).toEqual([TENANT]);
    expect(await kind(SESSION)).toBe("answer");
    // Taken, and not yet known to be a 200.
    expect(await kind(CHANNEL)).toBe("none");

    newDocumentForTests();
    hold({ [SESSION]: answer(), [TENANT]: answer(), [CHANNEL]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    settledEarly(SESSION, 200);
    expect(await kind(TENANT)).toBe("answer");
    expect(await kind(CHANNEL)).toBe("answer");
  });

  test.each([401, 403, 429, 503, 0])(
    "(2) a taken session that came to %i opens nothing, and what was asked beside it is ended and thrown away",
    async (status) => {
      const { stopped } = hold({
        [SESSION]: answer(status === 0 ? 200 : status),
        [TENANT]: answer(),
        [CHANNEL]: answer(),
      });
      expect(await kind(SESSION)).toBe("answer");
      settledEarly(SESSION, status);
      expect(stopped.sort()).toEqual([CHANNEL, TENANT].sort());
      expect(window[EARLY_PROPERTY]).toBeUndefined();
      expect(await kind(TENANT)).toBe("none");
    },
  );

  test("(3) a session that has to be asked by a request throws away everything held: none held for it, too old, or not an answer", async () => {
    let held = hold({ [TENANT]: answer(), [CHANNEL]: answer() });
    expect(await kind(SESSION)).toBe("none");
    expect(held.stopped.sort()).toEqual([CHANNEL, TENANT].sort());
    expect(window[EARLY_PROPERTY]).toBeUndefined();

    newDocumentForTests();
    held = hold({ [SESSION]: answer(), [TENANT]: answer() }, 1_000);
    expect(await kind(SESSION, 1_000 + EARLY_MAX_AGE_MS + 1)).toBe("none");
    expect(held.stopped.sort()).toEqual([SESSION, TENANT].sort());
    expect(window[EARLY_PROPERTY]).toBeUndefined();

    newDocumentForTests();
    held = hold({ [SESSION]: Promise.resolve({ status: 200 }), [USERS]: answer() });
    expect(await kind(SESSION)).toBe("none");
    expect(held.stopped).toEqual([USERS]);
    expect(window[EARLY_PROPERTY]).toBeUndefined();
  });

  test("(3) the path of 'Try again': a first session that failed, then one asked by a request for whoever holds the cookie now, takes nothing asked beside the first", async () => {
    hold({ [SESSION]: Promise.resolve(null), [TENANT]: answer(), [CHANNEL]: answer() });
    expect(await kind(SESSION)).toBe("failed");
    settledEarly(SESSION, 0);
    // The second question, by a request, answered 200 for somebody: the parts are then asked.
    expect(await kind(SESSION)).toBe("none");
    expect(await kind(TENANT)).toBe("none");
    expect(await kind(CHANNEL)).toBe("none");
  });

  test("Q7: not when the script ran longer ago than ten seconds, nor at a time ahead of the clock; at ten seconds exactly it is", async () => {
    hold({ [SESSION]: answer() }, 5_000);
    expect(await kind(SESSION, 5_000 + EARLY_MAX_AGE_MS)).toBe("answer");
    newDocumentForTests();
    hold({ [SESSION]: answer() }, 5_000);
    expect(await kind(SESSION, 4_999)).toBe("none");
  });

  test("Q8: the script's own mark of a request that failed is the first question failed, and is not asked again by this", async () => {
    hold({ [SESSION]: Promise.resolve(null) });
    expect(await kind(SESSION)).toBe("failed");
  });

  test("Q10: a promise that was rejected is not the script's mark (its own never reject): nothing to take, and for the session nothing kept", async () => {
    const { stopped } = hold({ [SESSION]: Promise.reject(new Error("cut")), [TENANT]: answer() });
    expect(await kind(SESSION)).toBe("none");
    expect(stopped).toEqual([TENANT]);
    expect(EARLY_PROPERTY in window).toBe(false);
  });

  test("Q10: a property that throws when it is read or changed costs the page nothing: nothing is taken, and the address is asked for good", async () => {
    const frozen = Object.freeze({
      at: performance.now(),
      asked: Object.freeze({ [SESSION]: answer() }),
      stops: Object.freeze({}),
    });
    window[EARLY_PROPERTY] = frozen;
    expect(await kind(SESSION)).toBe("none");
    delete window[EARLY_PROPERTY];
    hold({ [SESSION]: answer() });
    expect(await kind(SESSION)).toBe("none");
    newDocumentForTests();
    Object.defineProperty(window, EARLY_PROPERTY, {
      configurable: true,
      get: () => {
        throw new Error("not ours");
      },
    });
    expect(await kind(TENANT)).toBe("none");
    // And throwing away, which signing out runs, is not stopped by it either.
    expect(() => memory.forget()).not.toThrow();
    expect(EARLY_PROPERTY in window).toBe(false);
  });

  test("Q10: an answer whose body somebody has read is no answer", async () => {
    const read = new Response("{}");
    await read.text();
    hold({ [SESSION]: Promise.resolve(read) });
    expect(await kind(SESSION)).toBe("none");
  });

  test.each([
    ["nothing", undefined],
    ["null", null],
    ["text", "x"],
    ["an element that bears the name", { id: "__psaEarly" }],
    ["no answers", { at: 0 }],
    ["answers that are not an object", { at: 0, asked: "x" }],
    ["no time", { asked: { [SESSION]: Promise.resolve(new Response("{}")) } }],
    ["a time that is text", { at: "0", asked: { [SESSION]: Promise.resolve(new Response("{}")) } }],
    ["an answer that is not on its way", { at: 0, asked: { [SESSION]: new Response("{}") } }],
    [
      "an address only inherited",
      { at: 0, asked: Object.create({ [SESSION]: Promise.resolve(new Response("{}")) }) },
    ],
    [
      "means to end that throw",
      {
        at: "x",
        asked: { [SESSION]: Promise.resolve(new Response("{}")) },
        stops: {
          [SESSION]: () => {
            throw new Error("not ours");
          },
        },
      },
    ],
  ])(
    "Q10: the property being %s gives the app nothing, and breaks nothing",
    async (_name, value) => {
      window[EARLY_PROPERTY] = value;
      expect(await kind(SESSION, 1)).toBe("none");
    },
  );
});

describe("throwing away (Q7)", () => {
  test("ends every request still held and removes the property; an answer already taken is not ended", async () => {
    const { stopped } = hold({ [SESSION]: answer(), [USERS]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    dropEarly();
    expect(stopped).toEqual([USERS]);
    expect(EARLY_PROPERTY in window).toBe(false);
  });

  test("closes what a 200 had opened: an answer the script holds afterwards is not taken", async () => {
    hold({ [SESSION]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    settledEarly(SESSION, 200);
    const left = window[EARLY_PROPERTY];
    dropEarly();
    // The very object the 200 had opened, put back: it is closed all the same.
    window[EARLY_PROPERTY] = left;
    (left as { asked: Record<string, unknown> }).asked[TENANT] = answer();
    expect(await kind(TENANT)).toBe("none");
  });

  test("thrown away between the taking and the status: the 200 then opens nothing", async () => {
    hold({ [SESSION]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    const left = window[EARLY_PROPERTY];
    dropEarly();
    window[EARLY_PROPERTY] = left;
    (left as { asked: Record<string, unknown> }).asked[TENANT] = answer();
    settledEarly(SESSION, 200);
    expect(await kind(TENANT)).toBe("none");
  });

  test.each([undefined, "ended"] as const)(
    "whenever the pages forget who is signed in (%s)",
    (because) => {
      const { stopped } = hold({ [TENANT]: answer(), [CHANNEL]: answer() });
      memory.forget(because);
      expect(stopped.sort()).toEqual([CHANNEL, TENANT].sort());
      expect(EARLY_PROPERTY in window).toBe(false);
      memory.takeSignedOut();
    },
  );

  test("what a 200 opened is what that script left, and nothing a later script leaves", async () => {
    hold({ [SESSION]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    settledEarly(SESSION, 200);
    // Q9: a script that ran again. Its answers were not asked beside the session that was taken.
    const { stopped } = hold({ [TENANT]: answer() });
    expect(await kind(TENANT)).toBe("none");
    expect(stopped).toEqual([TENANT]);
  });

  test("a status reported for a session that was not taken from the script opens nothing", async () => {
    hold({ [TENANT]: answer() });
    settledEarly(SESSION, 200);
    expect(await kind(TENANT)).toBe("none");
  });

  test("a taken answer still unread when everything else is thrown away can still be read", async () => {
    const response = new Response(JSON.stringify({ code: "rate-limited" }), { status: 429 });
    hold({ [SESSION]: Promise.resolve(response), [TENANT]: answer() });
    const taken = await takeEarly(SESSION);
    dropEarly();
    expect(taken.kind === "answer" ? await taken.response.json() : undefined).toEqual({
      code: "rate-limited",
    });
  });

  test("an answer for another address than the session's never opens or closes anything", async () => {
    hold({ [SESSION]: answer(), [TENANT]: answer(), [CHANNEL]: answer() });
    expect(await kind(SESSION)).toBe("answer");
    settledEarly(SESSION, 200);
    expect(await kind(TENANT)).toBe("answer");
    settledEarly(TENANT, 503);
    expect(await kind(CHANNEL)).toBe("answer");
  });
});
