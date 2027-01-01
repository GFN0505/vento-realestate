# 0094 · Bank statement lines are imported unposted, matched only by exact rules a person confirms, and wait in Unmatched money in

- **Date:** 2026-12-31
- **Status:** accepted 31 Dec 2026 ([Finance slice 14 plan](../plans/finance-slice-14.md), owner §13 Q2–Q5); built in Finance slice 14 (1 Jan 2027). Builds on 0033, 0042, 0043, 0057, 0063, 0073, 0092, 0093. Supersedes 0033 in part: statement import doesn't need `platform.import`.
- **Refined by [0096](0096-the-payment-reference-carries-a-check-letter-and-a-bare-sale-number-stays-exact.md)** (the check letter; a bare sale number stays exact, a wrong letter is a Check).

## Context
Finance imports each bank account's statement to find money Vento Real Estate hasn't recorded
and to prove the ledger agrees with the bank. Banks export CSV or Excel with different columns,
preambles and date styles, statements overlap, and the same line arrives twice. Some credits are
receipts already recorded, some are Paystack payouts already posted, some name a SUB number, and
the rest are unknown. Paystack's unknown money already posts to suspense and waits in Unmatched
money in; the spec wants one queue and nil suspense at close.

## Decision
- A statement is an `import_jobs` kind (`bank_statement`, 0033): the browser reads the file, the
  server receives mapped cells as text and checks them, nothing is kept until Import, and the
  staged rows are deleted on Import. The column map is saved on the bank account as headings and
  laid on the next file when every heading is found. CSV and .xlsx only; .xls and PDF are refused
  in words. Day-first dates.
- A line's figures (date, narration, reference, direction, amount, balance) are the bank's and
  never change. A line is kept once per bank account: a key over date, direction, amount,
  narration and balance, plus its occurrence within the file, so two identical ₦50 charges stay
  two lines and an overlapping file skips exactly the lines already in.
- Lines are not posted. A statement credit Vento Real Estate can't place stays off the ledger (the
  bank balance check shows it) rather than going to suspense, because the statement itself is the
  record of it; the `unmatched_money` table stays Paystack's.
- Exact rules only, credits only, first that applies wins: (1) one receipt in that account for the
  amount within 3 days, not reversed, not linked to another line, references agreeing when both
  have one (linked, nothing posts; a receipt held for AML review is only ever a Check); (2) one
  Paystack settlement into that account for the amount within 2 days (linked, nothing posts), and
  (2b) one into another of the company's accounts is a Check, never linked; (3) the one SUB number
  of the company the narration names, with the amount the next instalment's balance or everything
  due on the line's day, on a naira account and not a cash deposit (a new ordinary receipt on
  confirm). Anything ambiguous is Check, and a person confirms every match.
- A cash-deposit narration (a configurable word list) is never Exact; its receipt is recorded as
  cash, so the AML cash limits apply, counted on the line's own day.
- A receipt from a line is dated the first open day on or after the line's date, never in a locked
  month; lines on or before the books' start are only linked.
- Lines wait in Unmatched money in beside Paystack rows (one screen, two sources, their own
  tables). Reversing a receipt for the wrong sale, the wrong amount, another reason or recorded
  twice reopens its line, which is never Exact again; *Recalled by the bank* leaves it matched.
- **Undo import** removes a statement within 7 days while nothing on it is matched or has a clearing journal (draft, sent or posted).
- Statement import needs `finance.bank_import` only, not `platform.import` (owner, slice 14 §13 Q5).

## Consequences
- The bank balance check (statement closing against the ledger on the statement's last day, plus
  the line items dated later because a month was locked) shows unmatched lines and missing bank
  items as the difference, and the close checklist's *Bank statements* item uses it.
- Receipts, allocation, AML, statements of account and reversal apply unchanged to money from a
  statement.
- A month locked before its statement was matched leaves a reconciling item that month (the
  receipt is dated later), shown on the checklist and in the balance check's words.
- Bank feeds, OFX/MT940 and PDF parsing can be added later as other ways to produce the same lines.
- The column headings of Nigerian bank exports and their date order are checked against the pilot
  company's real files before `finance.bank_import` leaves `internal`.

## Alternatives considered
- Post every unknown credit to suspense: duplicates the bank statement in the ledger and posts
  money that may already be recorded.
- Statement lines as rows of `unmatched_money`: its keys, triggers and posting are Paystack's.
- Fuzzy matching on names: guesses; it waits for the AI add-on, suggest-only.
- Parse files on the server: 0033's reasons stand.
