# Design note: the dashboard app's skeleton (M4 unit U6)

Status: written by the agent on 2026-12-20, **before any code of the
product**, because the unit decides how a password travels and what a
browser is told to trust. Reviewed the same day
(`reviews/2026-12-20-design-m4-u6-dashboard-skeleton.md`: two High
findings and nine Medium, all answered in this text; the two High
fixes were then checked by a narrow second review, which found both
fixed and one Medium fault in the cases for the second, answered here
too). Issue #401. Requirements: #155 (but for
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
- **Part two is a second pull request:** the dashboard's image and its
  scan, `docker compose`, the five commands, and the architecture's
  diagrams. Part one holds everything else, the browser test and the
  changes to ADR 0002 and the threat model included, so that nothing
  about the policy or the forwarding is on `main` untried. This note
  covers both parts.
- **Part one changes the existing image only by leaving the dashboard
  out of it:** the one `Dockerfile` installs every workspace package
  but the dashboard, so the framework is not in the API's or the
  worker's image.
- **#155 is not met by this unit.** Its test "submits markup in each
  field"; no field is shown yet. U11 and the screens after it meet it.

## 2. One process, two jobs

`apps/dashboard/server.ts` is a Node.js HTTP server, run by Node as the
other processes are. For each request it does one of these, by the
request's target exactly as it arrived (`request.url`, not decoded,
not normalised), the first that fits:

| The target | What happens |
| --- | --- |
| Is `/healthz`, and the method is GET | Answered here: 200, `{"status":"ok"}`. Nothing is called. It says the process runs, not that the API can be reached; there is no readiness route |
| Starts with `/api/` | Forwarded to `apps/api` (section 3). The framework is not called |
| Starts with `/_next/image` or `/_global-error` | 404 here. The app uses no image service; and the page the framework makes at build time for a failed root layout would otherwise be served by name, cacheable, with the framework's own headers (Gate 4, G6) |
| Anything else | Given to Next.js (section 4) |

A target in another spelling (`/%61pi/v1/x`, `//api/v1/x`,
`http://host/api/v1/x`, `/api`) does not start with `/api/`, goes to
Next.js, which has no such page, and is 404. A target that starts with
`/api/` and holds dot segments or doubled slashes is forwarded as it
is; the API's router resolves none of them and answers 404 (checked by
the reviewer against Fastify 5.12.8, and a case below). **With F2, F6 and
F10 together, one request in is at most one request out,** which is
what keeps the API's other routes (`/webhooks/whatsapp`, its health
routes) out of a browser's reach.

Next.js is used through its documented custom server (`next({ dir })`,
`getRequestHandler()`), built beforehand with `next build`. **There is
no development-server mode in this unit:** the process serves only a
built app, and refuses to start unless `NODE_ENV` is `production`,
which the framework and React read. It costs hot reload; it means one
policy and one mode to test.

## 3. Forwarding

| # | Rule |
| --- | --- |
| F1 | The request goes to the origin in `PSA_API_URL` with the same method and the same target, byte for byte |
| F2 | **Refused here, 400 `malformed`, and nothing sent:** a request with a `transfer-encoding` header; one whose `content-length` is not decimal digits only or comes more than once; one whose `connection` header names anything but `keep-alive` or `close` (in any case); one with an `upgrade` header. Each is tested on the lower-cased names of the raw header list, every occurrence. **Node's own parser refuses a malformed or repeated `content-length`, and one sent with `transfer-encoding`, before this code runs,** with a bare 400 of its own; those clauses are a second net and what a client sees for them is Node's answer. The server is never started with Node's lenient parser |
| F3 | Its headers go as they came, name by name and repeated ones repeated (from the raw header list), **except** these, which are not sent: `connection`, `keep-alive`, `proxy-authenticate`, `proxy-authorization`, `proxy-connection`, `te`, `trailer`, `expect`, `content-length` (F6 writes it), `host` (the API's is written by the dashboard: with a raw header list the client adds none), `forwarded`, `x-forwarded-for` (F4 writes it), `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-port` and `x-real-ip`. Trailers are not passed |
| F4 | **After F3,** one `x-forwarded-for` is set: what came (Node joins several with a comma and a space, in order), then a comma and a space, then the address of the socket the request came on. If none came, or it was empty, that address alone. **No entry of it is read, and none is removed.** Nothing a request holds can stop it being set (F2 refuses the `connection` trick) |
| F5 | A request on a socket with no address (it closed) is not forwarded; the socket is destroyed |
| F6 | **Framing is the dashboard's, never the client library's default.** The outgoing request has a body exactly when the incoming one has a `content-length` above zero, whatever the method; then the dashboard writes one `content-length`, the digits of the one that came, and exactly the bytes that arrive are passed on, not held and not read (Node's parser ends the incoming body at the declared length). Otherwise no byte of a body is written, and every method but GET, HEAD, DELETE, OPTIONS and TRACE is sent `content-length: 0`, so that the client library never chooses a framing of its own |
| F7 | The dashboard adds no credential, no cookie and no header but F4's and what the request needs (`host`, `connection: close`, `content-length`). It is configured with no secret |
| F8 | The dashboard sets no limit of its own on a body: the API's apply. **If the API answers before the body is all sent,** the answer goes back whole, no more of the body is read, and the browser's connection is closed after it (`connection: close`). If the API has closed its connection before the dashboard read the answer from it, which the operating system does not promise against, the answer is F11's 503 |
| F9 | The answer's status goes back when it comes, not held for the body. The answer's status, headers and body go back as they came, but for `connection`, `keep-alive`, `proxy-authenticate`, `transfer-encoding`, `trailer`, `upgrade`, `server` and `x-powered-by`. `set-cookie` goes back as it came, every one. The headers of section 4 for a forwarded answer are set on it, over any of the same name |
| F10 | **A new connection to the API for each request,** never a reused one: at most 64 at once, and at most 256 requests waiting for one. A request beyond that is answered 503 at once (F11's body), with `retry-after: 1` |
| F11 | If the API cannot be reached, or 30 seconds pass from the moment the request was taken (the wait of F10 included) with no status from it, the request to the API is aborted and the answer is 503, `application/problem+json`, `cache-control: no-store`, `{"type":"about:blank","title":"The request could not be handled; send it again","status":503,"code":"unavailable"}`: the API's own words for the same thing. One log line, with the error's code and never its text or the target. **The browser cannot know whether the API acted:** a sign-in can have succeeded |
| F12 | If the API's answer breaks off (the connection errors or closes before the answer's end, as the HTTP client reports it) after its status was sent, the browser's connection is destroyed: a short body is never passed as a whole one |
| F13 | If the browser goes away, the request to the API is aborted |
| F14 | An `Upgrade` request is refused by F2 when it is a plain request, and its socket destroyed when Node hands it over as an upgrade. `CONNECT` is not served: its socket is destroyed |

Why F2 and F6 (review, D1 and D3): with `transfer-encoding` removed
and the body passed on, the HTTP client wrote the body of a GET with
no framing at all, and the API read it as a second request, with
headers of the sender's choosing, from a trusted address. A browser
never sends a chunked request over HTTP/1.1, so refusing one costs
nothing. Why F10: a reused connection can be closed by the API as it
is picked up (the API closes an idle one after 5 seconds), and a
connection per request leaves no state between two people's requests.

Cases, each a test over real sockets against a stand-in for the API.
Where it says **raw**, the stand-in is a bare TCP server that keeps
every byte it was sent:

| # | Sent to the dashboard | The stand-in sees, or the client gets |
| --- | --- | --- |
| P1 | `GET /api/v1/session?x=%2F` with a cookie | **Raw:** exactly one request head; the same target; the cookie; `x-forwarded-for: 127.0.0.1`; `host` the stand-in's; and no header beyond those sent, `host`, `connection` and `x-forwarded-for` |
| P2 | The same with `x-forwarded-for: 203.0.113.9` | `203.0.113.9, 127.0.0.1` |
| P3 | With two `x-forwarded-for` headers, one holding `a, b`; and with an empty one | All in order, then the socket's address, last; for the empty one, the address alone |
| P4 | `POST` with a body, `origin`, `x-csrf-token`, `content-type`, two `accept-language` headers | Each header, both of the repeated one, and the body, unchanged |
| P5 | With `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-port`, `forwarded`, `x-real-ip`, `te`, `trailer`, `keep-alive`, `proxy-authorization`, `proxy-connection`, `expect: 100-continue` (with a body) | None of them; the body arrives |
| P6 | **Raw.** For each of GET, HEAD, DELETE, OPTIONS, POST: `transfer-encoding: chunked` with a chunk that is itself a request for `/webhooks/whatsapp` | 400 `malformed`; the stand-in receives no byte |
| P7 | **Raw.** GET, DELETE and OPTIONS with `content-length: 5` and `hello` | One request head with `content-length: 5`, then `hello`, and nothing else |
| P8 | **Raw.** POST and PROPFIND with no `content-length`; POST with `content-length: 0` | One head with `content-length: 0`, no `transfer-encoding`, no body |
| P8a | **Raw.** `content-length` as `+5`, as `5, 5`, twice, and beside `transfer-encoding` | A 400 each (Node's own); the stand-in receives no byte |
| P8b | **Raw.** `content-length: 200`, then 97 bytes that are themselves a request, then the client closes | The stand-in sees one head, at most those bytes as its body, and its connection closed; a next request arrives on a new connection |
| P8c | **Raw.** `content-length: 5`, `hello`, then a second request for `/api/v1/y` in the same write | Two connections at the stand-in, one head each, each with `connection: close` |
| P9 | `connection: x-forwarded-for`; `connection: content-length`; `connection: cookie`; `connection: keep-alive, x-a` | 400 each; the stand-in sees nothing |
| P10 | `connection: keep-alive`; `connection: close` | Forwarded |
| P11 | The stand-in answers 401 with two `set-cookie` headers, `server`, `x-powered-by`, `x-frame-options: ALLOWALL`, `cache-control: no-store` and a body | 401, both cookies, the body, `cache-control` as sent; no `server`, no `x-powered-by`; the section 4 headers, `x-frame-options: DENY` among them |
| P12 | The stand-in answers a HEAD, a 204 and a 304 | Each arrives whole, with no body and no destroyed connection |
| P13 | The stand-in is not listening | 503 `unavailable` with `no-store` and the section 4 headers; one log line with a code and without the target |
| P14 | The stand-in accepts and never answers (the wait is made short for the test) | 503 `unavailable`; the stand-in's connection is closed by the dashboard |
| P15 | The stand-in sends a status and half a body, then closes | The client's connection is destroyed; it does not get a complete answer |
| P16 | **Raw.** The stand-in answers 413 as soon as the head arrives and closes; the client is still sending a 1 MiB body | The client gets the 413 whole, with `connection: close` |
| P17 | The client closes before the stand-in answers | The stand-in's connection is closed |
| P18 | `/webhooks/whatsapp`, `/healthz`, `/%61pi/v1/session`, `//api/v1/session`, `/api`, `http://host/api/v1/x` in the absolute form | The stand-in sees nothing |
| P19 | `/api/../webhooks/whatsapp`, `/api/%2e%2e/webhooks/whatsapp`, `/api//v1/x`, `/api/v1/../v1/x`, each a POST to the real `createApiServer` behind the dashboard | 404 from the API each, but the last: under `/api/v1` the API's guard refuses a change from another origin first, 403. None reaches a route |
| P20 | `connection: Upgrade` with `upgrade: websocket` to `/api/v1/x`, and a `CONNECT` | The socket is closed; the stand-in sees nothing |
| P20a | `upgrade: websocket` with no `connection` naming it | 400 `malformed`; the stand-in sees nothing |
| P21 | A body of 1 MiB to a stand-in that reads it | It arrives whole |
| P22 | With the limits of F10 made 1 and 1 for the test: three requests at once to a stand-in that holds its answers | One is in flight, one waits and is then served, the third is 503 with `retry-after` |
| P23 | A socket with no address | Not tested: no way was found to make one on purpose. F5 is held by reading |

### What the API counts, and what it must be told

The API takes a request's source from the header by Fastify's rule
(read by the reviewer in `@fastify/proxy-addr`): **starting from the
socket and going left through the header, the first address that is
not in `PSA_TRUSTED_PROXIES`.** If every address is trusted, the
left-most entry is counted; an entry that is not an address is counted
as it stands. So:

- `PSA_TRUSTED_PROXIES` must hold **the address the dashboard's
  connections to the API come from, which is not always the one it
  listens on,** and **must
  not hold any address a browser can connect to the dashboard from.**
  If it does, the entry the dashboard wrote is skipped as a proxy's and
  the entry before it, which the browser wrote, is counted: the source
  is then whatever the sender says. A list that names a whole network
  the browsers are also in does exactly that.
- With the API and the dashboard on one host, both on `127.0.0.1`, any
  program on that host can name its own source. A proxy in front on the
  same host must itself set or append the header, so that its entry and
  not a browser's stands before the dashboard's.
- In `docker compose` (part two) the dashboard gets a fixed address and
  the API trusts that one address, never the network: a connection from
  the host through the published port arrives from the network's
  gateway, which is inside the network.
- `PSA_DASHBOARD_URL` must be the origin the browser uses.
- Nothing checks any of this at the start: the dashboard cannot see
  the API's settings. `.env.example` and the compose file say it.

Cases, with the real `createApiServer` on `127.0.0.1`, trusting
`127.0.0.1` alone, which is the address the dashboard's connection to
it comes from (the test asserts that, from the socket as the API sees
it); behind a dashboard listening on `127.0.0.2`; called by a client
that binds `127.0.0.3`; on a route made for the test that answers
`request.ip`. The narrow review showed that the setup first written
here could not fail: with a client on the trusted address's own
neighbour and the API's peer untrusted, the header was never read.

| # | The client sends | The API counts |
| --- | --- | --- |
| S1 | No forwarding header | `127.0.0.3` |
| S2 | `x-forwarded-for: 203.0.113.9` | `127.0.0.3` |
| S3 | `x-forwarded-for: 203.0.113.9, 127.0.0.1` (naming the trusted address itself) | `127.0.0.3` |
| S4 | S2's header, with the API trusting `127.0.0.0/8`: **the wrong setting, shown to be wrong** | `203.0.113.9` |
| S5 | S2's header, sent straight to the API from `127.0.0.3`, not through the dashboard | `127.0.0.3` |

The cases need `127.0.0.2` and `127.0.0.3` to be usable, which Linux
gives without set-up. Where they are not, the test fails and says so;
it is not skipped.

A sign-in through a page, counted against the browser's address, is
still U7's test; S1 to S4 are what "the dashboard is a trusted proxy,
by a test" means in this unit.

## 4. What a browser is told

Before a request is given to Next.js, these of its headers are
deleted: `forwarded`, `x-forwarded-for`, `x-forwarded-host`,
`x-forwarded-proto`, `x-forwarded-port`, `x-real-ip` and
`content-security-policy-report-only`; and `content-security-policy`
is overwritten with the answer's policy, which is how Next.js learns
the nonce (its documentation, "Content Security Policy"; the reviewer
read the code that takes it). So the framework decides nothing by a
forwarding header a browser chose (its check of a server action's
origin reads `x-forwarded-host` first). `host` is still the browser's.

On an answer made by Next.js, by a forward, by `/healthz`, or by the
dashboard's own 400, 404 and 503. **Not on an answer Node writes
itself to a request it could not parse or would not take** (a 400, a
431, or a 417 to an `expect` it does not know, each with no headers of
ours):

| # | Header | Value |
| --- | --- | --- |
| H1 | `content-security-policy`, on what Next.js serves | `default-src 'self'; script-src 'self' 'nonce-N' 'strict-dynamic'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`, where N is 16 bytes from the system's random source, new for each answer |
| H2 | `content-security-policy`, on every other answer | `default-src 'none'; frame-ancestors 'none'` |
| H3 | `x-content-type-options` | `nosniff` |
| H4 | `referrer-policy` | `same-origin` on what Next.js serves; `no-referrer` on every other answer |
| H5 | `x-frame-options` | `DENY` |
| H6 | `cross-origin-opener-policy` and `cross-origin-resource-policy` | `same-origin` |
| H7 | `permissions-policy` | `camera=(), microphone=(), geolocation=(), payment=()` |
| H8 | `strict-transport-security` | `max-age=31536000`, only when `PSA_ENV` is `production` |
| H9 | `x-powered-by`, `server` | Never sent: the framework is told not to (`poweredByHeader: false`), and F9 removes the API's |
| H10 | `cache-control` | `no-store` on `/healthz` and on the dashboard's own 400, 404 and 503. A page is `no-store` because it is rendered for its request (the framework sets it; a test reads it). Files under `/_next/static/` are cached for good: they hold the app's code and nothing of a person. A forwarded answer keeps the API's. **A redirect the framework makes** (a path with a slash at its end, say) **carries none:** it holds a path and nothing else |

- **The policy allows no inline script without the answer's nonce,
  and no other origin** (#155). The framework's own inline scripts
  carry it, and since m4-u18d one that the app writes.
  `'self'` beside `'strict-dynamic'` is for browsers that do not know
  the second; those that do ignore the first.
- No `'unsafe-inline'`, no `'unsafe-eval'`, no `data:` anywhere. Styles
  come from files of the app only: **no `<style>` element and no
  `style` attribute is allowed by the policy.** So the app has its own
  not-found, error and global-error pages (the framework's default
  ones carry inline styles), no component uses a `style` prop, and X2
  forbids it.
- **H4 is not `no-referrer` on pages** (review, D4, not verified in a
  browser by the reviewer): by the Fetch standard that policy makes a
  page's own POST carry `Origin: null`, which the API refuses. A
  browser case below holds it.
- **Every page is rendered for its request,** because a nonce cannot
  be in a page made ahead of time: the root layout asks for that. One
  page is not: the framework makes its global-error page at build
  time, and its scripts carry no nonce and are refused. That page is
  shown only when the root layout itself fails; it then shows as plain
  markup with no script. A test reads the build's list of pages made
  ahead of time and fails if it holds anything else.
- **No violation report is collected.** The policy names no reporting
  address; a violation in production is seen by nobody but the person
  whose browser refused it. Recorded for the maintainer (row 72).
- The framework compresses pages. No page holds a secret beside text a
  visitor chose in this unit; U7 looks at it again for its pages.
- **What the app may not use in this unit,** by a test that reads its
  files: no `"use server"`, no `route.ts`, no `proxy.ts` or
  `middleware.ts`, no `next/image`, and no `process.env` under `app/`
  or `components/`. A page reaches the API only from the browser,
  through the forward; a server component that called the API itself
  would send no `Origin` and bypass F4.

Cases over a socket, with the built app: H1 and H3 to H10 on `/`, on a
path with no page (404) and on a static file (H10's long cache there);
two answers carry different nonces; every `<script>` of a page carries
its answer's nonce; no `<style>` element and no `style=` in either
page; H2 to H10 on a forwarded answer, on `/healthz`, on the 400 of F2
and on the 503; H8 present with `PSA_ENV=production` and absent in
development; `/_next/image?url=%2Fx&w=64&q=75` is 404; `GET /healthz?x`
and `POST /healthz` are the framework's 404; `/_global-error` is 404
from the dashboard; a request with a forged
`content-security-policy-report-only` naming a nonce gets scripts with
the answer's nonce only.

Cases in a browser (Chromium; part one, in CI and wherever a browser
is at hand): the placeholder page and the not-found page each load
with no violation reported, and on the first the app's script has run
(a marker the script sets); **markup added to the page as it is
served** (an inline script, a handler in an attribute, a script from
another origin: what a fault that let a customer's text through as
markup would serve) runs nothing and is reported, while the app's own
script still runs; an inline style and a `<style>` element put in by a
test are not applied and are reported; a call to another origin is
refused; a `fetch` POST from the page to `/api/v1/auth/sign-in`
reaches a stand-in with `Origin` equal to the page's origin; axe-core
finds nothing on both pages; at 360 pixels wide neither scrolls
sideways, and a 2,000-character unbroken word wraps when it has the
class of section 5's component and breaks the page when it has not.

One thing the browser cases showed and the note had wrong: a script
element that a test's own code made and added through the browser's
tooling **ran**. That is the tooling's privilege, not a hole in the
policy, and it is why the case adds its markup to the answer as
served.

### What the framework prints

Next.js writes to the console in its own words, some of them the
request's (the reviewer saw a header's value and a path printed). The
project's log is one JSON line with no text of a request
(`AGENTS.md`, section 7). So the process replaces every
method the console has, not a list of them, before the framework is
loaded:

- With `PSA_ENV=production`, what the framework prints is dropped and
  one line is logged for it, `framework-output`, with the level and
  nothing of the text.
- With `PSA_ENV=development`, the text is written to standard error as
  it is, for whoever is developing.
- Cases, on the process's captured output in production mode: a POST
  with `next-action: marker-abc`, a request for a missing page and one
  for a missing file, and `OPTIONS *` (which the framework answers 500
  and prints as an error) produce no output that holds a marker, and
  every line of output parses as a log line.
- **Not covered by this rule:** what Node itself or a package writes
  straight to the process's output without the console. None was seen.
- **The framework installs its own listeners for uncaught errors,**
  which only print. So an error nothing catches does not end the
  process; it is one `framework-output` line with no text. Failing to
  listen is caught by the dashboard itself and ends the process with a
  failure.

## 5. Text that somebody else wrote

| # | Rule |
| --- | --- |
| X1 | One component, `UntrustedText`, shows a customer's text, a profile name, a model's reply and an owner's business data. It gives React the string as a text child, in an element with `dir="auto"`, and keeps line breaks and wraps a long word by a class in the app's stylesheet, never by markup or a `style` attribute |
| X2 | **A net for accidents, not the control.** No file of `apps/dashboard`, but the test that holds this list and the browser cases (which put such things into a page to see them refused), contains `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `createContextualFragment`, `DOMParser`, `document.write`, `setAttribute(`, `srcDoc`, `eval(`, `new Function`, `style=` or a spread into an element (`{...` inside a tag). It reads the app's own files, not what a package does, and a determined author gets round it |
| X3 | No `href` and no `src` takes a value that came from the API in this unit, and nothing in a text is made a link. Whether links in a message are ever clickable is #155's fourth point and is decided with the conversation screen (U11) |

The controls are React's escaping of a text child, tested below, and
the policy of section 4, tested in a browser.

Cases, by rendering the component to markup: `<img src=x
onerror=alert(1)>`, `<script>alert(1)</script>`, `&lt;b&gt;`, a
`javascript:` address, text in Arabic, a text with line breaks, a text
with U+0000, and a text with U+202E and an unclosed U+2067 followed by
a sibling element are each in the output as characters, with no
element made of them and the sibling outside the component's element.
**Override characters are passed as they are:** inside the element
they can still reorder what a staff member reads. Whether they are
shown, marked or removed is U11's decision, recorded there.

## 6. The boundary, and the settings

- No file of `apps/dashboard` that is not a test imports a package of
  this workspace but `@polyglot-sales-agent/core`, and that only in
  `server.ts` and the files under `server/`, for the log. No file
  under `app/` or `components/`, nor `next.config.ts`, imports any
  workspace package. None imports `pg`, and none reaches out of
  `apps/dashboard` by a relative path. A test reads every `import`,
  `require` and `import()` (ADR 0002's amendment). A test file may
  import `apps/api` to stand it behind the dashboard (S1 to S4).
- Settings, read once at the start; a wrong one stops the process with
  a message that names the setting and not its value:

| Setting | Meaning |
| --- | --- |
| `PSA_ENV` | `development` or `production`, no default, as elsewhere |
| `NODE_ENV` | Must be `production` (section 2) |
| `PSA_API_URL` | Where `apps/api` is: `http` or `https`, a host in lower case, perhaps a port from 1 to 65535; nothing after it but one `/`; no query, user or password. Required. With `https` the certificate is checked as Node checks it, and no setting of the dashboard's turns that off (Node's own `NODE_TLS_REJECT_UNAUTHORIZED` does, as for any Node process) |
| `PSA_DASHBOARD_HOST`, `PSA_DASHBOARD_PORT` | Where to listen; `127.0.0.1` and `3001` if not set. The host is an address or a name; anything else, nothing included, is refused (set to nothing, Node would listen everywhere). `0.0.0.0` is taken as said: a container needs it. A port that is taken, or a host that is not this machine's, ends the process with a failure and a `could-not-start` line |

- **`http` to the API is accepted in production** (review, D12). Every
  password and session cookie then crosses that network in clear. In
  the deployment this project describes it is the private network
  between two containers; requiring TLS there means certificates
  inside the stack, which nothing here sets up. Recorded as the
  threat model's residual and asked of the maintainer (row 72).
- `PSA_API_URL` that names the dashboard itself makes each request
  call the dashboard again until the header is too long. Not guarded.

## 7. Tests, and where they run

- **The tests start the dashboard as a process of its own,** with
  `NODE_ENV=production`, so that the console rule and the settings are
  the real ones and the test runner's own environment does not reach
  the framework.
- In `make check`: every case of sections 3 to 6 that needs no
  browser. `make check` gains a `build` step before `typecheck`. A
  test that needs the built app fails, saying to build, if there is no
  build or if a file of the app is newer than it; it never passes on a
  stale one.
- The browser cases run by `make browser`, with a browser the
  environment names (`PSA_BROWSER`), and in a new CI job that installs
  Chromium. Not in `make check`: a machine without a browser must
  still be able to run the one local check.
- Not tested: a browser other than Chromium; a proxy in front of the
  dashboard; the dashboard under load, or its queue at its real
  figures; F5; `https` to the API (the Gate 4 reviewer tried a
  self-signed stand-in by hand and got a 503); IPv6.
- **Limits that are Node's defaults or are not there** (Gate 4, G13):
  a request's headers must arrive within 60 seconds and the whole of
  it within 300; there is no cap on connections to the dashboard; F11's
  wait ends at the API's status, so an API that sends a status and
  stalls holds one of F10's 64 until the browser leaves; requests that
  declare a body and send none can hold all of F10's places for up to
  30 seconds. On `SIGTERM` requests in flight are cut.

### What the build touches

- It writes `apps/dashboard/.next/` (ignored by git, and now excluded
  from the root type check) and `apps/dashboard/next-env.d.ts`
  (ignored too). **It must leave every tracked file as it was:** the
  dashboard has its own committed `tsconfig.json`, as strict as the
  base, with what the framework asks for already in it. A test holds
  that file's settings to a fixed list after a build and asks git
  whether what the build writes is ignored. It does not run
  `git status`: a test cannot tell the build's change from the
  author's.
- The dashboard is type-checked as a project of its own (JSX and the
  browser's types), by the same `typecheck` step; the root project
  leaves `apps/dashboard` out. The self-test that plants a wrong
  `.tsx` file plants one in the dashboard too.
- The build sends the framework's usage report unless told not to:
  `NEXT_TELEMETRY_DISABLED=1` is set in the Makefile, in CI and in the
  image, so that the local check makes no network call.
- The build writes keys the framework generates for two features the
  app does not use: draft mode (an id, a signing key and an encryption
  key, in `.next/prerender-manifest.json`,
  `.next/server/preview-props.json` and a compiled file) and server
  actions (an encryption key, in
  `.next/server/server-reference-manifest.json` and `.js`). Each build
  makes new ones. They are not in git. They are in the image, so
  **whoever holds an image holds that build's keys.** Nothing here
  publishes an image; before one is published, or a page uses either
  feature, this must be looked at again (#406). **The image scan of
  part two looks for known vulnerabilities only, not for secrets,** so
  it says nothing of them.

### Part two, as built

- `apps/dashboard/Dockerfile`, built from the root of the repository
  in three stages: the first installs everything and builds the app;
  the second puts together the dashboard, `packages/core` and their
  dependencies from the lockfile, with the built app copied in; the
  third is the image, which is Node and those files and **no package
  manager in the file system a container sees** (the base image's own
  layers still hold npm; a scanner told to read every layer would
  report it). It runs as `node`, and nothing under `/app` is that
  user's to change.
  **Not built by the agent, which has no Docker:** the second stage was
  tried without Docker (an install from the lockfile of those folders
  alone, the built app copied in, run read-only as another user), and
  CI builds the real one.
- `docker compose`: the dashboard at `172.30.213.10` in a network with
  a fixed range, the API trusting that one address, as section 3 asks.
  The health check is `/healthz`, which says the process runs.
- CI's stack job asks the dashboard for its page, and asks the API two
  things through it (`tools/e2e.ts`): who is signed in (401 from the
  API's guard) and a sign-in nobody has, sent with the dashboard's
  origin (the API's 401 for a wrong sign-in, where a wrong
  `PSA_DASHBOARD_URL` would give 403). **What the API counts as the
  source of a browser on the host is not tested in the stack.**
- The scan: Grype through Anchore's action, pinned by commit; the job
  fails on a vulnerability rated high or critical that has a fix. The
  existing image was not scanned then (#279); it is since #405. **The step can fail on a
  pull request that changed nothing related:** the base image's tag
  moves, and the database of vulnerabilities is fetched on each run.
  The finding is then real, and is its own piece of work.
- **What the scan found, on 2026-12-21.** Its first run failed: known
  vulnerabilities rated high and critical, each with a fix, in eleven
  versions of nine packages, all of them bundled by npm (which the base image brings)
  or by pnpm 10.28.0 (which corepack fetched): `tar`, `cross-spawn`,
  `pacote`, `sigstore`, `minimatch`, `brace-expansion`, `ip-address`,
  `picomatch`, and pnpm itself. None is the dashboard's or the
  framework's. The image now holds no package manager, and the second
  run found nothing with a fix among 120 packages. **It set aside 197
  matches that have no fix to take** (none published, or none
  planned); nobody has read them, and where they sit is not known. **The other image still held npm and pnpm,**
  and pnpm 10.28.0 was what this repository installed with; both were
  put right after this unit (#405).

## 8. Dependencies

Checked and recorded in the pull request that adds each: `next`,
`react`, `react-dom` and their types; a browser driver
(`playwright-core`) and the axe-core rules for it. **Not added:** a
component test library or a browser-like environment for Vitest; the
component is tested by rendering it to markup with `react-dom/server`,
which is what "a component test" means in this unit.

## 9. Documents to change

Part one: ADR 0002 (the test's result and the custom server); the
threat model (the hop through the dashboard, new entries; T40);
`.env.example`; `docs/STATUS.md`; decisions row 72. The traceability
table has no row for #155 or for the NFRs this unit touches, and gains
none here. Part two: the architecture's diagrams (#231, S43);
`README.md` and the five commands.
