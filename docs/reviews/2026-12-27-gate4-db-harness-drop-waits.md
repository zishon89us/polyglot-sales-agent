# Gate 4 review: the test harness waits before a drop

**Verdict: no High finding. The claimed cause holds up from the library code, and the wait is aimed at it. Two Medium and five Low findings follow; none blocks a merge, but M1 is worth fixing first.**

Everything here is from reading the code in `/tmp/review-q`; nothing was run. The copy has one commit ("base") holding the whole tree, so there was no diff to read: I reviewed the files as they stand.

## Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
|---|---|---|---|---|---|
| M1 | Medium | `packages/db/test/harness.test.ts:16-50` | No test holds the fast path. A fault that makes every drop wait the full second passes both tests, and the suite silently slows by about a second per drop. Examples: a count that never reads `"0"`, or an admin URL that points into the test database. | Test 1 asserts only `errors` is empty (line 32). Test 2 asserts only a lower bound, `>= DROP_WAITS_MS` (line 46). There are 47 `.drop()` call sites in 35 files. | Add a case: a database with nothing connected drops in well under `DROP_WAITS_MS` (say under 500 ms). |
| M2 | Medium | `packages/db/test/harness.test.ts:19-24` | Forty connections at once, four rounds, on a server with the default connection limit, while other files run in parallel. If the limit is reached, the failure (53300) can land in a different file's test, not this one. | `vitest.config.ts` sets no `fileParallelism`, `maxWorkers` or pool options, so files run in parallel. `.github/workflows/ci.yml:41-51` starts `postgres:16` with no `max_connections`, so 100. Other files hold two pools of `max: 8` each (`signin.test.ts:73-74`); `openDatabase` defaults to 10 (`connect.ts:40`). Three such files at full pools plus these 40 is about 100. Not measured; ordinary use is far lower. | Find the smallest count that still shows the race in CI, or raise `max_connections` in the CI service, or give this file a non-parallel slot. |
| L1 | Low | `packages/db/test/harness.ts:138-141` | The count takes every backend with that `datname`, not only clients. An autovacuum worker in the test database makes the drop wait until it leaves or the second runs out. | Query is `SELECT count(*) ... FROM pg_stat_activity WHERE datname = $1`, with no `backend_type` filter. | Add `AND backend_type = 'client backend' AND pid <> pg_backend_pid()`. The second clause also guards against an admin URL that ever names the test database. |
| L2 | Low | `packages/db/test/harness.ts:137-147` | The poll is a new statement that can throw before the `DROP`; if it does, the database is left behind. | The `try` at line 130 has only a `finally` (148-150). Before this change the `DROP` was the only statement that could throw there. | Catch a poll failure and go on to the `DROP`. |
| L3 | Low | `packages/db/test/harness.test.ts:17-33` | A failure inside a round leaks. If one of the 40 `pool.connect()` calls rejects, the pool is never ended and the database never dropped. | No `try/finally` around lines 18-29. M2 is exactly the condition that would trigger it. | `try { ... } finally { await pool.end().catch(...); await database.drop(); }`. |
| L4 | Low | `packages/db/test/harness.test.ts:36-50` | Neither test checks that the database is gone. Test 2 infers it from the error on the left-open client. The variable is named `ended` but records "an error arrived". | Lines 39-48. | Query `pg_database` for the name after the drop; rename the flag. |
| L5 | Low | `docs/STATUS.md:1556-1565` | Two statements are stronger than the evidence. "a failure with it is not expected" ignores M2 and a loaded runner where 40 backends take over a second to leave. The cause is stated as fact, though it is inferred from library code and a local reproduction, not from the CI run's own trace. | The entry's last sentence; no CI log is in the tree. | Say the cause is inferred, and that the test can fail under connection pressure. |

## Answers with no finding

**1. The claimed cause is right, as far as the code shows.**
- `Pool.end()` sets `ending` and calls `_pulseQueue()` (pg-pool 3.14.0 `index.js`, `end(cb)`).
- `_pulseQueue()` (127-145) calls `_remove()` for each idle client. `_remove()` (172-188) takes the client out of `_clients` synchronously and only starts `client.end()`.
- Back in `_pulseQueue()`, `_clients` is already empty, so `_endCallback()` runs in the same tick. The promise settles before any socket has closed.
- `Client.end()` (pg 8.23.1 `client.js`, from line 799) calls `connection.end()`, which writes Terminate and half-closes the stream (`connection.js:217-225`). The read side stays open.
- A 57P01 arriving then goes through `_handleErrorMessage` (426-434) to `_handleErrorEvent` (416-423), which emits `'error'` with no check of `_ending`.
- `_remove()` does not detach the idle listener, so it fires and calls `pool.emit('error', err, client)` (`index.js:51-62`). It is not swallowed.
- `signin.test.ts:73-74` builds raw `pg.Pool`s, and `adopt` (`connect.ts:52-56`) adds no listener. Only `openDatabase` does (`connect.ts:47`). So the emit throws as an unhandled error.
- Whether the CI error carried `err.client` I could not check.

**2. The wait fixes the normal case and leaves a narrow remainder.**
- A closing backend stays in `pg_stat_activity` until it exits, so the drop waits for it.
- Connections that outlive 1 s are still forced, as before.
- A raw pool never ended before the drop still errors, now after 1 s. That would have been a steady failure before, so none should exist.
- The harness's own `open` clients are awaited (`harness.ts:128`); `Client.end()` resolves on the connection's `end`.
- `last` connects to the admin URL's database (`postgres` in `.env.example` and CI), never the randomly named test database, so it does not count itself.
- Who pays the full second: of the 47 call sites, the afterAll teardowns I sampled end their pools or close their databases first. The `scratch.drop()` and `migrate`/`policy-check` sites showed no pool in the grep; I did not open each one.
- `tools/e2e.test.ts:162-166` kills children with SIGKILL, so their sockets close at once.
- `apps/dashboard/browser/journey.browser.test.ts:257-262` sends SIGTERM to children without awaiting exit, so that drop waits until they exit or 1 s, once per file.
- By design only test 2 of `harness.test.ts` pays the full second.

**3. The query is right.** `datname` exists, `$1` matches the lower-case hex name, `count(*)` is bigint and pg returns it as a string, and `datname` is visible to any role (the admin is a superuser in CI anyway). Parallel workers exist only while a client backend does, so they add nothing. See L1 for autovacuum.

**4. The loop cannot spin forever.** The deadline check at line 142 ends it, at most about 50 rounds. It hangs only if a query hangs, which was already true of the `DROP`. `last.end()` is still in the `finally` (148-150). See L2 for the throw.

**5. Test 2 is sound.** `before` is taken before `drop()` and the deadline is set inside it, so elapsed time is at least `DROP_WAITS_MS` unless the clock steps. `left` has an `'error'` listener, so the forced end is handled, and the final `left.end().catch()` is safe on an ended client. Test 1 is a weak regression detector: by the author's figure, removing the wait passes two runs in three. Test 2 pins the wait itself but not its early exit (M1).

## Not checked

- Nothing was run: no test, no timing, no reproduction of the 1-in-3 figure.
- The CI log of #440 is not in the tree.
- PostgreSQL's behaviour is from memory, not from its source: a backend already exiting sends no 57P01, and `WITH (FORCE)` waits about 5 s for backends to leave.
- Vitest 5.1.0's default worker count on the CI runner.
- The `scratch.drop()` call sites one by one, and `apps/dashboard/test/process.ts` beyond its `stop()`.
- I could not separate this change from the rest of the tree, so anything else it touched went unreviewed.

## Author's response

No High finding, so no narrow review follows; every fix below is checked by the author only.

| Id | Answer |
| --- | --- |
| M1 | Fixed: a case holds that a database with nothing connected drops in under half the wait |
| M2 | Fixed by taking the race out of the test. With 24 connections the race was not met at all in six runs without the wait, so a smaller count held nothing. The first case now makes the state certain: one connection that closes a third of the wait after the drop is asked for. Without the wait it fails every time (three of three); with it, it passes. No case opens more than one connection at once |
| L1 | Fixed as proposed |
| L2 | Fixed: a failed look is passed over and the drop is made |
| L3 | Gone with M2: the pool and its rounds are no longer there |
| L4 | Fixed: each case asks `pg_database`; the flag is renamed |
| L5 | Fixed: the entry says the cause is worked out and not read from the run, and what the test does |
