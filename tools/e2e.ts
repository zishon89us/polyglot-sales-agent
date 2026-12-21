// The end-to-end check of the walking skeleton (M2 exit criterion): send a
// message through the stand-in for WhatsApp as a customer, and wait for the
// product's echo to come back to that customer.
//
//   node tools/e2e.ts            against http://127.0.0.1:4010
//
// It talks only to the mock's own address. The product is whatever is
// running behind it: the processes of `docker compose up`, or the ones a
// test starts.
//
// Since M4 unit U6 it also asks the dashboard for its page and, through
// the dashboard, asks the API two things only the API can answer.

export interface RoundTripOptions {
  /** The mock's address. */
  readonly mockUrl: string;
  /** The receiving number's identifier, as connected to a tenant. */
  readonly numberId: string;
  /** The customer's number. From the range kept for fiction. */
  readonly from?: string;
  /** How long to wait for the stack to come up and for the echo, each. */
  readonly timeoutMs?: number;
}

export interface RoundTripText {
  /** The text to send, in place of one made up. */
  readonly text?: string;
  /** The reply to wait for, in place of the text's echo. */
  readonly reply?: string;
}

export interface RoundTrip {
  readonly sent: string;
  readonly received: string;
  readonly ms: number;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Sent {
  readonly phoneNumberId: string;
  readonly to: string | null;
  readonly body: string;
}

/**
 * Sends one message and returns when its echo has arrived. Throws, saying
 * which step did not happen, if the time runs out.
 */
export async function echoRoundTrip(options: RoundTripOptions & RoundTripText): Promise<RoundTrip> {
  const from = options.from ?? "+15550142";
  const timeoutMs = options.timeoutMs ?? 120_000;
  // Unlike any other message, so that an echo of an earlier run is not taken for this one's.
  // Letters only: the stand-in model echoes the text, and a reply with a
  // number in it that the business never stored is held back (M3 U9).
  const letters = Array.from({ length: 20 }, () =>
    String.fromCharCode(97 + Math.floor(Math.random() * 26)),
  ).join("");
  const text = options.text ?? `end to end ${letters}`;
  const wanted = options.reply ?? `Echo: ${text}`;
  const started = Date.now();

  /** The replies wanted that this customer has been sent so far, oldest first. */
  const wantedCopies = async (): Promise<Sent[]> => {
    const response = await fetch(`${options.mockUrl}/mock/sent`);
    const { sent } = (await response.json()) as { sent: Sent[] };
    return sent.filter(
      (message) =>
        // The first reply of a session begins with the disclosure, a blank line before the reply.
        (message.body === wanted || message.body.endsWith(`\n\n${wanted}`)) &&
        message.to === from &&
        message.phoneNumberId === options.numberId,
    );
  };
  // A reply that is the same each time (a scripted answer, a fixed text) may
  // be there from an earlier message: only one more than before is this one's.
  let before = 0;
  try {
    before = (await wantedCopies()).length;
  } catch {
    // The mock is not up yet: nothing has been sent.
  }

  // The webhook is delivered: the mock is up, the API is up and it stored the message.
  let delivered = false;
  let last = "the mock did not answer";
  while (!delivered && Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${options.mockUrl}/mock/inbound`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phoneNumberId: options.numberId, from, text }),
      });
      const answer = (await response.json()) as { webhookStatus?: number };
      delivered = response.ok && answer.webhookStatus === 200;
      last = `the mock answered ${response.status} and the webhook ${answer.webhookStatus ?? "nothing"}`;
    } catch {
      last = "the mock did not answer";
    }
    if (!delivered) {
      await sleep(500);
    }
  }
  if (!delivered) {
    throw new Error(`e2e: the message was not delivered to the webhook: ${last}`);
  }

  const delivery = Date.now();
  while (Date.now() - delivery < timeoutMs) {
    const now = await wantedCopies();
    const echo = now.at(-1);
    if (now.length > before && echo !== undefined) {
      // Exactly one more: a second copy would be a duplicate reply. Looked for again a moment
      // later, since a second copy would not arrive in the same instant as the first.
      await sleep(1_000);
      const copies = (await wantedCopies()).length - before;
      if (copies !== 1) {
        throw new Error(`e2e: the echo arrived ${copies} times`);
      }
      return { sent: text, received: echo.body, ms: Date.now() - started };
    }
    await sleep(200);
  }
  throw new Error("e2e: the webhook took the message, but no echo came back");
}

export interface DashboardCheck {
  /** How the page answered, and how the API answered through the dashboard. */
  readonly page: number;
  readonly session: number;
  readonly signIn: number;
}

/**
 * That the dashboard serves its page under its policy, and that a request
 * under /api/ reaches the API through it: nobody is signed in (401 from
 * the API's guard), and a sign-in with an address nobody has, sent with
 * the dashboard's own origin, is refused by the API as a wrong sign-in and
 * not as a forgery. The second shows that the API was told the origin the
 * browser uses.
 */
export async function dashboardCheck(
  dashboardUrl: string,
  timeoutMs = 30_000,
): Promise<DashboardCheck> {
  const fail = (what: string): never => {
    throw new Error(`e2e: the dashboard: ${what}`);
  };
  // A container that has started may not listen yet.
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const up = await fetch(`${dashboardUrl}/healthz`).then(
      (response) => response.ok,
      () => false,
    );
    if (up) {
      break;
    }
    if (Date.now() > deadline) {
      fail("nothing answered its health route");
    }
    await sleep(200);
  }
  const json = async (response: Response): Promise<{ code?: string }> =>
    response.json().then(
      (body) => body as { code?: string },
      () => ({}),
    );
  const page = await fetch(`${dashboardUrl}/`);
  const policy = page.headers.get("content-security-policy") ?? "";
  if (page.status !== 200 || !(await page.text()).includes("Polyglot Sales Agent")) {
    fail(`its page answered ${page.status}, or without its heading`);
  }
  if (!/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/.test(policy)) {
    fail("its page carries no content security policy with a nonce");
  }
  const session = await fetch(`${dashboardUrl}/api/v1/session`);
  const sessionBody = await json(session);
  if (session.status !== 401 || sessionBody.code !== "unauthenticated") {
    fail(`asked who is signed in, the API answered ${session.status} ${sessionBody.code}`);
  }
  const signIn = await fetch(`${dashboardUrl}/api/v1/auth/sign-in`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: dashboardUrl },
    body: JSON.stringify({ email: "nobody@example.com", password: "local-only wrong words" }),
  });
  const signInBody = await json(signIn);
  if (signIn.status !== 401 || signInBody.code !== "sign-in-failed") {
    fail(`a sign-in nobody has was answered ${signIn.status} ${signInBody.code}`);
  }
  return { page: page.status, session: session.status, signIn: signIn.status };
}

if (import.meta.main) {
  try {
    const result = await echoRoundTrip({
      mockUrl: process.env["PSA_E2E_MOCK_URL"] ?? "http://127.0.0.1:4010",
      numberId: process.env["PSA_DEV_NUMBER_ID"] ?? "100000000000002",
    });
    console.log(`e2e: sent a message and received its echo in ${result.ms} ms`);
    // The stack's model is the scripted stand-in (docker-compose.yml): a
    // question its script knows is answered from the demo tenant's own
    // data, with the price claimed and checked on the way out.
    const grounded = await echoRoundTrip({
      mockUrl: process.env["PSA_E2E_MOCK_URL"] ?? "http://127.0.0.1:4010",
      numberId: process.env["PSA_DEV_NUMBER_ID"] ?? "100000000000002",
      text: "How much is a haircut?",
      reply: "A haircut is 120 SAR.",
    });
    console.log(
      `e2e: asked a price and received the scripted, checked answer in ${grounded.ms} ms`,
    );
    await dashboardCheck(process.env["PSA_E2E_DASHBOARD_URL"] ?? "http://127.0.0.1:3001");
    console.log("e2e: the dashboard served its page, and the API answered through it");
  } catch (error) {
    console.error(error instanceof Error ? error.message : "e2e: failed");
    process.exit(1);
  }
}
