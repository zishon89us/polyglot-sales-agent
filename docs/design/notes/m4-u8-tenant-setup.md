# M4 unit U8: the tenant's setup, at the API

Issue #412. Stories: US-D6, criteria 1, 2, 4, 5 (settings) and 7.
Decisions row 34. Written with the code; reviewed with it at Gate 4.

An owner who has signed in (U4, U7) can now read the tenant, see what
it still lacks to answer, and fill in the settings of setup. The screen
is U18; the channel's credentials are U9.

## 1. What this unit decides

Each is the agent's, for the maintainer to confirm (row 73 of
`docs/decisions-needed.md`).

- **A default language that is not an enabled template language is
  saved with a warning.** The glossary said the default language must
  also be an enabled template language; US-D6, criterion 7, says such a
  change is saved with a warning. The story is followed and the
  glossary is changed to match. Whether a template is *approved* cannot
  be asked before templates exist (M5): until then the warning is given
  when the default language is not in the enabled list. Templates are
  in Arabic and English only in v1.0, so a tenant whose default
  language is one of the other four carries the warning always.
- **Business hours with no period on any day are a setting that is set**
  (#81, c). So setup can be complete for a business whose people never
  answer. M3 built it so (unit U3); it stands. What the escalation
  clock does then is U16's.
- **The tenant's state is not stored.** It is read each time it is
  asked for, from the settings and the channel account, so "evaluated
  again on each save" (criterion 5) holds by construction: there is
  nothing to go stale. The column `answering` of the data model stays
  unbuilt until a unit needs the moment of a change (U9: one email when
  a tenant stops answering).
- **`channel` in the list of what is missing means no number is
  connected.** That the credentials are verified is U9's and joins the
  list there. Until then the test "is this tenant answering" is weaker
  than the design's, as row 34 says.
- **The escalation time is `handover_escalation_minutes`, in minutes,**
  in the API and in the data model (#204). The column is not built
  here: nothing reads it before U16. Until a unit builds one of the
  four later settings (`pack_settings`, `quiet_hours`,
  `handover_escalation_minutes`, `message_retention_months`), a save
  that names it is refused by that name.
- **`ops tenant list` now needs the application role's address,** as
  `ops profile load` does: the cross-tenant role cannot read a setting,
  and is not given the right to (#293).
- **The audit log names the settings that changed and the user, and
  holds no value** (#115). A support contact or a business's name can be
  a person's.

## 2. Rules

| # | Rule |
| --- | --- |
| S1 | `GET /api/v1/tenant`, for anybody signed in, answers the tenant's identifier, name, pack, the eight settings, whether it is answering and what is missing. A setting that is not set is left out. One statement reads it all |
| S2 | `PATCH /api/v1/tenant/settings`, for an owner, takes any subset of the eight. With any problem nothing is saved, every problem is answered (422), each names its field, and none repeats what was sent. A body that is not a JSON object is 400 |
| S3 | `name`: one line of 1 to 100 characters with a letter or a digit, no control character and no character that overrides the direction of text; its spaces are made one. `time_zone`: a named IANA zone as the platform writes it, without a plus sign: the operator's rule, now one function |
| S4 | `default_language`: one of the six supported languages. `currency`, `support_contact`, `notification_email`: as a profile file takes them, by the same functions |
| S5 | `template_languages`: Arabic, English or both, each once; stored in one order. A tenant starts with its default language if that is one of the two, else English: the migration gives this to the tenants that exist, and `ops tenant create` to new ones |
| S6 | `business_hours`: as a profile file takes them, by the same function. A time is `00:00` to `23:59`; `24:00` only as a close; a close is later than its open; at most four periods a weekday, none overlapping; the empty list is allowed (#231, S44; #81) |
| S7 | A key that is not one of the eight is a problem of the field `settings`, and the key is not repeated. One of the four later settings is a problem by its own name |
| S8 | A save answers the settings as they are after it, the warnings for the settings as they stand, whether the tenant is answering and what is missing: read in the save's transaction |
| S9 | The operator's `profile load` and the API write the same columns with the same values for the four settings both carry |
| S10 | A save is one transaction whose first statement locks the tenant's row: two saves, or a save and a profile load, go one after the other. The later one wins for a setting both name. The lock is `FOR NO KEY UPDATE`, as a profile load's update takes: a row that refers to the tenant is not made to wait (ADR 0008's rule P7 for users, applied here) |
| S11 | A setting given with the value it has is not written. If nothing changed, nothing is written at all |
| S12 | If anything changed, one row goes to the tenant's audit log in the same transaction: `settings.changed`, the user, and the names of the settings |
| S13 | The application role may change the eight settings of its own tenant's row and no other column of it; the cross-tenant role may read a tenant's template languages and change none of the eight |

## 3. Cases

| Case | Where |
| --- | --- |
| C1 to C9: the rules for each value, the subset, the unknown key, the later settings, what is stored | `packages/core/src/settings.test.ts` |
| D1 to D6: the table's checks, who may change what, a save, a save that fails, the migration with rows | `packages/db/test/settings.test.ts` |
| D4 (second): a save waits for the tenant's row and does not block a row that refers to it | `packages/db/test/settings.test.ts` |
| A1 to A12: the two routes as served, an owner filling in every setting, the audit row, nothing saved on a problem, the warning, an agent refused, the same rows as a profile load, two saves at once | `apps/api/src/tenant.test.ts` |
| The two routes in the OpenAPI file with their roles and answers; an agent refused the owner's route; no session, no forgery token | `apps/api/src/inventory.test.ts` (I1 to I8) |
| `ops tenant list` shows each tenant's state | `apps/ops/src/ops.test.ts` |

## 4. Limits, said plainly

- **No page.** Nothing in the dashboard calls these routes before U18.
- **A JSON key written twice** in a request keeps the last, silently: a
  profile file refuses that, the API does not see it.
- **What `notification_email` takes is the profile's rule,** not the
  email package's (which is the sender's). An address the sender would
  refuse can be stored; U9, which first sends to it, must ask the
  sender's own function.
- **`ops tenant create` still takes a language tag** such as `en-GB` as
  a default language, and a name by a stricter rule (no format
  character at all) than the API's. The API never writes a tag; a
  tenant made with one keeps it until an owner changes it.
- **Changing the time zone moves what every stored local time means:**
  business hours, opening hours and, in M5, bookings shown in it.
  Nothing warns of that yet.
- **The time zone stored is the name this runtime calls canonical,**
  which can differ from the one sent (`Asia/Kolkata` is stored as
  `Asia/Calcutta` on Node 22) and can change with an upgrade. A page
  that offers a list (U18) must match by zone, not by text. Nothing
  checks the name against the database's own list at a save.
- **A name may hold characters that show as nothing** (a zero-width
  space): the operator's command refuses them, the API does not.
- **The owner check is the API's.** Anything that runs as the
  application role inside a tenant's scope may change the eight
  columns of that tenant's row.
- **An agent reads every setting,** the notification address included
  (the API's design gives `getTenant` to an agent).
- **The audit log cannot be read through the API yet.**
