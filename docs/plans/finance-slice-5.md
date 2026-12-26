# Plan: Finance, slice 5 (manual journals)

- **Status:** approved by the owner, 26 Dec 2026: the ten [questions](#13-questions-for-the-owner) answered as recommended; 0074 accepted.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 5
  - *The ledger (slice 2)*: "System entries are reversed only through their source", and the control-account rule
  - *Manual journals and bank items (slice 5, Q11)*
  - *Permissions*
  - *Approvals* (`finance.journal.post`)
  - *Acceptance criteria → Manual journals*
  - *Behind the scenes* (tables, audit, ⌘K)
  - *UI copy* (Manual journal, Journals, Entry detail)
  - *Seed data* (Aisha's draft)
  - Owner questions 11, 14 and 18
- **Decisions relied on:** 0011, 0012, 0014, 0024/0026 (approvals; refuse when there is no rule), 0056 (one posting per source and event, append-only), 0057, 0059 (chart, required dimensions), **0060** (Accounting is company-level; FORBIDDEN vs NOT_FOUND), **0063** (locked through a date, refused at the source), **0065** (JE numbers are given at posting, per company, with no gaps), 0066, 0072.
- **New decision (accepted):** [0074](../decisions/0074-manual-journals-post-only-on-approval-and-are-keyed-to-their-draft.md) Manual journals post only on approval and are keyed to their draft. Lines on intercompany accounts must name the other company.
- **Built on:**
  - **Main:**
    - `modules/ledger/*`: `post.ts`, `write.ts` `writeEntries`, `books.ts` (`holdBooks`, `readBooks`, `closedFor`, `booksClosedError`, `isBooksClosed`), `lines.ts` (`mirror`, `{ accountId }` targets), `links.ts` (`entryLines`, `readLink`), `access.ts` `requireCompanyLevel`.
    - `openings/typed.ts`: `accountFacts`, `checkLine`, `accountRefusal`.
    - `openings/start.ts`: `unusableAccount`.
    - `openings/approvals.ts`: the closest precedent for draft → send → approve → post.
    - `approvals/engine.ts` (`requestOrRun`, `StaleError`), migrations 0088–0098.
  - **`origin/feat/ledger-views-web-reports` (#127, which includes #124):** Journals list, entry detail, `@vento/ui` Combobox, `company-pick.tsx`, `books-notice.tsx`, `posted-entry.tsx`.
- **Journeys:** J-FIN-11 becomes built for the journal part. Its bank-item step waits for slice 14 (Q1). J-FIN-05 and J-ALL-00 get small notes (§11).
- **Flags:**
  - Drafts, sending, posting and reversing ride `forFeature('finance.ledger')`.
  - **Between companies** rides `forFeature('finance.intercompany')` (Q5).
- **Branches:** four PRs (§10). Migrations are `0099` and `0100`.
- **Written:** 26 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Tunde (accountant) posts a ₦1,250,000 prepaid insurance journal in 2 clicks, plus the shared sheet's Send.**
  - Accounting → Journals → **New journal** (1). The sheet opens with these already filled:
    - the company picked on the page (Victoria Gardens Dev. Ltd);
    - today's date;
    - two empty lines.
  - He types the description, picks *1240 Prepayments* with Debit ₦1,250,000.00, then picks *1100-01 Wema ··6789*. The credit fills itself with the difference.
  - The foot reads "Debits ₦1,250,000.00 · Credits ₦1,250,000.00 · Balanced". **Send for approval** (2) saves the draft and opens the shared sheet ("Needs approval by Finance or MD"), then **Send**.
- **Aisha (finance manager) approves in 1 click** from the inbox: **Approve ₦1,250,000.00 journal**.
  - The entry posts as JE-0231 in Victoria Gardens' books.
  - Toast: "JE-0231 posted for Victoria Gardens Dev. Ltd".
  - If the month has been locked since, or an account was archived, the request expires with the reason, and Tunde's draft comes back as a draft with the note.
- **A wrong journal is reversed, never edited.** Entry → ⋯ **Reverse journal** → date (today) and reason → the same approval → a mirror entry. Both entries show the slice 4 sentences ("Reversed by JE-0240 on 9 Jan 2027").
- **Money between companies.**
  - A line on *Due from related companies* (1710) or *Due to related companies* (2510) needs "Company on the other side".
  - **Between companies** shows each pair, for example: "Vento Homes Ltd: due from Victoria Gardens ₦570,000,000.00 · Victoria Gardens Dev. Ltd: due to Vento Homes ₦570,000,000.00 · Agrees", or "Differs by ₦2,500,000.00".

**Ships:**
- Journal drafts (own tables) with save, send, discard, the *Post a manual journal* approval, and posting through the ledger's post path.
- Reverse journal through the same approval.
- The control-account exception: Accounting approve plus a reason.
- Foreign lines on foreign bank accounts.
- The intercompany tag required by the database on intercompany accounts in every chart.
- Between companies.
- The Journals chips *Manual*, *Drafts* and *Waiting for approval*.
- ⌘K **New journal**.
- The seed's waiting draft, created through the real service.

**Not in this slice:**
- **Record bank item.** Its only way in is an imported statement line (slice 14), and no statement lines exist yet. I recommend no seam code now (Q1).
- Sale or vendor dimensions on manual lines (Q2).
- Mirrored intercompany entries and eliminations (R3).
- The "Post matching entry" button on the Finance board (R3).
- Month locking UI (slice 6).
- An FX rates table to read rates from (slice 7).

**Codebase facts that shaped this:**
- `LEDGER_SOURCES` already holds `manual_journal`, with events `posted` and `reversed` (0088, and the 0093 check pairs). `views/sources.ts` already labels it "Manual journal". So no enum migration is needed.
- `journal_entries` already has `approval_request_id`, `reason` and `reverses_entry_id`, and the mirror guard `journal_entries_reversal`. The reversal guard requires the mirror to have the same `source_type` and `source_id` as the original. So a manual reversal is keyed `(manual_journal, draft id, reversed)`, and `journal_entries_one_reversal` already allows only one.
- `journal_lines_valid` (0090) already refuses, at insert:
  - an archived account;
  - an account switched off in the company;
  - a bank child posting without its own `collection_account_id`;
  - a line missing an account's `required_dimensions`.
- `journal_entries_open` refuses a date on or before `locked_through` or the start date.
- **How "month open" degrades until slice 6.** `books_settings.locked_through` exists and is read by `closedFor` (service) and by both triggers. Nothing sets it until slice 6. So the execute re-check is real code that never fires in production yet. Tests set `locked_through` with SQL, which `books_settings_locked` allows. Slice 6 needs no change here. Its new lock wording reaches the expired request through `booksClosedError`.
- The chart template does **not** require a counterparty on 1710 or 2510. Required dimensions can change on a used account (`ledger_accounts_frozen` allows it). `checkLine` in `openings/typed.ts` already asks for the other company when the account requires it ("Pick the other company for this line.").
- `post()` builds lines from a self-sufficient source row and takes no outside data. Openings' `execute` therefore writes through `writeEntries` directly, and manual journals need the same (§5).
- `entryDetail` already carries `approvedBy` and `reason`. `views/entry.ts` only looks up the approver for `opening_balance`.
- The approvals engine has one plug-in per action key, and one pending request per (action, subject type, subject id).
- `approvals.preview` needs a saved subject, so Send for approval saves the draft before opening the shared sheet. Openings work the same way.

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Journal draft** (`journal_drafts`, new) | company | Date, description, optional reason, status, version, sender, approval request, and the posted entry. It has no JE number until it posts (0065). |
| **Draft line** (`journal_draft_lines`, new) | company (through its draft) | Account, debit or credit, currency, currency amount, FX (rate, source, date) on foreign bank children only, project, other company, memo. |
| **Manual entry** (`journal_entries`, exists) | company | `manual_journal · posted`, keyed to the draft. Always has an approval request (new check). |
| **Manual reversal** (`journal_entries`, exists) | company | `manual_journal · reversed`, a mirror. The pending request (subject: the entry) is the only "waiting" state. Nothing new is stored. |
| **Between companies pair** | read model | For each pair of companies (A, B): A's net on intercompany accounts tagged B, B's net tagged A, and the difference. |

### Lifecycles
```
Draft:   draft ─send─▶ sent ─last approval─▶ posted (final)
           │  ▲          │
           │  └─released─┘   (rejected, expired, cancelled, maker left; or stale on execute)
           └─discard─▶ discarded (final)

Manual entry:  posted ─Reverse journal─▶ [request waiting] ─approved─▶ reversed (mirror posted)
                                              └─rejected/expired/cancelled─▶ posted (unchanged)
```

### Invariants (database first, service as well)
1. Draft lines change only while the draft's status is `draft` (guard). A sent, posted or discarded draft never changes. Status moves only as drawn above. Drafts are never deleted.
2. A draft line has exactly one side above zero. NGN lines have no rate. A foreign line has a rate, source and date, and `debit + credit = round(|amount| × rate, 2)`. These are the same checks as `opening_balance_lines`.
3. A draft line's account is on in the draft's company (composite key to `ledger_account_companies`). Its project is one of that company's projects (composite key). Its other company is in the same organization and is not the draft's company.
4. A draft's date is after the books' start and after `locked_through`. This is checked on insert and on a date change, by the reused `ledger_source_open` trigger, and by the service, which also refuses dates in the future.
5. One posted entry per draft (`journal_entries_key_unique` on `(manual_journal, draft, posted)`). At most one reversal per draft (`journal_entries_one_reversal`). A reversal is never reversed (the mirror guard).
6. **A manual journal never posts on one person's word.** `source_type = 'manual_journal'` implies `approval_request_id is not null` (new check on `journal_entries`).
7. Lines on accounts of subtype `intercompany_receivable` or `intercompany_payable` require `counterparty_entity`. This is a required dimension, so `journal_lines_valid` enforces it for every posting path.
8. A draft has 2–100 lines when sent. At send it must balance in NGN exactly, with no automatic rounding line (Q7). It needs a reason when any line is on a control account.

## 3. Database

**`0099_manual_journals`** (generated):
- **`journal_draft_status` enum:** `draft`, `sent`, `posted`, `discarded`.
- **`journal_drafts`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`;
    - `client_key uuid not null`: a retried create on a weak network returns the same draft;
    - `status`, `version int default 1`;
    - `entry_on date not null`, `description text not null`, `reason text`;
    - `total_debits numeric(14,2)`: frozen at send;
    - `line_count smallint`;
    - `created_by_user_id`, `updated_by_user_id`;
    - `editor_user_ids uuid[] not null default '{}'`: everyone who saved it while a draft, the creator first; all of them are excluded from approving it (owner Q8). Added in the build;
    - `sent_at`, `sent_by_user_id`;
    - `approval_request_id`, `last_approval_request_id`;
    - `entry_id`, `posted_at`;
    - `discarded_at`, `discarded_by_user_id`;
    - timestamps.
  - **Keys and checks:**
    - `unique (org, id)`, `unique (org, entity, id)`, `unique (org, client_key)`;
    - foreign keys to `entities (org, id)`, to `approval_requests (org, id)` (both request columns), and to `journal_entries (org, entity, id)` for `entry_id`;
    - checks: description 1–200, reason null or 3–500, line count 0–100, total ≥ 0 and not NaN, the version positive;
    - a **status check** written as openings' `opening_balances_status`: what each status carries (sent has a sender and total; posted has entry and posted at; discarded has who and when).
  - **Indexes:** `(org, entity, status, updated_at desc)` (drafts chips and list); partial on `approval_request_id`; `created_by`, `sent_by`.
- **`journal_draft_lines`:**
  - **Columns:** `id`, `org`, `entity`, `draft_id`, `position smallint`, `account_id`, `debit`, `credit` `numeric(14,2)`, `currency char(3)`, `currency_amount numeric(14,2)`, `fx_rate numeric(18,6)`, `fx_rate_source` (reused enum), `fx_rate_date date`, `project_id`, `counterparty_entity_id`, `memo`, timestamps.
  - **Foreign keys:** `(org, entity, draft_id)` → drafts; `(org, entity, account_id)` → `ledger_account_companies`; `(org, project_id, entity)` → projects; `(org, counterparty)` → entities.
  - **Unique:** `(draft_id, position)`.
  - **Checks**, copied from `opening_balance_lines`: one side, the currency is known, FX fields together, amounts, the other company isn't the line's own, memo 1–200, position 1–100.
  - **Indexes:** `(org, draft_id, position)`, `(org, entity, account_id)`, partial `(org, project_id)` and `(org, counterparty_entity_id)`.
- No phase, sale, contact or bank-account columns. The bank account comes from the account when the line posts (§5).
- **`journal_entries_manual_approved`** (moved here from 0100 in the build): `CHECK (source_type <> 'manual_journal' OR approval_request_id IS NOT NULL)`. It is declared in the Drizzle schema, so it belongs in the generated migration, which keeps the snapshot matching the database. It is added `NOT VALID` and then `VALIDATE`d, so the scan doesn't block postings. Before deploying, check `select count(*) from journal_entries where source_type = 'manual_journal' and approval_request_id is null` returns 0.

**`0100_manual_journals_guards`** (custom SQL, the same style as 0093):
1. **`journal_drafts_flow`** (before update, delete and truncate):
   - only the transitions in §2;
   - `sent → posted` only onto the draft's own entry: `entry_id` must be the `(manual_journal, this draft, posted)` entry in its company;
   - `entity_id`, `client_key`, `created_by` and `created_at` never change;
   - date, description, reason and lines' totals change only while status is `draft`;
   - no delete.
2. **`journal_draft_lines_draft`** (before insert, update, delete and truncate): the parent draft, read **FOR SHARE**, must be `draft`. The build uses FOR SHARE, not the FOR KEY SHARE first planned: sending is an UPDATE of a non-key column (`status`), which a KEY SHARE lock doesn't conflict with, so a send could commit while a line edit was still in flight. FOR SHARE makes the send wait for the edit, and every later edit sees the draft as sent.
3. **`ledger_source_open_check`**, `CREATE OR REPLACE`, gains `journal_drafts`: `ledger_source_open(org, entity, entry_on, 'a journal')`. Trigger: `BEFORE INSERT OR UPDATE OF entry_on ON journal_drafts`, only when status is `draft`.
4. **`journal_entries_manual_approved`:** moved to 0099 (see above).
5. **Intercompany dimension backfill.** Every `ledger_accounts` row with subtype `intercompany_receivable` or `intercompany_payable` that lacks `counterparty_entity` gets it appended, with `version + 1`. One `audit_events` row per changed account (System actor, `finance.account.dimension_required`, metadata migration `0100`). No existing line is touched: the guard is insert-only.
6. **Default rule `finance.journal.post`:** any amount, one step, roles Finance **or** Owner, all companies. It is written for every organization with an active owner and no rule yet, idempotent and audited, as 0093's statement does.

**Code beside it:**
- `CHART_TEMPLATE_VERSION` goes to 2: 1710 and 2510 gain `requiredDimensions: ['counterparty_entity']`.
- `chart.service.createAccount` adds the dimension for those two subtypes.

**Migration safety:**
- Both migrations only add things. The new tables are empty.
- The manual-approval constraint (now in 0099) scans `journal_entries` once, at `VALIDATE`, under a lock that doesn't block postings (small, `finance.ledger` is still `internal`).
- `ledger_charts.template_version` stays as copied: 0090's `ledger_chart_kept` guard refuses changing it, because it records the template the chart was copied from. The backfill in step 5 brings older charts to v2's rule and audits each changed account.
- The backfill touches at most two accounts per organization.
- There are no long locks. Postings keep working, because nothing locks `journal_lines`.

## 4. Contract (`packages/shared/src/ledger/manual.ts`, `between.ts`, zod)

```ts
draftStatus = z.enum(['draft','sent','posted','discarded'])
manualLineInput = z.strictObject({
  accountId: id, side: z.enum(['debit','credit']),
  amount: money.refine(v => v !== '0.00', 'Enter an amount above 0'),   // in the account's currency
  fx: z.strictObject({ rate: fxRate, source: fxRateSource, date: isoDate }).optional(),
  projectId: id.optional(), counterpartyEntityId: id.optional(), memo: memo.optional() })
saveDraftInput = z.strictObject({ id: id.optional(), clientKey: z.uuid(), entityId: id,
  version: version.optional(),                       // required with id
  entryOn: isoDate, description: z.string().trim().min(1).max(200),
  reason: z.string().trim().min(3).max(500).optional(),
  lines: z.array(manualLineInput).min(1).max(100) })
sendDraftInput = saveDraftInput.extend({ note: approvalNote.optional() })
draftLine = manualLineInput.extend({ id, position, code, accountName, currency, ngn: money,
  control: z.boolean(), requires: z.array(ledgerDimension) })
journalDraft = z.object({ id, entityId, companyName, status: draftStatus, version, entryOn,
  description, reason: z.string().nullable(), lines: z.array(draftLine),
  totals: { debits: money, credits: money, difference: money }, balanced: z.boolean(),
  problems: z.array({ position: int.nullable(), field: z.enum(['account','project','counterparty','rate','reason','date']), message }),
  needsReason: z.boolean(),                         // a control line is on it
  createdBy: z.string(), sentBy: z.string().nullable(), sentAt: at.nullable(),
  waiting: { requestId: id }.nullable(), cameBack: { by: z.string().nullable(), note: z.string().nullable(), kind: z.enum(['rejected','expired','cancelled','stale']) }.nullable(),
  entry: { id, number: z.string() }.nullable() })
listDraftsInput = paginationInput.extend({ entityId: id, status: z.enum(['draft','sent']).optional() })
draftRow = z.object({ id, entryOn, description, totalNgn: money, lineCount: int, status, createdBy, sentAt: at.nullable() })
draftList = paginated(draftRow).extend({ counts: { draft: count, sent: count } })
reverseEntryInput = z.strictObject({ entryId: id, on: isoDate, reason: z.string().trim().min(3).max(500), note: approvalNote.optional() })
betweenInput = z.strictObject({ asAt: isoDate, entityId: id.optional() })      // entityId: pairs touching it
betweenPair = z.object({ a: { id, name }, b: { id, name }, aNet: signedTotal, bNet: signedTotal,
  difference: signedTotal, agrees: z.boolean() })                            // aNet > 0 = due from b
between = z.object({ asAt, pairs: z.array(betweenPair),
  untagged: z.array({ entityId: id, name, accountName, amount: signedTotal,
    source: z.enum(['opening_balance','posted']) }),   // PR 2: the words fit the source
  hiddenPairs: count, notStarted: z.array({ entityId: id, name }) })
```

**Changes to existing schemas:**
- `JOURNAL_SOURCE_FILTERS` gains `manual` → `['manual_journal']`.
- `journalCounts` gains `manual`.
- `entryDetail` gains `reversal: { waitingRequestId: id | null, canReverse: boolean }`. It is null on system entries.

**Procedures:**
- `accountingContract.journals` gains `drafts` (`list`, `get`, `save`, `send`, `discard`) and `reverse`.
- `accountingContract.betweenCompanies` (`get`) is new, on `forFeature('finance.intercompany')`.

| Procedure | In → out | Errors |
|---|---|---|
| `journals.drafts.list` | `listDraftsInput` → `draftList` | NOT_FOUND: a company outside scope or the organization. FORBIDDEN `company_level_required`. |
| `journals.drafts.get` | `{ id }` → `journalDraft` | NOT_FOUND: another organization's draft, or a company outside scope |
| `journals.drafts.save` | `saveDraftInput` → `journalDraft` | CONFLICT: `stale`; `draft_sent` "This journal is waiting for approval. Cancel the request to change it."; `draft_closed` (posted or discarded); `books_not_started`; `books_locked` / `books_before_start` (date); `control_account`; `account_off`; `account_dimension`. BAD_REQUEST: `date_in_future`, `fx_needed`, `fx_not_needed`, `fx_after_date`, `project_needed`, `project_other_company`, `counterparty_needed`, `counterparty_invalid`, `amount_zero`. Each line refusal carries `{ position, field }` in `data`. The same `clientKey` with no `id` returns the existing draft. |
| `journals.drafts.send` | `sendDraftInput` → `{ draft, notice }` | as save, plus: CONFLICT `not_balanced` ("Debits and credits differ by ₦50,000.00."), `too_few_lines`; BAD_REQUEST `reason_required`; the engine's `no_rule` / `no_approver`, refused before anything is saved, so the transaction rolls back and the draft stays as it was |
| `journals.drafts.discard` | `{ id, version }` → `journalDraft` | CONFLICT `stale`, `draft_sent`, `draft_closed`. Discarding twice is idempotent. |
| `journals.reverse` | `reverseEntryInput` → `{ notice, entry: entryDetail }` | NOT_FOUND: not a manual entry, or outside scope. CONFLICT: `already_reversed`; `is_reversal` "JE-0240 reverses another entry, so it can't be reversed."; `reversal_waiting`; `books_locked` / `books_before_start`; `account_off` ("1240 Prepayments was archived. Restore it to reverse this journal."). BAD_REQUEST: `date_in_future`; `before_original` ("Date the reversal on or after 12 Dec 2026, the journal's date."). The engine's `no_rule`. |
| `betweenCompanies.get` | `betweenInput` → `between` | NOT_FOUND: `entityId` outside scope. FORBIDDEN `company_level_required`. `finance.intercompany` off: NOT_FOUND first. |

## 5. Services (`apps/api/src/modules/ledger/manual/`)

**Shared steps:**
- Every procedure uses `companyInScope` for writes (refuses archived companies) and `companyInScopeForRead` for reads.
- Every query filters by `organization_id` from context, then `entity_id`.
- Lock order, the same as `holdBooks`: company lock (shared) → draft FOR UPDATE → books_settings FOR SHARE.

**Line checks (`manual/lines.ts`).**
- Reuse `accountFacts` and `checkLine` from `openings/typed.ts`. Generalise `LineScope.startOn` into `rateOnOrBefore`: for journals that is the journal's date ("Use a rate dated on or before 12 Dec 2026, the journal's date."). Keep openings' wording for openings.
- Foreign iff the account has a currency (foreign bank children only, Q4).
- **Control accounts** (`is_control`, or a parent that is):
  - **Maker without `accounting.approve`:** CONFLICT `control_account` with `manualControlMessage`:
    - 2200: "Buyer money held is posted by Vento Real Estate. Use the receipt or refund instead.";
    - others: "Trade payables is posted by Vento Real Estate. Ask someone with Accounting approve to post this."
  - **Maker with approve:** allowed. `needsReason` is set, and send asks for a reason.
  - **The account requires a dimension the sheet can't carry** (sale, contact, phase): refused with `dimensionNotCarriedMessage` (exists), whatever the permission (Q2).
- Bank children: the posted line takes `collectionAccountId` from the account, so `journal_lines_valid` passes. The sheet never asks for it.
- The other company must be an active company of the organization (as openings' `companies` map). Outside the maker's own scope is fine: they only name it.

**Save (`manual/draft.ts`).**
- `saveDraft(ctx, input)`, in one transaction:
  1. `companyInScope`.
  2. `readBooks`: refuse `books_not_started` unless `started_at` is set. Drafting during a catch-up is allowed.
  3. Date: not after the Lagos today; `closedFor` (start and lock).
  4. Check each line in order.
  5. Insert, or `FOR UPDATE` at `version`: replace the lines (delete and insert, allowed while `draft`), bump the version, set `updated_by`.
- Audit: `finance.journal.drafted` (create) or `finance.journal.draft_saved` (change), with before and after as line count, totals and accounts (never memos).
- `getDraft` works out `problems` on read: unbalanced; a reason needed; and any line whose account has since been archived or switched off, or whose required dimensions changed. So the sheet shows why **Send** is off.

**Send (`manual/send.ts`).**
1. Same transaction as save: call `saveDraft`'s core with the input.
2. Refuse if unbalanced (exact NGN), fewer than 2 lines, or a reason is needed and missing.
3. Set `status = sent`, `sent_*` and `total_debits`, and bump the version.
4. Audit `finance.journal.requested`.
5. `requestOrRun(tx, ctx, journalPlugin, { payload: { kind: 'post', draftId, version }, reason: note })`.
6. Store `approval_request_id`.
7. Return `{ draft, notice, emails }`. The router sends them after commit.

Because `whenNoRule` is `refuse`, the request is refused before anything is saved, and the rollback keeps the draft as it was. The client's Send sheet still holds what was typed.

**The plug-in (`manual/approvals.ts`):** one plug-in for `finance.journal.post`, with a payload union:
```ts
journalPayload = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('post'), draftId: z.uuid(), version: z.number().int() }),
  z.strictObject({ kind: z.literal('reverse'), entryId: z.uuid(), on: isoDate, reason: z.string() }) ])
```
- **`subject`:** `{ type: 'journal_draft', id }` or `{ type: 'journal_entry', id }`. So there is one pending request per draft, and one per entry.
- **`permission`:** `accounting.create` (the maker's, checked again when the last approval lands).
- **`describe`:**
  - Title "Post journal · Prepaid site insurance" or "Reverse JE-0231 · Prepaid site insurance".
  - `recordLabel` is the company. `recordLink` is `/finance/accounting/journals?entity=…&journal=<draftId>`, or the entry.
  - Amount: total debits, in NGN.
  - Changes: Company; Date; Description; one row per line, e.g. "Dr 1240 Prepayments" → "₦1,250,000.00 · Project Victoria Gardens Phase 1 · Site insurance", foreign lines with "£12,600.00 at ₦1,960.00 · CBN official · 13 Dec 2026", the first 20 lines and then "+ 14 more lines"; *Balanced: Yes*; *Reason*.
  - `actionLabel` "Approve journal" or "Approve reversal". `entityId` is the company.
- **`excluded`:** whoever created the draft and whoever sent it ("You drafted this journal, so someone else approves it."). For a reversal, the requester, which the engine already excludes, plus everyone who wrote the original (PR 2 fix pass, owner Q8): its drafter ("You drafted JE-0231, so someone else approves its reversal."), its sender ("You sent JE-0231 for approval, …") and anyone who changed it before it was sent ("You changed JE-0231 before it was sent, …").
- **`ownStaleNote: true`.**
- **`appliesTo`** reads the draft or entry, with NOT_FOUND outside scope.
- **`released`** (post only): `sent → draft`, `last_approval_request_id = ended`, the version bumped. Same lock order. Reversals hold nothing.

**Execute (`manual/execute.ts`)**, run in the approving transaction as the maker:
1. **The maker still qualifies:** the company is in their scope, they are not limited to projects, and the company isn't archived. Otherwise StaleError "Something about this journal changed after it was sent. Check it and send again."
2. **Locks:** `holdBooks` (company lock, shared), then the draft FOR UPDATE.
3. **The draft hasn't moved:** it is `sent` at the payload version and its total is unchanged. Otherwise StaleError.
4. **Re-checks, each a StaleError with its own words:**
   - **The month is open:** `closedFor(readBooks(...), entry_on)`, which gives the `booksClosedError` words. Until slice 6 sets `locked_through`, only the start date can refuse here (§1).
   - **Every account still usable:** `unusableAccount`, moved from `openings/start.ts` to `ledger/accounts-usable.ts`, plus the required dimensions as they are now.
   - **Control lines:** the maker still has `accounting.approve`.
   - **Each project** is still the company's.
   - **Each other company** is still active.
5. **Lines:** draft lines become `DraftLine`s (`{ accountId }` targets, the bank child's `collectionAccountId`, FX as stored).
6. **`postPrepared`** (new, in `post.ts`, exported from the seam for ledger-internal use only). Steps 1–4 of `post()` with lines the caller brings:
   - the key's advisory lock, and the company lock (shared);
   - `readBooks` FOR SHARE, refusing if the books haven't started;
   - `readLink` gives `already` (idempotent);
   - `closedFor`, then `resolveAccounts`, then `writeEntries`.
   It writes the key `(manual_journal, draftId, posted)` with description, `reason`, `approvalRequestId = meta.approvalRequestId`, and `postedByUserId` = the maker. The JE number comes from `nextEntityNumbers` in this transaction: no gaps, and posting order is kept (0065).
7. **Finish:** the draft becomes `posted` with `entry_id`.
8. **Audit and notice:** audit `finance.journal.posted` with `{ entityId, entryId, number, totalDebits, lines, ...approvalMetadata(meta) }`. Notice "JE-0231 posted for Victoria Gardens Dev. Ltd", returned through `afterCommit` so it replaces the engine's "… approved", as openings do.

**Reverse (`manual/reverse.ts`).**
- **Request:**
  1. Read the entry in scope: it must be `manual_journal · posted`, not a reversal, not reversed, with no pending request (`pendingRequestId`).
  2. Check the date: not in the future, on or after the original's date, `closedFor` open.
  3. Check the original's accounts are still usable (the mirror must reuse them).
  3a. A line on a control account (its own flag or its parent's) needs a maker with Accounting approve, as posting one does (decision 0074): otherwise CONFLICT `control_account` with `manualControlMessage` (PR 2 fix pass).
  4. Audit `finance.journal.reversal_requested`.
  5. `requestOrRun(… { kind: 'reverse', entryId, on, reason })`.
- **Execute:** the same steps 1, 2 and 4 against the entry, with the request's checks again (the control line's Accounting approve and each other company still live included, as post's step 4). Then `mirror(entryLines(original))` and `postPrepared` with key `(manual_journal, draftId, reversed)`, `reversesEntryId`, `reason`, `entryOn = on`. Audit `finance.journal.reversed`. Notice "JE-0240 reverses JE-0231".
- The database's mirror guard checks every line at commit.

**Reads:**
- `views/journals.ts`: the `manual` chip and count.
- `views/entry.ts`:
  - the approver for `manual_journal` too (one condition);
  - the drafter's name ("Drafted by Tunde Ola · approved by Aisha Bello");
  - `reversal.waitingRequestId` through `pendingRequestId`;
  - `canReverse`.
- `manual/read.ts`: drafts list and `getDraft`.

**Between companies (`views/between.ts`).** One grouped pass over the companies in scope that have started, up to `asAt`:
```sql
select l.entity_id, l.counterparty_entity_id, sum(l.debit - l.credit) as net
from journal_lines l join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
where l.organization_id = :org and l.entity_id in (:scope) and l.entry_date <= :asAt
  and a.subtype in ('intercompany_receivable','intercompany_payable')
group by 1, 2
```
- **Pairs:** for each unordered {A, B} with both in scope, `difference = aNet + bNet` and `agrees = difference = 0`.
- **Hidden pairs:** pairs where only one side is in scope are counted in `hiddenPairs` and never shown (Q6).
- **Untagged lines:** rows with a null counterparty become `untagged` (lines posted before 0100), per company, account and source (opening balances or anything else), where they don't net to zero.
- **`entityId` given:** only pairs touching that company.
- **Budget:** p95 ≤ 200 ms at 1M lines in the organization. Intercompany lines are few; the plan is checked with `EXPLAIN` in the perf test, and an index is added only if it misses. PR 2: the planner takes the partial `journal_lines_counterparty_idx`; p95 5 ms locally at 1,004,000 lines, no new index.

**Router (`accounting.router.ts`):**
- view: `requirePermission('accounting', 'view', 'see the ledger')`;
- create: `requirePermission('accounting', 'create', 'draft journals')`;
- `companyLevel` on every procedure;
- rate limits: drafts write 60 a minute, reads 120.
- Register the plug-in in `approvals/registry.ts`.

**Seed (`db/seed-journals.ts`).**
- Aisha's draft (prepaid site insurance ₦1,250,000, Dr 1240 / Cr Wema ··6789, Victoria Gardens Dev. Ltd), sent through `sendDraft`, waiting for Olumide.
- Idempotent through `clientKey`.
- The existing seed opening lines already name the other company on both sides (₦570,000,000), so Between companies shows *Agrees*.

**Audit actions** (labels in `audit/labels.ts`): `finance.journal.drafted`, `.draft_saved`, `.discarded`, `.requested`, `.posted`, `.reversal_requested`, `.reversed`; `finance.account.dimension_required`. Values are never memos.

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `journals.drafts.list`, `.get`, `betweenCompanies.get` | `accounting.view` | Owner, Admin, Finance | `requireCompanyLevel` (0060). Company in scope, else NOT_FOUND. Between companies also needs `finance.intercompany`, and shows only pairs with both companies in scope. |
| `journals.drafts.save`, `.send`, `.discard`, `journals.reverse` | `accounting.create` ("draft journals") | Owner, Admin, Finance | The same, plus two-step (Accounting above view, built). Archived companies are refused. |
| A control-account line as maker | `accounting.approve`, checked in the service, plus a reason | Owner, Admin, Finance | Checked again in execute |
| Reversing a journal with a control-account line | `accounting.approve`, checked in the service (PR 2 fix pass) | Owner, Admin, Finance | Checked again in execute; `canReverse` hints it |
| Approving `finance.journal.post` | `accounting.approve` (engine), in the rule, not excluded | Finance or Owner (default rule) | The approver must cover the company (engine, `describe.entityId`) |

- Missing Accounting answers FORBIDDEN, for example "Only people with Accounting can draft journals. Ask your organization owner."
- A flag that is off answers NOT_FOUND before any permission check.
- **Catalog entry `finance.journal.post`:**
  - module `accounting`, feature `finance.ledger`;
  - label "Post a manual journal", doing "Posting a manual journal", chip "Journals";
  - `hasAmount: true`;
  - `irreversible: false`: Reverse exists, and the button already names the amount, which keeps the approver to 1 click;
  - `whenNoApprover: 'refuse'`, `whenNoRule: 'refuse'`;
  - `extraCondition: 'Not whoever drafted it'`;
  - `approveLabel: s => s.title.startsWith('Reverse') ? 'Approve reversal' : s.amountText ? \`Approve ${s.amountText} journal\` : 'Approve journal'`;
  - `defaults: [{ minAmount: null, steps: [['finance', 'owner']] }]`.
- The procedure-guard, isolation and permissions-matrix walks gain every new procedure.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Manual journal sheet** | row 180 (manual journal) | none: `pattern`, needs-design | `/finance/accounting/journals?entity=&journal=new\|<draftId>` (a sheet over Journals) |
| Journals list (Manual, Drafts, Waiting chips) | row 180 | [Finance](claude-design/Finance.dc.html) "Ledger & journals" | exists, plus `source=manual`, `drafts=draft\|sent` |
| Entry detail (Reverse journal, waiting) | row 180 | none | exists |
| **Between companies** | row 181 ("Intercompany entries") | [Finance](claude-design/Finance.dc.html) "Intercompany" tab (summary only) | `/finance/accounting/between-companies?entity=&asAt=` |
| Record bank item dialog | row 177 | none | **not built**: it moves to slice 14 (Q1); the row's note changes |

**Reuse.**
- Move `AccountAmountFields`, `LineFxFields`, `ProjectField`, `OtherCompanyField`, `line-values.ts` and `line-accounts.ts` from `books/opening/` to `accounting/lines/`. Openings import from there.
- `@vento/ui/components/combobox.tsx` for the account picker.
- `SendForApprovalSheet`, `approvalPreviewQuery` and `WaitingForApproval` from `features/approvals/send/`.
- `use-cancel-request.ts`, `company-pick.tsx`, `books-notice.tsx`, `SheetFrame`, `ConfirmDialog`, `LoadError`, `EmptyState`.

**Manual journal sheet.**
- **Header:**
  - "New journal" for a new draft;
  - "Journal draft · drafted by Tunde Ola" for a saved one;
  - "Waiting for approval" when sent, read-only, with `WaitingForApproval` and **Cancel request**;
  - posted: the sheet closes into the entry ("Posted as JE-0231 · View entry", from `posted-entry.tsx`).
- **Fields:**
  - **Company:** pre-picked from `?entity=`. Under All companies, a select of the companies in scope whose books have started.
  - **Date:** today by default, no future days.
  - **Description:** placeholder "What it's for, like Prepaid site insurance, Jan–Jun 2027".
- **Lines (lg and up):** an inline table: # · **Account** (Combobox by code or name, grouped by class; switched-off and archived accounts left out) · **Debit** · **Credit** (typing one clears the other) · details toggle.
  - Details: **Project** (always offered; required when the account needs it); **Company on the other side** (only on intercompany accounts, required); **Memo**.
  - A foreign bank account shows "Amount in £" (the Debit or Credit field is in the account's currency), "Rate (₦ per 1)", "Source", "Rate date" (default: the journal's date), and "Posts ₦24,696,000.00".
- **Defaults that make it quick:**
  - two empty lines;
  - picking an account on a line with no amount, while the entry is out of balance, fills the difference on the short side;
  - Enter in the last amount adds a line;
  - **Add line**;
  - removing a line is a quiet ⋯ with Undo in place.
- **Phones (375 px):**
  - a full-screen sheet;
  - each line a card: Account; a **Debit | Credit** segmented control and one Amount; details folded;
  - a 44 px row for every target;
  - totals and the actions stick to the foot.
- **Foot:**
  - "Debits ₦1,250,000.00 · Credits ₦1,250,000.00 · *Balanced*", or "Debits and credits differ by ₦50,000.00." (amber);
  - a polite live region announces the change;
  - **Send for approval** (primary): when off, the reason is linked with `aria-describedby`;
  - **Save draft**, and ⋯ **Discard draft**.
- **Control line:** a **Reason** field appears: "Why this journal posts to Trade payables". Helper: "Trade payables is normally posted by Vento Real Estate. Your approver sees this."
- **Send:** saves, then opens `SendForApprovalSheet` with the preview's chain ("Needs approval by Finance or MD") and the line summary. When blocked by no rule: "Posting a manual journal needs an approval rule. Ask your organization owner to add one in Approval rules."
- **States:**
  - skeleton in the final layout;
  - **Try again**;
  - books not started: `BooksNotice` and no form;
  - a refusal with `{ position, field }` sits under that line's field, and the input stays;
  - stale: "Someone changed this draft. Reload to see their changes." with **Reload**;
  - came back: "Aisha Bello sent this back: 'Use 1250 Advances instead.' Change it and send again." / "This request expired. Send it again." / the stale note from execute (e.g. the lock words).
- **Toasts:** "Draft saved"; "Draft discarded"; the engine's sent notice.
- **Confirm before discarding:** "Discard this draft?" / "It stays in the audit log but can't be sent." / **Discard draft**.
- **Dark mode:** tokens only, so Balanced and Differs use the status tokens.

**Journals (changes).**
- **Chips:**
  - **All · N**, **Receipts**, **Refunds**, **Goods received**, **Opening balances** and **Manual**: posted entries;
  - **Drafts · 2** and **Waiting for approval · 1**: drafts, with columns Date · Description · Total · Drafted by · Sent. This departs from the spec's chip list, which has no Drafts chip; logged in CHANGES.
- **New journal** in the header (Accounting create).
- Empty drafts: "No drafts. **New journal** starts one."

**Entry detail (changes).**
- ⋯ **Reverse journal** on posted manual entries that aren't reversed (Accounting create).
- "Drafted by Tunde Ola · approved by Aisha Bello".
- The reason shown for control journals and reversals.
- **Reverse sheet:**
  - "Reverse JE-0231?" / "Posts the same lines the other way round, dated the day you pick. Someone else approves it.";
  - **Date** (today), **Reason** (required; "Why it's being reversed");
  - **Send for approval**.
- **Waiting:** "Reversal waiting for Aisha Bello's approval", with **Cancel request**.

**Between companies.**
- `PageHeader` "Between companies" · **As at** (today) · "Each company's own books, not consolidated."
- One row per pair: "Vento Homes Ltd: due from Victoria Gardens ₦570,000,000.00 · Victoria Gardens Dev. Ltd: due to Vento Homes ₦570,000,000.00", with the badge *Agrees* (success) or *Differs by ₦2,500,000.00* (warning). Each side opens that company's account ledger for 1710 or 2510 up to the as-at day.
- **Untagged** (worded per source in PR 2, since 0100 refuses both an untagged offsetting line and an untagged mirror, so "Reverse it" can never work): opening balances "₦12,000,000.00 on Due from related companies in Parkview Homes Ltd came in with the opening balances without naming the other company, so no pair counts it. Check it against the other company's books by hand."; anything else "… was posted without naming the other company, …". How such a balance can be moved in the product is open for the owner and accountant.
- **Hidden pairs:** "1 pair involves a company outside your access."
- **Not started:** "Parkview Homes Ltd's books haven't started."
- **Empty:** "Nothing owed between companies yet. Journal lines on Due from or Due to related companies show here."
- Phones: a card per pair. Skeleton; Try again.
- **Departures from the board (CHANGES):**
  - balances per pair, not per transaction;
  - no "Matched/Unmatched" per transaction;
  - no "Post matching entry" and no elimination line (R3).

**Elsewhere.**
- `accounting-nav.ts` gains **Between companies** (feature `finance.intercompany`) after Trial balance.
- **⌘K:**
  - "New journal" (Accounting create; the picked company, or Pick a company);
  - "Go to Between companies";
  - "Open JE-0231" (exists).

**Budgets.**
- The journal sheet is lazy-loaded from Journals, ≤ 30 KB gzip.
- Between companies route ≤ 15 KB.
- No new dependency.
- The ui-designer reviews the sheet, the reverse sheet and Between companies before PRs 3 and 4 open. None of them has a board.

## 8. Files

**packages/shared**
- `src/ledger/manual.ts` (+test), new: §4 draft and reverse schemas.
- `src/ledger/between.ts`, new: Between companies schemas.
- `src/ledger/words.ts` (+test): `manualControlMessage`, draft, send, reverse and between copy, `fx_after_date` words.
- `src/ledger/views.ts`: the `manual` filter and count, `entryDetail.reversal`.
- `src/ledger/contract.ts`: `journals.drafts`, `journals.reverse`, `betweenCompaniesContract` (on `finance.intercompany`).
- `src/ledger/chart-template.ts`: version 2, counterparty on 1710 and 2510.
- `src/approvals/catalog.ts`: `finance.journal.post`.
- `src/audit/labels.ts`: the eight actions.

**apps/api**
- `drizzle/0099_manual_journals.sql` (generated), `drizzle/0100_manual_journals_guards.sql` (custom), meta.
- `src/db/schema/journal-drafts.ts` (new) and its export in the schema index.
- `src/modules/ledger/manual/lines.ts`, `draft.ts`, `send.ts`, `approvals.ts`, `execute.ts`, `reverse.ts`, `read.ts` (new).
- `src/modules/ledger/post.ts`: `postPrepared`.
- `src/modules/ledger/accounts-usable.ts` (new, moved from `openings/start.ts`).
- `src/modules/ledger/openings/typed.ts`: rate-bound date generalised. `openings/start.ts`: imports `accounts-usable`, and re-checks required dimensions (risk §12).
- `src/modules/ledger/chart.service.ts`: the intercompany subtypes get the counterparty dimension.
- `src/modules/ledger/views/journals.ts`, `entry.ts`, `between.ts` (new).
- `src/modules/ledger/accounting.router.ts`; `src/approvals/registry.ts`.
- `src/db/seed-journals.ts` (new), `src/db/seed.ts`.
- Tests: `src/test/isolation.test.ts`, `permissions-matrix.test.ts`, `e2e-fixtures.ts` (a started pair of companies, a posted manual entry, a reversed one, an untagged 1710 line).

**apps/web**
- `src/features/finance/accounting/lines/*` (moved from `books/opening/`: `line-fields.tsx`, `line-pickers.tsx`, `line-values.ts`, `line-accounts.ts` and their tests); openings imports updated.
- `…/accounting/journals/manual/journal-sheet.tsx`, `journal-fields.tsx`, `journal-lines.tsx`, `journal-line-card.tsx`, `journal-totals.tsx`, `journal-values.ts` (+test), `use-journal-form.ts`, `send-journal.tsx`, `journal-notices.tsx`, `journal-queries.ts`, `journal-words.ts` (+test) (new).
- `…/accounting/journals/drafts-table.tsx`, `drafts-cards.tsx` (new); `journals-toolbar.tsx`, `journals-page.tsx`, `journals-search.ts`, `use-journals-address.ts`, `journals-words.ts`: chips, `journal` and `drafts` params.
- `…/accounting/journals/entry/entry-menu.tsx`, `reverse-sheet.tsx`, `entry-waiting.tsx` (new); `entry-header.tsx`: drafter, approver, reason.
- `…/accounting/between/between-page.tsx`, `between-rows.tsx`, `between-queries.ts`, `between-words.ts` (+test) (new); route `src/routes/_app/_shell/finance/accounting/between-companies.tsx` (new).
- `…/accounting/accounting-nav.ts` (+test); `src/features/shell/finance-commands.tsx`.
- `scripts/bundle-check.mjs`: two budgets.
- `e2e/finance/manual-journal.spec.ts`, `manual-journal-click.spec.ts`, `manual-journal-gaps.spec.ts` (new). Built in PR 4: no separate `between-companies.spec.ts`; Between companies is covered by `manual-journal-click.spec.ts` (a pair that can't compare yet, then *Agrees* once the other company's books start and it posts its side; each ledger link, As at, the company filter, ⌘K, the nav item, dark) and `manual-journal-gaps.spec.ts` (skeleton, Try again, a future day, a pair outside the viewer's access).

## 9. Tests

**Service (`manual/*.test.ts`, real Postgres, `withRollback`):**
- Save: create, then the same `clientKey` returns the same draft.
- Save at a stale version: `stale`.
- Lines are replaced; audit before and after is written.
- Every line refusal with `{ position, field }`:
  - account off or archived;
  - a control account without approve, with the 2200 words;
  - a control account with approve, which sets `needsReason`;
  - 2200 even with approve: `account_dimension`;
  - project needed, or another company's project;
  - 1710 without the other company: "Pick the other company for this line.";
  - the other company being itself;
  - foreign without FX, NGN with FX, a rate dated after the journal;
  - the date in the future, before the start, or in a locked month (`locked_through` set by SQL);
  - books not started.
- Send:
  - unbalanced: "Debits and credits differ by ₦50,000.00.";
  - one line;
  - reason missing on a control journal;
  - **no rule: refused, and the draft is unchanged** (status and version);
  - sent: lines refused by the guard and by the service.
- Discard is idempotent; discarding a sent draft is refused.

**Approvals (`manual/manual.approvals.test.ts`)**, the recipe's six cases plus:
- The maker and the sender can't approve.
- The last approval posts the next JE number for that company. A second company's JE numbering is independent.
- The entry has `approval_request_id`, `posted_by` = the maker, and its lines (bank child with its `collection_account_id`).
- Stale on execute:
  - the month locked since the request: expires with the lock words, and the draft is back to `draft` with `cameBack`;
  - an account archived since;
  - the maker lost approve on a control journal;
  - the maker taken out of the company, or limited to projects;
  - the company archived.
- Reject, cancel or expire returns the draft to `draft`; it can be sent again.
- Reverse:
  - the mirror posts dated `on` with the reason;
  - a second reverse request is `reversal_waiting`, and after posting `already_reversed`;
  - reversing a reversal is refused;
  - a system entry is NOT_FOUND;
  - a date before the original is refused;
  - an archived account is refused at request and at execute.
- `registry.test.ts` covers the key.

**Database (`manual.guards.test.ts`, raw SQL):**
- Draft lines refused unless the draft is `draft`; drafts never deleted; transitions only as drawn.
- `ledger_source_open` on a draft's date (insert and date update).
- `journal_entries_manual_approved` refuses a manual entry with no request.
- After 0100, a 1710 line without the other company is refused for **any** source (opening entry included).
- 0100's backfill: idempotent, audited, versions bumped, the default rule written once and audited.

**Between companies (`between.test.ts`):**
- The seed pair agrees; a ₦2,500,000 one-sided entry gives "Differs by ₦2,500,000.00".
- Untagged lines listed.
- A member limited to one company sees no pair with the other and `hiddenPairs = 1`.
- `entityId` filter; as at a past day.
- `finance.intercompany` off: NOT_FOUND.
- Perf test at 1M lines ≤ 200 ms, `EXPLAIN` checked.

**Isolation and permissions:**
- Another organization's draft, entry or company id, or one outside scope, on every new procedure: NOT_FOUND.
- Viewer, Sales and Facility: FORBIDDEN with the Accounting words.
- Project-limited: `company_level_required`.
- Two-step needed for create.
- Approving needs `accounting.approve` and covering the company.

**Web (Testing Library):**
- `journal-values` (balance, fill-the-difference, foreign NGN);
- the totals foot and why Send is off;
- control reason field;
- field-level server refusals;
- drafts chips;
- reverse sheet;
- between rows and badges;
- words tests;
- 375 px layout.

**Playwright `e2e/finance/manual-journal.spec.ts` (J-FIN-11):**
1. Tunde opens Journals for Victoria Gardens → **New journal** → Dr 1240 ₦1,250,000.00, picks Wema, and the credit fills → *Balanced* → **Send for approval** → Send.
2. Aisha opens the inbox, sees the lines and *Balanced*, and clicks **Approve ₦1,250,000.00 journal**. The toast names the JE, and Journals → Manual shows it.
3. The seed draft is waiting for Olumide. Tunde cannot approve it ("You drafted this journal…").
4. An unbalanced draft has Send off with the difference text. A 1710 line asks for the other company.
5. Entry → **Reverse journal** → approved → both sentences shown.
6. Between companies shows the seed pair *Agrees*.
7. 375 px, dark mode, axe.

`manual-journal-click.spec.ts` clicks every button: Add line, remove and Undo, details, Save draft, Discard (confirm), every chip, Cancel request, Reload on stale, Try again with the route failing once, both ⌘K items, and each Between companies link.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test) |
|---|---|---|---|---|
| 1 | `feat/manual-journals-api` | finance | All shared schemas, contract, words, catalog entry and labels (shared commit pushed first); 0099 and 0100; template v2 and the chart service change; `manual/lines`, `draft`, `send`, `approvals` (post branch), `execute`, `read`; `postPrepared`; `accounts-usable`; openings' dimension re-check; the Journals `manual` chip and entry approver; router; seed; service, approvals, guard, isolation and permissions tests | ~1,250 |
| 2 | `feat/manual-journals-reverse-between` (on 1) | finance | The plug-in's reverse branch, `reverse.ts`, `entryDetail.reversal`, `views/between.ts` and its procedure; tests and the perf test | ~550 |
| 3 | `feat/manual-journals-web` (on #127 and PR 1's shared commit) | frontend | Move the line fields to `accounting/lines/`; the Manual journal sheet; Journals chips and drafts tables; entry drafter and approver; ⌘K New journal; budgets; web tests | ~1,300 |
| 4 | `feat/manual-journals-web-reverse` (on 3) | frontend | Reverse sheet and waiting state; Between companies page, nav and ⌘K; all three e2e specs; docs (§11) | ~850 |

**Parallel:**
- PR 1 pushes `packages/shared` first. PR 3 then builds against a stubbed client while PR 1 is reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
- PR 4's e2e waits for PR 2.
- One fix pass per PR, by the same builder. The ui-designer reviews before PRs 3 and 4 open.

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - Row 180: manual journal built (sheet, drafts, reverse), `pattern`, needs-design.
  - Row 181: renamed "Intercompany entries (Between companies)", built, Finance board (summary only).
  - Row 177: note "moves to slice 14, with the statement import".
  - Row 167: the Between companies item.
- **CHANGES:**
  - Finance board journals tab: Drafts and Waiting are chips, not a Status column; no Post selected.
  - Intercompany tab: per-pair balances, no per-transaction match, no Post matching entry or elimination line.
  - Spec chips: Drafts added.
- **DOMAIN.md:**
  - New terms:
    - **Manual journal**: a draft that posts only on approval, numbered when it posts.
    - **Journal draft**.
    - **Reverse journal**: manual journals only; a mirror dated the day picked, through the same approval.
    - **Company on the other side**: required on due from and due to related companies.
    - **Between companies**: each pair's nets agree or differ by an amount.
  - *Ledger*: drop "(Proposed)" from the manual journal parts.
  - *Approvable action*: *Post a manual journal* moves from proposed to built (Finance or Owner; refuses with no rule and with nobody else to approve; the drafter can't approve).
  - *Intercompany entry*: drop "(Proposed)".
- **Journeys:**
  - J-FIN-11: steps 1–2 and the reverse are built; status `built (journals; bank item with slice 14)`; Target "2 clicks plus the shared Send, then the approver's 1"; step 3 marked "with slice 14".
  - J-FIN-03: gains the bank-item step as its future step.
  - J-ALL-00: the seed's waiting journal.
- **Help:** `docs/help/finance/manual-journals.md`: drafting, balancing, foreign lines, control accounts and reasons, approval and coming back, reversing, between companies. Add it to `docs/help/README.md`.
- **CHANGELOG:** "Accounting (early access): manual journals with approval, reversing a journal, and a Between companies check for money owed inside the group."
- **Decisions:** 0074 accepted, and its README row.

## 12. Risks

- **The month-open re-check is dormant until slice 6.** It is tested by setting `locked_through` directly. Slice 6 must keep `booksClosedError` as the one source of wording, so expired journal requests read the slice 6 copy without changes here.
- **The intercompany backfill reaches opening balances.**
  - A **sent** round 1 or adjustment holding a 1710 or 2510 line with no other company would hit the line guard at approval. PR 1 makes openings' `execute` re-check required dimensions and expire with "Pick the other company for 1710 Due from related companies, then send again."
  - A draft round shows the existing field error.
  - Check the pilot databases for such rounds before deploying (devops query in the PR description).
- **2100 Trade payables and 1180 Paystack clearing can take manual lines** from a maker with approve and a reason. That will make slice 8's "2100 equals open bills" check differ. The close checklist (slice 6) surfaces it. The reason is in the audit and on the entry.
- **No automatic rounding on manual foreign lines** (Q7). Two GBP lines at different rates may need a kobo line typed by hand.
- **Between companies with partial access** hides pairs. A company-limited accountant can't confirm a pair alone (Q6).
- **Ask** doesn't read drafts or Between companies. That is a follow-up for the Ask brick, not this slice.
- **Archiving an account used only by drafts** isn't refused. The draft shows the problem and Send is off, and execute expires. This is acceptable.

### For the accountant to confirm
- A per-pair net across 1710 and 2510 (not per account) is how they reconcile intercompany balances.
- Manual journals in foreign currency only on foreign bank accounts in R1. A foreign-currency loan on 2430 stays at its booked naira until slice 7.

## 13. Questions for the owner

1. **Record bank item now?**
   - **Recommend:** no code in slice 5. It ships with slice 14 (statement import), as a small add-on there: the three templates, posting at once from a statement line, and the line marked matched. J-FIN-11 step 3 is marked "with slice 14".
   - **Why:** its only way in is an imported statement line, which doesn't exist. A seam with no caller is code nobody can test from the product.
2. **Control accounts in manual journals.**
   - **Recommend:**
     - Allowed only for a maker with Accounting approve, with a reason, and only on control accounts whose required details the sheet carries (Paystack clearing, Trade payables).
     - Buyer money held, buyer charges, refunds payable and goods received not billed stay refused ("…Use the receipt or refund instead."), until a sale or vendor picker is asked for.
   - **Why:** those four are tied to individual sales and deliveries that their own modules keep. A manual line there would break the control checks.
3. **Journal and reversal dates.**
   - **Recommend:**
     - A journal is dated today or earlier, after the books' start and outside a locked month.
     - A reversal is dated the day picked (default today), on or after the original's date, never in the future.
   - **Why:** month-end accruals are posted in the first days of the next month, so past dates are needed. Future-dated entries would sit in reports before they happen.
4. **Foreign-currency lines.**
   - **Recommend:** only on foreign bank accounts' own ledger accounts (as opening balances do), with amount, rate, source and rate date (on or before the journal's date). Every other line is in naira.
   - **Why:** revaluation (slice 7) only knows those accounts. Foreign amounts elsewhere would never be revalued.
5. **Which flag and plans for Between companies.**
   - **Recommend:** keep `finance.intercompany`, as the spec says, and add it to the same new R1 plan versions as `finance.ledger`. Otherwise nobody gets it: the release plan lists it for R3.
   - **Why:** the spec promises the pairs check in R1, and plan versions are immutable.
6. **Who sees a pair.**
   - **Recommend:** only members whose companies include both sides. Others see "1 pair involves a company outside your access."
   - **Why:** showing the other company's balance would leak books the member can't open.
7. **Rounding on manual journals.**
   - **Recommend:** no automatic rounding line. The sheet shows any kobo difference and the accountant adds the line.
   - **Why:** an approver should approve exactly the lines they see.
8. **Who can change a draft, and who can't approve it.**
   - **Recommend:** anyone with Accounting create in that company can edit a draft before it is sent. Both the person who drafted it and the person who sent it are excluded from approving it.
   - **Why:** accounting teams share drafts, and nobody may approve a journal they wrote.
9. **A Drafts chip on Journals.**
   - **Recommend:** add **Drafts** beside **Waiting for approval** (the spec lists only All, Manual and Waiting for approval). Logged in CHANGES.
   - **Why:** an unsent draft must be findable. The alternative is a separate page.
10. **Require the other company on every chart's 1710 and 2510 now.**
    - **Recommend:** yes, by migration, for every posting path, opening balances included. Old untagged lines show on Between companies with a fix-it line.
    - **Why:** a requirement only in the journal sheet would let opening balances and later sources skip it, and the pairs check would never agree.

## Appendix: decision 0074

Full text in [0074](../decisions/0074-manual-journals-post-only-on-approval-and-are-keyed-to-their-draft.md).
