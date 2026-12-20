# Design note: the dashboard app's skeleton (M4 unit U6)

Status: written by the agent on 2026-12-20, **before any code of the
product**, because the unit decides how a password travels and what a
browser is told to trust. Issue #401. Requirements: #155 (but for
links and the export), NFR-M4, NFR-O1, NFR-U2. Decisions: ADR 0002 and
its amendment of 2026-12-08, ADR 0008. Findings: #231 (S43).

## 1. What is honest to say first

- **This unit builds no page of the product.** It builds the app that
  the pages go into, one placeholder page, the one component that
  shows text a customer wrote, and the process that every request of a
  browser passes through. Signing in is U7.
- **The framework does not do what the decision asked of it.** ADR
  0002's amendment says the dashboard appends the address of whatever
  connected to it to the forwarding header, "if the framework can be
  made to do that reliably; U6 decides by a test". The test, run on
  2026-12-20 against Next.js 16.5.3 started with `next start`: with no
  `X-Forwarded-For` the app saw `127.0.0.1`; with one sent by the
  client it saw the client's value alone, and the connecting address
  nowhere. So a browser could name any source. **The dashboard
  therefore forwards with code of its own, in front of the framework**
  (section 2), and the framework never sees a request under `/api/`.
- **Text a customer wrote is not shown by any page yet.** The
  component that will show it is built and tested by rendering it; the
  first screen that uses it is U11's.
- **Part two is a second pull request:** the image, `docker compose`,
  the browser test and the accessibility check in CI, the image scan,
  the threat model and the diagrams. This note covers both parts.

## 2. One process, two jobs

`apps/dashboard/server.ts` is a Node.js HTTP server, run by Node as the
other processes are. For each request it does one of three things, by
the request's target exactly as it arrived (`request.url`, not decoded,
not normalised):

| The target | What happens |
| --- | --- |
| Is `/healthz` | Answered here: 200, `{"status":"ok"}`. Nothing is called |
| Starts with `/api/` | Forwarded to `apps/api` (section 3). The framework is not called |
| Anything else | Given to Next.js, with the headers of section 4 |

A target in another spelling (`/%61pi/v1/x`, `//api/v1/x`,
`http://host/api/v1/x`, `/api`) does not start with `/api/`, goes to
Next.js, which has no such page, and is 404. Nothing is forwarded that
does not start with those five bytes, so the dashboard exposes none of
the API's other routes (`/webhooks/whatsapp`, the API's own health
routes).

Next.js is used through its documented custom server (`next({ dir })`,
`getRequestHandler()`), built beforehand with `next build`. **There is
no development-server mode in this unit:** the process serves only a
built app. It costs hot reload; it means one policy and one mode to
test.

## 3. Forwarding

| # | Rule |
| --- | --- |
| F1 | The request goes to the origin in `PSA_API_URL` with the same method and the same target, byte for byte |
| F2 | Its headers go as they came, **except**: the hop-by-hop headers (`connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `te`, `trailer`, `transfer-encoding`, `upgrade`, and any header that `connection` names) are not sent; `host` is the API's; `forwarded`, `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-port` and `x-real-ip` are not sent |
| F3 | `x-forwarded-for` is what came (several headers joined with a comma and a space, in order), then a comma and a space, then the address of the socket the request came on. If none came it is that address alone. **No entry of it is read, and none is removed** |
| F4 | A request on a socket with no address (it closed) is not forwarded; the socket is destroyed |
| F5 | The dashboard adds no credential, no cookie and no header but F3's. It is configured with no secret |
| F6 | The body is passed on as it arrives, not held and not read. The dashboard sets no limit of its own on it: the API's limits apply, and when the API closes the connection the browser's is closed |
| F7 | The answer's status, headers and body go back as they came, but for the hop-by-hop headers. `set-cookie` goes back as it came, every one. The headers of section 4 (H2 to H8) are set on it, over any of the same name |
| F8 | If the API cannot be reached, or sends no status within 30 seconds, the answer is 503, `application/problem+json`, `{"type":"about:blank","title":"The request could not be handled; send it again","status":503,"code":"unavailable"}`: the API's own words for the same thing. One log line, with the error's code and never its text or the target |
| F9 | If the API's answer breaks off after its status was sent, the browser's connection is destroyed: a short body is never passed as a whole one |
| F10 | If the browser goes away, the request to the API is aborted |
| F11 | An `Upgrade` request (a WebSocket) is refused: the socket is destroyed. `CONNECT` is not served |
| F12 | Connections to the API are kept and reused, 64 at most; a request beyond that waits for one |

Cases, each a test against a stand-in for the API that records what it
was sent, over real sockets:

| # | Sent to the dashboard | The stand-in sees, or the browser gets |
| --- | --- | --- |
| P1 | `GET /api/v1/session?x=%2F` with a cookie | The same target, the cookie, `x-forwarded-for: 127.0.0.1` |
| P2 | The same with `x-forwarded-for: 203.0.113.9` | `203.0.113.9, 127.0.0.1` |
| P3 | With two `x-forwarded-for` headers, and one holding `a, b` | All of them in order, then the socket's address, last |
| P4 | `POST` with a body, `origin`, `x-csrf-token`, `content-type` | Each header and the body, unchanged |
| P5 | With `x-forwarded-host`, `x-forwarded-proto`, `forwarded`, `x-real-ip`, `connection: x-secret`, `x-secret: 1` | None of them |
| P6 | The stand-in answers 401 with two `set-cookie` headers and a body | 401, both cookies, the body, and H2 to H8 |
| P7 | The stand-in is not listening | 503 `unavailable`; one log line with a code and without the target |
| P8 | The stand-in accepts and never answers (the wait is made short for the test) | 503 `unavailable` |
| P9 | The stand-in sends a status and half a body, then closes | The connection is destroyed; the client does not get a complete answer |
| P10 | `/webhooks/whatsapp`, `/healthz` of the API, `/%61pi/v1/session`, `//api/v1/session`, `/api` | The stand-in sees nothing |
| P11 | An `Upgrade: websocket` request to `/api/v1/x` | The socket is closed; the stand-in sees nothing |
| P12 | A body of 1 MiB to a stand-in that reads it | It arrives whole (nothing here cuts it) |

**What the API must be told, and nothing checks:** `PSA_TRUSTED_PROXIES`
must name the dashboard's address, and `PSA_DASHBOARD_URL` the origin
the browser uses. If the first is missing, every person is counted as
one source, the dashboard; sign-in still works and its limits by source
are wrong. The dashboard cannot see the API's settings, so it cannot
warn. `.env.example` and the compose file say so.

**What the API then counts** is the last entry of the header, the one
the dashboard wrote, when the dashboard is the only trusted proxy; with
a proxy in front of the dashboard that is trusted too, the entry before
it. That is Fastify's reading of the header and is tested in
`apps/api` already for one proxy ("the source a limit counts"); a test
of a sign-in through the dashboard itself, counted against the
browser's address, is U7's, when a page signs in.

## 4. What a browser is told

On every answer the process gives, whoever made it:

| # | Header | Value |
| --- | --- | --- |
| H1 | `content-security-policy`, on what Next.js serves | `default-src 'self'; script-src 'self' 'nonce-N' 'strict-dynamic'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, where N is 16 bytes from the system's random source, new for each answer |
| H2 | `content-security-policy`, on a forwarded answer, `/healthz` and the 503 | `default-src 'none'; frame-ancestors 'none'` |
| H3 | `x-content-type-options` | `nosniff` |
| H4 | `referrer-policy` | `no-referrer` |
| H5 | `x-frame-options` | `DENY` |
| H6 | `cross-origin-opener-policy` and `cross-origin-resource-policy` | `same-origin` |
| H7 | `permissions-policy` | `camera=(), microphone=(), geolocation=(), payment=()` |
| H8 | `strict-transport-security` | `max-age=31536000`, only when `PSA_ENV` is `production` |
| H9 | `x-powered-by` | Never sent |

- **The policy allows no inline script and no other origin** (#155).
  The framework's own inline scripts carry the nonce: the process puts
  the policy on the request as well, which is how Next.js learns the
  nonce (its documentation, "Content Security Policy"). That needs
  every page rendered for its request, never ahead of time; the root
  layout asks for that.
- No `'unsafe-inline'`, no `'unsafe-eval'`, no `data:` anywhere.
  Styles come from files of the app only.
- H8 is sent over plain HTTP too, where a browser ignores it; in
  production TLS ends at a proxy in front, which this unit does not
  build.
- Cases: a test over a socket reads H1 and H3 to H9 on `/` and on a
  page that does not exist, sees two answers carry different nonces
  and every `<script>` in the page carry the answer's nonce; reads H2
  to H8 on a forwarded answer; sees H8 absent in development. In a
  browser (part two): the page loads with no violation reported, and a
  script element a test inserts is refused and reported.

## 5. Text that somebody else wrote

| # | Rule |
| --- | --- |
| X1 | One component, `UntrustedText`, shows a customer's text, a profile name, a model's reply and an owner's business data. It gives React the string as a text child, in an element with `dir="auto"`, and keeps line breaks by a style, not by markup |
| X2 | No file of `apps/dashboard` contains `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval(` or `new Function`. A test reads the files and fails on any |
| X3 | Nothing in a text is made a link in this unit. Whether links in a message are ever clickable is #155's fourth point and is decided with the conversation screen (U11) |

Cases, by rendering the component to markup: `<img src=x
onerror=alert(1)>`, `<script>alert(1)</script>`, `&lt;b&gt;`, a
`javascript:` address, text in Arabic, and a text with line breaks are
each in the output as characters (escaped), with no element made of
them.

## 6. The boundary, and the settings

- `apps/dashboard` imports no package of this workspace but
  `@polyglot-sales-agent/core`, and that only in `server.ts` and the
  files beside it, for the log. No file under its `app/` and
  `components/` imports any workspace package. It never imports
  `packages/db` or `pg`. A test reads the imports (ADR 0002's
  amendment).
- Settings, read once at the start; a wrong one stops the process with
  a message that names the setting and not its value:

| Setting | Meaning |
| --- | --- |
| `PSA_ENV` | `development` or `production`, no default, as elsewhere |
| `PSA_API_URL` | Where `apps/api` is: `http` or `https`, a host, perhaps a port; no path, query, user or password. Required |
| `PSA_DASHBOARD_HOST`, `PSA_DASHBOARD_PORT` | Where to listen; `127.0.0.1` and `3001` if not set |

## 7. Tests, and where they run

- In `make check` (part one): the forwarding and header cases over
  sockets, with the built app where a page is needed; the component;
  X2; the boundary; the settings. **`make check` therefore builds the
  dashboard first** (`next build`, about 10 seconds here).
- In CI only (part two), a new job: a browser opens the placeholder
  page of the built app; no policy violation; an inserted script is
  refused; the accessibility rules of axe-core find nothing; at 360
  pixels wide nothing scrolls sideways. The job also builds the
  dashboard's image and scans it.
- Not tested: a real browser other than Chromium; a proxy in front of
  the dashboard; the dashboard under load.

## 8. Dependencies

Checked and recorded in the pull request that adds each: `next`,
`react`, `react-dom` and their types (part one); a browser driver and
the axe-core rules (part two). **Not added:** a component test library
or a browser-like environment for Vitest; the component is tested by
rendering it to markup with `react-dom/server`.

## 9. Documents to change

ADR 0002 (the test's result and the custom server); the threat model
(the hop through the dashboard, new entries; T40); the architecture's
diagrams (#231, S43); `.env.example`; `docs/STATUS.md`; the
traceability table; `README.md` and the five commands, in part two.
