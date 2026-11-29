# Design note: the turn cap and the daily token budget (M3 unit U12, second part)

Status: proposed by the agent, 2026-11-29, before any code, and not yet
reviewed. Issue #311, which this part closes. Story: US-C6, 4. NFR-C2.
Finding #157 in its first criterion; #184, part j in what it says of
usage. Open question OQ-7 is **not answered**: the budget has no
number, so it is a setting that is off unless an operator sets it.

## 1. What is honest to say first

- **Both limits end in a handover, and in M3 nobody answers a
  handover.** A customer whose session reaches the cap is told once
  that a person will reply, and then gets nothing for the rest of the
  session. A tenant whose budget is reached goes silent, session by
  session, until its day ends: every customer who writes is told a
  person will reply, and no person can before M4.
- **The budget has no measured number.** Nobody knows yet what a
  session costs (OQ-7; U17's traces). A number set too low silences a
  business by mid-morning; one set too high caps nothing. It is off by
  default for that reason.
- **The budget is one number for every tenant**, from the worker's
  settings. A number of its own for each tenant needs a place to set
  it, which is the dashboard's.
- **Both are looked at before a turn calls the model, not during.**
  The turn that crosses a limit is finished: the cap lets the thirtieth
  reply out, and the budget is overshot by the turns in flight.
- **The cap counts replies stored, not model calls.** A turn whose
  reply is not stored (the customer wrote again during the call; the
  provider failed) spent tokens and is not counted by the cap. The
  budget counts those tokens.
- **The alert of #157** (new contacts or bookings in an hour above a
  number the owner can see) is not built: there is nobody to alert and
  nothing the owner can see before M4. #157 stays open.

## 2. The turn cap

From the glossary: **30** assistant replies in a session. A constant
in the core.

`sessions.assistant_replies` goes up by 1 each time a turn stores a
reply of the assistant: the model's reply, the fallback in its place,
and the fixed answer to "am I talking to a person?" when it stands
alone. It is never set back.

Looked at where a turn is about to call the model: after the
emergency (4a), the keywords (5), the handed-over check (10), the
tenant's answering (8), the rate pause (9), the batch that cannot be
read (13) and the tap alone (11).

| # | Case | Result |
| --- | --- | --- |
| C1 | The session has fewer than 30 replies | Nothing: the model is called |
| C2 | The session has 30 | The session is handed over with the reason `limit`. The customer gets the handover text. The model is not called. The log: `limit-reached`, `turn-cap` |
| C3 | The same, with a tap on the person button beside the text | The reasons are `requested` and `limit` |
| C4 | After C2, 24 hours pass, the handover is detached and the customer writes in the same session | C2 again: the count is not set back. A new session starts at 0 |
| C5 | A batch that cannot be read, a keyword, an emergency, at 30 | Each as its own unit says: none calls the model, so the cap is not looked at |
| C6 | A reply stored and then discarded for a newer message, or failed at the channel | Counted: it was made |
| C7 | The worker has no fixed texts (a test of an earlier unit) | The cap is not looked at: nothing could be told |

## 3. The daily token budget

`PSA_DAILY_TOKEN_BUDGET`, a whole number of tokens, in the worker's
settings; not set, there is no budget. Zero and anything that is not a
whole number above zero is refused at start.

**What is spent:** the input and output tokens of every call recorded
for the tenant (`ai_traces`) whose call started on the tenant's
current day, **in the tenant's time zone**. A call that failed with no
count recorded adds nothing.

Looked at in the same place as the cap, after it.

| # | Case | Result |
| --- | --- | --- |
| B1 | No budget is set | Nothing |
| B2 | Spent today is less than the budget | Nothing: the model is called |
| B3 | Spent today is the budget or more | The session is handed over with the reason `limit`; the handover text; no model. The log: `limit-reached`, `token-budget` |
| B4 | The tenant's day ends | The next turn finds nothing spent: the model is called again. Sessions handed over in B3 stay handed over until they are detached (24 hours) or end |
| B5 | Another tenant's calls | Not counted: each tenant's own |
| B6 | Both the cap and the budget are reached | One handover, the reason `limit` once; the log says `turn-cap` |

## 4. The database

Migration 0018: `sessions.assistant_replies`, a whole number, 0 by
default. An index on `ai_traces` for the day's sum, if none serves.

## 5. What is not built

- A budget for each tenant, and its number (OQ-7; U17).
- The alert of #157; the target cost of a session (NFR-C3).
- A check during a turn: a turn of many tool rounds is not stopped
  half way.

## 6. Documents

The state machines (the session's marks); the glossary; the data
model; the environment's example file; traceability (US-C6, NFR-C2);
open question OQ-7; STATUS; README.

## 7. Tests

Each row of the two tables through the worker and the in-memory
channel: the thirtieth reply sent and the next batch handed over; the
count for a fallback and for a discarded reply; a new session; the
budget off, under, reached, the next day in the tenant's time zone,
another tenant's spending; the setting's refusal.
