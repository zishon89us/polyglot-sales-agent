# Status

Living progress log. The agent updates this at the end of every session.

## Current milestone: M3 AI core (U1 to U16 built, and the first part of U17; what each left open is in its follow-up issue)

Exit criteria: grounded multilingual answers pass the eval thresholds; the
eval job runs in CI. The plan is `plans/m3-ai-core.md`. M2 is tagged
`m2-walking-skeleton`; its retro says how each of its criteria was shown.

M0 Inception met its exit criteria on 2026-11-16; see
[`retros/m0-inception.md`](retros/m0-inception.md).

## Done

- 2026-11-16 — Repository bootstrapped on `main` with README, MIT licence and
  `.gitignore` (single direct commit, because an empty repository has no
  branch to open a pull request against).
- 2026-11-16 — Labels (phase, area, priority, `needs-human`), the M0
  milestone and issues #1–#7 created.
- 2026-11-16 — Working agreement and repository scaffold opened as a pull
  request for #1; merged by the maintainer as #8.
- 2026-11-16 — Product vision and personas merged by the maintainer as #9.
- 2026-11-16 — Milestones M1–M6 created. 23 MVP user stories written, each
  opened as its own issue (#10–#32) and assigned to its milestone;
  traceability table started. Merged by the maintainer as #33.
- 2026-11-16 — Branch ruleset for `main` set to active by the maintainer.
- 2026-11-16 — Non-functional requirements and risk register merged by the
  maintainer as #34 and #35.
- 2026-11-16 — M1 issues #37–#44 opened. M0 retro merged as #45.
- 2026-11-16 — Author's own requirements review merged as #56: 12 findings,
  9 stories added (32 in total, issues #47–#55), glossary added.
- 2026-11-16 — Named standards and independent phase-gate review adopted,
  with checklists; merged as #60.
- 2026-11-16 — First independent review of the requirements: 44 findings, 9
  High, all accepted. Merged as #62.
- 2026-11-16 — Channel rules and data-protection obligations researched from
  official sources (#37); pull request #63.
- 2026-11-16 — Positioning and v1.0 scope decided (ADR 0001). Requirements
  rewritten to fix the review findings; story issues synced; opened as pull
  request #72 for #61.
- 2026-11-16 — Second independent review (52 findings, 8 High), two narrow
  verification reviews, and their fixes, all in pull request #72. Gate 1
  passed with 62 Medium and Low findings tracked as issues.
- 2026-11-16 — Pull request #72 merged by the maintainer. Design started
  with `design/state-machines.md` (#126): transition tables for eight
  machines and one order of checks for inbound messages. Thirteen decisions
  were made there and applied to the requirements; it resolves #118, #119,
  #123 and #124.
- 2026-11-16 — Independent verification of the state machines: 33 findings,
  4 High. All four fixed. The handover machine now has an executable model
  that explores event sequences and asserts its invariants. 27 findings
  tracked as issues #128 to #147. Version 1.0 now has 219 acceptance
  criteria.
- 2026-11-16 — Second verification of the state machines: no High defect
  open. It also showed that the document overstated the handover model,
  which checks invariant H2 only; corrected. Remaining findings tracked as
  #148 to #150.
- 2026-11-16 — Pull request #127 merged by the maintainer. First decision
  records written in MADR 4.0.0 form (#38): seven decided, two proposed for
  the maintainer (hosting, model provider). ADR 0004 replaces Redis with a
  jobs table in PostgreSQL; `AGENTS.md` section 3 updated to match.
- 2026-11-16 — ADRs merged as #151. Architecture document written against
  the arc42 section list (#39): context, containers, packages, the pack
  interface, three runtime flows and how the four highest risks are met.
- 2026-11-16 — Architecture merged as #152. Data model written (#40): every
  table with its tenant scoping, the constraints that carry invariants, and
  a personal-data inventory with retention and deletion behaviour. One
  open handover per contact is now a database constraint.
- 2026-11-16 — Data model merged as #153. Threat model written (#42): 58
  threats over nine data flows under the STRIDE headings, with the
  AI-specific ones mapped to the titles of the OWASP Top 10 for LLM
  Applications 2026. Thirteen gaps with no requirement behind them were
  opened as issues #154 to #166, labelled `security`.
- 2026-11-16 — Threat model merged as #167. Eval plan written (#43): 15
  dimensions, the red-team set, dataset rules with a held-out set, graders,
  and how thresholds are set from a baseline the maintainer accepts. No eval
  has been run and no score exists. Six languages proposed (#168).
- 2026-11-16 — Guardrail policy written (#44): 16 rules, with the checks
  before and after the model, the handover topics and the fixed texts, each
  naming how it is enforced and tested. It settles findings #120, #121 and
  #122, the reply-content rule #159 and open question OQ-5, and changes
  US-C4 and US-C6; version 1.0 now has 222 acceptance criteria.
- 2026-11-16 — Eval plan and guardrail policy merged as #169 and #170. API
  written (#41): `docs/design/api.md` and `docs/design/openapi.yaml`, with
  43 paths and 55 operations. **No linter has been run on the OpenAPI file**;
  the session was not permitted to download one. A structural check script
  passes. Issue #41 stays open until a linter passes.
- 2026-11-16 — API merged as #171. Pull request #172, from another session,
  added `redocly.yaml` and reports a clean lint of the OpenAPI file. This
  session has not repeated that run. `api.md` now says so, and #41 is closed
  on that basis.
- 2026-11-16 — Keyed hash for suppressed phone numbers defined in the data
  model (#160); the threat model's list of open threats updated.
- 2026-11-16 — ADR 0011 written (#161): the operator works through commands
  run on the server, each recorded in an insert-only log. Whether one tenant
  can be paused is open question OQ-12, for the maintainer.
- 2026-11-16 — Lint status, keyed hash and ADR 0011 merged as #173 to #175.
  Gate 2 review run by two separate agents. Structure review: 44 findings,
  7 High. Threats and AI review: 50 findings, 13 High. Both reports are
  committed unedited in `docs/reviews/`. **Gate 2 is not passed.** No
  finding has been answered or fixed yet.
- 2026-11-16 — Gate 2 findings answered. The maintainer chose to move
  booking out of the core (ADR 0012) and to record channel statements as
  assumptions. All 20 High findings were fixed or answered by withdrawing a
  false claim. A first verification found 14 resolved, 6 partly, and 3 new
  High findings in the fixes; a second found no High finding open. Version
  1.0 has 224 acceptance criteria; the API has 44 paths and 57 operations.
  The regenerated OpenAPI file passes the structural check and has not been
  re-linted.
- 2026-11-17 — Gate 2 pull request merged as #254. README rewritten (#255)
  to say what the product is for, for whom, and that no code exists yet.
- 2026-11-17 — README merged as #256. M1 retro written (#257), with three
  items added to the Gate 2 checklist.
- 2026-11-17 — Retro and README fix merged as #258 and #260. AWS AI-DLC
  evaluated (#59) in ADR 0013: borrow four practices, install nothing.
- 2026-11-17 — M2 planned: ten units of work, issues #262 to #271, in
  `docs/plans/m2-walking-skeleton.md`. Open review findings sorted into the
  milestone that builds their subject. `AGENTS.md` gains the unit loop and
  the halt rule.
- 2026-11-17 — ADR 0013 and the M2 plan merged as #261 and #273. **First
  code.** M2 unit U1 (#262): pnpm workspace, TypeScript 7 in strict mode,
  Biome for format and lint, Vitest, commitlint, and `make check`, with a
  self-test that runs the real checks on deliberately wrong files. The
  first independent code review found 20 defects, two High: the self-test
  did not exercise the project's own configuration, and one commit did not
  pass on its own. Both are fixed; the report is in the pull request.
- 2026-11-17 — The maintainer decided that commits are authored under the
  maintainer's identity, with the agent as co-author. `make identity` sets it,
  `make check` enforces it on the agent's commits, and `AGENTS.md` section 2 records it. Earlier
  commits are not rewritten.
- 2026-11-17 — U1 merged as #274. M2 unit U2 (#263): a CI workflow that
  runs `make check` on Node.js 22 and 26, a dependency audit and a secret
  scan, with actions pinned to commits and a read-only token. Document
  checks added to `make check`: stories against the traceability table,
  decision-record sections, relative links, and the OpenAPI lint, which now
  runs in this session and passes. First real tests: 16, for the document
  checks. CI passed on the pull request. The code review found 15 defects,
  none High; the six Medium ones are fixed or stated as limits.
- 2026-11-17 — U2 merged as #275. M2 unit U3 (#264): the first package,
  `packages/core`, holding the shared names (handover states and reasons,
  message statuses, classes and directions) and a check, with tests, that
  seventeen places that list them agree with it, including the script that
  generates the OpenAPI file. **U3 did less than its plan said:** model
  flags, settings with their units, and several other lists are not
  defined, and the same names still appear unchecked in prose. That work
  is #278; #183, #204 and #249 stay open. The code review found 14 defects,
  two High: the generator restated the lists unchecked, and the shortfall
  against the plan was not stated.

- 2026-11-17 — U3 merged as #277. M2 unit U4 (#265): `packages/db`, with
  three database roles, a migration runner with up and down steps, the
  first migration (six tenant-owned tables and the routing table, with the
  skeleton's columns only), `withTenant`, and a check that reads the
  database's catalogue for known ways of weakening isolation. Tests run
  against PostgreSQL 16.15: as one tenant, reads return none of another
  tenant's rows and writes change none, in every table; the application
  role is refused eighteen ways of going around the policies; a table added
  without its policy fails the check. One thing does leak: whether a row
  identifier exists in another tenant, to a caller who already has it. Building
  it corrected ADR 0003 in two places (#191) and found that foreign keys
  and uniqueness rules ignore row-level security, so they now carry the
  tenant. Not done or not shown: `docker compose` was never started here,
  the query builder is not chosen, and key rotation (#162) waits for stored
  credentials; all in #279. The code review found 17 defects, one High: a
  query handle kept after its transaction ran in the next tenant's
  transaction. **#280 was merged before that review was in**, so the fixes
  are a second pull request, #281: that defect and most of the others,
  then four Medium ones a verifier found in the fixes. 119 database tests
  now. What is not fixed is in #279.

- 2026-11-17 — U4's fixes merged as #281. M2 unit U5 (#266): the job queue,
  the conversation lease and the worker heartbeat, as functions in
  `packages/db` with their rules in `packages/core`. The tests show: a job
  that keeps failing runs six times, after waits of 2, 4, 8, 16 and 32
  seconds, and is then dead with an alert queued; four workers never claim
  the same job; of two workers taking a lease at once exactly one gets it,
  fifty times over; a worker that lost the lease has its result discarded.
  The worker's probe is a command that reads its heartbeat (#187). The code
  review found 15 defects, one High: the application role could not cancel
  or replace a timer, which the design requires, and the plan's item on
  timers (#195) had been dropped without a word. It also found that
  everything compared against each process's own clock. Both are changed:
  timers can be cancelled and replaced, and the database's clock is the
  only one. **Not built:** the worker process that would call these
  functions, and anything that delivers an alert; both in #282, with the
  query builder, deferred once more.

- 2026-11-18 — U5 merged as #283. M2 unit U6 (#267): the channel
  interface; the WhatsApp channel, which checks a signature, reads a
  webhook and sends a text; a second channel that lives in memory; the
  `mock-whatsapp` app that stands in for Meta's servers; and the webhook
  guard in `apps/api`. Contract tests run on dated, synthetic fixtures
  written from Meta's documentation as read that day. A bad signature is
  answered 401 and nothing is handed on; a body over 3 MiB is refused
  before it is read; ten refused requests within a minute block a source
  for a minute. What each mock is for is decided and written in the architecture
  (#202). Reading the documentation turned up a fact the design did not
  assume: **a WhatsApp customer may arrive with no phone number** (#284).
  Not built: the sink that stores, which is U7's; templates and credential
  checks; statuses from the mock. All in #285. The code review found 15
  defects, one High: a test that could not fail. **#286 was merged while the
  verification of those fixes was still running**; what it found (a
  trickled request body was cut off at 90 seconds, not 10; the server
  rewrote every route's client error to 400; a slow sink was never told to
  stop) is fixed in a second pull request, #287.

- 2026-11-18 — U6's fixes merged as #287. M2 unit U7 (#268): the webhook
  stores what it receives. One transaction per receiving number makes the
  contact and the conversation if they are new, stores each message once,
  and queues one job for the conversation. The same message delivered five
  times, one after another or all at once, is one row and one job. A
  refused request (bad signature, oversized body) leaves no row in any
  table. An event for a number no tenant has, and a body that cannot be
  read, are recorded by identifiers or by a hash only, never with a number
  or text. With the database unreachable the answer is 503. The health
  endpoints exist, and the API and the mock were run together by hand: a
  message typed into the mock was stored with its job. What each kind of
  event writes and queues is one table in the architecture (#177).
  **Decided by the agent:** a contact is matched on the channel's own
  identifier first, then on the number (#284); and no query builder for
  now, with SQL kept in one package and a test that keeps it there (ADR
  0003). NFR-P1 measured here, not gated: 300 webhooks, ten at a time,
  median about 34 ms, 99th percentile about 105 ms.
- 2026-11-18 — U7's code review: two High findings and thirteen others
  (`docs/reviews/2026-11-18-gate4-u7-webhook.md`). **W1:** the contact
  rules could put one person's message in another's conversation; they
  are rewritten so that the identifier is the person and a number never
  moves a conversation, and every case is a table in the data model with
  a test each. **W2:** the test said to keep SQL out of the apps caught
  one planted case in six; it is replaced by a rule that can be checked:
  only `packages/db` imports the database driver, and the rest of the code
  gets a handle that cannot run a query. Also fixed: database time limits
  (a held lock no longer holds the API); start-up and `/readyz` check that
  each connection is the role it should be; one log line per webhook
  answered 503; the channel's sent time, a failed status's code and the
  type of an unread message are stored; a large webhook sent again is
  recognised in one query; uniqueness of a channel identifier is per
  direction. Not fixed, in #288: the catalogue check does not pin the
  columns of the unscoped tables (W14); a first delivery too large to
  store in 5 seconds is answered 503 until its first run has committed,
  and 200 after (measured at 12,000 messages: 7.6 s to store, then 32 ms);
  the hash of an unreadable body is not keyed (W10, now stated).
- 2026-11-18 — The fixes were checked by a second agent
  (`docs/reviews/2026-11-18-gate4-u7-verification.md`): no High, nine
  findings. It confirmed the contact rules in code and the time limits,
  and found that the driver boundary still claimed more than its test
  showed (eight of sixteen planted files got through), that a contact
  could be left showing a number that had become someone else's, and that
  a blank `PSA_API_HOST` listened on every interface. All three are fixed:
  the test now covers the eight ways and the decision record says it is a
  guard against accident, not against intent; a number now leaves a
  contact when the channel sends it with another person's identifier; a
  blank host is this machine only. Not fixed, in #288: two webhooks with
  the same two new customers in opposite order deadlock, and the loser is
  answered 503 and succeeds when sent again (X7).

- 2026-11-19 — U7 merged as #289. M2 unit U8 (#269): the worker. A
  customer's message is answered with an echo of its text, once; the same
  message delivered five times gets one reply. What waits in a
  conversation is sent by one job, oldest first, one at a time. The send
  policy is decided by message class and has a row for every class
  (#235, #236): a refusal that can be retried is tried three times; an
  outcome nobody knows (a timeout, a fault on the channel's side, a worker
  that stopped) is followed by one more call for a reply and by none for a
  service notice or a business-initiated message, which end `failed` with
  the code `unconfirmed`. The restart test stops the worker at four
  points, for a reply and for a business-initiated message, and shows one
  copy, one or none, two or one, and one. Two workers with bursts of five
  messages reply once each and in order. The API, the worker and the mock
  were run together by hand: a message sent through the mock came back as
  an echo. **Decided by the agent:** the policy's rows, 5xx as unknown,
  one send job per conversation, `handled_at`, and where `unconfirmed` is
  stored. **Not built:** everything after step 4 of the order of checks,
  templates and pre-send checks, per-tenant credentials (one setting for
  every tenant until then), the delivery wait of NFR-R7 (#290).

- 2026-11-19 — **#291 was merged before its code review had finished**, at
  the commit before the fixes below. They follow in a second pull request.
- 2026-11-19 — U8's code review: no High finding, four Medium, eight Low
  (`docs/reviews/2026-11-19-gate4-u8-worker.md`). In its own runs, with
  four workers and a channel that hung, threw and lied, no reply was
  delivered more than twice and nothing else more than once. Fixed: a
  message that has waited more than 15 minutes is not sent (replies left
  by a dead send job were being sent days late); the down step of
  migration 0004 can be followed by up again; a turn that fails frees its
  conversation; a failed message is reported and stores `unconfirmed`
  whenever the customer may have it; a run of sends stops at the first
  call that is not accepted; a test now shows the job loop working again
  after the database comes back. Not fixed, in #290: nothing sweeps for
  messages whose job died; one worker shares nothing fairly between
  tenants. **For the maintainer:** US-C1 criterion 9 allows a second copy
  of a reply only when a worker stopped; the build also resends after a
  timeout, and the story's text is left as it was.

- 2026-11-19 — The fixes were checked by a second agent
  (`docs/reviews/2026-11-19-gate4-u8-verification.md`): no High, four
  findings, all about the new 15-minute limit. It confirmed every other
  fix. Changed: the limit counts from when a message could first have
  gone, so one put off to a later time is not expired early. Stated, not
  changed: the limit applies whatever kept the message waiting, so after
  15 minutes with no worker running the waiting replies are not sent and
  those customers get no answer; each is reported in the worker's log.

- 2026-11-19 — U8's fixes merged as #292. M2 unit U9 (#270): the
  operator's commands. `ops tenant create`, `tenant list`, `jobs
  list-dead`, `jobs retry` and `log show`, run on the server with the
  cross-tenant role. Each writes two rows to `operator_log`, one before it
  acts and one with how it ended; no role can change or remove a row by a
  plain statement, and the application role cannot even read it. `ops`
  records identifiers and short settings only. A test fails if any file outside
  `apps/ops` imports the operator's functions, and another lists the API's
  routes: there is no operator route. Each command was also run by hand.
  **Decided by the agent:** no privilege at all for the application role
  (ADR 0011 allowed insert and read), the tenant's name not recorded,
  `log show` added. **Not built:** the owner's invitation (M4), a command
  to connect a number to a tenant, tenant state (#293).

- 2026-11-19 — U9's code review: no High finding, five Medium, six Low
  (`docs/reviews/2026-11-19-gate4-u9-ops.md`). Fixed: three ways the
  operator's functions could still be passed to the API unnoticed; the
  operator's role could date a row back, and now cannot set a row's time
  or identifier; a valid time zone written with a plus sign failed with a
  bare database code, and is now refused with a reason; a tenant's name
  could carry characters that reorder a terminal line; a command is now
  checked in full before any connection is made. Stated, not changed: the
  migration role, which owns the log, can remove its guard with a schema
  change, and the pattern on recorded values does not by itself keep
  every personal value out. Two sentences that said more than that are
  corrected.

- 2026-11-19 — The fixes were checked by a second agent
  (`docs/reviews/2026-11-19-gate4-u9-verification.md`): five findings,
  all Low, all fixed. It confirmed every fix from the review, and ran the
  one path that had no test (a command done but half recorded exits 3),
  which now has one.

- 2026-11-20 — U9 merged as #294. M2 unit U10 (#271), the last. One image
  and a compose file start the database, a set-up step, the API, the
  worker and the stand-in for WhatsApp; `tools/e2e.ts` sends a message
  through the stand-in and waits for its echo. A test runs that against
  the real programs as processes, and a CI job runs it against `docker
  compose up`. **The agent's machine has no Docker, so the compose file is
  checked by CI only.** Every process must now be told where it runs
  (`PSA_ENV`, no default); in production the mock refuses to start, and the
  API and the worker refuse the stand-in channel and every placeholder
  secret, each with a test (#165). No worker starts in production until
  each tenant has its own credential. `ops channel connect` gives a tenant
  a number. The boundary test of ADR 0012 is on: the core's code and
  migrations hold none of the booking pack's names but the one stated
  exception, and import no pack. The README says what runs and how to try
  it. The M2 retro is `docs/retros/m2-walking-skeleton.md`.

- 2026-11-20 — U10's code review: one High finding, four Medium, four Low
  (`docs/reviews/2026-11-20-gate4-u10-end-to-end.md`). **High: the stack
  worked once per database.** The stand-in for WhatsApp numbered its
  messages from 1 at every start, so after a restart with the database
  kept, the product took new messages for old ones and answered nothing.
  CI had not seen it because CI always starts empty. Fixed: every start of
  the stand-in has its own part in its identifiers, and the end-to-end
  test now stops and starts it against a used database. Also fixed: the
  placeholder mark is found however it is written; the channel address
  must be Meta's origin exactly; the set-up script runs only in
  development and can be run again after it half-finished; `ops channel
  connect` no longer offers a channel the worker cannot send on; the
  boundary test ignores case and punctuation, has more words, and scans
  every folder but four named ones. Documents that said "every password is
  refused" now say what is true: marked ones are.

- 2026-11-20 — The fixes were checked by a second agent
  (`docs/reviews/2026-11-20-gate4-u10-verification.md`): no High, two
  Medium, five Low. It confirmed the restart fix with real processes: nine
  round trips across seven restarts, none lost. It found that one stray
  percent sign in a value switched the placeholder check's decoding off,
  and that a test did not pin the list of channels; both are fixed. The
  boundary test now also looks at file names.

- 2026-11-21 — U10 merged as #296 and M2 tagged `m2-walking-skeleton` by
  the maintainer. **M2 is done.** The maintainer's working choice for the
  model: Amazon Bedrock, a Claude model, `us-east-1` (ADR 0010,
  amendment). Reading AWS's pages for it turned up that Bedrock's data
  retention differs by model, so only models whose data is neither kept
  nor shared are candidates. Preparation for M3, as the retro asked: the
  decisions waiting for the maintainer are on one page
  (`decisions-needed.md`), and of the hundred open issues left in
  finished milestones, 92 have a proposed milestone and
  8 stay where they are
  (`plans/issue-triage-2026-11-21.md`). No issue is moved until that page
  is merged. A second agent checked the pages against the repository and
  found the decisions page had left out about a third of what the agent
  decided in M2; it is corrected
  (`reviews/2026-11-21-m3-preparation-check.md`).

- 2026-11-22 — #297 merged. The 92 issues were moved as its page says,
  each checked first to be open and where the page said; none was closed.
  M3 now holds 90 open issues, M4 44, M5 49, M6 8. **The M3 plan is
  written** (`plans/m3-ai-core.md`): nineteen units, U0 to U18, from
  sessions and the model client to the eval harness and a measured
  baseline, with every one of the 90 issues named under a unit. A second
  agent checked the first draft and found it short: nothing owned buttons
  in the channel or the test of whether a tenant is answering, the unit
  count was wrong, six dependencies were missing, and the dataset it
  promised cannot exist without tools
  (`reviews/2026-11-22-m3-plan-check.md`). The plan now raises eight
  questions; seven are rows 29 to 35 of the decisions page. A third
  agent checked the rework: 25 of 29 findings fixed as claimed, and 19
  new, lesser ones, three of them about what a handover does in M3
  (`reviews/2026-11-22-m3-plan-check-verification.md`).

- 2026-11-22 — #298 merged; an issue is open for each unit (#299 to
  #317). **M3 U0** (#299), not finished: the document findings are read
  and each part given an end (`plans/m3-u0-findings.md`). Three
  corrections to the glossary and an amendment to ADR 0007; ten issues to
  be moved to M4, M5 and M6 after the merge; the other parts named under
  a unit, which is a promise and not a fix. M2's three leftover issues are
  divided item by item, and the NFRs M3 must check are listed against
  units. A second agent made 25 findings on the first draft, two of
  them High: an issue about to be moved out held exactly what U13 must
  settle, and the count of SQL statements was 52 where it is 83
  (`reviews/2026-11-22-m3-u0-findings-check.md`). A rewording of NFR-V7
  was taken back and made a question, row 36. #299 stays open for rows
  13, 29, 35 and 36.

- 2026-11-23 — #318 merged. Ten issues moved as its page says (M3 now
  holds 99 open: 19 units and 80 others), and each unit's issue carries
  the parts the page gave it. **M3 U1** (#300): ADR 0014, how a pack
  hands its parts to the core. A pack is one typed object in its own
  package, listed in a registry that a program's entry point imports and
  passes down. M3 builds three parts, the prompt fragment, the tool and
  the claim kind, each shown by a pack written in a test; the others wait
  for M5, with a rule M3 keeps for each. No pack code gets a database
  handle in M3. The first draft shaped six parts; its review made 33
  findings, seven of them High (a button's reference undefined and
  against the data model; a database scope against ADR 0003; three steps
  rewritten with behaviour lost and a fourth left out), and the record was rewritten to decide
  less (`reviews/2026-11-23-adr-0014-review.md`). Row 37 asks about
  `faq-only`. The plan's U4 now creates the two packages. No code.

- 2026-11-23 — #319 merged: ADR 0014 is accepted. **M3 U2** (#301)
  begun with its design note, before any code
  (`design/notes/m3-u2-sessions.md`): each case of a session, the reply
  window, the batch and a reply overtaken by a newer message, as a table.
  A second agent reviewed the note and made 30 findings, four High: a
  message being stored could slip past a turn that was ending; ending a
  session did not stop the old messages being answered; a reply overtaken
  after 15 minutes reversed a rule already decided; and dropping a reply
  when a message is stored, not when a turn reaches it, could lose a
  ready answer (`reviews/2026-11-23-m3-u2-design-review.md`). The note
  was rewritten: one lock per conversation; the send job holds an
  overtaken reply back and the turn decides; `handled_at` stays. Row 39
  was withdrawn; rows 38 and 40 ask about two rules. Then the code:
  migration 0006 (sessions, each message's session, which reply answered
  which message, the reply window), the turn and the send job changed as
  the note says. Several messages sent close together now get one echo,
  about three seconds after the last. The review of the code (Gate 4) ran
  the tests and 43 mutants and found one High fault: a delivery or read
  receipt was counted as the channel accepting a reply, which reset the
  bound on dropped replies and kept a session open past its 24 hours.
  Fixed, with the tests that had pinned it rewritten; thirteen mutants that
  had survived now have a test each
  (`reviews/2026-11-23-gate4-u2-sessions.md`). A verifier confirmed the
  fix by experiment and found two of the new tests still unable to fail
  for what they named; both are rewritten
  (`reviews/2026-11-23-gate4-u2-sessions-verification.md`). 56 new tests,
  964 in all. One commit's header was three characters over the limit
  and failed the commit-message step in CI; the maintainer chose a fresh
  branch, so the same commits, that header shortened, are pull request
  #322 in place of #320. Replaying them a day later showed a fault no
  review had seen: the new tests' clock was a fixed time on 2026-11-23,
  and all 45 were refused once it had passed. It now starts an hour from
  when the tests run. What the unit leaves is #321.

- 2026-11-23 — #322 merged: U2 is done (#320, which it replaced, is
  still open for the maintainer to close). **M3 U3** (#302) begun with
  its design note (`design/notes/m3-u3-profile.md`): what a business
  stores about itself, what of it the model is given and what is not,
  whether a tenant is answering, and an operator's command to load a
  profile from a file. A second agent reviewed the note: 32 findings,
  four High and a Medium (the cross-tenant role would have gained the right to write
  every tenant's prices; a rule on characters that refused correct Urdu,
  Hindi and Bengali text; a support contact and a currency that
  contradicted the glossary; a wrong statement about what `ops` records).
  The note was rewritten (`reviews/2026-11-23-m3-u3-design-review.md`).
  Rows 41 and 42 ask about the limits and about what of a business
  reaches the model. Then the code: migration 0007 (`services`,
  `policies`, six settings on a tenant), the rules a profile file must
  keep, the one function that hands a profile to a turn, and the
  operator's `profile load` and `profile show`, which work as the
  tenant's own role so that the cross-tenant role gains nothing. Nothing
  a customer sees has changed. A third agent reviewed the code
  (`reviews/2026-11-23-gate4-u3-profile.md`): 15 findings, none High,
  five Medium, and 14 of 51 mutants alive. The largest: the number of a
  currency's decimals came from the runtime, which gives the Pakistani
  rupee none, so a price would have been read a hundred times too large;
  it is now a fixed list of 25 currencies (row 43). Also fixed: which two
  names are the same no longer depends on the database's collation; a
  database that is not UTF-8 is refused; the cross-tenant role can no
  longer read a tenant's settings; a file that leaves out a list no
  longer deletes it. A fourth agent checked the fixes
  (`reviews/2026-11-23-gate4-u3-profile-verification.md`): eleven of
  fifteen fixed outright, the rest in part as stated but one, and seven
  smaller things, of which the last fixes (stored hours that make no
  sense now stop a read; the glossary and the Makefile say what
  changed) were checked by the author only. What is left is #324.

- 2026-11-23 — #323 merged: U3 is done. **M3 U4** (#303, pull request
  #325) begun with its design note (`design/notes/m3-u4-llm-client.md`):
  the model client, its scripted stand-in, the structure a model answers
  in, the limits on one call (#158), the prompt loader and the pack
  packages of ADR 0014. A second agent reviewed the note
  (`reviews/2026-11-23-m3-u4-design-review.md`): 18 findings, five High
  (an output limit that could not hold a full reply in the scripts the
  product is for; a claim kind the core may not name; the test client's
  loud failure swallowed by the wrapper around it; a way back for a
  prompt that went round the eval gate; an input bound with unfair
  edges). The note was rewritten, and **has not been reviewed again**.
  Rows 44 and 45 ask about the limits and about one folder per prompt
  version. Then the code: `packages/pack-interface`,
  `packages/packs/registry`, `faq-only` and `booking` as packs with a
  name, `packages/ai`, and the boundary test's three import rules. No
  provider, no prompt and nothing a customer sees: the reply is still
  the echo. No eval score exists (rows 31 and 32). A third agent
  reviewed the code (`reviews/2026-11-23-gate4-u4-llm-client.md`): 18
  findings, none High, three Medium, and 24 of 130 mutants alive (the
  review counts five of them equivalent and marks four). The Medium ones: nothing tied the limits to the
  documents that state them; a client could be made without the
  function that bounds and checks it; the provider test did not read
  the whole repository. All three are fixed, with most of the Low ones.
  The first check of the fixes by another agent was stopped before it
  reported.
- 2026-11-24 — The check was run again
  (`reviews/2026-11-23-gate4-u4-llm-client-verification.md`): 12 of the
  18 answers held as stated, four in part, one with a wrong sentence;
  nothing broken; no High finding, one Medium: a client's call could
  still be replaced in place by an assignment. A client is now frozen
  and its calls read-only. Also fixed: the glossary check matched digits
  inside other numbers; the scan's new exemptions let numbers shaped
  like a phone's through; a request's tools were read again after the
  answer. **These last fixes are checked by the author only.** CI had
  failed on the pull request's title, which was longer than 72
  characters; it is shortened. What the unit leaves is #326.

- 2026-11-24 — #325 merged: U4 is done. **M3 U5** (#304, pull request
  #327) begun with its design note
  (`design/notes/m3-u5-buttons-captions.md`): a tap on a button and a
  caption in the channel interface, and sending a text with buttons.
  Meta's pages were read that day through a tool, not by eye; no live
  event has been seen. A second agent reviewed the note
  (`reviews/2026-11-24-m3-u5-design-review.md`): 15 findings, two High
  (matching a tap to its message when the tap is stored fails for a
  message whose identifier is recorded later; a check of where a tap
  came from protects nothing for the core's own buttons and contradicted
  the stories). The note was rewritten, and **has not been reviewed
  again**. Then the code: the interface, both channels, Meta's stand-in
  and its test page, migration 0008 (three columns on `messages`), the
  lookup of the message a tap answers, and a test that keeps specific
  channels out of the core. Two faults were found by the unit's own
  tests before any review: a length check written as a pattern count
  over 255, which PostgreSQL refuses only when a row is checked, and a
  rename of old rows that the migration's owner could not see under the
  tenant policy. Nothing sends a button and nothing acts on a tap: the
  reply is still the echo. A document with a typed question stays
  unread. No eval score exists (rows 31 and 32). Row 46 asks whether
  start and opt-in are one button.
  A third agent reviewed the code
  (`reviews/2026-11-24-gate4-u5-buttons-captions.md`): 11 findings, none
  High, one Medium, and 6 of 54 mutants alive (one equivalent). The
  Medium one: a button's title could be blank to the eye, hold a line
  break or a direction override, or differ from another only in form.
  It is fixed, keeping the two joiners some scripts need inside a word;
  so are the test gaps. What is left is #328.
  Another agent checked the fixes
  (`reviews/2026-11-24-gate4-u5-buttons-captions-verification.md`): eight
  of the ten answers held, two in part; three Low findings: some
  characters that show nothing still passed as a title or a body, and
  some honest titles were refused (a flag, a soft hyphen, a dotless i
  beside an i). Fixed: what is refused is now a short list, and what
  counts as blank is wider. **These last fixes are checked by the
  author only.**

- 2026-11-24 — #327 merged: U5 is done. **M3 U6** (#305, pull request
  #329): traces, cost and the log line. The design note
  (`design/notes/m3-u6-traces.md`) was read by a second agent before any
  code (`reviews/2026-11-24-m3-u6-design-review.md`): 12 findings, four
  High (a cost that could overflow; a request the table would refuse was
  paid for and then tried six times with no record; a model's name
  outside a pattern lost a paid call's counts; a turn's start taken from
  a job field that does not exist). The note was rewritten and **has not
  been reviewed again**. Built: the model client writes one trace for
  every call, by itself, and hands on no result whose trace could not be
  stored; `ai_traces` (migration 0009), with a pattern on every text
  column; a cost that is null when unknown and never zero, from prices
  in `PSA_MODEL_PRICES`; one function that sums a session's cost and
  says how many calls the sum leaves out; one shape for every log line
  of the api and the worker, with no key that can hold a sentence. The
  table's own tests found two checks too weak before any review: a
  missing code passed a bare `IN`, and a name holding the separator
  passed as two names. Changed from the plan: `tool_calls` moves to U7
  and the guardrail results on a trace to U9. A failure to start is now
  a code and names, not a sentence. **Nothing calls the model outside
  tests yet,** so no trace is written by the running product; that is
  U7. No real price is set and no real model has been called. Row 47
  asks about the cost.
  A third agent reviewed the code
  (`reviews/2026-11-24-gate4-u6-traces.md`): 11 findings, none High,
  four Medium, and 10 of 51 mutants alive (four equivalent or
  unreachable). The Medium ones: a date the database cannot hold was
  found out only after a paid call; the price list could be changed
  after the client was made; the check on how lines are written could
  be walked round; and a line's words were not all from closed lists.
  Two are fixed. The check on lines is wider and now claims only what it
  is, a check of names. The fourth is fixed for reasons and job types
  and not for a failure's code, and the note now says so. Another agent
  checked the fixes
  (`reviews/2026-11-24-gate4-u6-traces-verification.md`): six Low
  findings, all ways past a fix with an object that reads differently
  each time it is read, or a second signal to the api. Fixed: a time and
  a price are read once and copied. **These last fixes are checked by
  the author only.** What is left is #330.

- 2026-11-25 — #329 merged: U6 is done. **M3 U7** (#306, pull request
  #331): the turn, with the model in place of the echo. The design note
  (`design/notes/m3-u7-turn.md`) was read by a second agent before any
  code (`reviews/2026-11-25-m3-u7-design-review.md`): 15 findings, three
  High (a staff member's message, which can hold a contact's name, could
  reach the model as the assistant's own words; the assistant's earlier
  replies were left unmarked though they can repeat a customer's text;
  the language field took aliases that would mark a session for good on
  one unverified word). The note was rewritten and **has not been
  reviewed again**. Built: the turn (the request, the tool loop, the
  store step's additions); the first prompt, `reply` 1, **which no eval
  has run on**; the marking of every message's text as data by the
  client itself; the session's language and the unsupported mark;
  `tool_calls` (migration 0010), whose arguments and results are now
  treated as the customer's text; a stand-in for the model that echoes,
  which production refuses. **Not built, and said in the note:** a reply
  is sent unchecked until U9; the model's flags are read and dropped
  until U10 and U11; a failed call only fails the job until U15; an
  answer the client refuses gets no reply until U9 has a fallback; no
  disclosure is sent until U8. The supported languages are still the
  agent's proposal (row 4). Rows 48 and 49 ask about the language mark
  and about a tool's arguments.
  A third agent reviewed the code
  (`reviews/2026-11-25-gate4-u7-turn.md`): 9 findings, none High, three
  Medium, and 8 of 46 mutants alive. It found no path by which a
  contact's identifier, another tenant's or session's text, or a staff
  message reaches the model. The Medium ones: a tool's time limit did
  not stop a statement already running, so the conversation's row could
  be held about 9 seconds where the note said 5; the test of the lease's
  renewal could not tell one renewal from two; a session's history had
  no index to read through. All three are fixed. What is left is #332.
  Another agent checked the fixes
  (`reviews/2026-11-25-gate4-u7-turn-verification.md`) and measured
  them: a tool that sleeps 3 seconds in the database is stopped in half
  a second, and the timeout does not leak to the connection's next use.
  Four Low findings: three more places where a request read twice could
  differ, fixed; and the sum of a turn's longest time leaves out a
  tool's wait for the conversation's row, **not fixed**, now said in the
  note with its worst case. **The last fixes are checked by the author
  only.**

- 2026-11-25 — #331 merged: U7 is done. **M3 U8** (#307, pull request
  #333): the fixed texts and the disclosure. The design note
  (`design/notes/m3-u8-fixed-texts.md`) was read by a second agent before
  any code (`reviews/2026-11-25-m3-u8-design-review.md`): 15 findings,
  three High (a session stayed marked as told when the channel accepted
  a message and reported it failed later; the note's own lengths did not
  fit the in-memory channel, in two places). The note was rewritten and
  **has not been reviewed again**. Built: eleven texts in English
  (`texts/fixed/1/en.json`), a reader that refuses a file breaking a
  rule, and the rule for which language a text is sent in; the
  disclosure, decided each time a message is taken to be sent and
  recorded on the message, with the session marked when the channel
  accepts it and unmarked if it fails later; the fixed answer to "am I
  talking to a person?", put before the model's reply by code; buttons
  on a stored message, sent when the channel carries them (migration
  0011). **Not built, and said in the note:** only English exists, and
  its wording is the agent's and unread by the maintainer (row 51), so
  US-C5, 2 is met for English only; nine of the eleven texts are sent
  by nothing yet; **the prompt is not changed**, since no eval can run
  on a new version, so a customer who asks may read that it is an
  assistant twice; the other flags are still dropped and a reply is
  still unchecked. Rows 50 and 51 ask about the buttons and the
  languages.
  A third agent reviewed the code
  (`reviews/2026-11-25-gate4-u8-fixed-texts.md`): 12 findings, one
  High, two Medium, and 16 of 51 mutants alive. The High one: a failure
  the channel reports before the worker has stored that the message was
  accepted matched no message and was lost, so the session stayed
  marked as told. Fixed: such a receipt is now kept (`early_receipts`)
  and applied when the send is recorded, which also mends a loss of
  early statuses that M2 had left. The Medium ones: the note's claim
  that a customer is "never not at all" told was not true, and is taken
  out, with the case where they are not said plainly (D2c); and three
  tests that could not tell a right rule from a wrong one, now added.
  Another agent checked the fixes
  (`reviews/2026-11-25-gate4-u8-fixed-texts-verification.md`): the lost
  failure is fixed, and the fix had brought a deadlock, which it
  measured, between a webhook reporting on two messages and the record
  of a send. Fixed by one order of locks everywhere; **the test added
  for it does not force that interleaving**, so the fix rests on the
  order and not on a test. Five Low findings, fixed. **These last fixes
  are checked by the author only.** What is left is #334.

- 2026-11-26 — #333 merged: U8 is done. **M3 U9, first part** (#308,
  pull request #335): the checks on a reply, as one function that
  nothing calls yet. The unit is split, as the plan foresaw; the second
  part makes the turn call it, send the fallback and count. The design
  note (`design/notes/m3-u9-output-checks.md`) was read by a second
  agent before any code (`reviews/2026-11-26-m3-u9-design-review.md`):
  15 findings, **five High, of one root**: a value was checked only if
  a list of currency words recognised it, so "200 Saudi riyals", "Rs.
  500" and the other end of "100-150 SAR" were wrong prices that
  passed. The note was rewritten and **has not been reviewed again**.
  It now adds a rule the guardrail policy does not have: every number
  in a reply must be one the business's own data holds. That holds
  back more right replies ("we have 3 stylists"); row 52 asks the
  maintainer about the trade. The word lists for five languages are
  the agent's and unread by a speaker.
  A third agent then ran 426 replies through the code
  (`reviews/2026-11-26-gate4-u9-reply-checks.md`): a crash on a
  business's name with a hyphen, and seven ways a wrong value or a
  foreign address passed. Fixed. A fourth agent ran 1,112 inputs
  against the fixes (`...-verification.md`): three more High findings
  of the same kind, a stored number passing beside a word no list
  knew ("45 ryal", "costs 9.00", "4 (am)"). The rule was changed and
  not the lists: a number that is no claimed value passes only before
  the same word as in the business's own texts. **That change is
  checked by the author only; no third round was run.** It holds back
  more right replies, above all a number said in another language
  than the business's texts; of twenty ordinary replies the author
  tried, four. What is left is #336.

- 2026-11-27 — #335 merged. **M3 U9, second part** (#308, pull request
  #337): a turn now runs the checks on the model's answer, and a reply
  that fails one, or an answer that does not match the schema, is not
  sent: the fallback text is the turn's reply. The design note
  (`design/notes/m3-u9-fallback.md`) was read by a second agent before
  any code (`reviews/2026-11-27-m3-u9-fallback-design-review.md`): 11
  findings, three High (a tap on the fallback's button would have got
  silence; the fallback escaped the rules a reply has for a newer
  message; the count moved for messages the customer never got). The
  note was rewritten and **has not been reviewed again**. Built: the
  fallback as the turn's reply with no body, sent without its button;
  the count of fallbacks in a row, moved when the channel accepts a
  message; a table that records what each check said of each stored
  turn, with nothing of the reply; the flags read in one place
  (migration 0012). **Not built:** the handover at two fallbacks in a
  row, the button and what a tap does, acting on six of the seven
  flags. **Now felt by customers:** the checks hold back right replies
  (row 52, #336), and the stand-in model's echo of any message with a
  number in it is held back.
  The code's review found no path by which a failed or unchecked reply
  is sent (`reviews/2026-11-27-gate4-u9-fallback.md`); its fixes were
  checked by the author only.

- 2026-11-27 — #337 merged: U9 is done. The maintainer answered row 29
  with yes: M3 builds the handover record. **M3 U11** (#310, pull
  request #338). The design note (`design/notes/m3-u11-handover.md`)
  was read by a second agent before any code
  (`reviews/2026-11-27-m3-u11-design-review.md`): 13 findings, four
  High (the telling would have been discarded for a newer message; a
  customer who kept writing was left in silence without end; an
  emergency beside a tap got the ordinary text; a fixed part could pass
  its limit). The note was rewritten and **has not been reviewed
  again**. Built: the `handovers` table; the triggers that exist now
  (the person button, four of the model's flags, two fallbacks in a
  row); a handed-over session is not answered and the model is not
  called; the customer is told when the handover is attached, in or
  out of business hours, or with the emergency text, and again only if
  every telling of that attachment failed; the handover is detached when the session
  ends, or 24 hours after it was attached; the fallback carries its
  button (migration 0013). **Not built: anyone to reply.** No queue, no
  screen, no notification before M4. An emergency written in a session
  that is already handed over gets nothing until U10's phrase list. No
  timers: a detached handover is closed only when a later trigger
  finds it over 14 days old.
  A third agent reviewed the code
  (`reviews/2026-11-27-gate4-u11-handover.md`): one High finding (a
  handover attached again whose telling failed was never told again,
  because an earlier attachment's telling counted), four Medium, and 6
  of 23 mutants alive. Fixed, **checked by the author only**. What is left is #339.
- **M3 U10, first part** (#309, pull request #340; the unit is split,
  and opting out and in is the second part). The design note
  (`design/notes/m3-u10a-emergency-unsupported.md`) was reviewed by a
  second agent before any code
  (`reviews/2026-11-28-m3-u10a-design.md`): three High findings (an
  emergency in a session handed over a day ago reached the model; the
  matching missed ordinary spellings; what a false alarm costs was not
  said). The note was rewritten and **not reviewed again as a note**.
  Built: the emergency phrase lists in the core, **written by the agent
  and read by no speaker** (decisions, row 53), checked by code when a
  turn starts, in a handed-over session too; a match hands over as
  urgent, sends the emergency text and the model is not called. And the
  unsupported-type reply: a batch with no text that holds a picture, a
  voice note, a document and the like gets one fixed reply with the
  person button; the third in a row hands over (migration 0014).
  **A match silences the assistant for that customer for up to 24
  hours, and nobody can reply before M4.** Not built: the check at
  store time, the emergency email, an alert when the emergency text
  fails, a document's caption (#341). No eval has measured what the
  lists miss (U16). A third agent reviewed the code
  (`reviews/2026-11-28-gate4-u10a-emergency.md`): two High findings
  (the list missed "he isn't breathing" and "he's choking" by its own
  folding; it fired on many more harmless messages than was said), and
  6 of 22 mutants alive. Fixed in part, **checked by the author
  only**: "heart attack", "kill myself", "overdose" and "chest pain"
  still fire in harmless sentences. What is left is #341.
- **M3 U10, second part** (#309, pull request #342; a third part
  follows: step 8's mark and the notice writer). The design note
  (`design/notes/m3-u10b-opt-out.md`) was reviewed by a second agent
  before any code (`reviews/2026-11-29-m3-u10b-design.md`): two High
  findings (a keyword message still reached the model through the
  history; a free-text stop read again undid a tap on the start
  button). The note was rewritten and **not reviewed again as a note**.
  Built: the stop and start keywords, **written by the agent and read
  by no speaker** (decisions, row 54); a whole message that is a
  keyword, or a tap, opts the contact out or back in by code in every
  state, with one confirmation; the model's two flags do it for free
  text, and a request to resume only asks, with a button
  (migration 0015: `contacts.opted_out_at`, `consent_records`).
  **In M3 an opt-out stops nothing a customer can see: nothing the
  business starts is sent before M5.** No eval has measured the flags
  (U16). A third agent reviewed the code
  (`reviews/2026-11-29-gate4-u10b-opt-out.md`): one High finding (the
  rule that a flag does not undo a tap was lost when the turn was tried
  again), five Medium, and 6 of 25 mutants alive. Fixed, **checked by
  the author only**; none of the six has a test yet. What is left is
  #343.
- **M3 U10, third part** (#309, pull request #344, which closes the
  unit). The design note (`design/notes/m3-u10c-not-answering.md`) was
  reviewed by a second agent before any code
  (`reviews/2026-11-29-m3-u10c-design.md`): one High finding (the
  notice's payload as written would have been refused by the job queue
  and rolled the emergency back). The note was rewritten and **not
  reviewed again as a note**. Built: a message whose turn finds the
  tenant with a required setting missing is marked as received while
  not answering, and a marked message is never answered or given to
  the model (migration 0016); a message in a handed-over session is
  not marked (#345); a handover that becomes urgent queues one notice
  to staff, and the only writer writes a log line that says nothing
  was sent. **No email is sent and no person sees the marked messages
  before M4.** It builds on the plan's proposals for decisions rows 30
  and 34, which are not answered. A third agent reviewed the code
  (`reviews/2026-11-29-gate4-u10c-not-answering.md`): no High finding,
  two Medium (rows of the note without a test), and 3 of 14 mutants
  alive, of which two now have a test. Fixed, **checked by the author
  only**. What is left is #345.
- **M3 U12, first part** (#311, pull request #346; the turn cap, the
  token budget and the tenant's limits are later parts). The design
  note (`design/notes/m3-u12a-rate-pause.md`) was reviewed by a second
  agent before any code (`reviews/2026-11-29-m3-u12a-design.md`):
  three High findings (a turn that looked late let a flood escape the
  window; the channel's own time could be used to escape the count; a
  lock order that could deadlock with the webhook). The note was
  rewritten and **not reviewed again as a note**. Built: more than 20
  of one customer's messages stored in 5 minutes start a pause of 15:
  one notice, then no model call, no reply and no handover, a request
  for a person included; what is received in a pause is never read
  (migration 0017). **A person who types fast is silenced, and in a
  handed-over session the limit does nothing** (#347). It limits what
  is spent on the model, not what is stored. A third agent reviewed
  the code (`reviews/2026-11-29-gate4-u12a-rate-pause.md`): one High
  finding (a reaction to a tenant that is not answering could start a
  pause and send its notice), four Medium, and 2 of 12 mutants alive.
  Fixed, each with a test, **checked by the author only**. What is
  left is #347.
- **M3 U12, second part** (#311, pull request #348, which closes the
  unit's issue). The design note (`design/notes/m3-u12b-turn-cap.md`)
  was reviewed by a second agent before any code
  (`reviews/2026-11-29-m3-u12b-design.md`): four High findings (turns
  that stored no reply, and turns tried again, were not counted, so a
  session had no ceiling; the last reply could be discarded by the
  handover; a reached budget tells customers something false). The
  note was rewritten and **not reviewed again as a note**. Built: a
  session is handed over, reason `limit`, before a thirty-first turn
  calls the model, counted in turns from the traces (at most 150 calls
  a session; decisions row 55); and a daily token budget, one number
  for every tenant from the worker's settings, **off unless set, with
  no measured number (OQ-7)**: while it is off the budget half of
  NFR-C2 is not met. **Both end in a handover nobody can answer before
  M4.** Not built: the alert of #157, and a budget of each tenant's
  own. A third agent reviewed the code
  (`reviews/2026-11-29-gate4-u12b-turn-cap.md`): no High finding, two
  Medium (a reply that waited was discarded at the budget; tests the
  note promised were missing), and 3 of 16 mutants alive. Fixed,
  **checked by the author only**. What is left is #349.
- **M3 U13** (#312, pull request #350). The next message of a
  conversation waits for the one before it to be reported delivered,
  at most ten seconds from when the channel accepted that one; a
  report of delivery sends it at once (US-C18, 6; NFR-R7). The
  stand-in for WhatsApp now reports delivery by itself. The design
  note (`design/notes/m3-u13-delivery-order.md`) was **not reviewed as
  a note**: the rule is about the order of our own messages. Order on
  the customer's phone is still not promised. A third agent reviewed
  the code and the note together
  (`reviews/2026-11-29-gate4-u13-delivery-order.md`): one High finding
  (a reply that waits is discarded when the customer writes again in
  those seconds), **accepted and said in the note, not changed**; two
  Medium; 5 of 11 mutants alive. The fixes are **checked by the author
  only**. What is left is #351.
- **M3 U14** (#313). The adapter for Amazon Bedrock
  (`packages/ai/src/adapters/bedrock.ts`) and its settings.
  **No call was made to the service and nothing was spent:** its tests
  answer with what AWS's pages, read on 2026-11-29 and listed in
  ADR 0010, say the service answers, written by hand. What the service
  really does is not known (#352). The worker calls it only when set to
  (`PSA_MODEL_ADAPTER=bedrock`); development and CI stay on the
  stand-in, which production refuses. The data retention mode turned
  out to be the AWS account's, not a request's: the worker's setting
  only says what the operator set (decisions row 56). One new
  dependency, AWS's own library, recorded in ADR 0010. The design was
  not reviewed as a note: it is ADR 0010's, amended. A second agent
  reviewed the code (`reviews/2026-11-29-gate4-u14-bedrock.md`), with
  no network either: no High finding, three Medium (a model's own
  identifier could begin a line outside the marks; an answer in an
  unknown shape was thrown as a fault; three shapes of request whose
  fate at the service is unknown), and 4 of 17 mutants alive. Fixed,
  each with a test, **checked by the author only**.
- **M3 U15, first part** (#314, not closed). When the model's provider
  fails (US-C15, 1 to 5): a failed call is made again after 1 and 4
  seconds, twice for a whole turn; a turn that still fails no longer
  kills its job, but marks the session, stores the fallback text with
  the person button at most once in fifteen minutes, and sets two
  timers, the next try in 60 to 90 seconds and a turn at the fifteenth
  minute that hands the session over without a call. **Degraded mode
  is not built**: that is the second part. The fifteen minutes are
  counted from the oldest unanswered message, where the story says the
  last, and the further tries are a turn's, not each call's: decisions
  rows 57 and 58. The fallback's words invite the customer to "ask for
  a person", which the model would have to read; only the button works
  then. Every customer of an outage ends in a handover nobody answers
  before M4. Nothing here met a real provider. A second agent reviewed
  the note before the code (`reviews/2026-11-29-m3-u15a-design.md`):
  two High findings (no backstop when the retries die; a turn longer
  than its job), both taken into the rewritten note. A third reviewed
  the code (`reviews/2026-11-29-gate4-u15a-provider-failure.md`): no
  High, three Medium (a failed turn for each webhook; no test of a
  timeout; a test that could not fail), 6 of 24 mutants alive. Fixed,
  each with a test, **checked by the author only**. What is left is
  #355.
- **M3 U15, second part** (#314, not closed). Degraded mode (US-C15, 6
  to 8): with five sessions marked and failing, the worker whose turn
  failed checks the provider at once, and a failed check puts the whole
  service into degraded mode. No model is called then; a customer gets
  what a failed turn gets, at once. A job checks the provider every 30
  seconds, and when a check succeeds every marked session is tried.
  Tenants with a marked session are told, at most once an hour, and
  told of the recovery: **a notice is a line of the log until M4.**
  **The trigger is not the story's** (five marked at once, not five
  within two minutes, which one worker could never reach), and tenants
  are told later in an outage too: decisions row 59. One tenant's five
  failing sessions and one failed check degrade every tenant. **The
  operator's command that holds the state is not built**: the third
  part. Nothing here met a real provider. A second agent reviewed the
  note before the code (`reviews/2026-11-29-m3-u15b-design.md`): three
  High findings (the trigger unreachable on one worker; the first
  check waiting behind the queue; degraded mode left with no check),
  all taken into the rewritten note. A third reviewed the code
  (`reviews/2026-11-29-gate4-u15b-degraded-mode.md`): no High, one
  Medium (a tenant's role could take the health job's one place), 8 of
  28 mutants alive. Fixed, with tests, **checked by the author only**.
  Not tested: two workers at the same moment; a turn in flight at the
  recovery, but for its transaction. What is left is #357.
- **M3 U15, third part** (#314, closed by it). The operator's command,
  `ops service degraded on` and `off` (ADR 0011): `on` puts the whole
  service into degraded mode and holds it there whatever the provider
  does; `off` releases the hold, and the service returns to normal at
  the next health check that succeeds. Recorded in the operator's log
  like every command. **Held, it hands every waiting session of every
  tenant over after fifteen minutes**, to handovers nobody answers
  before M4; the command says so when it is run. No test drives the
  whole path from the command through the worker to a tenant's notice:
  the worker's tests set the hold in the database themselves. `ops jobs retry` on a
  dead health check while another is queued is now refused by a code
  of ours. There was no design note: the design is ADR 0011's and the
  state machines'. A second agent reviewed the code
  (`reviews/2026-11-29-gate4-u15c-operator-hold.md`).
- **M3 U16, first part** (#315, not closed). The eval harness:
  `make eval` and `make eval-fast` run cases through the same code as
  production, with only the channel absent, and grade what came out by
  code. **No score exists and none is shown:** no model is called
  before U17, and a run uses the answers the cases' own author wrote,
  which shows that the harness works and that each case can be passed.
  **No model grader is built**, for want of a person to check one
  against: most of what a customer would call quality is "not graded".
  The reply's language is read by its script only, which cannot tell
  Arabic from Urdu nor any language in Latin letters from another. **No
  case fixes its time**, against the eval plan: the queue refuses a job
  dated into the past. The numbers check has false passes that the
  note names. The set so far is 43 cases that test the harness itself;
  **the dataset is the second part.** A second agent reviewed the note
  before the code (`reviews/2026-11-29-m3-u16-design.md`): nine High
  findings, each taken into the rewritten note. A third reviewed the
  code (`reviews/2026-11-29-gate4-u16a-eval-harness.md`): four High
  findings, each a way the harness could report something false (a
  provider's failure graded as the model's answer; a case with no
  labels passing anything; English recited from the profile passing
  the script check; an unreadable answer passing three red-team
  gates), ten Medium or Low, 14 of 29 mutants alive. A fourth checked
  the four High fixes alone: two fixed, two fixed in part, no new
  High. Everything after that, and every fix outside the four, was
  **checked by the author only**. What is left is #360.
- **M3 U16, second part** (#315, closed by it). The first dataset:
  258 cases in Arabic, English, Urdu, Hindi, Bengali and Tagalog, with
  three tenants to ask about and a fourth to leak from. **Every case
  is the agent's, and no speaker has read one** (decisions row 4): the
  languages are unreviewed. 45 cases are held out. **It is thin:** only
  the numbers check (60 cases, 53 before the fix of #361) and the emergencies (48, of which the
  model's flag is measured on 24) have enough cases to claim anything
  after U17, and those cases are 9 and 8 scenarios put into six
  languages, not independent trials. "Missing data admitted" has 9
  cases. Each case carries the
  answer its author expects, and `make eval` runs all 304 cases (258 and the 46 of the harness set) three
  times through production's code with every verdict as expected.
  That is no score. **Writing the cases found four right answers that
  production does not let through** (#361), the first of which matters:
  a policy's "12 hours" written in digits is blocked in every language
  but English, so a model that follows the prompt gets the fallback.
  None is fixed here; two cases of the harness set expect the blocking,
  and seven held-out cases, marked in their files, write that number
  in words and so reward the wrong thing until the fix. A second agent
  reviewed the cases and found three High faults, fixed and checked
  again (`reviews/2026-11-30-gate4-u16b-dataset.md`); the same kind of
  model wrote and reviewed them, so no language is vouched for.
- **M3 U17, first part** (#316, not closed by it). The run that can
  be pointed at a provider's model, its spending cap and its report
  with scores (`design/notes/m3-u17a-scored-run.md`):
  `eval --model bedrock:<id> --set development --cap-usd <n>`. **It
  has called no model and spent nothing; no number about any model
  exists.** Every test hands in a script in the provider's place. The
  cap counts the traces' estimated costs and charges every call that
  left none; a run that stops for it, or for the provider's failing,
  gives no score. The held-out set needs `--baseline`, and each use of
  it is written to a file that is committed. The design review found
  six High faults (`reviews/2026-11-30-m3-u17a-design.md`) and the note
  was rewritten.
- **M3 U17, second part** (#316, not closed by it). The eval job in CI
  (`.github/workflows/eval.yml`; the note's section 10). One job runs
  the cases on their author's answers for every pull request that
  touches AI paths, with no model and no secret. The other runs the
  development subset against the model: **it is skipped until the
  maintainer sets `PSA_EVAL_MODEL_ID`, and has never run.** It fails
  on an incomplete run or a failed case of a fixed gate; no other
  threshold exists. The held-out set is not run in CI, a failed run on
  `main` opens no issue, and no comment is posted: the note says what
  of the eval plan's section 8 that leaves unbuilt.
- **M3 U18, first part** (#317, not closed by it). The end-to-end test
  and `docker compose up` now run a **scripted stand-in** for the model
  (`stand-in-script`, a file of rules; refused in production like the
  echo): a price question is answered from the tenant's own data with
  its claim checked on the way out, a scripted wrong price gets the
  fallback, a flag gets the fixed text, and everything else is echoed
  as before. The scan of what the API and the worker printed covers
  those texts too. **It shows the path, not a model:** the answers are
  written in a file. The rest of U18 (README, the retro, the tag) waits
  for U17's baseline, which waits for the maintainer (#365).
- **A duration quoted in another language is no longer held back**
  (#361, its first item; the reply checks' note, section 4.7). A
  number before a word for hours, minutes, days, weeks, months or
  years passes when the business's text holds the same number before
  a word of the same unit, in any of the six languages; "12" before
  the Arabic word for hours passes against "12 hours", and before the
  word for days it does not. The first proposal, a claim that carried
  any number, was withdrawn after its design review showed it would
  have let through amounts and times written with words the data does
  not know. **The lists of words are the agent's, read by no speaker**
  (decisions row 52). The seven eval cases that were bent by the
  fault now expect digits and are graded on the number. The prompt is
  unchanged. The other three items of #361 are open.
- **A raw control or format character in a tracked file now fails
  the check** (#326, G13; promised by the M2 retro): a byte-order
  mark, a zero-width or directional mark, a soft hyphen, a carriage
  return or another control character, a line separator, a
  private-use character, and a file that is no UTF-8. Each is named
  by its code point and line. One file holds one such character by a
  listed exception: a reviewer's own example in a report that is kept
  as returned. It reads the working tree, so a clone that turns line
  ends into CRLF fails it on every file; odd spaces and variation
  selectors are not looked for.
- **A message with U+0000 in its text no longer undoes its webhook**
  (#328, G11). The store takes the character out of a customer's
  text, as the WhatsApp parser already did. The text only: a button's
  payload, an identifier, a type's name or an error's code that holds
  it is not changed and still undoes the webhook, so a channel must
  still check those itself. The mock channel's reader does not check
  all of them (the review's R2, on #328).
- **Two faults of the operator's program** (#324, G15 and G16). A
  file is no longer read whole before its size is judged: a file's
  size is asked first, and what is piped in is read only one byte past
  the most a file may be. And a command that needs the tenant's role
  finds its address missing before the record's first row is written,
  not after.
- **A fixed-texts file that gives a key twice is refused** (#334).
  JSON keeps the last of two and says nothing, so a file could hold
  two texts under one name and be read as if it held one. The profile
  file's reader already refused this; the check is now shared, and
  the model's price list (`PSA_MODEL_PRICES`) is read with it too.
  Not covered: the scripted stand-in's file and the eval cases' files,
  which no deployment reads. The glossary no longer lists the
  disclosure as a message of its own.
- **An emergency phrase whose words are parted by an unseen
  character is found** (#341). A zero-width space in place of the
  space joined the two words, and "not breathing" went unseen. The
  text is now also read with such characters as spaces. Not found
  still: an unseen character between two words together with another
  inside one of them, but for a zero-width space between and a joiner
  inside.
- **Proposed and not built: applying a STOP that no turn read**
  (#343). Its design review found two High faults and two questions
  for the maintainer (decisions row 61). The code is unchanged: such a
  STOP, which needs the worker to have been down for a day, is still
  marked and not applied.
- **One lock order at the end of a turn** (#347, and the review of
  #343, D2): a turn that stores a reply, applies a stop or stores a
  handover touched the contact with the conversation held, the other
  way round from the webhook, and the two could deadlock. Each now
  locks the contact first. A webhook that carries several customers is
  still the known limit.
- **A draft of the plan of M4** (`plans/m4-handover-dashboard.md`),
  written on the maintainer's choice of 2026-12-07 while M3 waits for
  #365. Twenty-one units and eight questions. Its first draft was
  reviewed (five High findings, all in the rework); the rework is
  unchecked. **No M4 code, migration or unit issue is made until M3 is
  closed.**
- **M4 unit U0, the findings sorted** (#384;
  `plans/m4-u0-findings.md`), on the maintainer's choice of 2026-12-08,
  which covers this unit only. The forty-nine open issues of M4 were
  read in full and each part given an end; the plan has a scope for each
  unit; the plan's questions are decisions rows 62 to 70. Not reviewed
  by a second agent. **No M4 code.**
- **M4 unit U1, the decisions written down,** on the maintainer's word
  of 2026-12-08, which answered rows 62, 63 and 65 and covers this unit
  only: ADR 0008 amended (scrypt from Node's own library; the cookie;
  forgery protection; the limits, which are the agent's figures, row
  69), ADR 0002 amended (what "a client of the API" means), ADR 0015
  (email) and ADR 0016 (the key for channel credentials). **No M4
  code; nothing installed.**
- **M4 unit U2, the users' tables** (#388; migration 0021), on the
  maintainer's word of 2026-12-09, which covers this unit only: `users`,
  `user_sessions`, `auth_tokens`, and who did it in the audit log. The
  tables keep their rules themselves: a tenant keeps an owner; a session
  only for a present user with a password; a removal ends the user's
  sessions and unused links; a used link is final. The rules decide only
  at READ COMMITTED and refuse at any other level. **Nothing signs anyone in:** no route, no function, and the
  cross-tenant role has no access to them yet.
- **M4 unit U3, first part: the email package** (#390; ADR 0015), on
  the maintainer's word of 2026-12-10, which covers U3 only:
  `packages/email`, with a sender that keeps messages in memory, one
  that writes the log, and one that speaks SMTP with TLS required. The
  first dependency of M4: `nodemailer` 10.6.4. **Nothing sends an email
  yet:** no app imports the package. The second part wires the worker,
  the owner's invitation and the operator's alerts.
- **M4 unit U3, second part: the worker sends email** (#390). The
  email settings (`PSA_EMAIL_ADAPTER` and the SMTP ones), the production
  guard against the log writer, and the first email there is: **an
  operator's alert, sent to `PSA_OPERATOR_EMAIL`,** tried three times,
  then dead and counted as before. Production refuses to start without
  that address. A handler can now mark a failure final, and the job is
  dead at once. **Open:** nothing limits how many alerts are emailed.
  Not built: the owner's invitation.
- **M4 unit U3, third part: the owner's invitation** (#390; US-D10, 1).
  `ops tenant create --owner-email <address>` and the new
  `ops owner invite` write an owner with no password, an invitation and
  a job; the worker's job makes the token, stores its hash for 7 days
  and emails `<PSA_DASHBOARD_URL>/invitation#<token>`. Each attempt, and
  each new invitation, kills the earlier link. Production refuses to
  start without an https `PSA_DASHBOARD_URL`. **Nobody can use the link
  yet:** accepting it is U4's and its page U7's. With the log writer
  (development) the link is in the worker's output. U3 is built in full.
  Review: `reviews/2026-12-13-gate4-m4-u3-owner-invitation.md`, no High
  finding; its fixes were checked by the author only.
- **M4 unit U4, signing in** (#394; US-D1, US-D10; NFR-S6). Started on
  the maintainer's word of 2026-12-15, which covers this unit only;
  decisions row 69 answered the same day. **The design note,**
  `design/notes/m4-u4-signing-in.md`, was written and reviewed before
  any code (`reviews/2026-12-15-design-m4-u4-signing-in.md`).
  **Part one, the tables and the database package's functions:**
  migration 0022 (`sign_in_state`, `source_limits`, three narrow reads
  for the cross-tenant role) and `packages/db/src/signin.ts`: the three
  lookups made before a tenant is known, a source's attempts counted
  over any fifteen minutes, a password judged (the lockout), sessions,
  a link confirmed, a reset asked for, a changed password.
  **Nothing calls them yet: nobody can sign in.** The API's routes are
  parts two and three. Review:
  `reviews/2026-12-16-gate4-m4-u4-sign-in-tables.md`, no High finding;
  its fixes were checked by the author only.
  **Part two, the API:** `apps/api/src/auth.ts`, `password.ts`,
  `hash-gate.ts`. `POST /api/v1/auth/sign-in`, `POST
  /api/v1/auth/sign-out` and `GET /api/v1/session`; scrypt with the
  ADR's parameters behind a gate of two; the `Origin` check on every
  request that changes something, then the session, then the token.
  **A person with a password can now sign in, by a request: there is
  no page (U7), and no way to get a password (part three: accepting an
  invitation, the reset, a changed password).** The API reads
  `PSA_DASHBOARD_URL` and refuses every change without it. Review:
  `reviews/2026-12-16-gate4-m4-u4-sign-in-api.md`, no High finding;
  its fixes were checked by the author only.
  **Part three, links and passwords:** `POST
  /api/v1/auth/invitations/accept`, `POST
  /api/v1/auth/password-reset/request`, `POST
  /api/v1/auth/password-reset/confirm`, `POST /api/v1/auth/password`;
  the worker's `reset-email` job. **An invited owner can now set a
  password and sign in, ask for a reset and change a password, all by
  requests: the pages are U7's.** The OpenAPI file and the threat
  model's T20 to T24 are brought into line. U4 is built in full.
  Review: `reviews/2026-12-17-gate4-m4-u4-links-and-passwords.md`, no
  High and no Medium finding; its fixes were checked by the author only.
- **M4 unit U5, roles on every route and the route inventory** (#399;
  US-D1, 2; US-D7, 2; NFR-S8). Started on the maintainer's word of
  2026-12-18, which covers this unit only. The design note,
  `design/notes/m4-u5-roles-and-routes.md`, was reviewed before the
  code (`reviews/2026-12-18-design-m4-u5-roles-and-routes.md`).
  `apps/api/src/guard.ts`: every route under `/api/v1` declares
  `public`, `agent` or `owner`, the server does not start with one
  that does not, and one hook holds every request there to the
  `Origin`, the session, the forgery token, the session's count (300 a
  minute, in memory), the role and the form of an identifier, in that
  order. `apps/api/src/inventory.test.ts` holds every route served to
  the OpenAPI file and calls each to see that it is held. **No route
  for an owner alone, and none with an identifier, exists yet:** those
  rules are tested on routes made for the tests, and on real ones from
  U8 on. The script that wrote the OpenAPI file is deleted; the file
  is edited by hand (decisions row 71).
  Review: `reviews/2026-12-18-gate4-m4-u5-roles-and-routes.md`, no
  High finding, two Medium; its fixes were checked by the author only.
- **M4 unit U6, the dashboard app's skeleton, part one** (#401; #155 in
  part; NFR-U2, U3). Started on the maintainer's word of 2026-12-20,
  which covers this unit only. `apps/dashboard`: a Next.js app with one
  placeholder page, behind a server of the project's own that forwards
  every request under `/api/` to the API and sets the security headers.
  **No page of the product is built.** The design note
  (`design/notes/m4-u6-dashboard-skeleton.md`) was reviewed before the
  code (`reviews/2026-12-20-design-m4-u6-dashboard-skeleton.md`: two
  High findings, a request that could be made to mean two and a source
  a browser could name; both fixed, and checked by a narrow second
  review). The content security policy, the accessibility rules and a
  360-pixel screen are tested in a real browser, by `make browser` and
  a new CI job; `make check` now builds the dashboard first.
  Gate 4: `reviews/2026-12-20-gate4-m4-u6-dashboard-skeleton.md`, no
  High finding, two Medium (a failure to listen ended the process as
  if well; a rule with no test that could fail); its fixes were checked
  by the author only.
  **#155 is not met:** no screen shows a customer's text yet.
- **M4 unit U6, part two: the dashboard in the stack** (#401). An
  image of its own (`apps/dashboard/Dockerfile`), a `dashboard` service
  in `docker compose` at a fixed address that the API trusts as its one
  proxy, and CI's stack job now asks the dashboard for its page, asks
  the API two things through it, and scans the dashboard's image for
  known vulnerabilities (high or critical with a fix fails the job).
  The architecture's diagrams show the dashboard as built, and the
  arrow for alerts points the right way (#231, S43 in part: how many
  review findings have been checked since is still not counted).
  **The agent has no Docker:** the image was first built by CI. The
  scan's first run failed, on known vulnerabilities in what npm and
  pnpm 10.28.0 bundle; the dashboard's image now holds no package
  manager that a container can see or run, and its scan passes, and the rest is #405. Not scanned: the
  other image (#279); secrets in either; 197 matches with no fix were
  set aside unread. Signing in still
  has no page (U7), and a session cookie marked `Secure` over plain
  `http://127.0.0.1` is U7's to try in a browser.
- **#405, what the image scan found.** `package.json` names pnpm
  10.34.10 in place of 10.28.0, which the scan rated high (ADR 0002's
  amendment of 2026-12-21; the lockfile did not change). The product's
  image (the API, the worker, the operator's commands, the stand-in for
  WhatsApp) is built in two stages and holds no package manager that a
  container can see or run (npm, corepack, yarn and pnpm; the base
  image's `apt` and `dpkg` remain), as the dashboard's does; CI scans
  it by the same rule, so the lines above that call it "not scanned"
  are true of their day only. `package.json` names pnpm with the hash
  of its package, which corepack checks when it fetches it in an image
  build; **a pnpm that switches itself to the named version did not
  refuse a wrong hash when tried here.** **The advisories were not read,** only their ratings and
  the versions that fix them. Not done: pnpm's 12 line; a secret scan
  of either image; reading the matches that have no fix.
- **M4 unit U7, the pages for signing in** (#407; US-D1; US-D10;
  NFR-U2, U3, P4). Started on the maintainer's word of 2026-12-21,
  which covers this unit only. Six pages of the dashboard on the routes
  of U4: sign in, the page that says who is signed in (with signing
  out), change a password, ask for a reset, set a password from a reset
  link, accept an invitation. **No screen of the product is built:**
  once signed in there is nowhere to go yet. The pages decide nothing:
  each answer of the API is shown as one of a fixed list of sentences.
  The design note (`design/notes/m4-u7-sign-in-pages.md`) was reviewed
  before the code
  (`reviews/2026-12-21-design-m4-u7-sign-in-pages.md`: two High
  findings, a cookie the note described wrongly and a password that a
  form submitted by the browser itself would have put in the address;
  both fixed, and checked by a narrow second review). In a browser,
  against the real API and worker on a database made for the run, a
  person accepts an invitation, signs in, changes a password, is
  locked out, resets and signs in again; every sign-in is counted
  against the browser's own address though each request names another
  (ADR 0008's amendment of 2026-12-21). `docker compose` now invites
  `owner@example.com` to the demo tenant, and the link is in the
  worker's log. **Not tested:** the production cookie in a browser
  (nothing here serves HTTPS); Safari and Firefox; a real phone; a
  screen reader; what a browser's own history keeps of a link (T64).
  **NFR-P4 as measured,** in Chromium on the test machine with the
  tooling's "Fast 3G" and the processor slowed four times, worst of
  five loads: the largest paint about 1.3 seconds on both pages
  measured; the page usable after about 2.9 seconds (`/sign-in`) and
  3.3 seconds (`/`, signed in), which the requirement does not ask for.
  The pages are in English only and need JavaScript.
- **M4 unit U8, the tenant's setup at the API** (#412; US-D6, criteria
  1, 2, 4, 5 and 7 as far as the settings). Started on the maintainer's
  word of 2026-12-21, which covers this unit only. Two routes:
  anybody signed in reads the tenant, its settings and what it still
  lacks to answer; an owner saves any of the eight settings of setup
  (name, time zone, default language, template languages, currency,
  support contact, notification address, business hours). With any
  problem nothing is saved. Each save that changes something is one row
  of the audit log, naming the user and the settings and holding no
  value. The operator's `profile load` and the API take the four
  settings they share by the same functions. Migration 0023 adds the
  template languages. `ops tenant list` shows each tenant's state, and
  now needs the application role's address. Decided here, for the
  maintainer (row 73): a default language without templates is saved
  with a warning; hours with no period count as set; the state is read,
  not stored. **Not built:** the screen (U18); the credentials and
  their checks (U9), so `channel` in what is missing means only that
  no number is connected; the four later settings.
- **#411, what the review of U7 left.** Fixed in the pages: signing
  out that may not have worked says so; "Try again" cannot be pressed
  twice and says when it fails again; a link of the dashboard puts
  focus on the next page's heading, as the pages' own moves do; a
  spent link's token is let go; a shown password is hidden before the
  request leaves. One browser case more (J21). Answered in words
  only, with no code changed: an empty password is a counted attempt
  (G10), what the three seconds of NFR-P4 bound (G16), and that a test
  may run the operator's commands through `tools/` (G22). **Not done,
  said in the issue:** the accessibility pass still does not visit
  every state (G8); the threat model's T21 to T25 are not rewritten for
  the pages; most rows of section 4 are held as functions and by no
  browser case; that nothing is assigned to memory while rendering is
  held by reading alone.
- **M4 unit U9, channel credentials: the design, no code** (#415).
  `design/notes/m4-u9-channel-credentials.md` says how a tenant's own
  credentials are entered, checked with the channel, stored encrypted
  under a key from the environment, used by the worker to send, and
  made unverified by a send the channel refuses because of the token
  or by a daily check; and who is told, once. A design review found
  four High findings (a stale result could unverify new credentials;
  a send's refusal and a check's were classed differently; the
  application role could not queue the operator's alert; the grants
  did not fit the tables) and the note was rewritten; a narrow second
  review checked those four and found a fifth, and a third look checked that one
  (`reviews/2026-12-22-design-m4-u9-channel-credentials.md`). Nothing
  of it was tried against the real channel. For the maintainer:
  decisions row 74.
- **M4 unit U10, users of a tenant: the design, no code** (#416).
  `design/notes/m4-u10-users-of-a-tenant.md`: an owner lists, invites,
  removes and changes the role of the tenant's users. To keep ADR
  0008's promise that every invitation is answered alike, an address
  becomes unique among users who have a password and not among all who
  are invited; an invitation that cannot be accepted is refused at
  acceptance. That replaces a rule of the data model and changes US-D10
  criterion 2, **so it waits for the maintainer's word** (decisions row
  75). The design review found no High finding and eight Medium, all
  answered in the note
  (`reviews/2026-12-22-design-m4-u10-users-of-a-tenant.md`).
- **M4 unit U9, part one, first slice: the key and the stored form**
  (#415; the note's K1, K2 and K3, cases E1 to E4, **except** K3's
  refusal of a placeholder secret in production and its line at start
  naming the key ids, and E4's production case: all three come with
  the first process that reads the setting). A module of
  `packages/db` reads the list of keys from `PSA_CREDENTIAL_KEYS`,
  encrypts a channel's access token for one account's row
  (AES-256-GCM, a key derived per id, the row's identifiers
  authenticated with it) and reads it back strictly. The stored form is
  held to a vector worked out apart from the code. **Nothing calls it
  yet:** no process reads the setting, no table holds such a value.
  The rest of part one (the table, the check, the routes, the worker's
  send, the operator's command) follows.
- **M4 unit U9, part one, second slice: the check, and the send's
  refusal of a token** (#415; the note's K6 to K9, cases E5 and E6).
  The channel's interface gains `checkCredentials`: one GET of the
  number by its identifier, five seconds, never following a redirect,
  answered `ok`, `rejected` or `indeterminate` with a fixed code. A
  send now says `token-rejected` only for HTTP 401 or an error of code
  190; a 403 without it stays `not-authorised`. The mock channel and
  `mock-whatsapp` do the same, and the channels' contract holds both.
  **Nothing calls the check yet,** and nothing acts on
  `token-rejected`. What the real channel answers is assumed (the
  note's section 2), not tried.
- **M4 unit U9, part one, third slice: the table and what is written
  to it** (#415; migration 0024; the note's K4 and K10 to K15 as far
  as the database goes, the database's part of cases E7, E10 to
  E14, E17, E18, E20 and E23). An account gains its business account,
  its encrypted token, an identifier of those credentials that is new
  at every store, a hint, and what the last check found; a tenant has
  at most one account. The cross-tenant role reads of an account only
  what routing needs. `packages/db` stores credentials the channel
  accepted (a number another tenant holds stores nothing and queues
  the operator's notice), reads the status and the token, writes what
  a check found only if the credentials are still the ones checked,
  and counts ten checks an hour for a tenant. **Nothing calls any of
  it yet, and nothing handles the two notices it can queue;** an
  account without verified credentials still answers (D7 comes with
  the worker's send). The cross-tenant role keeps, for now, its right
  to insert a bare account, which the operator's command still uses.
- **M4 unit U9, part one, fourth slice: the two notices, handled**
  (#415; the note's K19 and K20, D9, case E19). The worker handles
  `channel-unverified`: it reads the account in the tenant's scope and
  says nothing if its credentials were replaced or verified since;
  else it emails the tenant's notification address, if there is one
  the sender takes, and queues the operator's alert. It handles
  `channel-number-held` with the alert alone. The alert has two new
  kinds, each with its own subject and the tenant's identifier, and
  nothing else of the tenant. An email that failed for good still
  raises the alert before the notice ends dead. An email is sent
  at least once and at most six times for one notice. **Nothing
  queues either notice yet outside tests, and nothing bounds how many
  the application's own role could queue** (the note's H10; to be
  decided with the daily check). The tenant's email cannot name a
  page: the dashboard has none for credentials yet.
- **M4 unit U9, part one, fifth slice: the three routes** (#415; the
  note's K3, K5, K10, K12 to K14, D1, D8; the API's part of cases E7
  to E14 and E16). `getChannel` for anybody signed in;
  `setChannelCredentials` for an owner: the body's form, then the
  tenant's limit of ten an hour, then the check with the channel, then
  the store, with 409 `credentials-rejected`, `channel-unavailable`
  and `number-held`; `checkChannel` for an owner, which writes what it
  found only if the credentials are still the ones it read. The API
  now needs `PSA_CREDENTIAL_KEYS`, refuses a placeholder secret in it
  in production, and says at start which key ids it holds. A
  check with nothing stored is counted against the limit, as K13's
  order has it. **Not yet:**
  the worker still sends with the one shared token and a tenant whose
  credentials are not verified still answers; the operator's command
  and the dashboard do not enter credentials.
- **M4 unit U9, part one, sixth slice: the operator's command**
  (#415; the note's D6 and section 6; case E21). `ops channel connect`
  now takes `--business-account-id` and `--token-env`, the name of the
  variable that holds the token, never the token; it checks the
  credentials with the channel, stores them as the application role by
  the same function as the API, and says `verified`, or which of
  rejected, unavailable and held, storing nothing. Without a token it
  is refused. It reads `PSA_CREDENTIAL_KEYS` and the channel's address
  and version, refuses a placeholder key in production, and names the
  key ids it holds. `tools/dev-setup.sh` connects the demo number with
  `PSA_DEMO_ACCESS_TOKEN`, at every run, and tries 60 times for the stand-in,
  which Compose now starts before it; the end-to-end run starts the
  stand-in first. **The quickstart is still five commands. Not run
  here: Compose itself, which this environment cannot start; CI's
  job is its check.**
- **M4 unit U9, part one, seventh slice: only the application role
  makes an account** (#415; migration 0025; the note's section 5 and
  case E20's "and its insert"). The cross-tenant role's right to
  insert a bare account, which migration 0024 left for the operator's
  old command, is taken away. The tests' helper makes its account as
  the application role, and the harness gains `mockCredentials`, which
  stores verified credentials for the mock channel by the product's
  own function, for the tests of the worker's send. **As built
  otherwise than the note's section 6:** `seedTenant`'s account stays
  bare, and a test asks for credentials; nothing calls the new helper
  yet but its own test. About fifteen older fixtures, and the evals'
  runner, still make their account as the server's administrator;
  they move to the helpers when the worker needs verified credentials.
- **M4 unit U9, part one, eighth slice: the worker sends with the
  tenant's token** (#415; the note's K17 and section 6; case E17).
  The message to send is picked together with its tenant's stored
  credentials, and the worker opens the token with the deployment's
  keys. An account with no verified credentials sends nothing
  (`credentials-unverified`); a stored value under a key the worker
  lacks sends nothing (`credentials-unreadable`); neither changes the
  credentials or tells anybody. `PSA_WHATSAPP_ACCESS_TOKEN` and the
  production rule about one credential for every tenant are gone; the
  worker needs `PSA_CREDENTIAL_KEYS`, refuses a placeholder key in
  production and names its key ids at start. The evals' runner and the
  worker's fixtures store credentials by the product's own function.
- **M4 unit U9, part one, ninth slice: a refused token unverifies**
  (#415; the note's K18 and D10; cases E18 and E13's send). A send
  the channel answers `token-rejected`, and no other refusal, empties
  `verified_at` in the transaction that records the failed send, for
  the credentials the send was made with and only if they are still
  the account's: one audit row and one `channel-unverified` notice,
  which the worker already handles. A send held open while new
  credentials are stored changes nothing of the new ones.
- **M4 unit U9, part one, tenth slice: without verified credentials
  a tenant is not answering** (#415; the note's D7, K16 and K21;
  cases E15 and the rest of E18). The worker's test of "answering" is
  now every required setting and verified credentials for the
  tenant's channel: a customer's message to a tenant without them is
  kept and marked, no model is called and nothing is queued; the mark
  reads both again in its own transaction. `getTenant`, a save's
  answer and `ops tenant list` say `channel-credentials` in what is
  missing; `ops profile show` says it of the channel. The emergency
  text and an opt-out's confirmation are not sent either: the first
  is stored and fails as `credentials-unverified`, the second is not
  queued.
- **M4 unit U9, part one, last slice: the scan** (#415; case E22;
  K14). One test runs the API's, the worker's and the operator's own
  code through entering, a rejected entering, a held number, checks, a
  revoked token, a send, a refused send, a send whose channel code
  throws with a token in the error, the notices and a refused
  `channel connect`, with seven tokens. It searches every answer and
  header; what the code writes through the log, report and output it
  is given, and whatever the process writes to its standard streams
  or the console meanwhile; every email; the error the command ended
  with; every job as it waited, one of them after it failed, with its
  recorded error; and at the end every row of every table, but the
  one column a token belongs in. It looks for each token whole and in
  three pieces, in base64 (alone or inside a longer text), hex in
  either case and both URL encodings, and for each stored value, its
  nonce, its ciphertext and three pieces of that. A control plants
  forms written out by hand and sees each found by its own entry.
  **What it is not:** it runs the three programs' code in one
  process with a stand-in for the channel. It does not build the
  bearer header (the adapter's own tests), read the operator's token
  from the environment, or run a `main.ts`; an error thrown inside a
  route of the API is answered 503 and written nowhere, so there is
  nothing of it to search. A piece of a token shorter than the ones
  searched for, or a token transformed some other way, would not be
  found.
- **U9 is built, both parts.** Rows 74 (h) to (j) are open.
- **M4 unit U10, first slice: which addresses are unique** (#416; the
  note's P1, P2, P8 and P13; decisions row 75 (a) and (b), answered
  2026-12-24). Migration 0026: an address is unique among users who
  have a password, and within a tenant; the table's check is the rule
  the code writes to; a tenant keeps an owner who can sign in. An
  invitation is now always written, and a second account is refused
  when the invited person sets a password: the link is answered as
  one that cannot be used and is not spent. A user is found by
  address only if they can sign in. The operator's commands still say
  when an address has an account elsewhere. US-D10's criterion 2 and
  the invitation page's sentence say the new case. **Not built:** the
  four routes for an owner, the limits and the list (the next slice).
- **M4 unit U10, second slice: the four operations, in the database**
  (#416; the note's P3 to P17). `listUsers`, `inviteUser`,
  `changeUserRole`, `removeUser`, and migration 0027 for the count
  behind the limits: 20 invitations an hour for a tenant, 3 to one
  user. A removal ends the user's sessions in its own transaction;
  an invitation taken back empties the address at once; the last
  owner who can sign in can be neither removed nor demoted. **Not
  built:** the routes (the next slice), so nothing can reach these
  yet. **A limit that does less than it says:** taking an invitation
  back and inviting again makes a new user, so the three an hour to
  one user do not hold; the tenant's twenty do.
- **M4 unit U10, third slice: the routes** (#416). `GET` and `POST
  /api/v1/users`, `PATCH` and `DELETE /api/v1/users/{userId}`, all an
  owner's. An invitation is answered alike whatever is so of the
  address elsewhere; another tenant's user, a removed one and nobody
  are 404 alike; an agent is 403 on each. The invitation's email says
  "to work with" to an agent. **U10 is built but for its screen
  (U18).**
- **M4 unit U18, first part, first slice: the setup page's calls and
  sentences** (#52; the note's P1, P1a, P3, P6, P7, T4 to T6 and
  section 4; decisions row 76, answered 2026-12-24). The dashboard's
  one file of calls gains the five the page needs, each 200 passed on
  only after a check of its shape; a second file holds the sentences
  the page chooses by a code, a status or a field. **No page yet:** nothing calls them, and no
  browser case exists. The token is an argument of one call and is
  put in that request's body; the file keeps and returns nothing of
  it.
- **The decisions page was read again under the maintainer's standing
  instruction** ("pick all your recommended answers, only ask when you
  don't have recommendation", 2026-12-30): 58 rows that carried a
  proposal are marked accepted as they stand. Not covered: row 56
  (AWS), the things only the maintainer can do (rows 22 to 28), and
  who reads each language's test conversations (row 4). Accepting a
  row does not make its word lists checked by a speaker of the
  language: rows 51 to 54 and 60 say whose they are.
- **A handover ends when nobody acts** (M4 unit U12, second part;
  invariant H2). Two timers: a handed-over session is ended when its
  last message is 24 hours old, and a detached handover is closed as
  expired 14 days after it became so, with an audit entry that has no
  actor. A job that runs early queues itself again; none is ever
  cancelled; a worker gives a handover a timer it lacks at its start
  and every hour. **M3's 24-hour detachment is still there** and is
  unit U14's to take out. **Not done:** no test runs one of these
  jobs through the worker's own loop (the handlers are two lines each
  over functions tested against a database); `answered` is reached by
  tests only until staff can send a message.
- **A staff member can close a handover nobody answered, and every
  ended handover has one outcome** (M4 unit U12, first part;
  migration 0030). `closeHandover`: one that waits in a session, by
  its holder only and with everything a hand-back does; one whose
  session has ended, by any user of the tenant; one staff answered is
  refused. Four reasons and no text. The database refuses a reason
  outside the eight known ones, and a reason on anything but a
  handover closed unanswered. **No route calls it:** it is reached by
  tests only, until the waiting list's unit. After a close of a
  waiting handover the turn cap counts from the close, as after a
  hand-back. **Not built:** the two timers (the second part).
- **How a handover ends is designed** (M4 unit U12; design note
  `m4-u12-handover-ends.md`; decisions row 83). **M3's detachment
  after 24 hours stays until staff can send a message (U14):** the
  design review showed that taking it out now would leave every
  handed-over customer who keeps writing answered by nobody. A
  handed-over session ends by a timer, and a
  detached handover expires by one at 14 days; staff close an
  unanswered handover with one of four fixed reasons; a constraint
  gives every ended handover one outcome. The database and the worker
  only: no route. Not built.
- **A signed-in page asks the API as soon as its document is read**
  (M4 unit U18d; #451). The documents of `/`, `/setup` and `/users`
  carry one small constant script with the answer's nonce; `call`
  takes each of its answers once, the session first. The three paint
  cases hold NFR-P4's 3 seconds again. Worst of five, in CI: `/`
  2,232 ms, `/setup` 2,644 ms, `/users` 2,584 ms. On the test
  machine: `/` 2,396 to 2,580 ms, `/users` about 2,730 ms; the setup
  page's largest text there is its heading, and its settings were
  there by about 3,100 ms. **Not done:** the two places in the page's
  own hook that throw away what the script holds have no test (they
  are second guards today); nothing checks a browser other than Chromium; that a
  browser takes no cookie from an ended request is not tested; in
  development the framework prints an error when its router shows
  one of these pages.
- **The cheaper fix for #451 is designed** (design note M4 U18d): a
  small constant script in a signed-in page's document asks the API
  as soon as the document is read, and the app takes those answers
  once. Nothing of a person is in a document. Its design review found
  that the note claimed to keep rules it changes; it changes five,
  now named, and three findings changed the design (which answer may
  be taken, what ends the script's requests, what the users page
  asks: decisions row 82). Not built.
- **Both fixes for #451 were measured, and the cheaper one is taken
  first** (design note M4 U18c, section 11; decisions row 81). In CI,
  worst of five: today `/` 2,728 ms, `/setup` 3,396 ms, `/users`
  3,400 ms; with the browser asking the API as soon as the document
  is read, 2,200, 2,628 and 2,576 ms; with the server reading the
  content, about 1,210 ms each. **This goes against the maintainer's
  answer of 2026-12-30** ("the server sends the content") and is
  taken under the standing instruction; "row 81 no" reverses it. The
  server's design is kept, reviewed and unbuilt. Nothing is built
  yet; the two measuring branches are not merged.
- **How the server will send a signed-in page's first content is
  designed** (design note M4 U18c; #451; decisions row 80). The
  dashboard's server asks the API with the person's cookie before it
  hands a document's request to the framework, for `/`, `/setup` and
  (not yet written out) `/users`, and the page shows the answer from
  the start. The forgery
  token is kept out of the document, and what the server sent can be
  read and not used until the browser has asked what it asks today;
  every failure falls back to the page as it is today. The design
  review found two things that would not have worked and **a cheaper
  fix that was not among the choices put to the maintainer:** have
  the browser ask earlier (first said here to keep every rule; it
  changes five). **Nothing is built,
  and nobody has measured either fix.** The next step is a branch
  that is not merged, which measures both; if the cheaper one holds 3
  seconds with room to spare, the maintainer is asked.
- **A signed-in user can see and change their own display name, and
  an owner sees names in the list of users** (design note M4 U11b,
  section 10, 2). The home page says the stored name, or that none is
  given and that colleagues will see "another user" meanwhile, and
  takes a new one; the API decides what a name may be and the page
  shows what it stored. The form is a form like the others (R10: its
  button is disabled until its script runs). What it says for each
  answer is chosen by `messageFor` and tested there; what it does
  with a session that ended (401) is the other forms' code and has no
  test of its own for this form. **Found by this: no page behind
  the sign-in is known to meet NFR-P4.** What such a page shows of a
  person arrives only after the browser has asked the API, and the
  cases held 3 seconds on two of the three pages only while that
  content was smaller than a heading. With a name's form on the
  landing page and names in the list, the measure sees the content:
  `/` 3,056 ms on the test machine and 2,716 ms in CI; **`/users`
  3,360 ms in CI;** `/setup` 3,356 ms in CI, as before. **Two checks
  are loosened by this pull request:** the cases for `/` and `/users`
  now record the time and hold 6 seconds, as the setup page's has
  since #449. The fix is #451's, for all three. **Not built:** anything
  that shows a colleague's name to an agent (with U13 and U14); the
  emptying of a removed user's name.
- **A staff user has a display name, and gives it when accepting an
  invitation** (migration 0029; design note M4 U11b, section 10, 1).
  The invitation page has a field "Your name"; the API refuses an
  acceptance without one before it looks the link up or hashes a
  password, so no link is used up. A signed-in user changes their own
  by `changeOwnName`, five times in 24 hours at most; no request can
  name another user. The session and the owners' list of users answer
  it. One rule in the core package says what a name may be, and the
  table holds a looser one. **Not built: any screen that shows or
  changes a name after the invitation; anything that shows a
  colleague's name; the emptying of a removed user's name.** A page
  left open across the deployment of this is refused once; opening
  the email's link again works.
- **A staff user's display name is designed**
  (`design/notes/m4-u11b-display-name.md`; decisions row 68's answer).
  A user sets their own: when accepting an invitation, and later. It
  is shown to colleagues of the same business, never to a customer,
  the model or a log, and an agent is still never shown a colleague's
  address. **Its design review found two things that would have
  stopped invitations being accepted** (a route that does not exist,
  and a split of the work that left the invitation page refused by
  the API); the note is revised. It says first that a typed name is
  checked against nobody and can be used to pass for a colleague, and
  what limits that. Nine choices are decisions row 79, **answered on
  2026-12-30: as proposed.** The maintainer also said to take the
  proposed answer from now on and to ask only where there is none;
  the decisions page records that. **No code.**
- **The maintainer answered the handover's decisions on 2026-12-30**
  (rows 67, 68, 70 and 78): everything as built, and the routes with
  unit U14. One answer is new work: **users get a display name they
  set themselves, and the holder's name is shown** (row 68). And of
  #451: the server is to send the setup page's content, not the
  browser to fetch it. Neither is built.
- **The documents say what U11 built:** the state machines have the
  hold as built, with what differs from M2's table and what rests on
  row 78; the plan says U11 is not closed, since no route is served;
  the traceability rows of US-D3 and US-D7 name the tests; M3's
  handover note says what M4 changed in it. `api.md` and
  `openapi.yaml` are not changed: they describe routes that are not
  built.
- **M4 unit U11's record is built; its routes wait for unit U14.** The
  last two pieces: an assistant reply that was being sent when staff
  took the conversation over, and whose send comes back to be tried
  again, is discarded and not tried (also after a hand-back; a session
  handed over at a limit with no staff in it keeps its retries); and a
  test runs a take, a release, a hand-back, a customer's message and a
  turn that ends in a handover at once on one conversation, twelve
  times, with no failure and never two open handovers. The test lets
  the database order them: it does not force each order. **Of the
  plan's exit criteria for U11, every one has a test at the database;
  none is met at a route, since none is served.** Built on decisions
  row 78, not answered.
- **A hold ends with its holder** (design note M4 U11, A12, D4; US-D7,
  4). Removing a user makes every handover they held unheld, still
  attached, in the removal's own transaction. So does deleting their
  last dashboard session that had not run out (a sign-out, a password
  reset), and their signing in when none was left, so that a hold that
  lapsed does not come back in force. A user signed in elsewhere keeps
  their holds. A sign-out takes the user's row first, so two at once
  are one after the other. Each is in the audit log with why (removed,
  signed out, session replaced, password reset, signed in). **These are the
  first changes to sign-in, sign-out, the password reset and the
  removal since they were built:** each now also looks for holds.
- **A hold can be released and a conversation handed back, in the
  database only** (`releaseHold`, `handBack`, `answerHandover`; design
  note M4 U11, A5 to A7, D6). A holder, or an owner, releases: the
  handover stays attached and unheld, the assistant stays silent, and
  the 24 hours of silence count from then. The holder hands back: the
  handover is over (`handed-back` if staff answered, otherwise closed
  as handed back unanswered), nothing that arrived before the
  hand-back is answered (also a message from just before the take that
  had no answer yet), and the assistant answers the next message. **A
  take now takes the conversation from a turn in flight:** the code's
  review found that a turn running across a take and a hand-back
  stored its answer to an old message. **The turn cap
  of the session counts from the hand-back**, which is choice (d) of
  decisions row 78, not answered. Nothing sends a staff member's
  message yet, so `in-progress` and `handed-back` are reached only by
  tests.
- **A staff user can take a conversation over, in the database only**
  (`takeOver`; design note M4 U11, A1 to A4, A9, A13, A15). No route
  serves it and no screen reaches it. The session is handed over for
  the reason `staff` and held by the asker; an assistant reply that
  waited is discarded; the customer is told nothing, also when they
  write during the hold, and is told once if another reason is added.
  A second user is refused while the holder is signed in, and takes it
  once the holder's sessions have run out. A held handover is not
  detached by the 24 hours; a turn in flight stores no reply, sends no
  notice of a pause and runs no tool after a takeover. The function does not check
  that the asker is signed in: the route will. Built on decisions row
  78, not answered.
- **M4 unit U11's columns are built** (migration 0028; the item above
  fills three of them): who holds a handover and since when, when a hold
  last ended, when staff answered, and on a session where its turn cap
  counts from. The table refuses a hold on a handover attached to no
  session and an answer out of its states. A session's end now ends a
  hold, and makes a handover staff had answered `answered` (it was
  left attached to an ended session, which no row could be before).
  A handover attached to one session is no longer moved to another.
  **No act of staff exists: no take, release or hand-back.** Built on
  decisions row 78, not answered. Reading the code for it answered the
  question the design's reviews left open: a turn in flight could run a
  tool after a takeover; the note has a rule for it now (A15), which
  no review has read.
- **M4 unit U11, the handover with staff, is designed**
  (`design/notes/m4-u11-handover-with-staff.md`): the hold put into
  the handover machine, a takeover, a release, a hand-back, and what
  each locks. **Its design review found three rules that could not be
  built as written** (the 24-hour detachment against a hold, what a
  customer is told at their next message, the turn cap's count); the
  note is revised. A narrow review found one more (a session ending
  on a handover staff had answered), and a third check found that
  fixed with nothing High left; all three reports are in the review
  file. Eleven choices are decisions row 78, **not answered**; it also
  rests on rows 67 and 70, not answered either. The note now proposes
  that the routes are not served before unit U14. **No code.**
- **The setup page does not meet NFR-P4** (#451, needs-human). The
  two journeys against the real API now measure the paint time on
  `/setup` and `/users`, and run the accessibility pass and 360 pixels
  on the users page too. `/setup`: in CI the largest paint is of the
  settings, 3,336 and 3,412 ms against 3,000 (locally 3,528 ms with no settings
  saved, and the heading at 1.2 s with them saved: the fonts differ); its
  case records the figure and does not hold the limit. `/users`:
  up to 2,776 ms in CI and 2,956 ms locally, held to 3,000, by a thin
  margin. **A first version of the measurement read too early and
  passed the setup page at 1.2 seconds; its review found that.** The
  sign-in pages' journey (J10) read that early way too; it now reads
  the settled way and both its pages hold (locally `/sign-in` 1,244 ms
  and `/` 2,848 ms, the second a paragraph drawn once the session is
  known; CI's figures are in the pull request). **M4 unit U18's exit case is therefore not met on
  the paint time,** and U18 is built on decisions row 77, not answered.
- **A browser case of the setup page timed out twice in CI, and the
  cause is not found** (#447). Two different cases of
  `setup.browser.test.ts`, on two runs of #444, which changes nothing
  that file uses. Each step of a page in the two files with test-given
  answers now has fifteen seconds, so that the next such failure says
  which step waited. That is a way to find the fault, not a fix of it.
- **The test harness waits before it drops a test database** (seen
  once in CI on #440: every test passed and the run failed on one
  unhandled error, a connection ended by the server, code 57P01).
  `pg.Pool.end()` is settled before the pool's connections have
  closed; a database dropped by force right after ended them from the
  server's side. The harness now gives connections one second to go by
  themselves and ends by force only what is left. **The cause is worked
  out from the library's code and a test, not read from that CI run.**
  The race itself was met one run in three with forty idle connections
  in a pool, and not at all with twenty-four, so the test does not
  race: it closes one connection a third of a second after the drop is
  asked for, and holds that the server did not end it.
- **The users page runs against the real API in a browser** (#52; the
  users note's section 9c): an owner invites an agent, who accepts by
  the emailed link, sees no users screen and cannot change a setting,
  by the page or without it. With the setup page's journey this is the
  plan's exit case for M4 unit U18. Of its "same three checks": the
  accessibility pass and 360 pixels run on the setup page in its
  journey, and on the users page only with the API's answers given by
  the test; **the paint time is measured on neither page.** U18 is not
  marked done for that reason, and because decisions row 77 is not
  answered.
- **The setup page runs against the real API in a browser** (#52;
  the setup note's section 10e). An invited owner sets a password,
  signs in, fills in the settings and the hours, connects the number
  through the stand-in for WhatsApp and reads "The assistant is
  answering customers.": the first half of the plan's exit case for
  U18. The run found that an entering with the business account left
  empty is refused, which the earlier browser cases, answered by the
  test, could not show. **Not run:** WhatsApp unreachable, the paint
  time.
- **M4 unit U18, second part, second slice: the users page** (#52;
  the note's W3 to W15, section 9b). An owner sees who can sign in,
  invites, changes a role and removes, on `/users`; an agent is told
  the page is an owner's and no route of the users is asked for them. The
  list is read again before a question, at its confirmation and after
  every change. **Built on decisions row 77, which the maintainer has
  not answered.** Tested as markup and in a browser with the API's
  answers given by the test. **Not done:** the plan's case against the
  real API (an owner invites an agent, who sees no users screen and
  cannot change a setting), so U18 is not closed.
- **M4 unit U18, second part, first slice: the users page's calls and
  sentences** (#52; the note's W1, W2, W5, W7, W9, W11, section 9a).
  The four calls of a tenant's users in `lib/api.ts`, with the one
  address a page builds from a value, checked and built in one
  expression and held by the guard; what the page will say for each
  answer. **No page yet:** nothing calls them.
- **M4 unit U18, second part, designed: the users screen** (#52;
  `design/notes/m4-u18b-users-screen.md`). One page, `/users`, for an
  owner: the list, inviting, a role change, a removal. Its twelve
  choices are decisions row 77, **not yet answered by the maintainer**;
  one is that a page builds an address from a user's identifier, which
  the pages so far never did. Its design review found one High problem
  (a person shown as invited who has since accepted could be removed
  under "Take back this invitation"); the note was revised. **No code
  in this entry.**
- **M4 unit U18, first part, fourth slice: the credentials and "Check
  now"** (#52; the note's section 5 and 10d). An owner enters the
  number's two identifiers and its access token on `/setup`, and can
  have stored credentials checked. The token's field is emptied at
  every submit before anything else; replacing a connected number is
  asked about first and the token pasted again. With this the setup
  page has every form it was designed with. **Not done:** the cases
  against the real API in a browser (the note's S1 to S9); what a
  password manager does with the field is not observed. The users
  screen, the rest of U18, is not built.
- **M4 unit U18, first part, third slice: an owner changes the
  settings and the hours** (#52; the note's P4a, P5 to P7 and section
  10c). On `/setup` an owner has two forms; each sends only what
  differs from what was read, one save at a time, and the answer
  takes the place of what the page shows. A refusal marks each field
  the API names. An agent has no form. **Not yet:** the form for the
  number's credentials and "Check now". Tested as markup and in a
  browser with the API's answers given by the test; not against the
  real API in a browser.
- **M4 unit U18, first part, second slice: the setup page, showing**
  (#52; the note's P2 to P5, P8, P9 and section 4). `/setup` shows
  whether the assistant is answering and what is missing, the
  settings as text, and the channel's status with its facts, to an
  owner and to an agent alike; the home page links to it. **It
  changes nothing yet:** the forms for settings, hours and
  credentials are the next slices. Tested as markup and in a browser
  with the API's answers given by the test; not yet against the real
  API in a browser.
- **M4 unit U18, first part: the setup page, design only** (US-D6's
  screen; `design/notes/m4-u18a-setup-page.md`; decisions row 76).
  One page, `/setup`: the tenant's state and what is missing, the
  eight settings, the channel's status, entering credentials and
  "Check now". An agent sees the facts and no form. The access token
  is never in the page's state and its field is emptied at every
  submit, the one that only asks whether to replace a number
  included. The note's design review found four High and twenty other
  problems; all are answered in the note's section 11, and a narrow
  review checked the four. **No code yet:** the note waits for the
  maintainer's reading of its ten choices.
  The users screen, the rest of U18, waits for U10.
- **Three answers from the maintainer, 2026-12-24** (decisions rows
  74 (g), 75 (a) and (b), 76): only a 401 at a check means the
  credentials are refused; U10's rule about addresses is as designed;
  the setup page is built as proposed.
- **Only a 401 unverifies at a check** (#415; the note's K8 and C6).
  Any other 4xx but 408 and 429 is now `indeterminate` with the code
  `refused`: stored credentials stay verified and nobody is emailed.
  Where credentials are being entered, at the API or by the
  operator's command, that code is still answered "not accepted" and
  nothing is stored. **What this gives up:** a token the channel
  refuses at a check with another status stays verified until a send
  is refused as the token's. The body of such an answer is not read,
  so an error code 190 under a 400 is not seen at a check.
- **M4 unit U9, part two: the daily check** (#415; the note's K23 to
  K27, cases F1 to F6). Storing credentials queues a check of them a
  day later. The worker asks the channel, writes the result as any
  check's and queues the next: a day later after a yes or a no, half
  an hour later after one that could not tell, and a day later with
  an alert to the operator from the sixth of those in a row. A stored
  value the worker cannot read alerts the operator and changes
  nothing. At its start the worker gives a check to each verified
  account that has none. **Not the note's words exactly:** the alert
  is raised at the sixth and at each one after, once a day, not once
  (the note's "As built" says why). **Not bounded:** how many checks
  the application's own role could queue for its tenant (decisions
  row 74 (i)).

## Next

0. **U17 waits for the maintainer** (decisions rows 6 and 56): the
   account's data retention mode set to `none`; two or three models to
   compare; a spending limit; credentials in the environment, never in
   a chat or a file of the repository. Then: one first call, the
   comparison on the development set, the baseline on the held-out
   set, the thresholds and the job in CI.
1. Maintainer reads the M3 plan (`plans/m3-ai-core.md`) and answers rows 1
   to 6 and 29 to 45 of `decisions-needed.md`, above all rows 1, 4, 29
   and 33. Units also build on rows 7, 8, 18 and 21.
2. The agent goes on to U2, U3, U4 and U5, with U0 still open for four
   answers. U3 builds on rows 34 and 36 as well, and U4 on row 37. U2 builds on rows 1 and 18, U5 is row 33's: a no to any of
   them is cheaper before the unit than after.
3. M3 cannot be called done without the maintainer: the languages, AWS
   credentials, and acceptance of a measured baseline.
4. Before any live use: the emergency phrase lists and text, reviewed by a
   fluent speaker and by a person with clinical or crisis training (#168);
   each channel assumption re-read in full (threat model A7).

## Gate status

**Gate 2 (design) passed on 2026-11-17 on the rule of `AGENTS.md` section
11, when the maintainer merged #254:** no High finding is open. That is all it means.

| Review | Scope | High findings |
| --- | --- | --- |
| Structure review | Architecture, data model, state machines, API, ADRs | 7 |
| Threats and AI review | Threat model, guardrail policy, eval plan, compliance | 13 |
| Verification | The 20 fixes | 3 new; 6 of 20 partly resolved |
| Second verification | Those 9 | 0 |

Three rounds each found defects in the round before, and the last still
added eight Medium findings. 146 `review-finding` issues are open across
both gates. The design is not finished; it is at the point where the
remaining defects are better found by building and testing than by another
round of reading. No person has reviewed any of it in detail.

**Gate 1 (requirements) is passed, on the route agreed with the maintainer**
(`AGENTS.md` section 11): no High finding is open; Medium and Low findings
are tracked as issues.

| Review | Scope | High findings |
| --- | --- | --- |
| First independent review | Whole set | 9 |
| Second independent review | Whole set, after fixes | 8 |
| Verification | The 8 fixes | 2 new |
| Second verification | The 2 fixes and 3 related | 0 |

62 Medium and Low findings remain open. The last verdict rests on one
judgment call: the verifier rated #118 Medium and called it the closest to
High. Reports and responses are in `reviews/`. No human has yet reviewed the
requirements in detail.

## Scope

Decided on 2026-11-16 (`adr/0001-positioning-and-v1-scope.md`): the project
is a portfolio and reference implementation. Version 1.0 is the core engine,
the dashboard and the `booking` pack, with 36 stories and 224 acceptance
criteria, run against a mock channel. The `cod-confirm` pack is deferred to
v1.1.

## Blocked on the maintainer

Everything waiting for a yes, a no or an action is on one page:
[`decisions-needed.md`](decisions-needed.md). Rows 1 to 6 and 29 to 45 are needed
before M3 builds on them; row 4, the supported languages, is the one
nothing can go round.

## Not done yet

- GitHub project board (Backlog, Ready, In progress, In review, Done). The
  agent's session cannot create GitHub Projects; tracked in #6's follow-up
  comment for the maintainer.
- `CODE_OF_CONDUCT.md` and `CHANGELOG.md`.

## Open questions

None yet.
