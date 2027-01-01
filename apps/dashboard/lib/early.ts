// What a signed-in page asks the API as soon as its document is read
// (design note m4-u18d). A small script in the document asks; the app's
// one asking function takes each answer, once, when its code has loaded.
// Nothing here is given a value from a request, the API or a person.
//
// This file's variables are assigned only from `call`, an event handler
// or an effect, never while a page is rendered (m4-u7, R6).

const SESSION = "/api/v1/session";

/**
 * Q3: what each page asks early. The script cannot know the person's
 * role: for an agent the list of users is refused by the API, and the
 * users page never takes that answer.
 */
export const EARLY = {
  home: [SESSION],
  setup: [SESSION, "/api/v1/tenant", "/api/v1/tenant/channel"],
  users: [SESSION, "/api/v1/users"],
} as const;
export type EarlyPage = keyof typeof EARLY;

/** Q5: the one property of the window. */
export const EARLY_PROPERTY = "__psaEarly";
/** Q7: how long what the script asked for may be held, and after which an answer is not taken. */
export const EARLY_MAX_AGE_MS = 10_000;

/**
 * Q1, Q4, Q7, Q8: the script's text for a page. A constant: fixed code
 * and the page's addresses, which are literals of this file. Each
 * request can be ended; a request that fails is caught and marked with
 * null; after ten seconds whatever is still held is ended and removed.
 */
export const earlyScript = (page: EarlyPage): string =>
  `(function(w,p){var e={at:w.performance.now(),asked:{},stops:{}};function ask(a){var c=new w.AbortController();e.stops[a]=function(){c.abort();};e.asked[a]=w.fetch(a,{headers:{accept:"application/json"},cache:"no-store",signal:c.signal}).catch(function(){return null;});}for(var i=0;i!==p.length;i+=1){ask(p[i]);}w.${EARLY_PROPERTY}=e;w.setTimeout(function(){if(w.${EARLY_PROPERTY}===e){w.Object.keys(e.stops).forEach(function(a){e.stops[a]();});delete w.${EARLY_PROPERTY};}},${EARLY_MAX_AGE_MS});})(window,${JSON.stringify(EARLY[page])});`;

/** Q2: the nonce of a content security policy, as the dashboard's server writes it. */
export const nonceOf = (policy: string | null): string | undefined =>
  policy === null ? undefined : (/'nonce-([A-Za-z0-9+/_=-]+)'/.exec(policy)?.[1] ?? undefined);

type Held = { [name: string]: unknown };
const page = (): Held => globalThis as unknown as Held;
const record = (value: unknown): Held | undefined =>
  typeof value === "object" && value !== null ? (value as Held) : undefined;

/** Q6 (1): every address `call` has been asked for by GET in this document. */
const asked = new Set<string>();
/**
 * Q6 (2): what the script left, once its own answer for the session was
 * taken and was a 200. Kept as that object itself: what another script
 * leaves later is not opened by it.
 */
let open: object | undefined;
/** What the session's answer was taken from, until its status is known. */
let taking: object | undefined;

/** Ends one request the script made, if it left the means to. */
function end(stops: Held | undefined, path: string): void {
  const stop = stops?.[path];
  if (stops !== undefined && Object.hasOwn(stops, path) && typeof stop === "function") {
    try {
      stop();
    } catch {
      // Whatever is there in place of the script's own means is not ours to trust.
    }
  }
}

/**
 * Q7: throws away whatever is still held, and ends the requests that
 * are still on their way. An answer already taken is not touched.
 */
export function dropEarly(): void {
  open = undefined;
  taking = undefined;
  try {
    const early = record(page()[EARLY_PROPERTY]);
    const stops = record(early?.["stops"]);
    for (const path of Object.keys(stops ?? {})) {
      end(stops, path);
    }
  } catch {
    // Signing out, among others, runs this: whatever is on the window must not stop it.
  }
  try {
    delete page()[EARLY_PROPERTY];
  } catch {
    // Not ours to remove; nothing is opened, so nothing of it can be taken.
  }
}

/** What the script's question for an address came to. */
export type Early =
  /** An answer nobody has read: use it, make no request. */
  | { readonly kind: "answer"; readonly response: Response }
  /** Q8: the script's request failed. The page's first question has failed; no request is made. */
  | { readonly kind: "failed" }
  /** Nothing to take: ask by a request. */
  | { readonly kind: "none" };

const NONE = { kind: "none" } as const;

/**
 * Q6, Q7, Q10: what the document's script holds for a GET of this
 * address, for the first time the app asks for it. The entry is removed
 * in this same step, before anything is waited for.
 */
export function takeEarly(path: string, now: number = performance.now()): Promise<Early> {
  const first = !asked.has(path);
  asked.add(path);
  try {
    return taken(path, first, now);
  } catch {
    // Whatever is on the window in place of what the script leaves must not cost the page its
    // question: nothing is taken, and the app asks by a request, as without this.
    return Promise.resolve(NONE);
  }
}

function taken(path: string, first: boolean, now: number): Promise<Early> {
  const early = record(page()[EARLY_PROPERTY]);
  const answers = record(early?.["asked"]);
  const stops = record(early?.["stops"]);
  const has = answers !== undefined && Object.hasOwn(answers, path);
  const entry = has ? answers[path] : undefined;
  if (has) {
    delete answers[path];
  }
  const at = early?.["at"];
  const usable =
    first &&
    // Q6 (2): nothing but the session unless the session's own answer was taken and was a 200.
    (path === SESSION || (open !== undefined && open === early)) &&
    typeof at === "number" &&
    now >= at &&
    now - at <= EARLY_MAX_AGE_MS &&
    entry instanceof Promise;
  if (!usable) {
    // Not to be used: its request, if it is still on its way, is ended.
    end(stops, path);
    if (stops !== undefined) {
      delete stops[path];
    }
    if (path === SESSION) {
      // Q6 (3): the session will be asked by a request, and nothing asked beside the old one is kept.
      dropEarly();
    }
    return Promise.resolve(NONE);
  }
  // Taken: it is the app's now, and is not ended with what is still held.
  if (stops !== undefined) {
    delete stops[path];
  }
  if (path === SESSION) {
    taking = early;
  }
  return (entry as Promise<unknown>).then(
    (response): Early => {
      if (response === null) {
        return { kind: "failed" };
      }
      if (response instanceof Response && !response.bodyUsed) {
        return { kind: "answer", response };
      }
      if (path === SESSION) {
        dropEarly();
      }
      return NONE;
    },
    (): Early => {
      // Q10: not the script's own mark (its requests never reject): nothing to take.
      if (path === SESSION) {
        dropEarly();
      }
      return NONE;
    },
  );
}

/**
 * Q6 (2), Q7: told the status of an answer that was taken, or that a
 * taken question had failed (status 0), once it has been read. A
 * session that is not a 200 opens nothing, and what was asked beside
 * it is thrown away.
 */
export function settledEarly(path: string, status: number): void {
  if (path !== SESSION) {
    return;
  }
  if (status === 200 && taking !== undefined && page()[EARLY_PROPERTY] === taking) {
    open = taking;
    taking = undefined;
  } else {
    dropEarly();
  }
}

/** For tests: as if a new document had been read. */
export function newDocumentForTests(): void {
  asked.clear();
  dropEarly();
}
