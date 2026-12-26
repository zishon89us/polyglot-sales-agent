# Gate 4 review: the users page's calls and sentences; and a narrow check of the design's D1

Working copy `/tmp/review-n`; `git status --short` is empty at the end. A scratch test (`apps/dashboard/lib/zz-scratch.test.ts`) was created and deleted. Two files remain outside the repo: `/tmp/mutants.mjs` and `/tmp/scratch-out.txt`.

## Part A

### Verdict

**No High finding. Five Medium, six Low.**

- **The control holds.** As built, no value other than a lower-case UUID can reach a request's address through `lib/api.ts`.
- **The guard is weaker than W2 says.** Three of W2's four claims about the guard are false of it as written (A1 to A3). Two wider holes let a built address pass the guard with no check at all (A4).
- **One test claims what it does not check.** The "words that are not sentences" test never reads `users-messages.ts` (A5).

### Findings

| Id | Severity | Where | What is wrong | Evidence | Fix |
| --- | --- | --- | --- | --- | --- |
| A1 | Medium | `boundary.test.ts:112,117-119`; note W2 ("holds `USER_ID` to that exact pattern with no flags, assigned once") | The pattern rule only sees `USER_ID` followed directly by `=`. A second binding inside `callUser` that shadows it passes, with the expression unchanged and the check gone. Overriding `USER_ID.test` also passes. | Scratch V7a (`const { USER_ID } = { USER_ID: /./ };`), V7b (`const USER_ID: RegExp = /./;`), V7d (a parameter `USER_ID: RegExp = new RegExp(".")`) and V7c (`USER_ID.test = () => true;`) all gave `[]`. Only the untyped `const USER_ID = /./;` (V7e) is caught. | Count every `\bUSER_ID\b` in the file and allow only the one declaration and uses of the form `USER_ID.test(`. Better, hold the whole text of `callUser` and not just its one expression. |
| A2 | Medium | `boundary.test.ts:113,120-123`; note W2 ("the function is called only with `"PATCH"` or `"DELETE"` written out") | The rule is tied to the text `callUser(`, not to the function that holds the expression. An alias, `.apply`, a re-export under another name, or the expression moved into another exported function with any method all pass. | V8b (`callUser.apply(null, [m, id, {}])`), V8c (`export const z = callUser;`), V8d (`export default callUser`) and V9 (expression inside `export function anyUser(method: "GET" \| … \| "DELETE", …)`, callers renamed) all gave `[]`. The identifier is still checked in each; the method and the "not exported" claim are not held. | Fail on any `\bcallUser\b` not followed by `(`. Require the text `function callUser(` to directly precede the expression. Fail on `export default`. |
| A3 | Medium | `boundary.test.ts:111,115`; note W2 ("it allows no other text in the file with a value put into it") | Only `${` is counted. Text built with `+`, `.concat`, `join` or `replace` is not seen unless it is written straight into a `call(`. | V11 (`const where = (part) => "/api/v1/tenant/" + part;`) gave `[]`. The same address as a template is a tested failure (`boundary.test.ts:344-348`). | Reword W2 to "no other template with a value put into it", or add a rule for `"/api` followed by `+` or `.`. |
| A4 | Medium | `boundary.test.ts:97-107,130`; `api.ts:41` (`call` now takes `"DELETE"`) | The older R1 net has holes that matter more now. An alias of `call` or of `fetch` makes a request to a concatenated address with no check and no guard failure. So does a change inside `call` itself. | V5 (`const send = call; send("DELETE", "/api/v1/users/" + id)`), V6a (`const get = fetch; get(…)`), V6c (`globalThis["fetch"](…)`), V6d (`navigator.sendBeacon(…)`) and V17 (`fetch(path + (options.csrfToken ?? ""), {`) all gave `[]`. | Fail on `\bcall\b` or `\bfetch\b` not followed by `(` (after taking out `function call(`). Hold `fetch(path, {` as exact text. Add `sendBeacon`, `XMLHttpRequest`, `new Request` and `EventSource` to the forbidden words. |
| A5 | Medium | `users-messages.test.ts:207-227` | The test "so are the words that are not sentences…" checks a hard-coded list against the note only. `USERS_WORDS` is not imported by the test file. The sentence filter (`:196-198`) drops any text without a space or without a final `.` or `?`, so every word of `USERS_WORDS` and `INVITED.until` is held to nothing. | Mutants M12 (`cancel: "Abort"`), M13 (`"Invited. The link works until"`) and M14 (`makeOwner: "Promote"`) survived, 227 of 227 passing. | Import `USERS_WORDS` and `INVITED` and assert each value is in the note in quotes. |
| A6 | Low | `users-messages.ts:24-27` | `address: "Email address"`, `role: "Role"` and `inviting: "Inviting…"` are not in the note's section 4 or W8. The file header (`:1`) and 9a say the file is section 4's words. | Read of note lines 75-118; no such words. | Add them to section 4, then A5's fix holds them. |
| A7 | Low | `api.ts:1-2`, `api.ts:411` | Two comments are false. The header still says "none is built from a value". The `User.id` comment says the identifier goes "through `userAddress`", a function that does not exist. | `grep userAddress` finds only `api.ts:411`. The review file's line 76 says `userAddress` was the first draft's name. | Reword both to name `callUser` and W2. |
| A8 | Low | `api.ts:439`; W1 "a time the browser can read" | `Date.parse` is lenient and differs by browser. From memory, not run: V8 reads strings such as `"x 1"` as a date. Such a string would pass the shape check and be kept as `invitationExpiresAt` as it came. The API only sends `toISOString()` (`users.ts:56`), so nothing real fails. The risk is the page later putting that string in `<time dateTime>`. | `api.ts:439,443`. The same leniency already exists at `api.ts:334`. | Hold it to an ISO pattern first, or give the page the parsed number rather than the string. |
| A9 | Low | `users-messages.ts:105-106`; `users-messages.test.ts:74` | For an invited owner the question is "Make this owner an agent? They can then no longer change settings or users." They never could. The test asserts this case on purpose. | `questionFor("make-agent", invited("owner", null), false)` returns `demoteOther`. | Accept and say so in section 7, or give the invited case its own question in section 4. |
| A10 | Low | `api.test.ts` ("a removal: 204 is all it says, whatever the body") | The title says "whatever the body"; only `answering(204, undefined)` is tried. | Diff lines for that test. | Drop the words, or add a case if the harness can give a 204 a body. |
| A11 | Low | `m4-u7-sign-in-pages.md:85` | R6's amendment is true of the code, but the sentence before it has lost its full stop: "…emptied before the move **Since the users screen…". | Line 85. | Add the full stop. |

### Guard variants

Each variant was the real `lib/api.ts` text with one change, passed to the guard's own `featureProblems` in a scratch test.

| # | Variant | Guard |
| --- | --- | --- |
| V1 | `call("PATCH", "/api/v1/users/" + id)` | Caught ("address is not written out") |
| V2 | `call("PATCH", "/api/v1/users/".concat(id))` | Caught (same) |
| V3 | ``String.raw`/api/v1/users/${id}` `` in another function | Caught ("a built address that is not the one for a user") |
| V4 | `const where = "/api/v1/users/" + id; call("PATCH", where)` | Caught (at the call) |
| V5 | `const send = call; send("DELETE", "/api/v1/users/" + id)` | **Not caught** |
| V6a | `const get = fetch; get("/api/v1/users/" + id, …)` | **Not caught** |
| V6b | `globalThis.fetch(…)` | Caught ("more than one fetch") |
| V6c | `globalThis["fetch"](…)` | **Not caught** |
| V6d | `navigator.sendBeacon("/api/v1/users/" + id)` | **Not caught** |
| V6e | `new XMLHttpRequest().open("DELETE", …)` | Caught, by the `.open(` rule and by accident |
| V7a | Destructured `USER_ID` shadow inside `callUser` | **Not caught** |
| V7b | `const USER_ID: RegExp = /./;` inside `callUser` | **Not caught** |
| V7c | `USER_ID.test = () => true;` | **Not caught** |
| V7d | `USER_ID` shadowed by a typed parameter with a default | **Not caught** |
| V7e | `const USER_ID = /./;` inside `callUser` | Caught |
| V18 | `const USER_ID = new RegExp(".", "g");` inside `callUser` | Caught |
| V8a | `callUser(m, id, {})` with a variable method | Caught |
| V8b | `callUser.apply(null, [m, id, {}])` | **Not caught** |
| V8c | `export const z = callUser;` | **Not caught** |
| V8d | `export default callUser;` | **Not caught** |
| V20 | `export { callUser as userCall };` | Caught |
| V9 | Expression moved to `export function anyUser(method: any of five, …)` | **Not caught** |
| V11 | `"/api/v1/tenant/" + part` on its own | **Not caught** |
| V17 | `fetch(path + (options.csrfToken ?? ""), {` inside `call` | **Not caught** |
| V19 | `id` typed `string \| { toString(): string }` | **Not caught**; a stateful `toString` could differ between the check and the template |

W2's first claim is true of the guard: the exact text is taken out once, and `DELETE` with a written-out address still fails. The other three are not (A1 to A3). Section 9a's "holds that expression, its pattern, and how the function is called, as W2 says" inherits the same three.

### Mutants

Each was run alone with the allowed command and restored with `git checkout`.

| # | Mutant | Result |
| --- | --- | --- |
| M1 | `USER_ID` loses `^` | Killed (guard, and "a path before") |
| M2 | `callUser`: check replaced by `true` | Killed (10 tests) |
| M3 | Session id kept without the UUID check | Killed |
| M4 | Duplicate identifiers allowed in the list | Killed |
| M5 | Role change accepts a 200 about anybody | Killed |
| M6 | `removeUser` without `204` | Killed |
| M8 | Unreadable time accepted | Killed |
| M9 | `invitedLine` `>` to `>=` | Killed |
| M10 | `unchanged` ignores role | Killed |
| M11 | `unchanged` ignores status | Killed |
| M12 | `"Cancel"` to `"Abort"` | **Survived** (A5) |
| M13 | `INVITED.until` reworded | **Survived** (A5) |
| M14 | `"Make owner"` to `"Promote"` | **Survived** (A5) |
| M15 | `demoteOther` question reworded | Killed, by the note test alone |
| M16 | `REMOVED` cut to `"Removed."` | Killed by the note test; which assertion was not determined |
| M17 | 422 fields shown for a row's button | Killed |
| M18 | Guard: drop `patterns.length > 1` | **Survived** (a second identical declaration has no row) |
| M19 | Guard: drop `split(USER_CALL).length > 2` | **Survived** (redundant with the `${` count) |
| M20 | Guard: drop the `export { … callUser }` alternative | **Survived** (no row) |
| M21 | Guard: `made > 1` always | Killed |
| M22 | Guard: drop the pattern equality | Killed |
| M23 | Guard: drop the method-written-out rule | Killed |
| M24 | `takeBack` for an invited row dropped | Killed |
| M25 | 404 on a change becomes generic | Killed |
| M26 | `demoteSelf` button reworded | Killed |

The "every sentence is the note's" test can fail (M15). It skips template literals by construction; the one such sentence, the invitation's 429, is asserted by literal elsewhere (`users-messages.test.ts:128-133`).

### Answers with no finding

- **Q1, the control.** `USER_ID` (`api.ts:38`) is anchored at both ends and has no flags, so no `lastIndex` state and no `$`-before-newline match (the "a line after" case is tested). `callUser` has two callers, both with a written method. Identifiers reach them only as strings that already passed `userOf` or `sessionOf`.
- **Q3, shapes.** Nothing `userBody` (`users.ts:49-59`) sends is refused. An active user carrying `invitation_expires_at` passes and the field is dropped, as W1 says and a test shows. An invited user without the field is refused.
- **Q4, `shaped`.** The default of 200 leaves every existing call as it was. A 201 with a wrong shape gives status 0. A 200 to an invitation or a removal is passed on with no value, and both refusal functions give it the generic sentence. `removeUser`'s shape never returns `undefined`, so a 204 is never status 0.
- **Q5, `Session.id`.** No component, page or `lib/memory.ts` reads it; memory keeps the whole `Session` in a module variable, as R6 has it. The API does send `user.id` (`auth.ts:240`). R6's amendment is true.
- **Q6, sentences.** Every status and code of `users.ts` and `guard.ts` gets its section 4 sentence or the generic one. `invitedLine` at the exact moment is "expired" (tested). It cannot get an unparseable time from `userOf`; if it did, `NaN > now` gives "expired". An invited row of one's own cannot exist, and `questionFor` would give "Take back".
- **Q8.** `docs/STATUS.md:1556-1561` is true of the code except "held by the guard", which is as loose as A1 to A4. Section 9a's other bullets are true.

### Not checked

- "7 days", "works once" and "three an hour" against the API.
- `GENERIC`, `BUSY`, `SIGNED_OUT` and `OUT_OF_DATE` wording in `lib/messages.ts`.
- The test harness (`answering`, `calls`) in `api.test.ts`.
- `auth.ts` beyond the session body.
- No typecheck, build or browser run, per the rules. V19 and A8 are from reading, not from a run.

## Part B

Part B is the narrow review of the design's finding D1. It is appended, unedited, to `docs/reviews/2026-12-26-design-m4-u18b-users-screen.md`, where it is answered. Its verdict: **D1: fixed in the design.**

## Author's response

No High finding, so no narrow review follows; every fix below is checked by the author only. The line above under "Part B" is the author's, in place of the part's text, which is in the other file whole.

| Id | Answer |
| --- | --- |
| A1 | Fixed: every `USER_ID` in the code is either the one declaration, written exactly, or `USER_ID.test(`; assigning to `USER_ID.test` fails. Rows for the four ways the review found |
| A2 | Fixed: the whole function is held as text; `callUser` followed by anything but `("PATCH",` or `("DELETE",` fails, which takes an alias, `.apply` and an export; `export default` fails; the expression in a function of another name fails |
| A3 | Fixed the second way: a text that begins `"/api` joined with `+` or a method fails. W2 is reworded to say what is looked for |
| A4 | Fixed: `call` and `fetch` not directly called, `fetch` written any way but the one line, and `sendBeacon`, `XMLHttpRequest`, `new Request`, `EventSource`, `WebSocket` in any file of the dashboard fail, as "a request made another way" |
| A5 | Fixed: the test reads `USERS_WORDS` and `INVITED` and holds each value to the note in quotes |
| A6 | Fixed: the three are in section 4 |
| A7 | Fixed: both comments |
| A8 | Fixed the first way: an invited user's time must be in the form `toISOString` writes, and then be readable |
| A9 | Accepted, and said in section 7 |
| A10 | Fixed: the words are dropped |
| A11 | Fixed |
| V19 | Not done: the identifier's type is `string`, which the compiler holds, not this guard |
| M18 to M20 | The three guard lines they name are gone with A1 and A2's rewrite; their replacements have rows |
