# Design review: the dashboard app's skeleton (M4 unit U6)

Date: 2026-12-20. Reviewed: the design note as first written
(`design/notes/m4-u6-dashboard-skeleton.md` at commit `HEAD` of that
moment, before any code). The reviewer was an independent agent that
did not write the note, reading a copy of the repository and a scratch
installation of the framework, with no network. The report is below as
handed back, not edited; the author's response follows it.

---

## The report: "Design review: the dashboard app's skeleton (M4 unit U6)"

- **Date:** 2026-12-20. Reviewer: an independent agent that did not write the note.
- **Reviewed:** `docs/design/notes/m4-u6-dashboard-skeleton.md` (all 200 lines).
- **Read:** ADR 0002 (amendment of 2026-12-08), ADR 0008 (forgery protection, limits by source), `apps/api/src/server.ts`, `guard.ts`, `auth.ts` (`sourceOf`), `config.ts`, `docs/plans/m4-handover-dashboard.md` (row U6, "### U6", question 5), `AGENTS.md` sections 7 and 11, the threat model's dashboard rows (T24, T25, T40, T55), `tsconfig.json`, `tsconfig.base.json`, `biome.json`, `vitest.config.ts`, `.gitignore`, `Makefile`, `tools/selftest/run.sh`, `Dockerfile`, parts of `docker-compose.yml` and `.env.example`.
- **Framework source read:** `@fastify/forwarded` 3.1.2 and `@fastify/proxy-addr` 5.1.3 (`index.js` of each), Next.js 16.5.3 `dist/server/app-render/get-script-nonce-from-header.js`, `dist/server/base-server.js:613-620`, `dist/server/app-render/action-handler.js:396-503`, `dist/docs/app/guides/custom-server.md` and `content-security-policy.md`.
- **Verified by running** (Node 22.23.5, loopback, ports 4560-4562, all stopped):
  - A forwarder written to F1-F3, F6 and F12 with Node's `http.request` and `pipe`, in front of the repo's Fastify 5.12.8 with `trustProxy: ["127.0.0.1"]`.
  - The spike's built Next.js app behind a custom server that sets the policy on request and answer.
- **Not checked:**
  - Nothing was run in a browser. Every statement about what a browser does (D4, D6, parts of D7 and D17) is from the specifications and is marked unverified.
  - Docker networking in D2 is reasoned, not run.
  - Licences, upkeep and known faults of `next`, `react` and what they bring.
  - `next build` inside this repository's workspace; D12 is from reading the configuration files.
  - HTTP/2, TLS between the dashboard and the API, and behaviour under load.

## Findings

### D1 — High — A body with no length on GET, DELETE, HEAD or OPTIONS is written to the API as a second request

**Evidence (verified).** F2 strips `transfer-encoding`; F6 pipes the body "as it arrives"; F1 keeps the method. For methods Node's client does not chunk by default, it sends no framing header and then writes the body bytes raw on the connection.

Sent to the forwarder: `GET /api/v1/x` with `Transfer-Encoding: chunked`, the chunk being `POST /webhooks/whatsapp HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: 198.51.100.7\r\nContent-Length: 0\r\n\r\n`.

The upstream socket received:

```
GET /api/v1/x HTTP/1.1\r\nx-forwarded-for: 127.0.0.1\r\nHost: 127.0.0.1:4561\r\nConnection: keep-alive\r\n\r\nPOST /webhooks/whatsapp HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: 198.51.100.7\r\nContent-Length: 0\r\n\r\n
```

Fastify served both. Its record for the second was `["webhook","POST","198.51.100.7"]`. `DELETE` and `OPTIONS` behaved the same.

**What fails.**
- Section 2's claim that "the dashboard exposes none of the API's other routes".
- F3: the smuggled request carries only the headers its sender wrote, from a trusted socket, so the source is whatever the sender names.
- A concrete use: `server.ts:24-28` says ten refused requests from an address block the channel's webhooks for a minute. An outsider can now send ten badly signed webhook requests named as the channel's address.

**What did not happen.** The answer to the smuggled request did not reach a later request: Node opened a new upstream socket for the next one (tested with one socket in the pool). That is the client's behaviour today, not a rule of the note.

**Suggested change.** Add a framing rule and cases:
- The outgoing request is framed explicitly for every method. `content-length` goes as it came. If the incoming request was chunked, the outgoing one is chunked, set by the dashboard and not left to the client's default for the method. If the incoming request has neither, no body is written.
- Alternatively, refuse 400 any GET, HEAD, DELETE or OPTIONS that has `transfer-encoding`, or a `content-length` other than 0.
- A case per method: the stand-in is a raw socket and asserts it received exactly one request head.

### D2 — High — "What the API then counts" is false whenever the address the dashboard appended is itself in the trusted list

**Evidence (verified).** `@fastify/proxy-addr/index.js`, `alladdrs`: starting at the socket, every trusted address is skipped, and the first untrusted one is returned. The dashboard's entry is counted only if the address in it is not trusted.

Through the forwarder, from 127.0.0.1, with `X-Forwarded-For: 203.0.113.9` and the API trusting `127.0.0.1`: Fastify's `request.ip` was `203.0.113.9`. This is P2's own setup, and P2 would pass.

**Where it bites.**
- **A single host.** Both processes default to `127.0.0.1` (section 6; `config.ts:64`). Anything that reaches the dashboard from loopback names its own source: a local client, or a TLS proxy on the same host that does not rewrite the header.
- **`docker compose` (part two), unverified.** `proxy-addr` accepts only addresses and networks (`parseipNotation` throws on a name), and container addresses are assigned at start. The natural value is the compose network. Connections from the host through a published port commonly arrive from that network's gateway, which is inside it. The browser's entry is then skipped and the next, forged one is counted.
- **U7's promised test.** "A forged header is not counted" cannot pass over plain loopback.

**Suggested change.**
- Replace the paragraph with the exact rule: the API counts the right-most entry that is not trusted, so the trusted list must match the dashboard and must not match any address a browser can connect from.
- The compose file gives the dashboard a fixed address and trusts that one address, never a network.
- `.env.example` says the single-host case is spoofable from the host.
- Add to U6 a test with the real `createApiServer` behind the dashboard, on distinct loopback addresses (dashboard bound to `127.0.0.2`, client from `127.0.0.1`), that a forged entry is not `request.ip`. This is also what the plan's "### U6" asks for ("is a trusted proxy, by a test"), which the note defers to U7.

### D3 — Medium — F2 and F3 together let `Connection` remove the forwarding header, and any other

**Evidence (by reading).** F2 drops "any header that `connection` names". A client can send `Connection: x-forwarded-for` (also `cookie`, `origin`, `content-length`, `host`).
- If F2 runs after F3, the header the dashboard wrote is dropped. The API then sees the dashboard's own address, a second bucket for the same sender.
- `Connection: content-length` turns a framed body into the unframed case of D1.

The note does not fix the order. P5 tests only `x-secret`.

**Suggested change.** State that F3 is applied after F2. State that `connection` can never remove `x-forwarded-for`, `host`, `content-length`, `cookie`, `origin` or `x-csrf-token`; or that a request whose `connection` names one of them is refused 400. Add the case.

### D4 — Medium — H4 (`referrer-policy: no-referrer`) on pages probably makes every sign-in fail the API's Origin check (unverified in a browser)

**Evidence.** ADR 0008, lines 209-210: "A request with no `Origin`, or with `null`, is refused." `guard.ts:311` compares `request.headers.origin` with the configured origin.

The Fetch standard's rule for the `Origin` header (recalled, not re-read today): on a same-origin request that is not GET or HEAD, a referrer policy of `no-referrer` makes the header `null`. The policy is the page's, which H4 sets.

It fails closed, so no security property is lost. But U6 would ship a header that U7 trips over, and no U6 test can notice, because no page posts.

**Suggested change.** Use `same-origin` (or `strict-origin-when-cross-origin`) for H4 on pages; `no-referrer` can stay on forwarded answers. Add to the browser job: a `fetch` POST from the placeholder page to a stand-in arrives with `Origin` equal to the page's origin.

### D5 — Medium — Rules missing for an answer that arrives before the request has been sent, for the queue, and for reused connections

- **An early answer.** The API answers before the body is read: the guard runs "before its body is read" (`guard.ts:4-6`), and body limits are 16 KiB and 64 KiB (`guard.ts:24`, `server.ts:71`). The dashboard is then still piping. No rule says what happens: stop reading and close the browser's connection after the answer, or drain. A write error after the answer started is an F9 destroy or an F8 503 with headers already sent, depending on the code. P12 covers only a stand-in that reads everything. Add a rule and a case: the stand-in answers 413 after the headers and closes; the client gets the 413 whole.
- **F8's 30 seconds.** From what moment? Does it include waiting for one of F12's 64 connections? Is the upstream request aborted when the 503 is sent? A sign-in can succeed at the API after the browser was told "send it again".
- **F12 has no bound on waiting requests.** A request that passes the guard and trickles its body holds an upstream connection for the API's 10 seconds (`server.ts:41, 88-93`). 64 such requests every 10 seconds stop the dashboard for everybody, and the waiting list grows in memory. Section 7 lists "under load" as not tested; the rule should still give a queue bound and what the 65th gets.
- **Reuse race.** The API closes idle connections after 5 seconds (`server.ts:69`). A pooled connection reused as the API closes it gives `ECONNRESET`, which by F8 is a 503 for an innocent request. Rule: the dashboard's idle time for a pooled connection is below the API's 5 seconds. Whether one retry is allowed when nothing was written is a decision to record.
- **F9** needs "broke off" defined for HEAD, 204 and 304 answers, which have a length and no body.
- **`Expect: 100-continue`.** Observed: the dashboard's Node server answers `100 Continue` itself and `expect` is forwarded. This works but is not a rule; say so, or strip `expect`.
- **Trailers** are dropped (F2). Say so.

### D6 — Medium — `style-src 'self'` blocks markup Next.js emits itself; one page is not rendered per request

**Evidence (verified against the spike's build).**
- The framework's default not-found page carries a `<style>` element without a nonce and four `style="…"` attributes (output of `GET /nope`). The policy refuses these, so the page shows unstyled and reports violations. The note's test reads headers on "a page that does not exist" and never loads it in a browser.
- `/_global-error` is prerendered at build time (`.next/prerender-manifest.json`: `"compute": "static"`). Its `<script>` elements have no nonce (`.next/server/app/_global-error.html`), so they are refused. "Every page rendered for its request … the root layout asks for that" is false for this page, since it replaces the root layout.
- Unverified: React `style={{…}}` props and `next/image` produce `style` attributes and would be refused too. X1's "keeps line breaks by a style" must mean a class in a stylesheet; say so.

**Suggested change.**
- The app has its own `not-found.tsx`, `error.tsx` and `global-error.tsx`, with no inline style.
- X2's scan also forbids `style=` in `apps/dashboard`.
- A test asserts the build's prerender manifest lists no route but the framework's own, and names which.
- The browser job loads the not-found page with no violation.

### D7 — Medium — Requests given to Next.js keep the browser's forwarding headers, and Next.js serves endpoints the note does not mention

**Evidence.**
- F2 strips `x-forwarded-*` only on forwarded requests. Next.js keeps a client's `x-forwarded-host`, `-proto`, `-port` and `-for` (`base-server.js:617-620` uses `??=`). Its server-action check compares `Origin` with `x-forwarded-host` before `host` (`action-handler.js:396-409`, 483).
- Verified live through the custom server:
  - `/_next/image` answers (400 "url parameter is not allowed" for a remote address; 404 for a missing local one).
  - Any POST with a `next-action` header reaches the action handler on any page.
  - A request with `rsc: 1` is answered 307.
- The request-side `content-security-policy` header is what Next.js reads the nonce from (`get-script-nonce-from-header.js`), with `content-security-policy-report-only` as a fallback. Overwriting the first, as the spike does, is enough. The note should say "overwritten, and the report-only one deleted".

No hole today, because the app has no action and no image.

**Suggested change.**
- Delete `x-forwarded-*`, `forwarded`, `x-real-ip` and `content-security-policy-report-only` from a request before `handle`.
- A rule and a file-scan test: no `"use server"`, no `route.ts`, no `proxy.ts` or `middleware.ts`, no `next/image` in this unit.
- `/_next/image` answered 404 by `server.ts`.
- State that pages call the API from the browser only. A server component that fetched `PSA_API_URL` would bypass F3 and send no `Origin`.

### D8 — Medium — Next.js writes to the console outside the project's log, including text from the request

**Evidence (verified).** A POST with `next-action: abc` printed `Error: The Server Reference ID did not match the expected format. Received "abc".` with a ten-line stack, twice. An image request printed `⨯ internal image response failed for /favicon.ico 404`.

Anyone can write lines of their choosing into the process's output, in a shape that is not the structured log. A rendering error in a later unit could print a customer's text.

F8 is careful about this ("never its text or the target"); the framework is not held to it. `AGENTS.md` section 7: no real personal data in logs.

**Suggested change.** A rule for what happens to Next.js's console output: `quiet: true` and a test of what remains, or capture and reduce to a code. Add a case: the requests above produce no line that holds the header's value or the path.

### D9 — Medium — The cases do not cover the rules they are said to cover

| Rule | What no case checks |
| --- | --- |
| F1 | Any method but GET and POST (see D1) |
| F2 | That `host` is the API's. P5 does not send `te`, `trailer`, `keep-alive`, `proxy-authorization` or `upgrade` |
| F4 | No case |
| F5 | "No header but F3's": no case compares the whole header set the stand-in received. Node adds `connection` |
| F6 | "When the API closes the connection the browser's is closed" |
| F7 | Hop-by-hop headers removed from an answer; an API header of the same name overwritten |
| F10 | No case |
| F11 | `CONNECT` |
| F12 | Reuse, and the 65th request waiting |
| H2 | On `/healthz` and on the 503 (P7 and P8 read no headers) |
| H8 | Present when `PSA_ENV` is `production` (only its absence in development is a case) |
| H1 | On Next.js's other answers: static files, redirects, the image endpoint |

Also: P2 and P3 show what the stand-in receives, not what Fastify counts (D2).

**Suggested change.** Add the cases, or mark each rule "not tested, because …".

### D10 — Medium — `make check` builds first: what the build writes, and what the repository's own configuration does with it

**Evidence.**
- The root `tsconfig.json` includes `**/*.ts` and `**/*.tsx` and excludes only `node_modules`, `dist`, `docs` and the fixtures. So `tsc` will read `apps/dashboard/.next/types/**` and `next-env.d.ts`. The latter imports `./.next/types/routes.d.ts` (the spike's file), so type-checking fails on a clean clone unless the build ran first. `make check` runs `lint typecheck test …` in that order.
- `tsconfig.base.json` has no `jsx` and `lib: ["ES2023"]` without DOM, so a component file does not type-check as configured. The self-test asserts the root project checks `.tsx` (`tools/selftest/run.sh`, "type check of a .tsx file"), so excluding the dashboard from the root project needs the self-test extended to it.
- `next build` creates `next-env.d.ts` and rewrites the app's `tsconfig.json` (the spike's has `strict: false`, `allowJs`, `moduleResolution: bundler`, `plugins`). These are tracked files changed by a check, with weaker settings than the base.
- `pnpm run test` (what the self-test and a developer run directly) does not build. Tests "with the built app" then fail, or pass against a stale `.next`.
- `next build` sends telemetry unless `NEXT_TELEMETRY_DISABLED` is set (`dist/telemetry/storage.js:279-315`): a network call inside the one local check.
- `.next/prerender-manifest.json` holds generated keys (`previewModeSigningKey`, `previewModeEncryptionKey`). It is ignored by git (`.gitignore`). It will be in the image, and a secret scan of the image or workspace may report it.
- `vitest.config.ts` has no JSX setting.
- Biome follows `.gitignore`, so `.next` is not linted: no finding there.

**Suggested change.** A section "What the build touches":
- the dashboard's own committed `tsconfig.json`, and a test that the build leaves the tree clean;
- root `exclude` for `**/.next`;
- the order `build` then `typecheck`;
- the test builds or refuses a stale build (compare `BUILD_ID` or modification times);
- `NEXT_TELEMETRY_DISABLED=1` in the Makefile, CI and the image;
- the self-test planting a wrong `.tsx` in the dashboard's project.

### D11 — Medium — The split leaves a state that is on `main` and untested where it matters

After part one and before part two:
- The policy has never met a browser. That scripts carry a nonce is tested; that the page hydrates under `'strict-dynamic'` and that `style-src` blocks nothing needed (D6) is not.
- `Dockerfile` does `COPY . .` and `pnpm install --frozen-lockfile --prod` for one image shared by every process. Adding `apps/dashboard` to the workspace puts `next`, `react` and what they bring into the API's and worker's image in part one. The note places "the image" in part two.
- ADR 0002 still says "if the framework can be made to…; U6 decides by a test" while the code has decided. The threat model has no entry for the hop that passwords take. Both are listed in section 9 without a part.

**Suggested change.** Move the browser check of the policy (one page, no violation) into part one, or state in part one's STATUS entry that the policy is unproven in a browser. Say which part changes ADR 0002 and the threat model; part one is where the decision lands. Say what part one does to the existing image.

### D12 — Low — Settings

- `PSA_API_URL` may be `http://` to any host in production. Every password and session cookie then crosses that network in clear (ADR 0002, "Bad, because every password…"). Follow T40's pattern: in production refuse `http` unless the host is loopback or a named exception, or record the acceptance.
- With `https`, say that the certificate is verified and that no setting turns it off.
- Is `http://api:3000/` "no path"? Say whether a single trailing slash is accepted.
- `PSA_DASHBOARD_HOST`: a blank value makes Node listen on every interface (`config.ts:63` guards the API against this); `0.0.0.0` is accepted silently. State both.
- `PSA_API_URL` pointing at the dashboard itself loops until the header limit. Low risk; a sentence is enough.
- `NODE_ENV` is not named. Next.js and React behave by it, and Vitest sets it to `test` (unverified effect on `next build` run from a test).

### D13 — Low — X2 is a net for accidents, not a control; say so, and widen it

- It reads the app's own files, not what the packages do.
- It misses the paths that matter once data is shown: `href={value}` and `src={value}` (`javascript:` and `data:` addresses), `srcDoc`, `style` from data, `createElement(value)`, spreading an object from the API into props (`{...data}` can carry `dangerouslySetInnerHTML`), `ref` with `.innerHTML` written as `["innerHTML"]`, `setAttribute`, `DOMParser`, `Range.createContextualFragment`, and a markdown renderer added later.
- As written it fails on its own test file, which must contain the words. Name the exclusion.

**Suggested change.** Present X2 as "catches the obvious". Add to the list: `srcDoc`, `createContextualFragment`, `setAttribute(`, `style=`, and spreading into a DOM element. Add a rule that no `href` or `src` takes a value from the API in this unit (X3 says it for links in text only). Put the real control in the cases: the policy (H1), and U11's test with markup in each field (#155's "a test submits markup in each field" is not met by U6, which the note should state beside section 1's third point).

### D14 — Low — `dir="auto"` and control characters

`dir="auto"` picks the direction from the first strong character and isolates the element. An unclosed override or isolate inside the text does not leak into neighbours (unverified in a browser). Inside the element, U+202E and U+2066 to U+2069 still reorder what staff read; a displayed address or amount can read reversed.

The cases have none of these, nor U+0000, nor a long unbroken string (the 360-pixel rule of section 7 depends on wrapping).

**Suggested change.** Add cases:
- a text with U+202E and an unclosed U+2067 followed by a sibling element, asserting the characters are in the output unchanged and the sibling is outside the element;
- a 2,000-character unbroken word in the 360-pixel check.

Record the decision on whether override characters are shown, marked or stripped as U11's.

### D15 — Low — Headers: smaller gaps

- **H9 against F7.** F7 passes the API's headers "as they came"; H9 says `x-powered-by` is never sent. Say that it is removed from a forwarded answer, with `server`. For Next.js it needs `poweredByHeader: false` (the spike's `next.config.ts`); the note names no mechanism.
- **"On every answer the process gives"** is not true of answers Node writes itself: 400 on an unreadable request (observed for a target with a control byte), 431, 408. Narrow the sentence or set a `clientError` handler.
- **`cache-control`.** Next.js sent `private, no-cache, no-store, max-age=0, must-revalidate` on pages and `public, max-age=31536000, immutable` on static files (observed). The API sets `no-store` under `/api/v1` (`guard.ts:368-372`). The note has no rule. Add: pages are `no-store` (tested), and the 503 and `/healthz` are `no-store`.
- **The policy has no reporting.** A violation in production is seen by nobody. Decide and record.
- **`'self'` beside `'strict-dynamic'`** is ignored by browsers that know the latter. Harmless; a sentence saves the next reader the question.
- **Missing fetch directives.** The policy has no `media-src`, `worker-src` or `manifest-src`; they fall back to `default-src 'self'`. Fine.
- **Compression.** Next.js compresses pages itself behind a custom server (`Content-Encoding: gzip` observed). Nothing secret is on a page yet; note it for U7, where a page may hold a token beside reflected input.
- **HSTS over plain HTTP** is ignored by browsers: harmless. `frame-ancestors 'none'` with `x-frame-options: DENY` is consistent. `x-dns-prefetch-control` and `origin-agent-cluster` are not needed for #155.
- **F7's overwriting.** I found no case where it is wrong today. A future download under `/api/` gets `default-src 'none'`, which suits a file.

### D16 — Low — Routing: what was checked, and two loose ends

**Verified against Fastify 5.12.8.** `/api/../webhooks/whatsapp`, `/api/%2e%2e/webhooks/whatsapp`, `/api/..%2fwebhooks/whatsapp`, `/api//v1/x` and `/api/v1/x;a=b` are forwarded and answered 404 by the API; no dot segment is resolved. `/api/v1/x#f` is forwarded and matches `/api/v1/x`. An absolute-form target and `/api` go to Next.js (308 and 404). Targets with control or non-ASCII bytes are refused 400 by the dashboard's parser and never reach the handler. Apart from D1, the prefix rule holds.

**Loose ends.**
- `/healthz` matches exactly: `/healthz?x` and `/healthz/` go to Next.js, and every method gets 200. Say which methods.
- The note cites NFR-O1. `/healthz` answers 200 before or without the API being reachable, and there is no readiness route. Say that it is liveness only and what compose's health check uses.

### D17 — Note — Smaller points

- F3: an empty `X-Forwarded-For:` value should count as "none came" (the parser tolerates `, addr`; verified by reading `forwarded/index.js`).
- IPv4-mapped socket addresses: `proxy-addr` canonicalises them (`trustSingle`), and `sourceOf` maps them to IPv4 (`auth.ts:119-135`). No finding.
- Duplicate headers: Node joins repeated `x-forwarded-for` with `, ` on both sides, so "several headers joined" is what happens. Say whether the forwarder builds from `rawHeaders` or `headers`: with `headers`, a repeated `content-type` or `authorization` is silently reduced to the first, which is not "as they came".
- Obsolete line folding and a request with both `content-length` and `transfer-encoding` are refused 400 by Node's parser (the second observed).
- The boundary test should also catch relative imports that leave `apps/dashboard` (`../../api/src/…`), `require`, and dynamic `import()`. It should name `next.config.ts` among the files allowed nothing.
- Section 8 adds `next`; the plan's row promises "a component test". Rendering with `react-dom/server` is a fair reading; say so in the traceability row.

## Summary of severities

| Severity | Findings |
| --- | --- |
| High | D1, D2 |
| Medium | D3, D4 (unverified in a browser), D5, D6, D7, D8, D9, D10, D11 |
| Low | D12, D13, D14, D15, D16 |
| Note | D17 |

---

## Author's response

Rule numbers below are the revised note's: its forwarding rules were
renumbered (F1 to F14, cases P1 to P23, and S1 to S4 for the source).

| Finding | Response |
| --- | --- |
| D1 High | Accepted. F2 refuses, with 400 and nothing sent, any request with `transfer-encoding`; F6 makes the framing the dashboard's own: a body exactly when a `content-length` above zero came, whatever the method. Cases P6 to P8 against a bare TCP stand-in that keeps every byte. Checked by the narrow review below |
| D2 High | Accepted. The paragraph is replaced by the exact rule and what follows from it (the trusted list must not hold an address a browser connects from; compose trusts one fixed address). Cases S1 to S4 with the real `createApiServer` on distinct loopback addresses are in this unit, S4 showing the wrong setting to be wrong. Checked by the narrow review below |
| D3 Medium | Accepted: F2 refuses a `connection` header that names anything but `keep-alive` or `close`; F4 is applied after F3. Cases P9, P10 |
| D4 Medium | Accepted: `same-origin` on pages, `no-referrer` elsewhere; a browser case sends a POST from the page and reads its `Origin` |
| D5 Medium | Accepted. An early answer: F8, case P16. The 30 seconds, from when and with an abort: F11. No reuse of connections at all, 64 at once, 256 waiting, then 503: F10, case P22; so no reuse race and no retry to decide. "Broke off" as the HTTP client reports it, with HEAD, 204 and 304 as case P12. `expect` and trailers not passed: F3 |
| D6 Medium | Accepted: the app's own not-found, error and global-error pages; no `style` anywhere (X2); the global-error page's scripts are refused and the note says so; a test reads the build's list of pages made ahead of time; the browser loads the not-found page |
| D7 Medium | Accepted: section 4's first paragraph (headers deleted before the framework), the list of what the app may not use with a file-reading test, `/_next/image` answered 404 |
| D8 Medium | Accepted: the console's methods are replaced before the framework loads; in production the text is dropped for one log line; cases on the captured output |
| D9 Medium | Accepted: cases added for each row of the reviewer's table. One rule stays untested and says so (F5, P23) |
| D10 Medium | Accepted: "What the build touches" in section 7 |
| D11 Medium | Accepted: the browser cases, ADR 0002 and the threat model are in part one; part one leaves the dashboard out of the existing image |
| D12 Low | Accepted but for one point: `http` to the API in production is **accepted and recorded**, not refused (section 6; decisions row 72). The rest is in the settings table |
| D13 Low | Accepted: X2 is called a net, is widened, and names its own exclusion; X3 covers `href` and `src`; section 1 says #155 is not met here |
| D14 Low | Accepted: the cases are added; what to do with override characters is left to U11 and said so |
| D15 Low | Accepted: F9 removes `server` and `x-powered-by`; the sentence is narrowed to answers the process makes itself; H10 for `cache-control`; no reporting, recorded (row 72); a sentence each on `'self'` and on compression |
| D16 Low | Accepted: `/healthz` is GET only and says it is liveness only. What compose's health check uses is part two's |
| D17 Note | Accepted: an empty header counts as none (F4, P3); headers from the raw list (F3, P4); the boundary test's reach (section 6); the reading of "a component test" (section 8) |

---

## The narrow second review: "Narrow review: the two High findings of the design review of M4 unit U6"

Asked for because a gate is not passed while a High finding is open.
A different independent agent, shown the revised note, checked only
the fixes for D1 and D2. Its report, as handed back and not edited:

- **Date:** 2026-12-20. Reviewer: an independent agent that did not write the note or the first review.
- **Verdict:** D1 is fixed. D2 is fixed in the rule's text, with a new problem: cases S1 to S3 as the note sets them up pass whether or not the dashboard appends anything and whether or not it is trusted (N1).

## What was read, run and not checked

**Read**
- `/tmp/review-u6n/docs/design/notes/m4-u6-dashboard-skeleton.md`, sections 2 to 4 (F1–F14, P1–P23, "What the API counts…", S1–S4), plus the settings table of section 6 where it bears on S1–S4.
- `/tmp/review-u6n/docs/reviews/2026-12-20-design-m4-u6-dashboard-skeleton.md` (D1, D2, D3 and the author's response).
- `@fastify/proxy-addr` 5.1.3 `index.js` and `@fastify/forwarded` 3.1.2 `index.js`, in full.
- `apps/api/src/server.ts` (the `trustProxy` setting), `config.ts` (`PSA_TRUSTED_PROXIES`), `auth.ts` (`sourceOf`).

**Run** (Node 22.23.5, Linux 6.18, Fastify 5.12.8 from the repo copy, loopback ports 4570–4573; everything stopped, no listener left; nothing changed in `/tmp/review-u6n`)
- `/tmp/narrow-u6/fwd.mjs`: a forwarder written from the text of F1–F6, F10 and F14 only, with `http.request`, headers passed as a flat raw array, `agent: false` and `connection: close`.
- `raw.mjs`: about 75 hand-written requests over a raw socket, against a bare TCP stand-in that keeps every byte.
- `d2.mjs smuggle`: the same attacks against real Fastify with a `/webhooks/whatsapp` route that records a hit.
- `client.mjs`: what Node's `http` client writes for each method and header form.
- `bytes.mjs`: every byte 0x00–0xff placed in a header value, a header name and the target.
- `d2.mjs d2`, `d2b.mjs`, `d2c.mjs`: S1–S4 against Fastify under several address setups, each also with a forwarder that appends nothing (a control).

**Not checked**
- No dashboard code exists; all results are for my literal reading of the rules.
- HTTP/2, TLS, load, the F10 queue, F8, F11, F12 and the answer side (F9).
- Docker networking.
- macOS: the remark in N1 about `127.0.0.2` there is from memory, unverified.
- A dashboard server started with `insecureHTTPParser` or `--insecure-http-parser`.
- An API that is not Node. Both ends used the same parser here.

Where the text was silent, the forwarder made these choices. Each is a place the note should speak (N2–N4):
- F2's tests run on lower-cased names from the raw list.
- "A plain decimal number" is `/^[0-9]+$/`.
- "A method that usually has a body" is POST, PUT and PATCH.
- `content-length` goes out once, from the raw list.
- `host` is written explicitly.

## D1: fixed

No request I could build made a second request head, or any byte outside the declared body, reach the upstream.

**Sent and received, byte for byte** (`SM` is `POST /webhooks/whatsapp HTTP/1.1\r\nHost: api\r\nX-Forwarded-For: 198.51.100.7\r\nContent-Length: 0\r\n\r\n`, 97 bytes)

| Sent to the forwarder | Upstream received |
| --- | --- |
| GET, HEAD, DELETE, OPTIONS, POST with `Transfer-Encoding: chunked` and `SM` as the chunk (P6) | Nothing: no connection opened. Client got 400 `malformed`. Against Fastify the webhook route was never hit |
| `tRANSFER-eNCODING: chunked`; `Transfer-Encoding: identity` | Nothing; the forwarder's 400 |
| `Transfer-Encoding : chunked`; a folded line ` Transfer-Encoding:`; an empty value; a `\x0b` before `chunked`; `X-A: a\nTransfer-Encoding: chunked` | Nothing; Node's own bare 400 before the handler |
| `Transfer_Encoding: chunked` | One head, the header passed as an ordinary one, no body. Node does not read it as framing |
| GET, HEAD, DELETE, OPTIONS, POST, PUT, TRACE, PROPFIND with `Content-Length: 5` and `hello` (P7) | `<METHOD> /api/v1/x HTTP/1.1\r\nContent-Length: 5\r\nx-forwarded-for: 127.0.0.1\r\nhost: 127.0.0.1:4571\r\nconnection: close\r\n\r\nhello` and nothing else |
| POST with no `content-length`; POST with `Content-Length: 0` (P8) | One head with `content-length: 0`, no body |
| `GET … Content-Length: 5\r\n\r\nhello` then `SM` (length smaller than bytes sent) | One head and `hello`. The dashboard's own server parsed `SM` as a second request to itself and answered 404, since its target does not start with `/api/` |
| `GET` with no length, then `SM`; the same with `Expect: 100-continue` | One head, no body; `SM` answered 404 by the dashboard |
| Two valid requests in one write (POST with body, then GET) | Two upstream connections, one request each |
| `GET … Content-Length: 200` then only `SM`, client closes (length larger than bytes sent) | Head, then the 97 bytes as body, then the connection destroyed. Fastify saw one request (GET, HEAD) or none (DELETE, OPTIONS, POST); the webhook was never hit |
| The same, client stalls instead | The same bytes on one connection, which is never reused |
| `Content-Length: 9007199254740993` (above 2^53) | Forwarded as sent; the bytes after the head are the declared body |
| `Content-Length:` `+5`, `-5`, `5,5`, `5, 5`, `0x5`, `5e0`, empty, 23 digits, `18446744073709551616`, a control byte | Nothing; Node's bare 400 |
| `Content-Length: 05` | Forwarded as `05`; both ends read 5 |
| `Content-Length:` with spaces or a tab around `5` | Forwarded as `5`; the parser strips the whitespace before `rawHeaders` |
| `Content-Length` twice (same value; different case and value); `Content-Length` with `Transfer-Encoding` | Nothing; Node's bare 400 |
| `Expect: 100-continue` with a body | Node answers `100 Continue` itself; upstream gets one head without `expect`, then `hello` |
| `Expect: banana` | Nothing; Node answers 417 itself |
| `Connection: Upgrade` with `Upgrade: websocket` and `SM`; `CONNECT` and `SM` | Nothing; socket destroyed |
| `Upgrade: websocket` alone; `Upgrade: h2c` with `Connection: close` | Nothing; 400 `malformed` |
| `Connection: content-length`; two `Connection` headers, the second `x-forwarded-for` | Nothing; 400 |
| `Connection: Keep-Alive, CLOSE` | Forwarded, without the header |
| HTTP/1.0 POST with no length, then `SM` | A connection opened and no byte written; Node's 400 for data after a closing message |

**Why it holds**
- Node's client, given an explicit `content-length`, wrote the head and then exactly the body for GET, HEAD, DELETE, OPTIONS and POST, and added no `transfer-encoding`. This held with array headers and with object headers plus `flushHeaders`. HEAD showed nothing odd; Fastify answered it and the answer came back with no body.
- The first review's fault still reproduces without that header: object headers, no `content-length`, body written, gives `GET /p HTTP/1.1\r\nHost: …\r\nConnection: close\r\n\r\nhello`. F6 is what removes it.
- The dashboard's parser bounds the body at the declared length, so "exactly the bytes that arrive" cannot exceed it.
- A short body cannot be completed by a later request, because F10 forbids reuse and F13 aborts.

**Header names and values (question 2)**
- **Values:** the parser refuses 0x00–0x08, 0x0a–0x1f and 0x7f. The 224 it accepts (tab, 0x20–0x7e, 0x80–0xff) arrived upstream byte-exact.
- **Names:** only token characters pass; they arrived exact, case kept.
- **Target:** only 0x21–0x7e pass, exact, `#` included.
- No byte the server parser accepts made Node's client throw, so there is no crash path there.
- The client itself refuses CR, LF, NUL and characters above 0xff in a value (`ERR_INVALID_CHAR`) and a bad name (`ERR_INVALID_HTTP_TOKEN`), so nothing can be injected through the raw list.
- A duplicate `content-length` in any case mix never reaches the handler.
- Two `Host` headers are both dropped and one is written.

## D2: fixed in the rule, with a new problem in the cases

**The rule is correct.** `alladdrs` builds `[socket, header entries right to left]`, cuts the list at the first address the trust function refuses, and `proxyaddr` returns the last element. That is the note's sentence. Two tails are unstated (N5).

**The expected values are right, S3 included, but only in a setup the note does not describe.** Measured: a forwarder listening on `127.0.0.2` connects to an API on `127.0.0.1` from `127.0.0.1`. It did so even when the API listened on `127.0.0.2`. The address a process listens on is not the address it connects from.

| Setup | S1 / S2 / S3 | The same with a forwarder that appends nothing |
| --- | --- | --- |
| The note's: API trusts `127.0.0.2`, dashboard listens on `127.0.0.2`, client from `127.0.0.1` | `127.0.0.1` ×3 (API's peer is `127.0.0.1`, untrusted; header never read) | `127.0.0.1` ×3: identical |
| The note's, S4 (`127.0.0.0/8`), S2's header | `203.0.113.9` | `203.0.113.9`: identical |
| The note's, client from `127.0.0.3` | `127.0.0.1` ×3: the API counts the dashboard, not the client | the same |
| Outgoing socket pinned (`localAddress: 127.0.0.2`), client from `127.0.0.1` | `127.0.0.1` ×3, read from the header | `127.0.0.2` / `203.0.113.9` / `203.0.113.9` |
| API on `127.0.0.1` trusting `127.0.0.1`, dashboard listens on `127.0.0.2`, client from `127.0.0.3` | `127.0.0.3` ×3 (S3 sending `203.0.113.9, 127.0.0.1`) | `127.0.0.1` / `203.0.113.9` / `203.0.113.9` |
| That last setup, trusting `127.0.0.0/8` | `127.0.0.3` / `203.0.113.9` / `203.0.113.9` | — |

So in the note's setup all four cases pass with F4 removed, and pass while the dashboard is not trusted at all. They do not show what the note says they show.

## New findings

### N1 — Medium — S1 to S4 as set up cannot fail, and the note names the wrong address

- **Evidence:** the tables above (verified).
- **Why not High:** the rule and the product behaviour are right; the fault is in the evidence.
- **Why not Low:** this is the unit's only test of "the dashboard is a trusted proxy". The same confusion in a real deployment (trusting the address the dashboard listens on) leaves every browser counted as the dashboard: one shared sign-in limit for everybody.
- **Second fault:** section 6 has no setting for the dashboard's outgoing address, and section 7 starts the dashboard as its own process. "The API trusting `127.0.0.2`" cannot be made true on loopback without a new setting.
- **Suggested text for the cases:** "with the real `createApiServer` on `127.0.0.1`, trusting `127.0.0.1` alone, which is the address the dashboard's connection to it comes from (the test asserts this from the socket's address as the API sees it); behind a dashboard listening on `127.0.0.2`; called by a client that binds `127.0.0.3`."

| # | The client sends | The API counts |
| --- | --- | --- |
| S1 | No forwarding header | `127.0.0.3` |
| S2 | `x-forwarded-for: 203.0.113.9` | `127.0.0.3` |
| S3 | `x-forwarded-for: 203.0.113.9, 127.0.0.1` | `127.0.0.3` |
| S4 | S2's header, API trusting `127.0.0.0/8` | `203.0.113.9` |
| S5 | S2's header, sent straight to the API from `127.0.0.3` | `127.0.0.3` |

- **Suggested text for the first bullet:** "`PSA_TRUSTED_PROXIES` must hold the address the dashboard's connections to the API come from, which is not always the one it listens on."
- **Also say:** the cases need `127.0.0.2` and `127.0.0.3` to be usable, which Linux gives; whether a Mac does is unverified. Say what the test does when they are not.

### N2 — Low — F6's "a method that usually has one" leaves the client's default in place for other methods

- **Evidence (verified):** with no `content-length` and no body, the forwarder wrote `Transfer-Encoding: chunked\r\n\r\n0\r\n\r\n` for PROPFIND, LOCK and QUERY. Node does this for every method but GET, HEAD, DELETE, OPTIONS, TRACE and CONNECT, POST included when the header is not set.
- **Effect:** valid framing and one request, so not smuggling. It contradicts F6's first sentence, and P8 tests POST only.
- **Suggested text:** "…and every method but GET, HEAD, DELETE, OPTIONS and TRACE is sent `content-length: 0`."

### N3 — Low — F3 and F6 both send `content-length`, and F2 does not say what it is tested on

- **Evidence (verified):** given the header twice in an array, Node's client writes it twice; a Node API then refuses the request. Given a length smaller than the bytes written, the client writes all the bytes. Only the dashboard's parser prevents that.
- **Suggested text:**
  - Add `content-length` to F3's list of headers not passed.
  - F6: "the dashboard writes one `content-length`, the decimal digits of the one that came."
  - F2: "tested on the lower-cased names of the raw list, every occurrence."
  - F7: add `content-length` to what the dashboard may add.
  - A sentence that the dashboard's server is never started with the lenient parser.
  - A sentence that with raw headers the client adds no `host`. Verified: the head went out with none.

### N4 — Low — F2's `content-length` clauses are never answered by the dashboard

- **Evidence (verified):** a malformed or repeated `content-length`, and one sent with `transfer-encoding`, are refused by Node before the handler: a bare `400`, `Connection: close`, no body, none of section 4's headers. `Expect: banana` gets Node's own 417 the same way.
- **Effect:** the checks are sound defence in depth but unreachable in Node 22, and F2's "400 `malformed`" is not what a client sees. Section 4's list of Node's own answers ("a 400 or 431") omits the 417. No case covers a bad `content-length`.
- **Suggested change:**
  - Say that Node answers these.
  - Add a raw case: `+5`, `5, 5`, the header twice, and the header with `transfer-encoding`; each gets a 400 and the stand-in receives no byte.
  - Name 417 in section 4, or strip `expect` behind a `checkExpectation` listener.

### N5 — Low — Two cases are missing for what F10 and F13 carry, and P20 is ambiguous

- **Evidence:** F10 now holds up the short-body case, but no case shows two requests on two upstream connections, nor a request cut short. P22 tests only the limits.
- **Suggested raw cases:**
  - `content-length: 200`, 97 bytes that are themselves a request, then the client closes: the stand-in sees one head, at most those bytes, and its connection closed.
  - A next request arrives on a new connection, and each head carries `connection: close`.
  - `content-length: 5`, `hello`, then a second request in the same write: two connections, one head each.
- **P20:** should say `Connection: Upgrade` with `Upgrade: websocket` (socket closed) and add `Upgrade: websocket` alone (400). Both verified.

### N6 — Note — Two tails of the rule in "What the API counts"

- **Evidence (verified with `127.0.0.0/8`):** if every address is trusted, the left-most entry of the header is counted (`127.0.0.9` was). An entry that is not an address counts as untrusted and is returned as it is (`not-an-ip` was); `sourceOf` then gives `unknown`, one bucket for all such senders.
- **Effect:** both arise only under the wrong setting.
- **Suggested text:** one sentence after the rule: "If every address is trusted, the left-most entry is counted; an entry that is not an address is counted as it stands."

## Contradictions with other rules of sections 2 to 4 (question 4)

None that changes behaviour. The ones found are in the findings above:
- F6 against its own first sentence (N2).
- F3 against F6, and F7's list against F6 (N3).
- F2's "400 `malformed`" against section 4's sentence on Node's own answers (N4).
- The S setup against section 6's settings and section 7's own-process rule (N1).

Section 2's "with the framing rule F6, one request in is at most one request out" holds by F2, F6 and F10 together, and should name all three.

Scripts and raw output are in `/tmp/narrow-u6` (`fwd.mjs`, `raw.mjs`, `raw.out`, `client.mjs`, `bytes.mjs`, `d2.mjs`, `d2b.mjs`, `d2c.mjs`).

---

## Author's response to the narrow review

Both High findings are fixed by its verdict. Its new findings are
answered in the note; **these last changes were checked by the author
only.** The reviewer's scripts were in a scratch directory and are not
kept; the cases of the note are what holds the behaviour from here.

| Finding | Response |
| --- | --- |
| N1 Medium | Accepted as suggested: the setup and the expected values are the reviewer's (API on `127.0.0.1` trusting it, dashboard listening on `127.0.0.2`, client binding `127.0.0.3`), with S5 added and the test asserting the address the API sees the dashboard from. The first bullet names the address connections come from. Where the addresses cannot be used the test fails; it is not skipped |
| N2 Low | Accepted: F6 names the five methods sent no length; P8 adds PROPFIND and looks for no `transfer-encoding` |
| N3 Low | Accepted: `content-length` is in F3's list and written once by F6; F2 says what it is tested on; F7's list; the lenient parser; `host` written by the dashboard |
| N4 Low | Accepted: F2 says Node answers those itself; case P8a; section 4 names the 417 |
| N5 Low | Accepted: cases P8b, P8c, and P20 split into P20 and P20a |
| N6 Note | Accepted: the sentence is added after the rule |
