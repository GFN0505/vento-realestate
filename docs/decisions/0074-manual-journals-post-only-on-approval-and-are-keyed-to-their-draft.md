# 0074 · Manual journals post only on approval and are keyed to their draft

- **Date:** 2026-12-26
- **Status:** accepted 26 Dec 2026 (Finance slice 5 plan). Builds on 0024, 0026, 0056, 0059, 0060, 0063 and 0065.

## Context
The finance spec (slice 5, Q11, Q14) lets the accountant post journals by hand, with maker-checker, a reverse that mirrors, and intercompany lines tagged with the other company. The ledger keys every entry by (source, record, event) and allows one reversal per record. Its mirror guard needs the reversal to share the original's source and record. `post()` builds lines from a source row, and the approval engine has one plug-in per action. The chart template didn't require a company on due from or due to related companies.

## Decision
- **Drafts are their own records** (`journal_drafts`, `journal_draft_lines`), owned by a company: `draft → sent → posted`, back to `draft` when a request ends without posting, or `discarded`. They are never deleted. Lines change only while the draft is a draft (database guard). A draft has no JE number. The number is given when it posts (0065).
- **Posting happens only in the approval's execute.** `finance.journal.post` refuses with no rule and with nobody else to approve. The database refuses a `manual_journal` entry without an approval request. Execute re-checks the month, the accounts, the maker's scope and permissions, and posts through the ledger's own steps (`postPrepared`: the company and key locks, the books, idempotency, the closed date, the counter) under the key `(manual_journal, draft id, posted)`.
- **Reverse journal** is the same action with a second payload kind. Its subject is the entry. It mirrors the posted entry under `(manual_journal, draft id, reversed)`, dated the day picked, with its reason. System entries are reversed only through their source.
- **Control accounts** take manual lines only from a maker with Accounting approve, with a reason, and only where the sheet carries the account's required details.
- **Intercompany:** accounts of subtype due from or due to related companies require `counterparty_entity`. It is set in every chart by migration and in the template (version 2), so the line guard enforces it for every posting. *Between companies* compares each pair's net across both subtypes as at a day, shown only when the viewer can see both companies. Mirrored entries and eliminations stay in R3.

## Consequences
- One audit trail and one inbox for journals and their reversals. No manual entry can exist without an approver on record.
- The draft id is a manual entry's source id forever, and the history of a reversal lives in its approval request.
- Every chart's intercompany accounts need the other company from now on, opening balances included. Older untagged lines are listed for correction.
- Slice 6's lock reaches waiting journals with no change here. Slice 14's bank items are a separate source and don't use this action.

## Alternatives considered
- Drafts as unposted rows in `journal_entries`: breaks append-only and the balance and number guards.
- Registering manual journals as a `post()` source: `post()` can't take the approval's reason and date, and the reversal fields would need storing on the draft.
- A separate approval key for reversals: two rule sets for one control, and owners could switch one off.
- Requiring the other company only in the journal sheet: opening balances and later sources could skip it, and pairs would never agree.
- Codes 1710 and 2510 instead of subtypes: a company's own intercompany account (1711) would escape.
