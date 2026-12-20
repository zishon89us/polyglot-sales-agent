# Gate 4 review: the dashboard app's skeleton (M4 unit U6, part one)

Date: 2026-12-20. Reviewed: the part's code commit (`8c0cdb2`). The
reviewer was an independent agent that did not write the code, working
in a copy of the repository with the app built, a browser at hand and
no network. The report is below as handed back, not edited; the
author's response follows it.

---

## The report: "Gate 4 review: M4 unit U6 part one, the dashboard app's skeleton"

- **Date:** 2026-12-20. Reviewer: an independent agent that did not write the code.
- **Commit reviewed:** `8c0cdb2e2dbb9a323ea36b82f1fa0427b03fd841` (`feat(dashboard): the app's skeleton behind a forwarder of its own`), in `/tmp/review-u6`. `git status --short` was empty at the end; every probe file and mutant was removed or restored.
- **Verdict:** no High finding. Two Medium, nine Low, seven Notes. "One request in is at most one request out" and "the source cannot be named by the browser" held against everything I sent.

## What I ran, with the counts I saw

| Command | Result |
| --- | --- |
| `pnpm -s run typecheck` | exit 0, no output |
| `vitest run apps/dashboard/server/forward.test.ts` | 39 passed |
| `vitest run apps/dashboard/server/source.test.ts` | 6 passed |
| `vitest run apps/dashboard/server/config.test.ts` | 17 passed |
| `vitest run apps/dashboard/app.test.ts` | 12 passed |
| `vitest run apps/dashboard/boundary.test.ts` | 39 passed |
| `vitest run apps/dashboard/components/untrusted-text.test.tsx` | 12 passed |
| `vitest run packages/core/src/log.test.ts` | 23 passed |
| `PSA_BROWSER=/usr/bin/google-chrome pnpm -s run browser` (once) | 11 passed |
| `pnpm -s run lint` | exit 0, 542 files, 2 infos |

Also run:
- **Probe tests of my own** under `apps/dashboard/server/` (deleted), using `standIn`, `dashboard`, `raw` and `request`:
  - 24 odd request forms;
  - every byte 0x00–0xff in the target, a header value and a header name;
  - 20 odd upstream answers;
  - the queue with `atOnce: 1` over nine error, abort and timeout paths;
  - the early 413 in three shapes, 20 times each;
  - the real `createApiServer` behind the dashboard;
  - a self-signed TLS stand-in.
- **The real `server.ts` as a production process:** 72 odd requests, a taken port, a host that does not resolve, and an API that answers status `099`.
- **Mutants:** 116 in `server/*.ts` and `server.ts`, each against all six dashboard test files, plus 2 mutants of the test setup in `source.test.ts`.
- **Type-check coverage:** type errors planted in `app/`, `browser/`, `test/` and `server/*.test.ts` were all reported by `pnpm run typecheck`, then removed.
- **Licences:** `pnpm licenses list --prod --filter @polyglot-sales-agent/dashboard --json`.

## What I did NOT check

- IPv6: the sandbox has none (`listen EAFNOSUPPORT ::`). The `host` header for an IPv6 API is by reading only.
- Docker: the image was not built. `--filter '!…'` and `.dockerignore` are by reading.
- The CI job was not run. `pnpm audit` was not run (no network).
- Mutants of `app/` or `components/` (a rebuild is not allowed). The browser cases were run once, unmutated, so I did not verify that the `Origin` case fails under `no-referrer`.
- `make check`, `make build`, the self-test script (read only).
- A typecheck on a clean clone with no `.next` and no `next-env.d.ts`.
- F5 (no socket address), as the note says.
- The queue at its real figures (64 / 256) or under load.
- A browser other than Chrome.
- The publish dates in the ADR's dependency table.

## Findings

### G1 — Medium — When the dashboard cannot listen, it exits 0 with no `could-not-start` line

**Evidence (run).** `server.ts` started on a port already taken, and again with `PSA_DASHBOARD_HOST=secret-host-name.invalid`. Both times:
- exit status 0;
- output was one `info` and two `error` lines of `framework-output`, with no code;
- no `could-not-start`, no `listening`.

**Why.**
- `server.listen` reports failure as an `error` event; `server.ts:23` has no listener, and the `try` at `server.ts:15-40` cannot catch it.
- Next.js installs its own `uncaughtException` and `unhandledRejection` listeners (`next/dist/server/node-environment-extensions/process-error-handlers.js`). They only print, through the replaced console. The event loop then empties and Node exits 0.
- `config.ts:60` accepts any non-blank host (`"not a host"`, `"*"`, `"127.0.0.1:80"` all pass), so a mistyped host lands here and not in section 6's refusal.

**What it costs.** A supervisor that restarts on failure sees success, and the operator sees two lines that say nothing. Section 6 promises that a wrong setting stops the process with a message naming the setting.

**Suggested fix.**
- `server.on("error", …)` before `listen`: log `could-not-start` with `errorCode`, exit 1.
- A test: start with a taken port, expect exit 1 and the line.
- Say in the note that the framework installs process-level error listeners, and decide what the process does on an uncaught exception (see G4).

### G2 — Medium — The rule "these headers are deleted before the framework sees the request" has no test that can fail

**Evidence (mutants).** Removing any one of the seven names from `NOT_FOR_THE_FRAMEWORK` (`serve.ts:11-19`) left all 125 tests passing: `forwarded`, `x-forwarded-for`, `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-port`, `x-real-ip`, `content-security-policy-report-only`.

**Why.**
- `app.test.ts:101-114` sends forged headers and asserts the page does not contain them. The placeholder page reflects no header, so it passes either way.
- The report-only case cannot fail because `content-security-policy` is overwritten and Next.js reads that one first. That overwrite is tested: its mutant is killed.

This is the same class as the narrow review's N1: the response to D7 is in the code, but the evidence for it cannot fail. Nothing is exploitable today (no server action, no page that reflects).

**Suggested fix.** In `forward.test.ts`, let the harness's stand-in framework record `request.headers`. Assert that none of the seven is present and that `content-security-policy` is the answer's policy.

### G3 — Low — An API status below 100 throws inside the forwarder; the browser's request then hangs

**Evidence (run).**
- Stand-in answers `HTTP/1.1 099 Odd`. In-process: `RangeError: Invalid status code: 99` at `forward.ts:280` (`response.writeHead`), uncaught.
- Real process: it survives because of Next.js's listener (G1). It logs two `framework-output` error lines. The client got no byte in 4 s and would wait until it gave up. `/healthz` still answered, and the queue slot was returned.

Only the API can cause it, so it is not a crash a client can cause.

**Suggested fix.** Wrap `writeHead` in a `try`: on failure destroy the answer and call `fail`. Add a case.

### G4 — Low — F12's case cannot fail

**Evidence (mutants).** Removing both destroy handlers (`forward.ts:325-330`), or only the `close` one, left 125 passing. P15 asserts only that the body is short or lacks the last chunk; without the destroy the client hangs and the same assertions hold.

The property "a short body is never passed as a whole one" held in both mutants (the pipe never ends the answer). What the test does not hold is "the browser's connection is destroyed".

**Suggested fix.** Assert `sent.ended === false` and that the client's connection closes well inside `quietMs`.

### G5 — Low — The console rule is tested for `log` and `warn` only

**Evidence (mutants).**
- Leaving `console.error` unreplaced: survived.
- Leaving `info`, `debug`, `trace`, `dir` and `table` all unreplaced: survived.
- No request in `app.test.ts` makes the framework call `console.error`.

**Evidence (probe, unmutated code).** `OPTIONS *` makes the framework answer 500 and log at `error`; the line was a log line with no text. Over 72 odd requests every output line parsed as a dashboard log line and none held the marker.

**Evidence (grep).** The production runtimes (`app-page*.runtime.prod.js`, `server.runtime.prod.js`, `.next/server`) call only `console.error`, `log`, `warn` and `debug`. `group`, `assert`, `time*` and `count` are not replaced and not used on that path.

**Suggested fix.** Add `OPTIONS * HTTP/1.1` to the printing case and assert a line with `"level":"error"`. Or replace every function-valued property of `console`.

### G6 — Low — One page is cacheable and names the framework; redirects carry no `cache-control`

**Evidence (probe, production).**
- `GET /_global-error` answers 500 with `Cache-Control: s-maxage=31536000`, `x-nextjs-cache: HIT`, `x-nextjs-prerender: 1` (twice), `x-nextjs-stale-time: 300`, and 13 scripts with no nonce.
- The framework's 308 (`/a/` → `/a`) and 307 (`RSC: 1` → `/?_rsc`) carry no `cache-control`.

H10 says a page is `no-store`; H9 names only `x-powered-by` and `server`. Nothing personal is in these answers.

**Suggested fix.** Answer `/_global-error` 404 in `serve.ts` (as `/_next/image` is), or state the exception in H9 and H10. Add the redirect to H10's table.

### G7 — Low — `PSA_API_URL` and the listen host: refusals that mislead, and values not refused

**Evidence (run of `readConfig`).**
- `http://api:80` and `https://api:443` are refused, with the message "…a host, perhaps a port". `config.ts:45` compares the text with `url.origin`, which drops a default port.
- `http://api:0` is accepted; every request is then a 503.
- `PSA_DASHBOARD_HOST` takes any non-blank text (G1).
- Correctly refused: userinfo, path, query, fragment, upper case, `127.1`, a zone id, surrounding whitespace. No message repeated a value.

**Suggested fix.** Compare against `url.host` built with the port as written, or say "leave out the scheme's default port". Refuse port 0. Check the host with `net.isIP` or a hostname pattern.

### G8 — Low — Parts of F1 and section 6 are untested and missing from "Not tested"

**Evidence (mutants that survived).**
- `path: decodeURI(request.url)`. P1's `%2F` is not touched by `decodeURI`, so "byte for byte" is not pinned for an encoded unreserved character.
- Always plain `http` (ignoring `secure`).
- `host` with no brackets for IPv6.
- `host` always with the port.

**Evidence (probe).** With `secure: true` against a self-signed stand-in: 503, code `DEPTH_ZERO_SELF_SIGNED_CERT`, nothing reached the stand-in. So the certificate check holds; it is only untested.

Section 6 says "no setting turns that off". Node's own `NODE_TLS_REJECT_UNAUTHORIZED=0` does, as for any Node process; worth a word.

**Suggested fix.** A P1 variant with `%41` and `%2e`. A unit test of the `host` value for `::1` and for ports 80 and 443. Either a TLS case or a line in section 7's "Not tested".

### G9 — Low — Where the note and the tests disagree

- **Section 7:** "a test fails if `git status` shows a change after a build". `app.test.ts:189-215` checks the keys of `tsconfig.json` and `git check-ignore` of two paths. It never runs `git status`. (In the reviewed copy the tree was clean with a build present.)
- **P19:** "404 from the API each". `source.test.ts:93` accepts 403 or 404. My probe got 404 for every target, with and without `Origin`; the slack is not needed.
- **Section 4:** "`POST /healthz` is the framework's 404". `app.test.ts:120` accepts 404 or 405.
- **Section 4:** "a request for a missing image". The printing case uses a missing static file instead.
- **`pages.browser.ts:137`:** titled "the page may not be put in a frame, and may call no other origin". It tests only the call. Framing is held by header assertions elsewhere, not in a browser.

**Suggested fix.** Tighten each assertion or correct each sentence.

### G10 — Low — The boundary scan: two false negatives

- **File types.** `SOURCES` takes `.ts`, `.tsx`, `.css` and `.json` (`boundary.test.ts:23`). The dashboard's `tsconfig.json` sets `allowJs: true`, and Next.js bundles `.js`, `.jsx` and `.mjs`. A `components/x.jsx` with `dangerouslySetInnerHTML` is read by neither this scan nor the type check (Biome still lints it).
- **The exempt folders.** `browser/` is exempt from X2, and `test/` and `browser/` from the feature and import rules, by folder name. No rule stops `app/` or `components/` importing from them. So the exemption is justified, but not bounded.

**Suggested fix.** Add `js|jsx|mjs|cjs` to the scan. Add an import rule: no file outside `browser/`, `test/` and `*.test.*` imports from `browser/` or `test/`.

### G11 — Low — `could-not-start` prints any error's words, not only a setting's (by reading, not run)

`server.ts:38` writes `error.message` for anything thrown in the `try`, which includes `import("next")` and `app.prepare()`. The comment at line 36 says "named by its setting, never by its value". A framework error (no build, for instance) would print the framework's words, likely with a path, as a line that is not a log line.

**Suggested fix.** Print the message only for an error `readConfig` threw (a class or a flag); otherwise print the code alone.

### G12 — Note — What is in the existing image

- `COPY . .` still copies `apps/dashboard` sources. `.dockerignore` drops `**/.next` and `**/*.test.ts`, but not `*.test.tsx`, `browser/` or `test/`. Only the dashboard's dependencies are left out.
- "The dashboard is not in this image" is true of the framework, not of the files.
- No other workspace package imports the dashboard, so by reading the filter removes nothing another process needs. Not built.

### G13 — Note — Limits that are Node's defaults or absent

- **Server defaults** (Node 22.23.5): `headersTimeout` 60 s, `requestTimeout` 300 s, `keepAliveTimeout` 5 s, no connection cap. The note promised none; say so.
- **F11's deadline ends at the status.** An API that sends a status and stalls holds a slot until the browser leaves.
- **Wedging the queue.** By F10 and F11 as written, 320 requests that declare a body and send none would fill 64 + 256 for up to 30 s (the API's own body timeout may free them sooner); not run at that scale. With `atOnce: 1` my probe showed the slot returned on every path:
  - timeout in flight, and while queued;
  - client abort while queued, in flight, and mid-body;
  - upstream reset;
  - a stalled body;
  - a burst.
  
  At most one upstream connection was open at once.
- **Shutdown.** `SIGTERM` calls `closeAllConnections()` at once; requests in flight are cut.

### G14 — Note — Small things on the answer side (probes)

- An answer with `Connection: close, x-foo` and `x-foo: …` passes `x-foo` on. F9 strips the fixed list only. Harmless with this API.
- A 204 with `Content-Length: 5` passes the length on.
- An API `101` is a 503 only after the full wait (code `timeout`).
- `100` and `103` are swallowed and the final answer passes.
- Trailers are dropped.
- `Content-Length` with `Transfer-Encoding`, a doubled length, a bad header name or a control byte from the API are each a 503 with an `HPE_*` code.
- An API-sent HSTS, CSP or `Referrer-Policy` is stripped in development too, because `SECURITY_HEADER_NAMES` is built from the production set. That is right.
- `Content-Security-Policy-Report-Only` and `Access-Control-Allow-Origin` from the API pass through.

### G15 — Note — The dashboard's type settings fit a bundler, and `server.ts` is run by Node

`apps/dashboard/tsconfig.json` sets `module: esnext` and `moduleResolution: bundler` for every file. Under those, an import with no extension type-checks in `server/*.ts` but fails when Node runs it. The spawned-process tests would catch it. Not a fault today.

### G16 — Note — `.env.example`

- The command given, `node --env-file=.env apps/dashboard/server.ts`, refuses to start unless `NODE_ENV=production` is in the environment. The comment says so, but no line sets it.
- `pnpm --filter @polyglot-sales-agent/dashboard start` sets it and is not mentioned.

### G17 — Note — CI and dependencies

- **CI.** `playwright-core install --with-deps chromium` downloads a browser and system packages at CI time. It is pinned only by the driver's version; the ADR says this is not verified. The actions are pinned by hash.
- **Root test run.** Root `vitest run` does not pick up `browser/*.browser.ts` (the include is `*.test|spec.*`). No test file exists under `.next`.
- **`sharp`.** `pnpm-lock.yaml` holds no `sharp` and no `@img/*`; its only mention is the `ignoredOptionalDependencies` entry. The copy's `node_modules/.pnpm` has a stale `sharp@0.35.6` and a second `next` directory that links it. The dashboard links the lockfile's `next`, which has no `sharp`. That is residue of the copy, not of the commit.
- **Licences.** Read from `node_modules`: `next` 16.5.3, `react` and `react-dom` 19.3.1, `@types/react` 19.3.4 and `@types/react-dom` 19.3.0 are MIT; `playwright-core` 1.66.1 is Apache-2.0; `@axe-core/playwright` and `axe-core` 4.14.1 are MPL-2.0. All match the ADR.
- **"16 more packages".** `pnpm licenses list --prod` gives 19 packages, so 16 beside the three. The licences are MIT, Apache-2.0, ISC, BSD-3-Clause and CC-BY-4.0 (`caniuse-lite`), as the ADR says. The count holds for linux-x64 and includes both the glibc and musl builds of `@next/swc` and `@next/safe-image-optimization`.

### G18 — Note — Other observations

- `OPTIONS *` gets the framework's 500 and one `error` log line per request: any client can write error-level lines, with no text of its own.
- `GET http://other.example.com/x` (absolute form) gets a 308 whose `Location` is that absolute address. A browser does not send that form, so it is not an open redirect. `//host/` and `/\host` redirect to a path on the same origin.
- A client that half-closes after its request still got its answer.
- Node's own warnings and anything written straight to `process.stderr` are outside the console rule. None appeared in my runs.
- `Host` is still a header the browser chose and the framework reads. Section 4's "decides nothing by a header a browser chose" is true of the forwarding headers only.
- Lint runs before the build and reads nothing the build writes: Biome follows `.gitignore`, which holds `.next/` and `next-env.d.ts`.
- The self-test's new step cleans up before the next plant (`plant` calls `cleanup`).
- Next.js reads `rawHeaders` only for native middleware or proxy (`next-server.js:1240`), which the app has none of and the boundary test forbids. Deleting from `request.headers` is enough today.

## The mutant table

116 code mutants: 85 killed, 31 survived. The 2 test-setup mutants were both killed. Abbreviations: F = `server/forward.test.ts`, S = `server/source.test.ts`, C = `server/config.test.ts`, A = `app.test.ts`.

| Mutant | Result | By |
| --- | --- | --- |
| F2: drop the transfer-encoding refusal | killed | F |
| F2: drop the upgrade refusal | killed | F |
| F2: allow any connection token | killed | F |
| F2: second net accepts a repeated or malformed length | killed | F |
| F3: stop dropping `connection`, `keep-alive`, `proxy-authorization`, `proxy-connection`, `te`, `trailer`, `expect`, `host`, `forwarded`, `x-forwarded-for`, `x-forwarded-host`, `x-forwarded-proto`, `x-forwarded-port`, `x-real-ip` (14 mutants) | killed | F |
| F3: stop dropping `content-length` | killed | F, S |
| F3: stop dropping `proxy-authenticate` | **survived** | — |
| F3: remove `setHost: false` | **survived** (equivalent with a raw header list) | — |
| F3: do not write `host` | killed | F, S |
| F4: socket address first | killed | F, S, A |
| F4: ignore what came | killed | F, S, A |
| F4 removed: no `x-forwarded-for` written | killed | F, S, A |
| F4 removed: the client's header passed through | killed | F, S, A |
| F1: method always GET | killed | F |
| F1: path through `decodeURI` | **survived** | — |
| F6: no `content-length: 0` for POST | killed | F |
| F6: GET gets `content-length: 0` | killed | F |
| F6: TRACE gets `content-length: 0` | **survived** | — |
| F6: a length of 0 counts as a body | **survived** (near-equivalent) | — |
| F7/F10: no `connection: close` to the API | killed | F |
| F10: keep-alive agent, `connection: close` still sent | **survived** (equivalent while the header is sent) | — |
| F10: keep-alive agent and no `connection: close` | killed | F |
| F10: no limit at once | killed | F |
| F10: no limit on waiting | killed | F |
| F10: slot never returned | killed | F |
| F10: no `retry-after` | killed | F |
| F10: `start` does not check `settled` | **survived** (covered by `leaveQueue`) | — |
| F10: a timed-out request stays in the queue | **survived** (covered by the `settled` check) | — |
| F8: no `connection: close` after an early answer | killed | F |
| F8: never treat an answer as early | killed | F |
| F8: no `unpipe` | **survived** | — |
| F9: stop removing `connection`, `keep-alive`, `server`, `x-powered-by` (4) | killed | F |
| F9: stop removing `proxy-authenticate`, `transfer-encoding`, `trailer`, `upgrade` (4) | **survived** | — |
| F9: do not override the API's security headers | killed | F |
| F9: no security headers on a forwarded answer | killed | F, A |
| F9: remove `flushHeaders` | killed | F |
| F9: status always 200 | killed | F, S |
| F9: `set-cookie` reduced to the first | killed | F |
| F11: no abort of the API request | killed | F |
| F11: deadline 1000 times longer | killed | F |
| F11: log the error's text | killed | F |
| F12: remove both destroys | **survived** | — |
| F12: remove the `close` destroy only | **survived** | — |
| F13: remove the abort | killed | F |
| F5: forward with no socket address | **survived** (the note says untested) | — |
| F2: the 400 without `connection: close` | **survived** | — |
| F14: no upgrade handler | killed | F |
| F14: no connect handler | **survived** (Node closes a CONNECT itself) | — |
| Own answers without `cache-control` | killed | F |
| Own answers without security headers | killed | F |
| `/healthz` without `cache-control` | killed | F |
| `/healthz` without security headers | killed | F |
| `/healthz` for any method | killed | F, A |
| `/healthz` by prefix | killed | F, A |
| Route on `/api` with no slash | killed | F |
| Route case-insensitive | killed | F |
| Drop the `/_next/image` 404 | killed | F |
| Framework keeps `forwarded`, `x-forwarded-for`, `-host`, `-proto`, `-port`, `x-real-ip`, `content-security-policy-report-only` (7) | **survived** (G2) | — |
| Framework reads the browser's own CSP header | killed | A |
| No security headers on the framework's answers | killed | A |
| Framework failure not answered | **survived** | — |
| H4: pages get `no-referrer` | killed | A |
| H4: non-pages get `same-origin` | killed | F, A |
| H8: HSTS in development too | killed | F, A |
| H8: HSTS never | killed | F, A |
| H1: constant nonce | killed | A |
| H1: nonce of 8 bytes | killed | A |
| H1: `'unsafe-inline'` in `style-src` | killed | A |
| H2: other policy loosened | killed | F, A |
| H5: `SAMEORIGIN` | killed | F, A |
| H6: drop `cross-origin-resource-policy` | killed | F, A |
| H7: drop `permissions-policy` | killed | F, A |
| H3: drop `nosniff` | killed | F, A |
| Console: a no-op in production | killed | A |
| Console: prints the text in production | killed | A |
| Console: `warn` not replaced | killed | A |
| Console: `log` not replaced | killed | A |
| Console: `error` not replaced | **survived** (G5) | — |
| Console: `info`, `debug`, `trace`, `dir`, `table` not replaced | **survived** (G5) | — |
| Config: accept `NODE_ENV` other than production | killed | C, A |
| Config: accept a path or userinfo | killed | C, A |
| Config: accept another scheme | killed | C |
| Config: accept a blank host | killed | C |
| Config: accept any port text | killed | C |
| Config: keep IPv6 brackets | killed | C |
| Config: https default port 80 | killed | C |
| Forward: `host` with no brackets for IPv6 | **survived** (G8) | — |
| Forward: `host` always with the port | **survived** (G8) | — |
| Forward: always plain http | **survived** (G8) | — |
| `server.ts`: the message includes a setting's value | killed | A |
| Test setup: S1–S3 with the API trusting `127.0.0.2` | killed | S |
| Test setup: S1–S3 with the API trusting nothing | killed | S |

## What holds, by evidence

- **One request in is at most one request out.**
  - 24 request forms, pipelining included: one upstream connection and one head per forwarded request, each with `connection: close`.
  - `Transfer-Encoding` in any case: 400, nothing sent.
  - An HTTP/1.0 POST with no length followed by a second request: 400, no byte written upstream.
  - Byte sweep: only 0x21–0x7e pass in a target; tab, 0x20–0x7e and 0x80–0xff in a value; token characters in a name. All arrived unchanged, and none made the client library throw.
- **The source cannot be named by the browser, given the right trusted list.**
  - Removing F4 either way fails S1–S3.
  - The two wrong trust settings fail S1–S3, so the narrow review's N1 is fixed in the tests.
  - On one loopback address the client's entry is counted, as the note and `.env.example` say.
- **F8.** The early 413 arrived whole 60 times out of 60: 20 with the test's shape, 20 with a client still writing 64 KiB every millisecond, 20 with 8 MiB in one write.
- **F10.** The slot came back on every path tried, and no more than the limit was open (G13).
- **F11, F13.** Timeout and abort close the API's connection (mutants killed).
- **No file outside the app is served.** 22 traversal targets (`..`, `%2e%2e`, `..%2f`, `..%5c`, `/.next/…`, `/server.ts`, `/package.json`, `/.env`, `/_next/server/…`): each a 404 or a same-origin 308, none with file content or a stack trace in the body.
- **The log in production.** Over 72 odd requests every line was a dashboard log line and none held the marker; a forwarded failure logs a code only.
- **Headers.** H1–H8 are exact on pages, static files, redirects, forwarded answers, `/healthz`, the 400, the 404 and the 503. Every header mutant was killed. An API-sent policy cannot override the dashboard's.
- **TLS to the API is verified** (probe; untested in the suite).
- **Config.** Every refusal of section 6 is killed by a mutant, and no message repeated a value.
- **Browser cases.** 11 of 11 passed in Chrome: nothing refused on either page, injected inline script, handler and foreign script refused while the app's script ran, `Origin` on the page's POST equal to the page's origin, no axe violation, 360 px.
- **Type check and lint** cover every dashboard file (planted errors in four folders were all reported). The scanners changed in three other packages only skip `.next`.
- **Fixtures.** Emails are at `example.com`, the test password carries `local-only`, and addresses are documentation ranges.
- **Documents.** The licences, the "16 more packages", the 330 lines, T61–T63 and row 72 match what I measured, with the exceptions in G6, G9 and G12.

---

## Author's response

No High finding, so no second review was asked for. **Every fix below
was checked by the author only:** by the tests named, and for G1, G2
(two of the seven names), G4, G5 and G8's first point by putting the
reviewer's mutant back and seeing a test fail.

| Finding | Response |
| --- | --- |
| G1 Medium | Fixed. `server.ts` listens for the server's `error` before it listens: a `could-not-start` line with the code, and exit 1. The listen host must now be an address or a name (`config.ts`). A test starts the process on a taken port and reads the exit code and the line. The note says the framework installs its own listeners for uncaught errors, and what follows: an error nothing catches does not end the process |
| G2 Medium | Fixed in the tests. The stand-in for the framework records the headers it is given; a test sends all seven, finds none, and finds the answer's own policy in place of the browser's |
| G3 Low | Fixed. A status Node will not write is caught: one log line with the code, the API's answer dropped, 503. A case with status 099 |
| G4 Low | Fixed in the test: P15 now also holds that the client's connection closes at once. Removing both destroy handlers fails it; removing one does not, because either alone closes the connection. Kept both |
| G5 Low | Fixed. Every method the console has is replaced, not a list. The printing case adds `OPTIONS *` and looks for a line at the level of an error |
| G6 Low | Fixed for the page: `/_global-error` is 404 from the dashboard, with a case. Not changed for redirects: H10 now says a redirect of the framework's carries no `cache-control` |
| G7 Low | Fixed. A port that is its scheme's own may be written; port 0 and a port above 65535 are refused; the listen host is checked. Cases for each |
| G8 Low | Fixed in part. A case sends a target with encoded unreserved characters and dot segments and reads it back byte for byte; the `host` value has a unit test for IPv6 and both default ports. **`https` to the API stays untested** and is now in section 7's list, with the reviewer's hand probe named. Section 6 names Node's own variable |
| G9 Low | Fixed, each one: section 7 says what the test does and that it does not run `git status`; P19 is 404, but for the one target under `/api/v1`, which the API's guard refuses 403 first (the test now says which); `POST /healthz` is held to 404; the printing case's words match its requests; the browser case's title says only what it tests |
| G10 Low | Fixed. The scan reads `.js`, `.jsx`, `.mjs` and `.cjs` too, and a test holds that there is none today. No file that is not a test may import one of the tests' files |
| G11 Low | Fixed. A wrong setting is an error of its own class, and only that class's words are printed; any other failure to start prints its code alone |
| G12 Note | Fixed: `.dockerignore` leaves `apps/dashboard` out of the existing image whole. Tried without Docker: an install from the lockfile with the folder absent and the filter in place installs the other packages and no `next` |
| G13 Note | Not changed in code. The limits are listed in section 7 of the note |
| G14, G15, G17, G18 Notes | Not changed. The note's sentence about headers a browser chose now says forwarding headers, and that `host` is still the browser's |
| G16 Note | `.env.example` names the command that sets `NODE_ENV` |

Survivors of the mutant table not named in a finding, and what was
done: `proxy-authenticate` on a request and the four one-hop headers of
an answer now have cases; "framework failure not answered" has a case.
Left as they are, each equivalent or covered twice by the reviewer's
own account: `setHost`, the keep-alive agent while `connection: close`
is sent, the two queue checks that cover each other, `unpipe`, the
`connect` handler, a length of zero, the 400's `connection: close`,
TRACE, and F5.
