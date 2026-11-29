# Design note: the turn cap and the daily token budget (M3 unit U12, second part)

Status: proposed by the agent, 2026-11-29, before any code. Reviewed
once as a note (`docs/reviews/2026-11-29-m3-u12b-design.md`: four High
findings) and rewritten; the rewritten note was not reviewed again as a
note. Issue #311, which this part closes. Story: US-C6, 4. NFR-C2.
Finding #157 in its first criterion. Open question OQ-7 is **not
answered**: the budget has no number, so it is a setting that is off
unless an operator sets it. Decisions row 55.

## 1. What is honest to say first

- **Both limits end in a handover, and in M3 nobody answers a
  handover.** A customer whose session reaches the cap is told that a
  person will reply, and then gets nothing for the rest of the
  session. A tenant whose budget is reached goes silent, session by
  session: every customer who writes is told a person will reply, and
  no person can before M4. **Those sessions stay handed over for 24
  hours, into a day that has budget again.** Row 55 asks whether a
  reached budget should rather answer with a fixed text.
- **There is no warning before the cap.** The last reply may be a
  question to the customer; their answer gets the handover's text.
- **A session at the cap is told again** each time its handover is
  detached (24 hours) and the customer writes: once a day, for as long
  as the session lives (#349).
- **The cap counts turns, not replies** (row 55): a turn that called
  the model and stored no reply counts, so a customer can get fewer
  than 30 replies.
- **The budget has no measured number.** Nobody knows yet what a
  session costs (OQ-7; U17's traces). A number set too low silences a
  business by mid-morning; one set too high caps nothing. It is off by
  default for that reason, and **while it is off the budget half of
  NFR-C2 is not met**.
- **The budget is one number for every tenant**, from the worker's
  settings. A number of its own for each tenant needs a place to set
  it, which is the dashboard's.
- **Both are looked at before a turn calls the model, not during.**
  The budget is overshot by the turns in flight: at most one for each
  conversation of the tenant, each of at most 5 calls.
- **A call that failed with no count recorded adds nothing to the
  budget**, though the provider may charge for it. The cap counts its
  turn: so a provider's outage uses the cap up with turns that
  answered nothing, and a thirtieth turn that fails is not tried
  again.
- **The alert of #157** (new contacts or bookings in an hour above a
  number the owner can see) is not built: there is nobody to alert and
  nothing the owner can see before M4. #157 stays open.

## 2. The turn cap

**30** turns of a session in which the model was called. A constant
in the core. Counted from the record every call leaves
(`ai_traces`): the number of different turns of the session there. A
turn that is tried again after a failure is a turn each time. So no
session makes more than 30 × 5 = **150 calls** to the model: 5 is one
call and the 4 rounds of tools a turn may have.

Looked at where a turn is about to call the model: after the
emergency (4a), the keywords (5), the handed-over check (10), the
tenant's answering (8), the rate pause (9), the batch that cannot be
read (13) and the tap alone (11).

| # | Case | Result |
| --- | --- | --- |
| C1 | The session has had fewer than 30 such turns | Nothing: the model is called |
| C2 | The session has had 30 | The session is handed over with the reason `limit`. The customer gets the handover text. The model is not called. The log: `limit-reached`, `turn-cap`, a warning |
| C3 | The same, with a tap on the person button beside the text | The reasons are `requested` and `limit` |
| C4 | After C2, 24 hours pass, the handover is detached and the customer writes in the same session | C2 again, and told again: the count is the session's and is never set back. A new session starts at 0 |
| C5 | A batch that cannot be read, a keyword, an emergency, at 30 | Each as its own unit says: none calls the model, so the cap is not looked at |
| C6 | A turn whose reply was discarded for a newer message, failed at the channel, or was never stored | Counted: the model was called. A batch answered twice, after a discard, is two turns |
| C7 | A reply of the thirtieth turn still waits to be sent when the customer writes text again | **It is not discarded**, by the new turn or by the handover at the limit: it is sent, and the handover's text after it. Below the cap such a reply is discarded and the batch answered again, as U2 built it. **A tap on the person button alone, or an emergency phrase, hands over as it always does, and the reply that waits is then discarded** (#349) |
| C8 | The worker has no fixed texts (a test of an earlier unit) | The cap is not looked at: nothing could be told |

## 3. The daily token budget

`PSA_DAILY_TOKEN_BUDGET`, a whole number of tokens, in the worker's
settings; not set, there is no budget. Zero and anything that is not a
whole number above zero is refused at start.

**What is spent:** the input and output tokens of every call recorded
for the tenant whose call started (`ai_traces.started_at`) at or after
the start of the tenant's current day, **in the tenant's time zone**:
local midnight, by the database's own rules for that zone. A zone the
database does not know fails the turn, as it already fails where
today's date is worked out for the reply checks.

Looked at in the same place as the cap, after it.

| # | Case | Result |
| --- | --- | --- |
| B1 | No budget is set | Nothing |
| B2 | Spent today is less than the budget | Nothing: the model is called |
| B3 | Spent today is the budget or more | The session is handed over with the reason `limit`; the handover text; no model. A reply that still waits is sent first, as in C7. The log: `limit-reached`, `token-budget`, a warning |
| B4 | The tenant's day ends | The next turn finds nothing spent: the model is called again. Sessions handed over in B3 stay handed over until they are detached (24 hours) or end |
| B5 | Another tenant's calls | Not counted: each tenant's own |
| B6 | Both the cap and the budget are reached | One handover, the reason `limit` once; the log says `turn-cap` |

## 4. The database

Migration 0018: an index on `ai_traces (tenant_id, started_at)` for
the day's sum. No counter is stored: the traces are the count. The
data model's `assistant_replies` is not built.

## 5. What is not built

- A budget for each tenant, and its number (OQ-7; U17).
- The alert of #157; the target cost of a session (NFR-C3).
- A check during a turn: a turn of many tool rounds is not stopped
  half way.
- A warning at start that no budget is set (#349).

## 6. Documents

The state machines (the session's marks); the glossary; the data
model; the environment's example file; traceability (US-C6, NFR-C2:
"built, unset"); open question OQ-7; decisions row 55; STATUS; README.

## 7. Tests

Each row of the two tables through the worker and the in-memory
channel: the thirtieth turn answered and the next batch handed over; a
turn with no reply and a turn tried again counted; a reply that waits
at the cap; a new session; the budget off, under, reached, the next
day in the tenant's time zone, another tenant's spending; the
setting's refusal.
